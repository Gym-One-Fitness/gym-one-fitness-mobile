import { createHash } from 'node:crypto';

import { createAuthService } from '@/auth/authService';
import { createOidcClient, OidcError, OidcRejectedError, OidcUnavailableError, type VerifiedTokens } from '@/auth/oidc';
import type { AuthStorage, PersistedSession, StorageStatus } from '@/auth/sessionStorage';
import { parsePublicConfig } from '@/config/publicConfig';
import { resolveExpoConfig } from '../app.config';

jest.mock('@/auth/sessionStorage', () => ({ createAuthStorage: jest.fn() }));

const config = parsePublicConfig(resolveExpoConfig({}).extra)!;
const accountId = '01a27100-0000-7000-8000-000000000001';
const problem = (status: number, code: string) => ({
  type: 'https://api.gymonefitness.co.uk/errors/x',
  title: 'Safe title',
  status,
  code,
  detail: 'Safe detail',
  traceId: 'trace-1',
});

function tokens(overrides: Partial<VerifiedTokens> = {}): VerifiedTokens {
  return {
    accessToken: 'access-1',
    refreshToken: 'refresh-1',
    idToken: 'id-1',
    expiresIn: 900,
    subject: 'subject-1',
    issuer: config.issuer,
    ...overrides,
  };
}

function createFakeStorage(environment = 'development') {
  let index: PersistedSession | null = null;
  const refresh = new Map<string, string>();
  const statuses = new Map<string, StorageStatus>();
  const calls: { clearRefreshToken: string[]; signOut: [string, boolean][] } = { clearRefreshToken: [], signOut: [] };
  const hashes = new Map<string, string>();
  const hashAccount = async (id: string) => {
    const existing = hashes.get(id);
    if (existing) return existing;
    const hash = createHash('sha256').update(JSON.stringify([environment, id])).digest('hex');
    hashes.set(id, hash);
    return hash;
  };
  const storage: AuthStorage = {
    hashAccount,
    saveRefreshToken: async (hash, token) => { refresh.set(hash, token); },
    readRefreshToken: async hash => refresh.get(hash) ?? null,
    clearRefreshToken: async hash => { calls.clearRefreshToken.push(hash); refresh.delete(hash); },
    clearRefreshTokenIfMatches: async (hash, token) => {
      if (refresh.get(hash) === token) refresh.delete(hash);
    },
    status: async hash => statuses.get(hash) ?? 'empty',
    signOut: async (hash, discard) => {
      calls.signOut.push([hash, discard]);
      const status = statuses.get(hash) ?? 'empty';
      if (!discard && status !== 'empty') return status;
      refresh.delete(hash);
      statuses.delete(hash);
      return 'signedOut';
    },
    readIndex: async () => index,
    saveIndex: async session => { index = session; },
    clearIndex: async () => { index = null; },
    clearIndexIfMatches: async session => {
      if (index && index.environment === session.environment && index.scopeHash === session.scopeHash
        && index.signedInAt === session.signedInAt && index.lastRefreshAt === session.lastRefreshAt) {
        index = null;
      }
    },
  };
  return {
    storage,
    hash: (id: string) => hashes.get(id) ?? '',
    refresh,
    statuses,
    calls,
    setIndex: (value: PersistedSession | null) => { index = value; },
    getIndex: () => index,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function response(status: number, body: unknown) {
  return {
    status,
    headers: new Headers(),
    text: async () => JSON.stringify(body),
  } as Response;
}

function apiFetch(handler: (authorization: string | null) => Response | Promise<Response>) {
  return jest.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const auth = new Headers(init?.headers).get('Authorization');
    return handler(auth);
  }) as unknown as typeof fetch & jest.Mock;
}

function createService(options: {
  storage: ReturnType<typeof createFakeStorage>;
  fetchImpl: typeof fetch;
  oidc?: Partial<ReturnType<typeof createOidcClient>>;
  now: () => number;
  newSessionId?: () => Promise<string>;
}) {
  const oidc = {
    signIn: jest.fn(async () => ({ kind: 'success' as const, tokens: tokens() })),
    refresh: jest.fn(async () => tokens({ accessToken: 'access-2', refreshToken: 'refresh-2' })),
    revoke: jest.fn(async () => true),
    endSession: jest.fn(async () => true),
    ...options.oidc,
  };
  const service = createAuthService(config, {
    oidc: oidc as unknown as ReturnType<typeof createOidcClient>,
    storage: options.storage.storage,
    fetchImpl: options.fetchImpl,
    now: options.now,
    newSessionId: options.newSessionId ?? (async () => 'session-1'),
  });
  return { service, oidc };
}

const start = 1_700_000_000_000;

test('sign-in validates the account mapping before persisting the refresh credential', async () => {
  const storage = createFakeStorage();
  const fetchImpl = apiFetch(() => response(200, { accountId }));
  const { service, oidc } = createService({ storage, fetchImpl, now: () => start });
  const snapshot = await service.signIn();
  expect(snapshot).toEqual({ status: 'signed-in', accountId, sessionId: 'session-1' });
  expect(oidc.signIn).toHaveBeenCalledTimes(1);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  const headers = new Headers(fetchImpl.mock.calls[0]![1]?.headers);
  expect(headers.get('Authorization')).toBe('Bearer access-1');
  const hash = createHash('sha256').update(JSON.stringify(['development', accountId])).digest('hex');
  expect(storage.refresh.get(hash)).toBe('refresh-1');
  expect(storage.getIndex()).toEqual({ version: 1, environment: 'development', scopeHash: hash, signedInAt: start, lastRefreshAt: start });
  expect(JSON.stringify(storage.getIndex())).not.toContain(accountId);
});

test('cancelled or interrupted sign-in never stores credentials or accepts a late result', async () => {
  const storage = createFakeStorage();
  const fetchImpl = apiFetch(() => response(200, { accountId }));
  const pending = deferred<{ kind: 'success'; tokens: VerifiedTokens }>();
  const { service, oidc } = createService({
    storage,
    fetchImpl,
    now: () => start,
    oidc: { signIn: jest.fn(() => pending.promise) },
  });
  const signIn = service.signIn();
  expect(service.getSnapshot()).toEqual({ status: 'signing-in' });
  await service.cancelSignIn();
  expect(service.getSnapshot()).toEqual({ status: 'signed-out', reason: 'cancelled' });
  pending.resolve({ kind: 'success', tokens: tokens() });
  await signIn;
  expect(service.getSnapshot()).toEqual({ status: 'signed-out', reason: 'cancelled' });
  expect(storage.refresh.size).toBe(0);
  expect(storage.getIndex()).toBeNull();
  expect(fetchImpl).not.toHaveBeenCalled();
  expect(oidc.revoke).toHaveBeenCalledWith('refresh-1');
});

test('cancelled, rejected and unreachable provider outcomes stay safe and actionable', async () => {
  const storage = createFakeStorage();
  const fetchImpl = apiFetch(() => response(200, { accountId }));
  let outcome: () => Promise<{ kind: 'cancelled' } | { kind: 'success'; tokens: VerifiedTokens }> = async () => ({ kind: 'cancelled' });
  const { service, oidc } = createService({
    storage,
    fetchImpl,
    now: () => start,
    oidc: { signIn: jest.fn(() => outcome()) },
  });
  await service.signIn();
  expect(service.getSnapshot()).toEqual({ status: 'signed-out', reason: 'cancelled' });
  outcome = async () => { throw new OidcError('state_mismatch'); };
  await service.signIn();
  expect(service.getSnapshot()).toEqual({ status: 'signed-out', reason: 'sign-in-failed' });
  outcome = async () => { throw new OidcUnavailableError(); };
  await service.signIn();
  expect(service.getSnapshot()).toEqual({ status: 'unavailable' });
  outcome = async () => ({ kind: 'success', tokens: tokens() });
  await service.retry();
  expect(service.getSnapshot()).toMatchObject({ status: 'signed-in', accountId });
  expect(oidc.signIn).toHaveBeenCalledTimes(4);
});

test('a 403 or unavailable account read never persists the refresh credential', async () => {
  const storage = createFakeStorage();
  const fetchImpl = apiFetch(() => response(403, problem(403, 'ACCOUNT_ACCESS_DENIED')));
  const { service, oidc } = createService({ storage, fetchImpl, now: () => start });
  expect(await service.signIn()).toEqual({ status: 'denied', traceId: 'trace-1' });
  expect(storage.refresh.size).toBe(0);
  expect(storage.getIndex()).toBeNull();
  expect(oidc.revoke).toHaveBeenCalledWith('refresh-1');

  const offlineStorage = createFakeStorage();
  const offline = apiFetch(() => { throw new Error('offline'); });
  const second = createService({ storage: offlineStorage, fetchImpl: offline, now: () => start });
  expect(await second.service.signIn()).toEqual({ status: 'unavailable' });
  expect(offlineStorage.refresh.size).toBe(0);
  expect(second.oidc.revoke).toHaveBeenCalledWith('refresh-1');
});

test('restore rotates the refresh token and verifies the stored account scope', async () => {
  const storage = createFakeStorage();
  const hash = createHash('sha256').update(JSON.stringify(['development', accountId])).digest('hex');
  storage.setIndex({ version: 1, environment: 'development', scopeHash: hash, signedInAt: start - 1000, lastRefreshAt: start - 1000 });
  storage.refresh.set(hash, 'refresh-1');
  const fetchImpl = apiFetch(() => response(200, { accountId }));
  const { service, oidc } = createService({ storage, fetchImpl, now: () => start });
  const snapshot = await service.restore();
  expect(snapshot).toEqual({ status: 'signed-in', accountId, sessionId: 'session-1' });
  expect(oidc.refresh).toHaveBeenCalledWith('refresh-1', undefined);
  expect(storage.refresh.get(hash)).toBe('refresh-2');
  expect(storage.getIndex()).toEqual({ version: 1, environment: 'development', scopeHash: hash, signedInAt: start - 1000, lastRefreshAt: start });
  expect(new Headers(fetchImpl.mock.calls[0]![1]?.headers).get('Authorization')).toBe('Bearer access-2');
});

test.each([
  ['inactivity', { signedInAt: start - 40 * 86_400_000, lastRefreshAt: start - 31 * 86_400_000 }],
  ['absolute', { signedInAt: start - 91 * 86_400_000, lastRefreshAt: start - 86_400_000 }],
])('restore enforces the %s limit without refreshing or extending the window', async (_name, times) => {
  const storage = createFakeStorage();
  const hash = createHash('sha256').update(JSON.stringify(['development', accountId])).digest('hex');
  storage.setIndex({ version: 1, environment: 'development', scopeHash: hash, ...times });
  storage.refresh.set(hash, 'refresh-1');
  storage.statuses.set(hash, 'pending');
  const fetchImpl = apiFetch(() => response(200, { accountId }));
  const { service, oidc } = createService({ storage, fetchImpl, now: () => start });
  const snapshot = await service.restore();
  expect(snapshot).toEqual({ status: 'sign-in-required', reason: 'expired' });
  expect(oidc.refresh).not.toHaveBeenCalled();
  expect(oidc.revoke).toHaveBeenCalledWith('refresh-1');
  expect(storage.refresh.size).toBe(0);
  expect(storage.getIndex()).toBeNull();
  expect(storage.statuses.get(hash)).toBe('pending');
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('concurrent access-token expiry performs one coordinated refresh and rotation', async () => {
  const storage = createFakeStorage();
  let clock = start;
  const initialFetch = apiFetch(() => response(200, { accountId }));
  const refreshDeferred = deferred<VerifiedTokens>();
  const storageRef = storage;
  const { service, oidc } = createService({
    storage: storageRef,
    fetchImpl: initialFetch,
    now: () => clock,
    oidc: { refresh: jest.fn(() => refreshDeferred.promise) },
  });
  await service.signIn();
  clock += 16 * 60 * 1000;
  initialFetch.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const auth = new Headers(init?.headers).get('Authorization');
    return response(auth === 'Bearer access-2' ? 200 : 401, auth === 'Bearer access-2' ? { accountId } : problem(401, 'AUTHENTICATION_REQUIRED'));
  });
  const first = service.loadAccount();
  const second = service.loadAccount();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(oidc.refresh).toHaveBeenCalledTimes(1);
  expect(oidc.refresh).toHaveBeenCalledWith('refresh-1', 'subject-1');
  refreshDeferred.resolve(tokens({ accessToken: 'access-2', refreshToken: 'refresh-2' }));
  await expect(Promise.all([first, second])).resolves.toEqual([
    { kind: 'signed-in', accountId },
    { kind: 'signed-in', accountId },
  ]);
  expect(oidc.refresh).toHaveBeenCalledTimes(1);
  expect(storage.refresh.values().next().value).toBe('refresh-2');
  expect(storage.getIndex()?.signedInAt).toBe(start);
  expect(storage.getIndex()?.lastRefreshAt).toBe(clock);
});

test('replayed or rotating refresh failure clears credentials but preserves pending offline storage', async () => {
  const storage = createFakeStorage();
  let clock = start;
  const fetchImpl = apiFetch(() => response(200, { accountId }));
  const { service } = createService({
    storage,
    fetchImpl,
    now: () => clock,
    oidc: { refresh: jest.fn(async () => { throw new OidcRejectedError(); }) },
  });
  await service.signIn();
  const hash = createHash('sha256').update(JSON.stringify(['development', accountId])).digest('hex');
  storage.statuses.set(hash, 'pending');
  clock += 16 * 60 * 1000;
  expect(await service.loadAccount()).toEqual({ kind: 'sign-in-required' });
  expect(service.getSnapshot()).toEqual({ status: 'sign-in-required', reason: 'expired' });
  expect(storage.refresh.size).toBe(0);
  expect(storage.getIndex()).toBeNull();
  expect(storage.statuses.get(hash)).toBe('pending');
});

test('a 401 retries once after refresh while a network failure preserves the session', async () => {
  const storage = createFakeStorage();
  let clock = start;
  let statuses: number[] = [200, 401, 200];
  const fetchImpl = apiFetch(() => {
    const status = statuses.shift() ?? 200;
    return response(status, status === 200 ? { accountId } : problem(status, 'AUTHENTICATION_REQUIRED'));
  });
  const { service, oidc } = createService({ storage, fetchImpl, now: () => clock });
  await service.signIn();
  expect(await service.loadAccount()).toEqual({ kind: 'signed-in', accountId });
  expect(oidc.refresh).toHaveBeenCalledTimes(1);
  expect(fetchImpl).toHaveBeenCalledTimes(3);

  statuses = [503];
  const unavailable = createService({ storage: createFakeStorage(), fetchImpl: apiFetch(() => response(503, {})), now: () => clock });
  await unavailable.service.signIn().catch(() => undefined);
  // Sign-in failed unavailable without local session; instead check an established session on 503 below.
  const secondStorage = createFakeStorage();
  let secondStatus = 200;
  const secondFetch = apiFetch(() => response(secondStatus, secondStatus === 200 ? { accountId } : {}));
  const second = createService({ storage: secondStorage, fetchImpl: secondFetch, now: () => clock });
  await second.service.signIn();
  secondStatus = 503;
  expect(await second.service.loadAccount()).toEqual({ kind: 'unavailable' });
  expect(second.service.getSnapshot()).toMatchObject({ status: 'signed-in', accountId });
  expect(secondStorage.refresh.size).toBe(1);
  expect(secondStorage.getIndex()).not.toBeNull();
});

test('denial during account load clears credentials and preserves pending data; recovery remains available', async () => {
  const storage = createFakeStorage();
  let status = 200;
  const fetchImpl = apiFetch(() => response(status, status === 200 ? { accountId } : problem(403, 'ACCOUNT_ACCESS_DENIED')));
  const { service } = createService({ storage, fetchImpl, now: () => start });
  await service.signIn();
  const hash = createHash('sha256').update(JSON.stringify(['development', accountId])).digest('hex');
  storage.statuses.set(hash, 'locked');
  status = 403;
  expect(await service.loadAccount()).toEqual({ kind: 'denied', traceId: 'trace-1' });
  expect(service.getSnapshot()).toEqual({ status: 'denied', traceId: 'trace-1' });
  expect(storage.refresh.size).toBe(0);
  expect(storage.getIndex()).toBeNull();
  expect(storage.statuses.get(hash)).toBe('locked');
});

test('sign-out revokes and clears credentials, while pending work requires explicit discard', async () => {
  const storage = createFakeStorage();
  const fetchImpl = apiFetch(() => response(200, { accountId }));
  const { service, oidc } = createService({ storage, fetchImpl, now: () => start });
  await service.signIn();
  const hash = createHash('sha256').update(JSON.stringify(['development', accountId])).digest('hex');
  storage.statuses.set(hash, 'pending');
  expect(await service.signOut()).toEqual({ kind: 'confirmation-needed', reason: 'pending' });
  expect(oidc.revoke).not.toHaveBeenCalled();
  expect(storage.refresh.size).toBe(1);
  expect(service.getSnapshot().status).toBe('signed-in');
  expect(await service.confirmSignOut(true)).toEqual({ kind: 'signed-out', remoteRevocationFailed: false });
  expect(storage.calls.signOut).toContainEqual([hash, true]);
  expect(oidc.revoke).toHaveBeenCalledWith('refresh-1');
  expect(oidc.endSession).toHaveBeenCalledWith('id-1');
  expect(storage.refresh.size).toBe(0);
  expect(storage.getIndex()).toBeNull();
  expect(service.getSnapshot()).toEqual({ status: 'signed-out', reason: undefined });
});

test('failed remote revocation still signs out locally and reports the warning', async () => {
  const storage = createFakeStorage();
  const fetchImpl = apiFetch(() => response(200, { accountId }));
  const { service } = createService({
    storage,
    fetchImpl,
    now: () => start,
    oidc: { revoke: jest.fn(async () => false), endSession: jest.fn(async () => true) },
  });
  await service.signIn();
  const result = await service.signOut();
  expect(result).toEqual({ kind: 'signed-out', remoteRevocationFailed: true });
  expect(service.getSnapshot()).toEqual({ status: 'signed-out', reason: 'signout-revoke-failed' });
  expect(storage.refresh.size).toBe(0);
  expect(storage.getIndex()).toBeNull();
});

test('a late refresh cannot restore the session after sign-out', async () => {
  const storage = createFakeStorage();
  let clock = start;
  const fetchImpl = apiFetch(() => response(200, { accountId }));
  const pendingRefresh = deferred<VerifiedTokens>();
  const { service, oidc } = createService({
    storage,
    fetchImpl,
    now: () => clock,
    oidc: { refresh: jest.fn(() => pendingRefresh.promise) },
  });
  await service.signIn();
  clock += 16 * 60 * 1000;
  const loading = service.loadAccount();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(oidc.refresh).toHaveBeenCalledTimes(1);
  expect((await service.signOut()).kind).toBe('signed-out');
  pendingRefresh.resolve(tokens({ accessToken: 'late-access', refreshToken: 'late-refresh' }));
  await expect(loading).resolves.toEqual({ kind: 'sign-in-required' });
  expect(service.getSnapshot().status).toBe('signed-out');
  expect(storage.refresh.size).toBe(0);
  expect(storage.getIndex()).toBeNull();
  expect(oidc.revoke).toHaveBeenCalledWith('late-refresh');
});

test('restore keeps credentials on transport failure and retry can recover', async () => {
  const storage = createFakeStorage();
  const hash = createHash('sha256').update(JSON.stringify(['development', accountId])).digest('hex');
  storage.setIndex({ version: 1, environment: 'development', scopeHash: hash, signedInAt: start, lastRefreshAt: start });
  storage.refresh.set(hash, 'refresh-1');
  const refresh = jest.fn()
    .mockRejectedValueOnce(new OidcUnavailableError())
    .mockResolvedValueOnce(tokens({ accessToken: 'access-2', refreshToken: 'refresh-2' }));
  const { service } = createService({
    storage,
    fetchImpl: apiFetch(() => response(200, { accountId })),
    now: () => start,
    oidc: { refresh },
  });
  expect(await service.restore()).toEqual({ status: 'unavailable' });
  expect(storage.refresh.get(hash)).toBe('refresh-1');
  expect(storage.getIndex()).not.toBeNull();
  expect(await service.retry()).toEqual({ status: 'signed-in', accountId, sessionId: 'session-1' });
  expect(storage.refresh.get(hash)).toBe('refresh-2');
});

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

test('cancelling while session-ID allocation is pending never publishes or stores credentials', async () => {
  const storage = createFakeStorage();
  const pendingId = deferred<string>();
  const fetchImpl = apiFetch(() => response(200, { accountId }));
  const { service, oidc } = createService({
    storage,
    fetchImpl,
    now: () => start,
    newSessionId: () => pendingId.promise,
  });
  const signing = service.signIn();
  await flush();
  expect(service.getSnapshot()).toEqual({ status: 'loading-account' });
  expect(storage.refresh.size).toBe(0);
  expect(storage.getIndex()).toBeNull();
  await service.cancelSignIn();
  pendingId.resolve('late-session');
  await signing;
  expect(service.getSnapshot()).toEqual({ status: 'signed-out', reason: 'cancelled' });
  expect(storage.refresh.size).toBe(0);
  expect(storage.getIndex()).toBeNull();
  expect(oidc.revoke).toHaveBeenCalledWith('refresh-1');
});

test('cancelling during a credential write removes owned credentials and revokes the token', async () => {
  const storage = createFakeStorage();
  const saveStarted = deferred<void>();
  const releaseSave = deferred<void>();
  const originalSave = storage.storage.saveRefreshToken;
  storage.storage.saveRefreshToken = async (hash, token) => {
    await originalSave(hash, token);
    saveStarted.resolve();
    await releaseSave.promise;
  };
  const { service, oidc } = createService({
    storage,
    fetchImpl: apiFetch(() => response(200, { accountId })),
    now: () => start,
  });
  const signing = service.signIn();
  await saveStarted.promise;
  await service.cancelSignIn();
  releaseSave.resolve();
  await signing;
  expect(service.getSnapshot()).toEqual({ status: 'signed-out', reason: 'cancelled' });
  expect(storage.refresh.size).toBe(0);
  expect(storage.getIndex()).toBeNull();
  expect(oidc.revoke).toHaveBeenCalledWith('refresh-1');
});

test('cancelling restore while session-ID allocation is pending never publishes the restored session', async () => {
  const storage = createFakeStorage();
  const hash = createHash('sha256').update(JSON.stringify(['development', accountId])).digest('hex');
  storage.setIndex({ version: 1, environment: 'development', scopeHash: hash, signedInAt: start - 1000, lastRefreshAt: start - 1000 });
  storage.refresh.set(hash, 'refresh-1');
  const pendingId = deferred<string>();
  const { service, oidc } = createService({
    storage,
    fetchImpl: apiFetch(() => response(200, { accountId })),
    now: () => start,
    newSessionId: () => pendingId.promise,
  });
  const restoring = service.restore();
  await flush();
  expect(service.getSnapshot()).toEqual({ status: 'loading-account' });
  await service.cancelSignIn();
  pendingId.resolve('late-restore');
  await restoring;
  expect(service.getSnapshot()).toEqual({ status: 'signed-out', reason: 'cancelled' });
  expect(storage.refresh.size).toBe(0);
  expect(storage.getIndex()).toBeNull();
  expect(oidc.revoke).toHaveBeenCalledWith('refresh-2');
});

test('a late account 200 after completed sign-out cannot return the former account', async () => {
  const storage = createFakeStorage();
  const pending = deferred<Response>();
  let calls = 0;
  const fetchImpl = apiFetch(() => {
    calls += 1;
    return calls === 1 ? response(200, { accountId }) : pending.promise;
  });
  const { service } = createService({ storage, fetchImpl, now: () => start });
  await service.signIn();
  const loading = service.loadAccount();
  await flush();
  expect(calls).toBe(2);
  await expect(service.signOut()).resolves.toMatchObject({ kind: 'signed-out' });
  pending.resolve(response(200, { accountId }));
  await expect(loading).resolves.toEqual({ kind: 'sign-in-required' });
  expect(service.getSnapshot().status).toBe('signed-out');
  expect(storage.refresh.size).toBe(0);
  expect(storage.getIndex()).toBeNull();
});

test('a late 401 after sign-out cannot trigger refresh or replace the signed-out state', async () => {
  const storage = createFakeStorage();
  const pending = deferred<Response>();
  let calls = 0;
  const fetchImpl = apiFetch(() => {
    calls += 1;
    return calls === 1 ? response(200, { accountId }) : pending.promise;
  });
  const { service, oidc } = createService({ storage, fetchImpl, now: () => start });
  await service.signIn();
  const loading = service.loadAccount();
  await flush();
  await service.signOut();
  pending.resolve(response(401, problem(401, 'AUTHENTICATION_REQUIRED')));
  await expect(loading).resolves.toEqual({ kind: 'sign-in-required' });
  expect(oidc.refresh).not.toHaveBeenCalled();
  expect(service.getSnapshot()).toEqual({ status: 'signed-out' });
});

test('a late denial from a former session cannot clear or replace a newer session', async () => {
  const secondAccount = '01a27100-0000-7000-8000-000000000002';
  const storage = createFakeStorage();
  const pending = deferred<Response>();
  let calls = 0;
  const fetchImpl = apiFetch(() => {
    calls += 1;
    if (calls === 1) return response(200, { accountId });
    if (calls === 2) return pending.promise;
    return response(200, { accountId: secondAccount });
  });
  let sessions = 0;
  const { service } = createService({
    storage,
    fetchImpl,
    now: () => start,
    newSessionId: async () => `session-${++sessions}`,
  });
  await service.signIn();
  const oldLoad = service.loadAccount();
  await flush();
  await service.signOut();
  await service.signIn();
  pending.resolve(response(403, problem(403, 'ACCOUNT_ACCESS_DENIED')));
  await expect(oldLoad).resolves.toEqual({ kind: 'sign-in-required' });
  expect(service.getSnapshot()).toEqual({ status: 'signed-in', accountId: secondAccount, sessionId: 'session-2' });
  expect(storage.refresh.size).toBe(1);
  expect(storage.getIndex()).not.toBeNull();
});

test('concurrent reads rejected with staggered 401 responses share one rotation', async () => {
  const storage = createFakeStorage();
  const requests: ReturnType<typeof deferred<Response>>[] = [];
  let accountCalls = 0;
  const fetchImpl = apiFetch((authorization) => {
    if (authorization === 'Bearer access-1') {
      accountCalls += 1;
      if (accountCalls > 1) {
        const pending = deferred<Response>();
        requests.push(pending);
        return pending.promise;
      }
    }
    return response(200, { accountId });
  });
  const { service, oidc } = createService({
    storage,
    fetchImpl,
    now: () => start,
    oidc: { refresh: jest.fn(async () => tokens({ accessToken: 'access-2', refreshToken: 'refresh-2' })) },
  });
  await service.signIn();
  const first = service.loadAccount();
  const second = service.loadAccount();
  await flush();
  expect(requests).toHaveLength(2);

  requests[0]!.resolve(response(401, problem(401, 'AUTHENTICATION_REQUIRED')));
  await expect(first).resolves.toEqual({ kind: 'signed-in', accountId });
  expect(oidc.refresh).toHaveBeenCalledTimes(1);

  requests[1]!.resolve(response(401, problem(401, 'AUTHENTICATION_REQUIRED')));
  await expect(second).resolves.toEqual({ kind: 'signed-in', accountId });
  expect(oidc.refresh).toHaveBeenCalledTimes(1);
  expect(storage.refresh.values().next().value).toBe('refresh-2');
});

test('confirmed sign-out hides private access immediately and reports failed local cleanup', async () => {
  const storage = createFakeStorage();
  const remote = deferred<boolean>();
  const { service } = createService({
    storage,
    fetchImpl: apiFetch(() => response(200, { accountId })),
    now: () => start,
    oidc: { revoke: jest.fn(() => remote.promise) },
  });
  await service.signIn();
  storage.storage.signOut = jest.fn(async () => { throw new Error('cannot delete'); });
  const signingOut = service.signOut();
  await flush();
  expect(service.getSnapshot()).toEqual({ status: 'signing-out' });
  expect(service.getSnapshot().accountId).toBeUndefined();
  expect(service.getSnapshot().sessionId).toBeUndefined();
  remote.resolve(true);
  await expect(signingOut).resolves.toEqual({
    kind: 'signed-out',
    remoteRevocationFailed: false,
    localDataRemaining: 'unknown',
  });
  expect(service.getSnapshot()).toEqual({
    status: 'signed-out',
    reason: 'signout-cleanup-failed',
    localDataRemaining: 'unknown',
  });
  expect(storage.refresh.size).toBe(0);
  expect(storage.getIndex()).toBeNull();
});

test('confirmed sign-out reports remaining pending data while keeping the user signed out', async () => {
  const storage = createFakeStorage();
  const { service } = createService({
    storage,
    fetchImpl: apiFetch(() => response(200, { accountId })),
    now: () => start,
  });
  await service.signIn();
  storage.storage.signOut = jest.fn(async () => 'locked' as const);
  await expect(service.confirmSignOut(true)).resolves.toEqual({
    kind: 'signed-out',
    remoteRevocationFailed: false,
    localDataRemaining: 'locked',
  });
  expect(service.getSnapshot()).toEqual({
    status: 'signed-out',
    reason: 'signout-cleanup-failed',
    localDataRemaining: 'locked',
  });
  expect(storage.refresh.size).toBe(0);
  expect(storage.getIndex()).toBeNull();
});

test('sign-out during a rotated-token credential write cannot revive the refresh credential', async () => {
  const storage = createFakeStorage();
  let clock = start;
  let blockNext = false;
  const saveStarted = deferred<void>();
  const releaseSave = deferred<void>();
  const originalSave = storage.storage.saveRefreshToken;
  storage.storage.saveRefreshToken = async (hash, token) => {
    await originalSave(hash, token);
    if (blockNext) {
      saveStarted.resolve();
      await releaseSave.promise;
    }
  };
  const { service, oidc } = createService({
    storage,
    fetchImpl: apiFetch(() => response(200, { accountId })),
    now: () => clock,
  });
  await service.signIn();
  blockNext = true;
  clock += 16 * 60 * 1000;
  const loading = service.loadAccount();
  await saveStarted.promise;
  const signingOut = service.signOut();
  await flush();
  releaseSave.resolve();
  await signingOut;
  await expect(loading).resolves.toEqual({ kind: 'sign-in-required' });
  expect(service.getSnapshot().status).toBe('signed-out');
  expect(storage.refresh.size).toBe(0);
  expect(storage.getIndex()).toBeNull();
  expect(oidc.revoke).toHaveBeenCalledWith('refresh-2');
});

test.each(['revoke', 'endSession'] as const)(
  'relaunch during pending %s cannot restore a confirmed sign-out',
  async pendingCall => {
    const storage = createFakeStorage();
    const pending = deferred<boolean>();
    const fetchImpl = apiFetch(() => response(200, { accountId }));
    const { service } = createService({
      storage,
      fetchImpl,
      now: () => start,
      oidc: pendingCall === 'revoke'
        ? { revoke: jest.fn(() => pending.promise) }
        : { endSession: jest.fn(() => pending.promise) },
    });
    await service.signIn();
    const signingOut = service.signOut();
    await flush();
    expect(service.getSnapshot()).toEqual({ status: 'signing-out' });
    expect(storage.refresh.size).toBe(0);
    expect(storage.getIndex()).toBeNull();
    const relaunched = createService({ storage, fetchImpl, now: () => start });
    await expect(relaunched.service.restore()).resolves.toEqual({ status: 'signed-out' });
    pending.resolve(true);
    await expect(signingOut).resolves.toMatchObject({ kind: 'signed-out', remoteRevocationFailed: false });
  },
);

test('denied active session revokes the refresh token and ends the identity session on sign-out', async () => {
  const storage = createFakeStorage();
  let status = 200;
  const fetchImpl = apiFetch(() => response(status, status === 200 ? { accountId } : problem(403, 'ACCOUNT_ACCESS_DENIED')));
  const { service, oidc } = createService({ storage, fetchImpl, now: () => start });
  await service.signIn();
  status = 403;
  await expect(service.loadAccount()).resolves.toEqual({ kind: 'denied', traceId: 'trace-1' });
  await flush();
  expect(service.getSnapshot()).toEqual({ status: 'denied', traceId: 'trace-1' });
  expect(storage.refresh.size).toBe(0);
  expect(storage.getIndex()).toBeNull();
  expect(storage.statuses.size).toBe(0);
  expect(oidc.revoke).toHaveBeenCalledWith('refresh-1');
  await service.clearDenied();
  expect(service.getSnapshot()).toEqual({ status: 'signed-out' });
  expect(oidc.endSession).toHaveBeenCalledWith('id-1');
});

test('denied restore revokes the rotated refresh token and ends the identity session on sign-out', async () => {
  const storage = createFakeStorage();
  const hash = createHash('sha256').update(JSON.stringify(['development', accountId])).digest('hex');
  storage.setIndex({ version: 1, environment: 'development', scopeHash: hash, signedInAt: start, lastRefreshAt: start });
  storage.refresh.set(hash, 'refresh-1');
  const fetchImpl = apiFetch(() => response(403, problem(403, 'ACCOUNT_ACCESS_DENIED')));
  const { service, oidc } = createService({ storage, fetchImpl, now: () => start });
  await expect(service.restore()).resolves.toEqual({ status: 'denied', traceId: 'trace-1' });
  await flush();
  expect(storage.refresh.size).toBe(0);
  expect(storage.getIndex()).toBeNull();
  expect(oidc.revoke).toHaveBeenCalledWith('refresh-2');
  await service.clearDenied();
  expect(oidc.endSession).toHaveBeenCalledWith('id-1');
  expect(service.getSnapshot()).toEqual({ status: 'signed-out' });
});

test('initial denied sign-in ends the identity session on explicit sign-out', async () => {
  const storage = createFakeStorage();
  const fetchImpl = apiFetch(() => response(403, problem(403, 'ACCOUNT_ACCESS_DENIED')));
  const { service, oidc } = createService({ storage, fetchImpl, now: () => start });
  await expect(service.signIn()).resolves.toEqual({ status: 'denied', traceId: 'trace-1' });
  expect(oidc.revoke).toHaveBeenCalledWith('refresh-1');
  await service.clearDenied();
  expect(oidc.endSession).toHaveBeenCalledWith('id-1');
  expect(service.getSnapshot()).toEqual({ status: 'signed-out' });
});

test('failed remote sign-out from a denied session is reported after local access is removed', async () => {
  const storage = createFakeStorage();
  const fetchImpl = apiFetch(() => response(403, problem(403, 'ACCOUNT_ACCESS_DENIED')));
  const { service } = createService({
    storage,
    fetchImpl,
    now: () => start,
    oidc: { revoke: jest.fn(async () => true), endSession: jest.fn(async () => false) },
  });
  await service.signIn();
  await service.clearDenied();
  expect(service.getSnapshot()).toEqual({ status: 'signed-out', reason: 'signout-revoke-failed' });
});

test('sign-in and restore preserve safe support trace IDs for API failures', async () => {
  const denied = createService({
    storage: createFakeStorage(),
    fetchImpl: apiFetch(() => response(403, problem(403, 'ACCOUNT_ACCESS_DENIED'))),
    now: () => start,
  });
  await expect(denied.service.signIn()).resolves.toEqual({ status: 'denied', traceId: 'trace-1' });

  const unauthenticated = createService({
    storage: createFakeStorage(),
    fetchImpl: apiFetch(() => response(401, problem(401, 'AUTHENTICATION_REQUIRED'))),
    now: () => start,
  });
  await expect(unauthenticated.service.signIn()).resolves.toEqual({ status: 'sign-in-required', traceId: 'trace-1' });

  const unavailable = createService({
    storage: createFakeStorage(),
    fetchImpl: apiFetch(() => response(503, problem(503, 'SERVICE_UNAVAILABLE'))),
    now: () => start,
  });
  await expect(unavailable.service.signIn()).resolves.toEqual({ status: 'unavailable', traceId: 'trace-1' });

  const storage = createFakeStorage();
  const hash = createHash('sha256').update(JSON.stringify(['development', accountId])).digest('hex');
  storage.setIndex({ version: 1, environment: 'development', scopeHash: hash, signedInAt: start, lastRefreshAt: start });
  storage.refresh.set(hash, 'refresh-1');
  const restored = createService({
    storage,
    fetchImpl: apiFetch(() => response(401, problem(401, 'AUTHENTICATION_REQUIRED'))),
    now: () => start,
  });
  await expect(restored.service.restore()).resolves.toEqual({ status: 'sign-in-required', traceId: 'trace-1' });
});

test('access-token lifetime is capped at 15 minutes even when the provider issues a longer token', async () => {
  const storage = createFakeStorage();
  let clock = start;
  const { service, oidc } = createService({
    storage,
    fetchImpl: apiFetch(() => response(200, { accountId })),
    now: () => clock,
    oidc: { signIn: jest.fn(async () => ({ kind: 'success' as const, tokens: tokens({ expiresIn: 3600 }) })) },
  });
  await service.signIn();
  clock += 14 * 60 * 1000;
  expect(await service.loadAccount()).toEqual({ kind: 'signed-in', accountId });
  expect(oidc.refresh).not.toHaveBeenCalled();
  clock += 60 * 1000 + 1;
  expect(await service.loadAccount()).toEqual({ kind: 'signed-in', accountId });
  expect(oidc.refresh).toHaveBeenCalledTimes(1);
});

test('restore clears credentials when the validated API account does not match the stored scope', async () => {
  const storage = createFakeStorage();
  const hash = createHash('sha256').update(JSON.stringify(['development', accountId])).digest('hex');
  storage.setIndex({ version: 1, environment: 'development', scopeHash: hash, signedInAt: start, lastRefreshAt: start });
  storage.refresh.set(hash, 'refresh-1');
  const otherAccount = '01a27100-0000-7000-8000-000000000002';
  const { service, oidc } = createService({
    storage,
    fetchImpl: apiFetch(() => response(200, { accountId: otherAccount })),
    now: () => start,
  });
  await expect(service.restore()).resolves.toEqual({ status: 'sign-in-required' });
  expect(service.getSnapshot()).toEqual({ status: 'sign-in-required' });
  expect(oidc.revoke).toHaveBeenCalledWith('refresh-2');
  expect(storage.refresh.size).toBe(0);
  expect(storage.getIndex()).toBeNull();
});

test('sign-out without an active in-memory session revokes any persisted refresh credential and reports failure', async () => {
  const storage = createFakeStorage();
  const hash = createHash('sha256').update(JSON.stringify(['development', accountId])).digest('hex');
  storage.setIndex({ version: 1, environment: 'development', scopeHash: hash, signedInAt: start, lastRefreshAt: start });
  storage.refresh.set(hash, 'refresh-persisted');
  const { service, oidc } = createService({
    storage,
    fetchImpl: apiFetch(() => response(200, { accountId })),
    now: () => start,
    oidc: { revoke: jest.fn(async () => false) },
  });
  await expect(service.signOut()).resolves.toEqual({ kind: 'signed-out', remoteRevocationFailed: true });
  expect(oidc.revoke).toHaveBeenCalledWith('refresh-persisted');
  expect(storage.refresh.size).toBe(0);
  expect(storage.getIndex()).toBeNull();
  expect(service.getSnapshot()).toEqual({ status: 'signed-out', reason: 'signout-revoke-failed' });
});

test.each(['expiry', '401'] as const)(
  'denied session sign-out uses the refreshed ID token after %s refresh',
  async mode => {
    const storage = createFakeStorage();
    let clock = start;
    let accountCalls = 0;
    const fetchImpl = apiFetch((authorization) => {
      accountCalls += 1;
      if (accountCalls === 1) return response(200, { accountId });
      if (mode === '401' && authorization === 'Bearer access-1') {
        return response(401, problem(401, 'AUTHENTICATION_REQUIRED'));
      }
      return response(403, problem(403, 'ACCOUNT_ACCESS_DENIED'));
    });
    const { service, oidc } = createService({
      storage,
      fetchImpl,
      now: () => clock,
      oidc: {
        refresh: jest.fn(async () => tokens({
          accessToken: 'access-2',
          refreshToken: 'refresh-2',
          idToken: 'id-2',
        })),
      },
    });
    await service.signIn();
    if (mode === 'expiry') clock += 16 * 60 * 1000;
    await expect(service.loadAccount()).resolves.toEqual({ kind: 'denied', traceId: 'trace-1' });
    expect(oidc.refresh).toHaveBeenCalledTimes(1);
    await service.clearDenied();
    expect(oidc.endSession).toHaveBeenCalledWith('id-2');
    expect(service.getSnapshot()).toEqual({ status: 'signed-out' });
  },
);
