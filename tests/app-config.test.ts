import { resolveExpoConfig, schemasForVariant } from '../app.config';
import { parsePublicConfig } from '@/config/publicConfig';

const testEnv = {
  APP_VARIANT: 'test',
  EXPO_PUBLIC_API_ORIGIN: 'https://gymone-api-test.up.railway.app',
  EXPO_PUBLIC_OIDC_ISSUER: 'https://gymone-auth-test.up.railway.app',
  EXPO_PUBLIC_OIDC_CLIENT_ID: 'gym-mobile-test',
  EXPO_PUBLIC_REDIRECT_URI: 'gymonefitness-test://oidc/callback',
  EXPO_PUBLIC_POST_LOGOUT_REDIRECT_URI: 'gymonefitness-test://oidc/signed-out',
};

test('development defaults configure the local loopback OIDC flow and distinct callbacks', () => {
  const config = resolveExpoConfig({});
  expect(config.scheme).toBe('gymonefitness');
  expect(config.ios?.bundleIdentifier).toBe('uk.co.gymonefitness.mobile');
  expect(config.android?.package).toBe('uk.co.gymonefitness.mobile');
  expect(config.extra).toMatchObject({
    appVariant: 'development',
    authMode: 'live',
    auth: {
      environment: 'development',
      apiOrigin: 'http://localhost:5100',
      issuer: 'http://localhost:5101',
      clientId: 'gym-mobile',
      redirectUri: 'gymonefitness://oidc/callback',
      postLogoutRedirectUri: 'gymonefitness://oidc/signed-out',
    },
  });
});

test('test builds use distinct application identifiers and exact Test callbacks', () => {
  const config = resolveExpoConfig(testEnv);
  expect(config.scheme).toBe('gymonefitness-test');
  expect(config.ios?.bundleIdentifier).toBe('uk.co.gymonefitness.mobile.test');
  expect(config.android?.package).toBe('uk.co.gymonefitness.mobile.test');
  expect(config.extra).toMatchObject({
    appVariant: 'test',
    authMode: 'live',
    auth: { environment: 'test', clientId: 'gym-mobile-test' },
  });
  expect(schemasForVariant.development.bundleIdentifier).not.toBe(schemasForVariant.test.bundleIdentifier);
});

test('test builds fail closed when public Test settings are missing or insecure', () => {
  const { EXPO_PUBLIC_API_ORIGIN: _ignored, ...missing } = testEnv;
  expect(() => resolveExpoConfig(missing)).toThrow(/EXPO_PUBLIC_API_ORIGIN/);
  expect(() => resolveExpoConfig({ ...testEnv, EXPO_PUBLIC_API_ORIGIN: 'http://gymone-api-test.up.railway.app' })).toThrow(/API_ORIGIN/);
  expect(() => resolveExpoConfig({ ...testEnv, EXPO_PUBLIC_OIDC_ISSUER: 'http://localhost:5101' })).toThrow(/OIDC_ISSUER/);
  expect(() => resolveExpoConfig({ ...testEnv, EXPO_PUBLIC_REDIRECT_URI: 'gymonefitness://oidc/callback' })).toThrow(/Redirect URIs/);
  expect(() => resolveExpoConfig({ ...testEnv, EXPO_PUBLIC_POST_LOGOUT_REDIRECT_URI: 'gymonefitness-test://oidc/out' })).toThrow(/Redirect URIs/);
});

test('development preview mode explicitly leaves live auth unconfigured', () => {
  const config = resolveExpoConfig({ EXPO_PUBLIC_AUTH_MODE: 'preview' });
  expect(config.extra).toMatchObject({ authMode: 'preview', auth: null });
  expect(parsePublicConfig(config.extra)).toBeNull();
});

test('runtime config accepts only a complete matching variant', () => {
  const config = resolveExpoConfig(testEnv);
  expect(parsePublicConfig(config.extra)).toEqual({
    environment: 'test',
    apiOrigin: testEnv.EXPO_PUBLIC_API_ORIGIN,
    issuer: testEnv.EXPO_PUBLIC_OIDC_ISSUER,
    clientId: testEnv.EXPO_PUBLIC_OIDC_CLIENT_ID,
    redirectUri: testEnv.EXPO_PUBLIC_REDIRECT_URI,
    postLogoutRedirectUri: testEnv.EXPO_PUBLIC_POST_LOGOUT_REDIRECT_URI,
  });
  const auth = (config.extra as { auth: Record<string, unknown> }).auth;
  expect(parsePublicConfig({ authMode: 'live', auth: { ...auth, redirectUri: 'gymonefitness://oidc/callback' } })).toBeNull();
  expect(parsePublicConfig({ authMode: 'live', auth: { ...auth, apiOrigin: 'http://localhost:5100' } })).toBeNull();
  expect(parsePublicConfig({ authMode: 'live', auth: { ...auth, issuer: 'https://evil.example/auth?x=1' } })).toBeNull();
  expect(parsePublicConfig({ authMode: 'live', auth: { ...auth, environment: 'production' } })).toBeNull();
  expect(parsePublicConfig({ authMode: 'preview', auth: null })).toBeNull();
});
