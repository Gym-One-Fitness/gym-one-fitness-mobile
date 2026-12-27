import * as Crypto from 'expo-crypto';

import { readCurrentAccount, type AccountReadResult } from '@/api/accountClient';
import type { PublicAuthConfig } from '@/config/publicConfig';

import { createOidcClient, OidcError, OidcRejectedError, type VerifiedTokens } from './oidc';
import { createAuthStorage, type AuthStorage, type PersistedSession, type StorageStatus } from './sessionStorage';

export const ACCESS_TOKEN_MAX_MS = 15 * 60 * 1000;
export const INACTIVITY_LIMIT_MS = 30 * 24 * 60 * 60 * 1000;
export const ABSOLUTE_LIMIT_MS = 90 * 24 * 60 * 60 * 1000;
const REFRESH_MARGIN_MS = 30 * 1000;

export type AuthStatus =
  | 'restoring'
  | 'signed-out'
  | 'signing-in'
  | 'loading-account'
  | 'signed-in'
  | 'sign-in-required'
  | 'denied'
  | 'unavailable';

export type AuthSnapshot = {
  status: AuthStatus;
  accountId?: string;
  sessionId?: string;
  traceId?: string;
  reason?: 'cancelled' | 'expired' | 'sign-in-failed' | 'signout-revoke-failed';
};

export type SignOutResult =
  | { kind: 'signed-out'; remoteRevocationFailed?: boolean }
  | { kind: 'confirmation-needed'; reason: 'pending' | 'locked' };

export type AuthDependencies = {
  oidc?: ReturnType<typeof createOidcClient>;
  storage?: AuthStorage;
  fetchImpl?: typeof fetch;
  now?: () => number;
  newSessionId?: () => Promise<string>;
};

type ActiveSession = {
  id: string;
  accountId: string;
  scopeHash: string;
  subject: string;
  accessToken: string;
  accessTokenExpiresAt: number;
  idToken?: string;
  signedInAt: number;
  lastRefreshAt: number;
};

class SessionExpiredError extends Error {
  constructor() {
    super('The session has expired.');
    this.name = 'SessionExpiredError';
  }
}

class SessionRejectedError extends Error {
  constructor() {
    super('The session is no longer valid.');
    this.name = 'SessionRejectedError';
  }
}

class SessionUnavailableError extends Error {
  constructor() {
    super('The identity service could not be reached.');
    this.name = 'SessionUnavailableError';
  }
}

class CancelledError extends Error {
  constructor() {
    super('The operation was cancelled.');
    this.name = 'CancelledError';
  }
}

export function createAuthService(config: PublicAuthConfig, deps: AuthDependencies = {}) {
  const oidc = deps.oidc ?? createOidcClient(config);
  const storage = deps.storage ?? createAuthStorage(config);
  const now = deps.now ?? (() => Date.now());
  const fetchImpl = deps.fetchImpl;
  const newSessionId = deps.newSessionId ?? (async () => {
    const bytes = await Crypto.getRandomBytesAsync(16);
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  });

  let snapshot: AuthSnapshot = { status: 'restoring' };
  const listeners = new Set<() => void>();
  let active: ActiveSession | null = null;
  let flowEpoch = 0;
  let attempt = 0;
  let signInPromise: Promise<AuthSnapshot> | null = null;
  let restorePromise: Promise<AuthSnapshot> | null = null;
  let lastAction: 'signIn' | 'restore' = 'restore';
  const refreshInFlight = new Map<string, Promise<{ tokens: VerifiedTokens; session: PersistedSession }>>();

  function setSnapshot(next: AuthSnapshot) {
    snapshot = next;
    for (const listener of listeners) listener();
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function sessionFrom(tokens: VerifiedTokens, accountId: string, scopeHash: string, id: string, meta: PersistedSession): ActiveSession {
    return {
      id,
      accountId,
      scopeHash,
      subject: tokens.subject,
      accessToken: tokens.accessToken,
      accessTokenExpiresAt: now() + Math.min(tokens.expiresIn, ACCESS_TOKEN_MAX_MS / 1000) * 1000,
      idToken: tokens.idToken,
      signedInAt: meta.signedInAt,
      lastRefreshAt: meta.lastRefreshAt,
    };
  }

  function limitsExpired(meta: Pick<PersistedSession, 'signedInAt' | 'lastRefreshAt'>, at = now()) {
    return at >= meta.signedInAt + ABSOLUTE_LIMIT_MS || at - meta.lastRefreshAt >= INACTIVITY_LIMIT_MS;
  }

  async function removeCredentials(scopeHash: string) {
    await storage.clearRefreshToken(scopeHash).catch(() => undefined);
    await storage.clearIndex().catch(() => undefined);
  }

  async function expireSession(next: AuthSnapshot, knownScopeHash?: string) {
    flowEpoch += 1;
    const scopeHash = knownScopeHash ?? active?.scopeHash;
    active = null;
    if (scopeHash) await removeCredentials(scopeHash);
    else await storage.clearIndex().catch(() => undefined);
    setSnapshot(next);
    return next;
  }

  async function runRefresh(
    meta: PersistedSession,
    refreshToken: string,
    expectedSubject: string | undefined,
    guard: () => boolean,
  ) {
    if (limitsExpired(meta)) throw new SessionExpiredError();
    const key = `${config.environment}:${meta.scopeHash}`;
    const inFlight = refreshInFlight.get(key);
    if (inFlight) return inFlight;
    const pending = (async () => {
      let tokens: VerifiedTokens;
      try {
        tokens = await oidc.refresh(refreshToken, expectedSubject);
      } catch (error) {
        if (error instanceof OidcRejectedError || (error instanceof OidcError && error.reason !== 'unavailable')) {
          throw new SessionRejectedError();
        }
        throw new SessionUnavailableError();
      }
      const at = now();
      if (limitsExpired(meta, at)) throw new SessionExpiredError();
      if (!guard()) {
        await oidc.revoke(tokens.refreshToken).catch(() => false);
        throw new CancelledError();
      }
      const updated: PersistedSession = { ...meta, lastRefreshAt: at };
      await storage.saveRefreshToken(meta.scopeHash, tokens.refreshToken);
      await storage.saveIndex(updated);
      return { tokens, session: updated };
    })();
    refreshInFlight.set(key, pending);
    try {
      return await pending;
    } finally {
      if (refreshInFlight.get(key) === pending) refreshInFlight.delete(key);
    }
  }

  async function runSignIn(): Promise<AuthSnapshot> {
    lastAction = 'signIn';
    const currentAttempt = ++attempt;
    flowEpoch += 1;
    const epoch = flowEpoch;
    setSnapshot({ status: 'signing-in' });
    let result;
    try {
      result = await oidc.signIn();
    } catch (error) {
      if (currentAttempt !== attempt || epoch !== flowEpoch) return snapshot;
      if (error instanceof OidcError && error.reason === 'unavailable') {
        setSnapshot({ status: 'unavailable' });
      } else {
        setSnapshot({ status: 'signed-out', reason: 'sign-in-failed' });
      }
      return snapshot;
    }
    if (result.kind === 'cancelled') {
      if (currentAttempt === attempt && epoch === flowEpoch) setSnapshot({ status: 'signed-out', reason: 'cancelled' });
      return snapshot;
    }
    if (currentAttempt !== attempt || epoch !== flowEpoch) {
      await oidc.revoke(result.tokens.refreshToken).catch(() => false);
      return snapshot;
    }
    setSnapshot({ status: 'loading-account' });
    const tokens = result.tokens;
    const account = await readCurrentAccount({
      config,
      accessToken: tokens.accessToken,
      fetchImpl,
    });
    if (currentAttempt !== attempt || epoch !== flowEpoch) {
      await oidc.revoke(tokens.refreshToken).catch(() => false);
      return snapshot;
    }
    if (account.kind === 'signed-in') {
      const scopeHash = await storage.hashAccount(account.accountId);
      const at = now();
      const persisted: PersistedSession = {
        version: 1,
        environment: config.environment,
        scopeHash,
        signedInAt: at,
        lastRefreshAt: at,
      };
      await storage.saveRefreshToken(scopeHash, tokens.refreshToken);
      await storage.saveIndex(persisted);
      if (currentAttempt !== attempt || epoch !== flowEpoch) {
        await removeCredentials(scopeHash);
        await oidc.revoke(tokens.refreshToken).catch(() => false);
        return snapshot;
      }
      const id = await newSessionId();
      active = sessionFrom(tokens, account.accountId, scopeHash, id, persisted);
      setSnapshot({ status: 'signed-in', accountId: account.accountId, sessionId: id });
      return snapshot;
    }
    await oidc.revoke(tokens.refreshToken).catch(() => false);
    if (account.kind === 'denied') {
      setSnapshot({ status: 'denied', traceId: account.traceId });
    } else if (account.kind === 'unavailable') {
      setSnapshot({ status: 'unavailable' });
    } else {
      setSnapshot({ status: 'sign-in-required' });
    }
    return snapshot;
  }

  function signIn() {
    if (signInPromise) return signInPromise;
    signInPromise = runSignIn().finally(() => { signInPromise = null; });
    return signInPromise;
  }

  async function cancelSignIn() {
    attempt += 1;
    flowEpoch += 1;
    signInPromise = null;
    active = null;
    setSnapshot({ status: 'signed-out', reason: 'cancelled' });
    return snapshot;
  }

  async function runRestore(): Promise<AuthSnapshot> {
    lastAction = 'restore';
    if (active) return snapshot;
    const epoch = flowEpoch;
    const guard = () => epoch === flowEpoch;
    setSnapshot({ status: 'loading-account' });
    const meta = await storage.readIndex();
    if (epoch !== flowEpoch) return snapshot;
    if (!meta) {
      setSnapshot({ status: 'signed-out' });
      return snapshot;
    }
    if (limitsExpired(meta)) {
      await expireSession({ status: 'sign-in-required', reason: 'expired' }, meta.scopeHash);
      return snapshot;
    }
    const refreshToken = await storage.readRefreshToken(meta.scopeHash).catch(() => null);
    if (epoch !== flowEpoch) return snapshot;
    if (!refreshToken) {
      await expireSession({ status: 'sign-in-required' }, meta.scopeHash);
      return snapshot;
    }
    try {
      const refreshed = await runRefresh(meta, refreshToken, undefined, guard);
      if (epoch !== flowEpoch) return snapshot;
      const tokens = refreshed.tokens;
      const account = await readCurrentAccount({ config, accessToken: tokens.accessToken, fetchImpl });
      if (epoch !== flowEpoch) return snapshot;
      if (account.kind === 'signed-in') {
        const scopeHash = await storage.hashAccount(account.accountId);
        if (scopeHash !== meta.scopeHash) {
          await expireSession({ status: 'sign-in-required' }, meta.scopeHash);
          return snapshot;
        }
        const id = await newSessionId();
        active = sessionFrom(tokens, account.accountId, meta.scopeHash, id, refreshed.session);
        setSnapshot({ status: 'signed-in', accountId: account.accountId, sessionId: id });
        return snapshot;
      }
      if (account.kind === 'denied') {
        await expireSession({ status: 'denied', traceId: account.traceId }, meta.scopeHash);
        return snapshot;
      }
      if (account.kind === 'sign-in-required') {
        await expireSession({ status: 'sign-in-required' }, meta.scopeHash);
        return snapshot;
      }
      setSnapshot({ status: 'unavailable' });
      return snapshot;
    } catch (error) {
      if (epoch !== flowEpoch) return snapshot;
      if (error instanceof SessionExpiredError || error instanceof SessionRejectedError) {
        await expireSession({ status: 'sign-in-required', reason: 'expired' }, meta.scopeHash);
        return snapshot;
      }
      if (error instanceof SessionUnavailableError) {
        setSnapshot({ status: 'unavailable' });
        return snapshot;
      }
      setSnapshot({ status: 'unavailable' });
      return snapshot;
    }
  }

  function restore() {
    if (restorePromise) return restorePromise;
    restorePromise = runRestore().finally(() => { restorePromise = null; });
    return restorePromise;
  }

  async function refreshActive(session: ActiveSession) {
    const epoch = flowEpoch;
    const guard = () => epoch === flowEpoch && active?.id === session.id;
    const meta: PersistedSession = {
      version: 1,
      environment: config.environment,
      scopeHash: session.scopeHash,
      signedInAt: session.signedInAt,
      lastRefreshAt: session.lastRefreshAt,
    };
    if (limitsExpired(meta)) throw new SessionExpiredError();
    const refreshToken = await storage.readRefreshToken(session.scopeHash).catch(() => null);
    if (!refreshToken) throw new SessionRejectedError();
    const refreshed = await runRefresh(meta, refreshToken, session.subject, guard);
    if (!guard()) throw new CancelledError();
    active = {
      ...session,
      accessToken: refreshed.tokens.accessToken,
      accessTokenExpiresAt: now() + Math.min(refreshed.tokens.expiresIn, ACCESS_TOKEN_MAX_MS / 1000) * 1000,
      idToken: refreshed.tokens.idToken,
      lastRefreshAt: refreshed.session.lastRefreshAt,
    };
    return active;
  }

  async function loadAccount(signal?: AbortSignal): Promise<AccountReadResult> {
    const session = active;
    if (!session) return { kind: 'sign-in-required' };
    const epoch = flowEpoch;
    try {
      let current = session;
      if (now() + REFRESH_MARGIN_MS >= current.accessTokenExpiresAt) current = await refreshActive(current);
      if (epoch !== flowEpoch || active?.id !== session.id) return { kind: 'sign-in-required' };
      let account = await readCurrentAccount({ config, accessToken: current.accessToken, fetchImpl, signal });
      if (account.kind === 'sign-in-required') {
        current = await refreshActive(current);
        if (epoch !== flowEpoch || active?.id !== session.id) return { kind: 'sign-in-required' };
        account = await readCurrentAccount({ config, accessToken: current.accessToken, fetchImpl, signal });
      }
      if (account.kind === 'signed-in') {
        const hash = await storage.hashAccount(account.accountId);
        if (hash !== session.scopeHash || account.accountId !== session.accountId) {
          await expireSession({ status: 'sign-in-required' });
          return { kind: 'sign-in-required' };
        }
        return account;
      }
      if (account.kind === 'denied') {
        await expireSession({ status: 'denied', traceId: account.traceId });
        return account;
      }
      if (account.kind === 'sign-in-required') {
        await expireSession({ status: 'sign-in-required' });
        return account;
      }
      return account;
    } catch (error) {
      if (epoch !== flowEpoch) return { kind: 'sign-in-required' };
      if (error instanceof CancelledError) return { kind: 'sign-in-required' };
      if (error instanceof SessionExpiredError || error instanceof SessionRejectedError) {
        await expireSession({ status: 'sign-in-required', reason: 'expired' });
        return { kind: 'sign-in-required' };
      }
      return { kind: 'unavailable' };
    }
  }

  async function completeSignOut(discard: boolean): Promise<SignOutResult> {
    const session = active;
    flowEpoch += 1;
    attempt += 1;
    if (!session) {
      await storage.clearIndex().catch(() => undefined);
      setSnapshot({ status: 'signed-out' });
      return { kind: 'signed-out' };
    }
    const refreshToken = await storage.readRefreshToken(session.scopeHash).catch(() => null);
    const revoked = refreshToken ? await oidc.revoke(refreshToken).catch(() => false) : true;
    const ended = await oidc.endSession(session.idToken).catch(() => false);
    let storageResult: StorageStatus | 'signedOut';
    try {
      storageResult = await storage.signOut(session.scopeHash, discard);
    } catch {
      storageResult = 'locked';
    }
    if (storageResult !== 'signedOut') {
      // Sign-out could not clear local data; keep the session if storage is still intact.
      flowEpoch -= 1;
      setSnapshot(snapshot);
      return { kind: 'confirmation-needed', reason: storageResult === 'locked' ? 'locked' : 'pending' };
    }
    await storage.clearIndex().catch(() => undefined);
    active = null;
    const remoteRevocationFailed = !revoked || !ended;
    setSnapshot({ status: 'signed-out', reason: remoteRevocationFailed ? 'signout-revoke-failed' : undefined });
    return { kind: 'signed-out', remoteRevocationFailed };
  }

  async function signOut(): Promise<SignOutResult> {
    const session = active;
    if (!session) {
      await storage.clearIndex().catch(() => undefined);
      setSnapshot({ status: 'signed-out' });
      return { kind: 'signed-out' };
    }
    const status = await storage.status(session.scopeHash).catch(() => 'locked' as const);
    if (status === 'pending' || status === 'locked') {
      return { kind: 'confirmation-needed', reason: status };
    }
    return completeSignOut(false);
  }

  function confirmSignOut(discard: boolean) {
    if (!discard) return Promise.resolve<SignOutResult>({ kind: 'signed-out' });
    return completeSignOut(true);
  }

  async function clearDenied() {
    const session = active;
    flowEpoch += 1;
    active = null;
    if (session) await removeCredentials(session.scopeHash);
    await storage.clearIndex().catch(() => undefined);
    setSnapshot({ status: 'signed-out' });
    return { kind: 'signed-out' as const };
  }

  function retry() {
    if (lastAction === 'signIn') return signIn();
    return restore();
  }

  return {
    subscribe,
    getSnapshot: () => snapshot,
    signIn,
    cancelSignIn,
    restore,
    loadAccount,
    signOut,
    confirmSignOut,
    clearDenied,
    retry,
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
