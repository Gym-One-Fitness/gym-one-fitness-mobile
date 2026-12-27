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
  | 'signing-out'
  | 'signed-in'
  | 'sign-in-required'
  | 'denied'
  | 'unavailable';

export type LocalCleanupIssue = 'pending' | 'locked' | 'unknown';

export type AuthSnapshot = {
  status: AuthStatus;
  accountId?: string;
  sessionId?: string;
  traceId?: string;
  reason?: 'cancelled' | 'expired' | 'sign-in-failed' | 'signout-revoke-failed' | 'signout-cleanup-failed';
  localDataRemaining?: LocalCleanupIssue;
};

export type SignOutResult =
  | { kind: 'signed-out'; remoteRevocationFailed?: boolean; localDataRemaining?: LocalCleanupIssue }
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
  let deniedSession: { idToken?: string; refreshToken: string | null } | null = null;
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

  async function revokeQuietly(token: string) {
    return oidc.revoke(token).catch(() => false);
  }

  async function discardOwnedCredentials(scopeHash: string, token: string, metas: PersistedSession[]) {
    await storage.clearRefreshTokenIfMatches(scopeHash, token).catch(() => undefined);
    for (const meta of metas) {
      await storage.clearIndexIfMatches(meta).catch(() => undefined);
    }
  }

  async function expireSession(next: AuthSnapshot, knownScopeHash?: string) {
    flowEpoch += 1;
    const cleanupEpoch = flowEpoch;
    const scopeHash = knownScopeHash ?? active?.scopeHash;
    active = null;
    if (next.status !== 'denied') deniedSession = null;
    setSnapshot(next);
    if (scopeHash && flowEpoch === cleanupEpoch) {
      await storage.clearRefreshToken(scopeHash).catch(() => undefined);
    }
    if (flowEpoch === cleanupEpoch) {
      await storage.clearIndex().catch(() => undefined);
    }
    return next;
  }

  async function runRefresh(
    meta: PersistedSession,
    refreshToken: string,
    expectedSubject: string | undefined,
    guard: () => boolean,
    epoch: number,
  ) {
    if (limitsExpired(meta)) throw new SessionExpiredError();
    const key = `${config.environment}:${meta.scopeHash}:${epoch}`;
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
      if (limitsExpired(meta, at)) {
        await revokeQuietly(tokens.refreshToken);
        throw new SessionExpiredError();
      }
      if (!guard()) {
        await revokeQuietly(tokens.refreshToken);
        throw new CancelledError();
      }
      const updated: PersistedSession = { ...meta, lastRefreshAt: at };
      try {
        await storage.saveRefreshToken(meta.scopeHash, tokens.refreshToken);
      } catch {
        await revokeQuietly(tokens.refreshToken);
        throw new SessionUnavailableError();
      }
      if (!guard()) {
        await discardOwnedCredentials(meta.scopeHash, tokens.refreshToken, [meta, updated]);
        await revokeQuietly(tokens.refreshToken);
        throw new CancelledError();
      }
      try {
        await storage.saveIndex(updated);
      } catch {
        await discardOwnedCredentials(meta.scopeHash, tokens.refreshToken, [meta, updated]);
        await revokeQuietly(tokens.refreshToken);
        throw new SessionUnavailableError();
      }
      if (!guard()) {
        await discardOwnedCredentials(meta.scopeHash, tokens.refreshToken, [meta, updated]);
        await revokeQuietly(tokens.refreshToken);
        throw new CancelledError();
      }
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
    deniedSession = null;
    const currentAttempt = ++attempt;
    flowEpoch += 1;
    const epoch = flowEpoch;
    const current = () => currentAttempt === attempt && epoch === flowEpoch;
    setSnapshot({ status: 'signing-in' });
    let result;
    try {
      result = await oidc.signIn();
    } catch (error) {
      if (!current()) return snapshot;
      if (error instanceof OidcError && error.reason === 'unavailable') {
        setSnapshot({ status: 'unavailable' });
      } else {
        setSnapshot({ status: 'signed-out', reason: 'sign-in-failed' });
      }
      return snapshot;
    }
    if (result.kind === 'cancelled') {
      if (current()) setSnapshot({ status: 'signed-out', reason: 'cancelled' });
      return snapshot;
    }
    if (!current()) {
      await revokeQuietly(result.tokens.refreshToken);
      return snapshot;
    }
    setSnapshot({ status: 'loading-account' });
    const tokens = result.tokens;
    const account = await readCurrentAccount({
      config,
      accessToken: tokens.accessToken,
      fetchImpl,
    });
    if (!current()) {
      await revokeQuietly(tokens.refreshToken);
      return snapshot;
    }
    if (account.kind === 'signed-in') {
      let scopeHash: string;
      let id: string;
      try {
        scopeHash = await storage.hashAccount(account.accountId);
        if (!current()) {
          await revokeQuietly(tokens.refreshToken);
          return snapshot;
        }
        id = await newSessionId();
      } catch {
        await revokeQuietly(tokens.refreshToken);
        if (current()) setSnapshot({ status: 'signed-out', reason: 'sign-in-failed' });
        return snapshot;
      }
      if (!current()) {
        await revokeQuietly(tokens.refreshToken);
        return snapshot;
      }
      const at = now();
      const persisted: PersistedSession = {
        version: 1,
        environment: config.environment,
        scopeHash,
        signedInAt: at,
        lastRefreshAt: at,
      };
      try {
        await storage.saveRefreshToken(scopeHash, tokens.refreshToken);
        if (!current()) {
          await discardOwnedCredentials(scopeHash, tokens.refreshToken, [persisted]);
          await revokeQuietly(tokens.refreshToken);
          return snapshot;
        }
        await storage.saveIndex(persisted);
      } catch {
        await discardOwnedCredentials(scopeHash, tokens.refreshToken, [persisted]);
        await revokeQuietly(tokens.refreshToken);
        if (current()) setSnapshot({ status: 'signed-out', reason: 'sign-in-failed' });
        return snapshot;
      }
      if (!current()) {
        await discardOwnedCredentials(scopeHash, tokens.refreshToken, [persisted]);
        await revokeQuietly(tokens.refreshToken);
        return snapshot;
      }
      active = sessionFrom(tokens, account.accountId, scopeHash, id, persisted);
      setSnapshot({ status: 'signed-in', accountId: account.accountId, sessionId: id });
      return snapshot;
    }
    const revoked = await revokeQuietly(tokens.refreshToken);
    if (!current()) return snapshot;
    if (account.kind === 'denied') {
      deniedSession = {
        idToken: tokens.idToken,
        refreshToken: revoked ? null : tokens.refreshToken,
      };
      setSnapshot({ status: 'denied', traceId: account.traceId });
    } else if (account.kind === 'unavailable') {
      setSnapshot({
        status: 'unavailable',
        ...(account.traceId ? { traceId: account.traceId } : {}),
      });
    } else {
      setSnapshot({
        status: 'sign-in-required',
        ...(account.traceId ? { traceId: account.traceId } : {}),
      });
    }
    return snapshot;
  }

  function signIn() {
    if (signInPromise) return signInPromise;
    const pending = runSignIn().finally(() => {
      if (signInPromise === pending) signInPromise = null;
    });
    signInPromise = pending;
    return pending;
  }

  async function cancelSignIn() {
    attempt += 1;
    flowEpoch += 1;
    signInPromise = null;
    restorePromise = null;
    active = null;
    setSnapshot({ status: 'signed-out', reason: 'cancelled' });
    return snapshot;
  }

  async function runRestore(): Promise<AuthSnapshot> {
    lastAction = 'restore';
    if (active) return snapshot;
    deniedSession = null;
    const epoch = flowEpoch;
    const guard = () => epoch === flowEpoch;
    setSnapshot({ status: 'loading-account' });
    const meta = await storage.readIndex();
    if (!guard()) return snapshot;
    if (!meta) {
      setSnapshot({ status: 'signed-out' });
      return snapshot;
    }
    if (limitsExpired(meta)) {
      const expiredToken = await storage.readRefreshToken(meta.scopeHash).catch(() => null);
      if (expiredToken) void revokeQuietly(expiredToken);
      return expireSession({ status: 'sign-in-required', reason: 'expired' }, meta.scopeHash);
    }
    const refreshToken = await storage.readRefreshToken(meta.scopeHash).catch(() => null);
    if (!guard()) return snapshot;
    if (!refreshToken) {
      return expireSession({ status: 'sign-in-required' }, meta.scopeHash);
    }
    try {
      const refreshed = await runRefresh(meta, refreshToken, undefined, guard, epoch);
      const abandonRestore = async () => {
        await discardOwnedCredentials(meta.scopeHash, refreshed.tokens.refreshToken, [meta, refreshed.session]);
        await revokeQuietly(refreshed.tokens.refreshToken);
        return snapshot;
      };
      if (!guard()) return abandonRestore();
      const tokens = refreshed.tokens;
      const account = await readCurrentAccount({ config, accessToken: tokens.accessToken, fetchImpl });
      if (!guard()) return abandonRestore();
      if (account.kind === 'signed-in') {
        const scopeHash = await storage.hashAccount(account.accountId);
        if (!guard()) return abandonRestore();
        if (scopeHash !== meta.scopeHash) {
          void revokeQuietly(tokens.refreshToken);
          await expireSession({ status: 'sign-in-required' }, meta.scopeHash);
          return snapshot;
        }
        const id = await newSessionId();
        if (!guard()) return abandonRestore();
        active = sessionFrom(tokens, account.accountId, meta.scopeHash, id, refreshed.session);
        setSnapshot({ status: 'signed-in', accountId: account.accountId, sessionId: id });
        return snapshot;
      }
      if (account.kind === 'denied') {
        deniedSession = {
          idToken: tokens.idToken,
          refreshToken: tokens.refreshToken,
        };
        void revokeQuietly(tokens.refreshToken);
        await expireSession({ status: 'denied', traceId: account.traceId }, meta.scopeHash);
        return snapshot;
      }
      if (account.kind === 'sign-in-required') {
        await expireSession({
          status: 'sign-in-required',
          ...(account.traceId ? { traceId: account.traceId } : {}),
        }, meta.scopeHash);
        return snapshot;
      }
      setSnapshot({
        status: 'unavailable',
        ...(account.traceId ? { traceId: account.traceId } : {}),
      });
      return snapshot;
    } catch (error) {
      if (!guard()) return snapshot;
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
    const pending = runRestore().finally(() => {
      if (restorePromise === pending) restorePromise = null;
    });
    restorePromise = pending;
    return pending;
  }

  async function refreshActive(session: ActiveSession, epoch = flowEpoch) {
    const guard = () => epoch === flowEpoch && active?.id === session.id && active.accountId === session.accountId;
    if (!guard()) throw new CancelledError();
    if (active && active.accessToken !== session.accessToken) return active;
    const meta: PersistedSession = {
      version: 1,
      environment: config.environment,
      scopeHash: session.scopeHash,
      signedInAt: session.signedInAt,
      lastRefreshAt: session.lastRefreshAt,
    };
    if (limitsExpired(meta)) throw new SessionExpiredError();
    const refreshToken = await storage.readRefreshToken(session.scopeHash).catch(() => null);
    if (!guard()) throw new CancelledError();
    if (active && active.accessToken !== session.accessToken) return active;
    if (!refreshToken) throw new SessionRejectedError();
    const refreshed = await runRefresh(meta, refreshToken, session.subject, guard, epoch);
    if (!guard()) throw new CancelledError();
    if (active && active.accessToken !== session.accessToken) return active;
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
    const current = () => epoch === flowEpoch
      && active?.id === session.id
      && active.accountId === session.accountId;
    if (signal?.aborted) return { kind: 'sign-in-required' };
    try {
      let candidate = session;
      if (now() + REFRESH_MARGIN_MS >= candidate.accessTokenExpiresAt) {
        candidate = await refreshActive(candidate, epoch);
      }
      if (!current() || signal?.aborted) return { kind: 'sign-in-required' };
      let didRefreshFor401 = false;
      for (let tries = 0; tries < 3; tries++) {
        const account = await readCurrentAccount({
          config,
          accessToken: candidate.accessToken,
          fetchImpl,
          signal,
        });
        if (!current() || signal?.aborted) return { kind: 'sign-in-required' };
        if (account.kind === 'signed-in') {
          const hash = await storage.hashAccount(account.accountId);
          if (!current() || signal?.aborted) return { kind: 'sign-in-required' };
          if (hash !== session.scopeHash || account.accountId !== session.accountId) {
            await expireSession({ status: 'sign-in-required' }, session.scopeHash);
            return { kind: 'sign-in-required' };
          }
          return account;
        }
        if (account.kind === 'unavailable') return account;
        const latest = active;
        if (!latest || !current()) return { kind: 'sign-in-required' };
        if (latest.accessToken !== candidate.accessToken) {
          candidate = latest;
          continue;
        }
        if (account.kind === 'denied') {
          const refreshToken = await storage.readRefreshToken(session.scopeHash).catch(() => null);
          if (!current() || signal?.aborted) return { kind: 'sign-in-required' };
          deniedSession = {
            idToken: active?.idToken ?? session.idToken,
            refreshToken,
          };
          if (refreshToken) void revokeQuietly(refreshToken);
          await expireSession({ status: 'denied', traceId: account.traceId }, session.scopeHash);
          return account;
        }
        if (didRefreshFor401) {
          await expireSession({
            status: 'sign-in-required',
            reason: 'expired',
            ...(account.traceId ? { traceId: account.traceId } : {}),
          }, session.scopeHash);
          return { kind: 'sign-in-required' };
        }
        didRefreshFor401 = true;
        candidate = await refreshActive(latest, epoch);
        if (!current()) return { kind: 'sign-in-required' };
      }
      if (current()) {
        await expireSession({ status: 'sign-in-required', reason: 'expired' }, session.scopeHash);
      }
      return { kind: 'sign-in-required' };
    } catch (error) {
      if (!current()) return { kind: 'sign-in-required' };
      if (error instanceof CancelledError) return { kind: 'sign-in-required' };
      if (error instanceof SessionExpiredError || error instanceof SessionRejectedError) {
        await expireSession({ status: 'sign-in-required', reason: 'expired' }, session.scopeHash);
        return { kind: 'sign-in-required' };
      }
      return { kind: 'unavailable' };
    }
  }

  async function completeSignOut(discard: boolean): Promise<SignOutResult> {
    const session = active;
    flowEpoch += 1;
    attempt += 1;
    signInPromise = null;
    restorePromise = null;
    deniedSession = null;
    if (!session) {
      const pendingMeta = await storage.readIndex().catch(() => null);
      if (!pendingMeta) {
        setSnapshot({ status: 'signed-out' });
        return { kind: 'signed-out', remoteRevocationFailed: false };
      }
      const token = await storage.readRefreshToken(pendingMeta.scopeHash).catch(() => null);
      await storage.clearIndexIfMatches(pendingMeta).catch(() => undefined);
      if (token) await storage.clearRefreshTokenIfMatches(pendingMeta.scopeHash, token).catch(() => undefined);
      const revoked = token ? await oidc.revoke(token).catch(() => false) : true;
      const remoteRevocationFailed = !revoked;
      setSnapshot(remoteRevocationFailed
        ? { status: 'signed-out', reason: 'signout-revoke-failed' }
        : { status: 'signed-out' });
      return { kind: 'signed-out', remoteRevocationFailed };
    }
    active = null;
    setSnapshot({ status: 'signing-out' });
    const refreshToken = await storage.readRefreshToken(session.scopeHash).catch(() => null);
    // Clear local credentials before any remote call or browser round trip so a
    // relaunch during pending revocation cannot restore the former session.
    let storageResult: StorageStatus | 'signedOut' | 'failed';
    try {
      storageResult = await storage.signOut(session.scopeHash, discard);
    } catch {
      storageResult = 'failed';
    }
    if (storageResult !== 'signedOut') {
      await storage.clearRefreshToken(session.scopeHash).catch(() => undefined);
    }
    let indexFailed = false;
    await storage.clearIndex().catch(() => { indexFailed = true; });
    const revoked = refreshToken ? await oidc.revoke(refreshToken).catch(() => false) : true;
    const ended = await oidc.endSession(session.idToken).catch(() => false);
    const remoteRevocationFailed = !revoked || !ended;
    const localDataRemaining: LocalCleanupIssue | undefined = storageResult === 'signedOut'
      ? (indexFailed ? 'unknown' : undefined)
      : storageResult === 'pending'
        ? 'pending'
        : storageResult === 'locked'
          ? 'locked'
          : 'unknown';
    const next: AuthSnapshot = { status: 'signed-out' };
    if (remoteRevocationFailed) {
      next.reason = 'signout-revoke-failed';
    }
    if (localDataRemaining) {
      if (!next.reason) next.reason = 'signout-cleanup-failed';
      next.localDataRemaining = localDataRemaining;
    }
    setSnapshot(next);
    return {
      kind: 'signed-out',
      remoteRevocationFailed,
      ...(localDataRemaining ? { localDataRemaining } : {}),
    };
  }

  async function signOut(): Promise<SignOutResult> {
    const session = active;
    if (!session) return completeSignOut(false);
    const status = await storage.status(session.scopeHash).catch(() => 'locked' as const);
    if (status === 'pending' || status === 'locked') {
      if (!active) return completeSignOut(false);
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
    const pending = deniedSession;
    deniedSession = null;
    flowEpoch += 1;
    attempt += 1;
    signInPromise = null;
    restorePromise = null;
    active = null;
    setSnapshot({ status: 'signing-out' });
    let revoked = true;
    let ended = true;
    if (pending) {
      if (pending.refreshToken) revoked = await oidc.revoke(pending.refreshToken).catch(() => false);
      ended = await oidc.endSession(pending.idToken).catch(() => false);
    }
    if (session) {
      await storage.clearRefreshToken(session.scopeHash).catch(() => undefined);
      await storage.clearIndex().catch(() => undefined);
    }
    const remoteRevocationFailed = !revoked || !ended;
    setSnapshot(remoteRevocationFailed
      ? { status: 'signed-out', reason: 'signout-revoke-failed' }
      : { status: 'signed-out' });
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
