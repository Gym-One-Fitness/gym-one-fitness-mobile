import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { interpretAccountResponse, accountQueryKey, readCurrentAccount } from '@/api/accountClient';
import { scopedAccountQueryKey, setAccountQueryScope } from '@/api/accountQueryScope';
import { getGetCurrentAccountQueryKey } from '@/api/generated/gymOne';
import { apiFetch } from '@/api/http';
import { resolveExpoConfig } from '../app.config';

const config = {
  environment: 'development' as const,
  apiOrigin: 'http://localhost:5100',
  issuer: 'http://localhost:5101',
  clientId: 'gym-mobile',
  redirectUri: 'gymonefitness://oidc/callback',
  postLogoutRedirectUri: 'gymonefitness://oidc/signed-out',
};

function response(status: number, body: unknown) {
  return {
    status,
    headers: new Headers(),
    text: async () => typeof body === 'string' ? body : JSON.stringify(body),
  } as Response;
}

const accountId = '01a27100-0000-7000-8000-000000000001';
const problem = (status: number, code: string) => ({
  type: `https://api.gymonefitness.co.uk/errors/${code.toLowerCase()}`,
  title: code,
  status,
  code,
  detail: 'Safe message.',
  traceId: 'safeTrace-1',
});

test('pinned contract snapshot and generated output are committed and reproducible', () => {
  expect(readFileSync('openapi.rev', 'utf8').trim()).toBe('3df17fe32503405dbd25476b939d71742e11cf6c');
  const snapshot = readFileSync('openapi.json');
  expect(createHash('sha256').update(snapshot).digest('hex'))
    .toBe('f48d2cba2829ddf866529488c3e6d5830292976b92c44968bf37491103d0b56d');
  const generated = readFileSync('src/api/generated/gymOne.ts', 'utf8');
  expect(generated).toContain("import { apiFetch } from '../http';");
  expect(generated).toContain("import { scopedAccountQueryKey } from '../accountQueryScope';");
  expect(generated).not.toContain('`/api/v1/account`\n    ] as const');
  expect(generated).not.toContain('localhost');
  expect(resolveExpoConfig({}).extra).toBeDefined();
});

test('generated request supplies origin and bearer token only at request time', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return response(200, { accountId });
  }) as unknown as typeof fetch;
  const result = await readCurrentAccount({ config, accessToken: 'access-token-123', fetchImpl });
  expect(result).toEqual({ kind: 'signed-in', accountId });
  expect(calls).toHaveLength(1);
  expect(calls[0]!.url).toBe('http://localhost:5100/api/v1/account');
  expect(calls[0]!.url).not.toContain('access-token-123');
  expect(calls[0]!.init.method).toBe('GET');
  expect(calls[0]!.init.cache).toBe('no-store');
  const headers = new Headers(calls[0]!.init.headers);
  expect(headers.get('Authorization')).toBe('Bearer access-token-123');
  expect(headers.get('Accept')).toBe('application/json');
});

test('account response interpretation is strict and maps status before rendering', () => {
  expect(interpretAccountResponse({ status: 200, data: { accountId } })).toEqual({ kind: 'signed-in', accountId });
  expect(interpretAccountResponse({ status: 200, data: { accountId, role: 'admin' } })).toEqual({ kind: 'unavailable' });
  expect(interpretAccountResponse({ status: 200, data: { accountId: 'not-a-uuid' } })).toEqual({ kind: 'unavailable' });
  expect(interpretAccountResponse({ status: 401, data: problem(401, 'AUTHENTICATION_REQUIRED') }))
    .toEqual({ kind: 'sign-in-required', traceId: 'safeTrace-1' });
  expect(interpretAccountResponse({ status: 403, data: problem(403, 'ACCOUNT_ACCESS_DENIED') }))
    .toEqual({ kind: 'denied', traceId: 'safeTrace-1' });
  expect(interpretAccountResponse({ status: 401, data: problem(401, 'OTHER_CODE') }))
    .toEqual({ kind: 'unavailable', traceId: 'safeTrace-1' });
  expect(interpretAccountResponse({ status: 500, data: {} })).toEqual({ kind: 'unavailable' });
  expect(interpretAccountResponse({ status: 500, data: problem(500, 'INTERNAL_ERROR') }))
    .toEqual({ kind: 'unavailable', traceId: 'safeTrace-1' });
  expect(interpretAccountResponse({ status: 403, data: problem(403, 'ACCOUNT_ACCESS_DENIED') })).toEqual({ kind: 'denied', traceId: 'safeTrace-1' });
  expect(interpretAccountResponse({ status: 403, data: { ...problem(403, 'ACCOUNT_ACCESS_DENIED'), traceId: 'bad trace/id' } }))
    .toEqual({ kind: 'denied' });
});

test('transport failures and malformed bodies become unavailable without throwing', async () => {
  const failing = jest.fn(async () => { throw new Error('network down'); }) as unknown as typeof fetch;
  await expect(readCurrentAccount({ config, accessToken: 'token', fetchImpl: failing })).resolves.toEqual({ kind: 'unavailable' });
  const malformed = jest.fn(async () => response(200, '{not json')) as unknown as typeof fetch;
  await expect(readCurrentAccount({ config, accessToken: 'token', fetchImpl: malformed })).resolves.toEqual({ kind: 'unavailable' });
  const aborted = new AbortController();
  aborted.abort();
  const never = jest.fn() as unknown as typeof fetch;
  await expect(readCurrentAccount({ config, accessToken: 'token', fetchImpl: never, signal: aborted.signal }))
    .resolves.toEqual({ kind: 'unavailable' });
  expect(never).not.toHaveBeenCalled();
});

test('the client rejects unsupported operations and missing request context', async () => {
  await expect(apiFetch('/api/v1/other', { requestContext: { origin: config.apiOrigin, accessToken: 'token' } }))
    .rejects.toThrow('Unsupported API operation');
  await expect(apiFetch('/api/v1/account')).rejects.toThrow('Missing API request context');
  await expect(apiFetch('/api/v1/account', { requestContext: { origin: config.apiOrigin, accessToken: '' } }))
    .rejects.toThrow('Missing API credentials');
});

test('account query keys isolate environment and validated session identity', () => {
  expect(accountQueryKey('development', 'session-a')).toEqual(['account', 'development', 'session-a']);
  expect(accountQueryKey('development', 'session-a')).not.toEqual(accountQueryKey('test', 'session-a'));
  expect(accountQueryKey('development', 'session-a')).not.toEqual(accountQueryKey('development', 'session-b'));
});

test('generated account query key uses the active validated scope and refuses unscoped or mismatched keys', () => {
  try {
    setAccountQueryScope(null);
    expect(() => getGetCurrentAccountQueryKey()).toThrow('Account query requires an active environment and session scope.');
    expect(() => scopedAccountQueryKey({}, { queryOptions: { queryKey: ['account', 'development', 'session-a'] } }))
      .toThrow('Account query requires an active environment and session scope.');
    setAccountQueryScope({ environment: 'development', sessionId: 'session-a' });
    expect(getGetCurrentAccountQueryKey()).toEqual(['account', 'development', 'session-a']);
    expect(scopedAccountQueryKey({}, { queryOptions: { queryKey: ['account', 'development', 'session-a'] } }))
      .toEqual(['account', 'development', 'session-a']);
    expect(() => scopedAccountQueryKey({}, { queryOptions: { queryKey: ['account'] } }))
      .toThrow('Account query key must match the active environment and session scope.');
    expect(() => scopedAccountQueryKey({}, { queryOptions: { queryKey: ['account', 'development', 'session-b'] } }))
      .toThrow('Account query key must match the active environment and session scope.');
    setAccountQueryScope({ environment: 'test', sessionId: 'session-b' });
    expect(getGetCurrentAccountQueryKey()).toEqual(['account', 'test', 'session-b']);
  } finally {
    setAccountQueryScope(null);
  }
});
