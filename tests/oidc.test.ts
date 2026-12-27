import type { DiscoveryDocument } from 'expo-auth-session';

import {
  createOidcClient,
  OidcError,
  OidcRejectedError,
  parseAuthorizationCallback,
  validateDiscovery,
  validateIdTokenClaims,
  validateTokenResponse,
  type OidcTransport,
  type RawTokens,
} from '@/auth/oidc';
import { parsePublicConfig } from '@/config/publicConfig';
import { resolveExpoConfig } from '../app.config';

const devConfig = parsePublicConfig(resolveExpoConfig({}).extra)!;
const testConfig = parsePublicConfig(resolveExpoConfig({
  APP_VARIANT: 'test',
  EXPO_PUBLIC_API_ORIGIN: 'https://gymone-api-test.up.railway.app',
  EXPO_PUBLIC_OIDC_ISSUER: 'https://gymone-auth-test.up.railway.app',
  EXPO_PUBLIC_OIDC_CLIENT_ID: 'gym-mobile-test',
  EXPO_PUBLIC_REDIRECT_URI: 'gymonefitness-test://oidc/callback',
  EXPO_PUBLIC_POST_LOGOUT_REDIRECT_URI: 'gymonefitness-test://oidc/signed-out',
}).extra)!;

function token(payload: Record<string, unknown>, header: Record<string, unknown> = { alg: 'RS256', typ: 'JWT' }) {
  return [
    Buffer.from(JSON.stringify(header)).toString('base64url'),
    Buffer.from(JSON.stringify(payload)).toString('base64url'),
    'signature',
  ].join('.');
}

function validPayload(config = devConfig, nonce = 'nonce-1') {
  return {
    iss: config.issuer,
    aud: config.clientId,
    sub: 'subject-1',
    nonce,
    iat: 1000,
    exp: 2000,
  };
}

function rawTokens(overrides: Partial<RawTokens> = {}, config = devConfig, nonce = 'nonce-1'): RawTokens {
  return {
    accessToken: 'access-1',
    refreshToken: 'refresh-1',
    idToken: token(validPayload(config, nonce)),
    tokenType: 'Bearer',
    expiresIn: 900,
    ...overrides,
  };
}

function discovery(config = devConfig): DiscoveryDocument {
  const origin = new URL(config.issuer).origin;
  return {
    issuer: config.issuer,
    authorizationEndpoint: `${origin}/connect/authorize`,
    tokenEndpoint: `${origin}/connect/token`,
    revocationEndpoint: `${origin}/connect/revocation`,
    endSessionEndpoint: `${origin}/connect/endsession`,
  } as DiscoveryDocument;
}

function transport(overrides: Partial<OidcTransport> = {}): OidcTransport {
  return {
    discovery: async config => discovery(config),
    authorize: async ({ config, state }) => ({
      kind: 'success',
      url: `${config.redirectUri}?code=auth-code&state=${state}`,
      codeVerifier: 'verifier-1',
    }),
    exchange: async () => rawTokens(),
    refresh: async () => rawTokens({ accessToken: 'access-2', refreshToken: 'refresh-2' }),
    revoke: async () => true,
    endSession: async () => true,
    ...overrides,
  };
}

test('exact callback accepts only the registered URI and rejects injected tokens or duplicate parameters', () => {
  const base = { redirectUri: testConfig.redirectUri, state: 'state-1' };
  expect(parseAuthorizationCallback('gymonefitness-test://oidc/callback?code=abc&state=state-1', base))
    .toEqual({ ok: true, code: 'abc' });
  for (const [url, expected] of [
    ['gymonefitness://oidc/callback?code=abc&state=state-1', 'invalid_callback'],
    ['gymonefitness-test://oidc/callback/extra?code=abc&state=state-1', 'invalid_callback'],
    ['gymonefitness-test://oidc/signed-out?code=abc&state=state-1', 'invalid_callback'],
    ['gymonefitness-test://oidc/callback?code=abc&state=state-1#fragment', 'invalid_callback'],
    ['gymonefitness-test://oidc/callback?code=abc&state=state-1&access_token=x', 'tokens_in_callback'],
    ['gymonefitness-test://oidc/callback?code=abc&state=state-1&id_token=x', 'tokens_in_callback'],
    ['gymonefitness-test://oidc/callback?code=abc&state=wrong', 'state_mismatch'],
    ['gymonefitness-test://oidc/callback?code=abc&code=def&state=state-1', 'duplicate_parameter'],
    ['gymonefitness-test://oidc/callback?state=state-1', 'missing_code'],
    ['gymonefitness-test://oidc/callback?error=access_denied&state=state-1', 'access_denied'],
    ['gymonefitness-test://oidc/callback?state=state-1&code=%E0%A4%A', 'invalid_callback'],
  ] as const) {
    expect(parseAuthorizationCallback(url, base)).toEqual({ ok: false, reason: expected });
  }
});

test('ID token claims validate issuer, audience, nonce, expiry, subject and token type', () => {
  expect(validateIdTokenClaims(token(validPayload()), devConfig, 1_500_000, { nonce: 'nonce-1' }))
    .toEqual({ subject: 'subject-1', issuer: devConfig.issuer });
  expect(() => validateIdTokenClaims(token(validPayload(devConfig, 'nonce-1')), devConfig, 1_500_000, { nonce: 'wrong' }))
    .toThrow(OidcError);
  expect(() => validateIdTokenClaims(token({ ...validPayload(), iss: 'http://evil.example' }), devConfig, 1_500_000, { nonce: 'nonce-1' }))
    .toThrow(expect.objectContaining({ reason: 'issuer_mismatch' }));
  for (const payload of [
    { ...validPayload(), aud: 'other-client' },
    { ...validPayload(), exp: 1_400 },
    { ...validPayload(), iat: 9_999_999 },
    { ...validPayload(), sub: '' },
    { ...validPayload(), azp: 'other-client' },
  ]) {
    expect(() => validateIdTokenClaims(token(payload), devConfig, 1_500_000, { nonce: 'nonce-1' })).toThrow(OidcError);
  }
  expect(() => validateIdTokenClaims(token(validPayload(), { alg: 'none' }), devConfig, 1_500_000, { nonce: 'nonce-1' })).toThrow(OidcError);
  expect(validateTokenResponse(rawTokens(), devConfig, 1_500_000, { nonce: 'nonce-1' })).toMatchObject({
    subject: 'subject-1',
    issuer: devConfig.issuer,
    accessToken: 'access-1',
    refreshToken: 'refresh-1',
  });
  for (const overrides of [
    { tokenType: 'mac' },
    { accessToken: '' },
    { refreshToken: undefined },
    { idToken: undefined },
    { expiresIn: 0 },
    { expiresIn: Number.NaN },
  ] as Partial<RawTokens>[]) {
    expect(() => validateTokenResponse(rawTokens(overrides), devConfig, 1_500_000, { nonce: 'nonce-1' })).toThrow(OidcError);
  }
});

test('discovery must match the configured issuer exactly and use secure endpoints', () => {
  expect(validateDiscovery(discovery(testConfig), testConfig).issuer).toBe(testConfig.issuer);
  expect(() => validateDiscovery({ ...discovery(testConfig), issuer: 'https://other.example' } as DiscoveryDocument, testConfig))
    .toThrow(expect.objectContaining({ reason: 'issuer_mismatch' }));
  expect(() => validateDiscovery({
    ...discovery(testConfig),
    tokenEndpoint: 'https://other.example/token',
  } as DiscoveryDocument, testConfig)).toThrow(expect.objectContaining({ reason: 'issuer_mismatch' }));
  expect(() => validateDiscovery({
    ...discovery(testConfig),
    tokenEndpoint: 'http://gymone-auth-test.up.railway.app/token',
  } as DiscoveryDocument, testConfig)).toThrow(OidcError);
  expect(() => validateDiscovery({
    ...discovery(devConfig),
    tokenEndpoint: 'http://evil.example/token',
  } as DiscoveryDocument, devConfig)).toThrow(OidcError);
});

test('sign-in uses state, nonce and PKCE then validates the returned tokens', async () => {
  let capturedState = '';
  let capturedNonce = '';
  const fake = transport({
    authorize: async ({ config, state, nonce }) => {
      capturedState = state;
      capturedNonce = nonce;
      return { kind: 'success', url: `${config.redirectUri}?code=code-1&state=${state}`, codeVerifier: 'verifier-1' };
    },
    exchange: async ({ config, code, codeVerifier }) => {
      expect(code).toBe('code-1');
      expect(codeVerifier).toBe('verifier-1');
      return rawTokens({}, config, capturedNonce);
    },
  });
  let counter = 0;
  const client = createOidcClient(devConfig, {
    transport: fake,
    now: () => 1_500_000,
    randomToken: async () => `random-${++counter}`,
  });
  const result = await client.signIn();
  expect(capturedState).toBe('random-1');
  expect(capturedNonce).toBe('random-2');
  expect(result).toMatchObject({ kind: 'success', tokens: { subject: 'subject-1' } });

  const cancelled = createOidcClient(devConfig, {
    transport: transport({ authorize: async () => ({ kind: 'cancelled' }) }),
  });
  await expect(cancelled.signIn()).resolves.toEqual({ kind: 'cancelled' });

  const mismatched = createOidcClient(devConfig, {
    transport: transport({ authorize: async ({ config }) => ({ kind: 'success', url: `${config.redirectUri}?code=c&state=wrong`, codeVerifier: 'v' }) }),
  });
  await expect(mismatched.signIn()).rejects.toMatchObject({ reason: 'state_mismatch' });

  const wrongIssuer = createOidcClient(devConfig, {
    transport: transport({ discovery: async () => ({ ...discovery(), issuer: 'http://other.example' } as DiscoveryDocument) }),
  });
  await expect(wrongIssuer.signIn()).rejects.toMatchObject({ reason: 'issuer_mismatch' });

  const offline = createOidcClient(devConfig, {
    transport: transport({ discovery: async () => { throw new Error('network'); } }),
  });
  await expect(offline.signIn()).rejects.toMatchObject({ reason: 'unavailable' });
});

test('refresh validates rotation and rejects replayed or invalid responses', async () => {
  const client = createOidcClient(devConfig, { transport: transport(), now: () => 1_500_000 });
  const refreshed = await client.refresh('refresh-1', 'subject-1');
  expect(refreshed).toMatchObject({ accessToken: 'access-2', refreshToken: 'refresh-2', subject: 'subject-1' });
  const replay = createOidcClient(devConfig, {
    transport: transport({ refresh: async () => { throw Object.assign(new Error('invalid_grant'), { error: 'invalid_grant' }); } }),
  });
  await expect(replay.refresh('old')).rejects.toBeInstanceOf(OidcRejectedError);
  const wrongSubject = createOidcClient(devConfig, { transport: transport(), now: () => 1_500_000 });
  await expect(wrongSubject.refresh('refresh-1', 'another-subject')).rejects.toBeInstanceOf(OidcError);
  const network = createOidcClient(devConfig, {
    transport: transport({
      refresh: async () => { throw new Error('offline'); },
      revoke: async () => { throw new Error('offline'); },
      endSession: async () => { throw new Error('offline'); },
    }),
  });
  await expect(network.refresh('refresh-1')).rejects.toMatchObject({ reason: 'unavailable' });
  await expect(network.revoke('refresh-1')).resolves.toBe(false);
  await expect(network.endSession('id')).resolves.toBe(false);
});
