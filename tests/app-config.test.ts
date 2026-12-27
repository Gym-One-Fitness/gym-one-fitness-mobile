import { resolveExpoConfig, schemasForVariant } from '../app.config';

const testEnv = {
  APP_VARIANT: 'test',
  EAS_PROJECT_ID: '12345678-1234-4123-8123-123456789abc',
  EAS_OWNER: 'gym-one-test',
  EXPO_PUBLIC_API_ORIGIN: 'https://gymone-api-test.up.railway.app',
  EXPO_PUBLIC_OIDC_ISSUER: 'https://gymone-auth-test.up.railway.app',
  EXPO_PUBLIC_OIDC_CLIENT_ID: 'gym-mobile-test',
  EXPO_PUBLIC_REDIRECT_URI: 'gymonefitness-test://oidc/callback',
  EXPO_PUBLIC_POST_LOGOUT_REDIRECT_URI: 'gymonefitness-test://oidc/signed-out',
};

test('development defaults keep the existing application identifiers and loopback settings', () => {
  const config = resolveExpoConfig({});
  expect(config.name).toBe('Gym One Fitness');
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
  expect(schemasForVariant.development.bundleIdentifier).not.toBe(schemasForVariant.test.bundleIdentifier);
  expect(schemasForVariant.development.scheme).not.toBe(schemasForVariant.test.scheme);
});

test('test builds use distinct identifiers, exact Test callbacks and only public configuration', () => {
  const config = resolveExpoConfig(testEnv);
  expect(config.name).toBe('Gym One Fitness');
  expect(config.owner).toBe('gym-one-test');
  expect(config.scheme).toBe('gymonefitness-test');
  expect(config.ios?.bundleIdentifier).toBe('uk.co.gymonefitness.mobile.test');
  expect(config.android?.package).toBe('uk.co.gymonefitness.mobile.test');
  expect(config.extra).toEqual({
    appVariant: 'test',
    authMode: 'live',
    auth: {
      environment: 'test',
      apiOrigin: testEnv.EXPO_PUBLIC_API_ORIGIN,
      issuer: testEnv.EXPO_PUBLIC_OIDC_ISSUER,
      clientId: testEnv.EXPO_PUBLIC_OIDC_CLIENT_ID,
      redirectUri: testEnv.EXPO_PUBLIC_REDIRECT_URI,
      postLogoutRedirectUri: testEnv.EXPO_PUBLIC_POST_LOGOUT_REDIRECT_URI,
    },
    eas: { projectId: testEnv.EAS_PROJECT_ID },
  });
  expect(Object.keys((config.extra as { auth: object }).auth).sort()).toEqual([
    'apiOrigin', 'clientId', 'environment', 'issuer', 'postLogoutRedirectUri', 'redirectUri',
  ]);
  expect(JSON.stringify(config.extra)).not.toMatch(/secret|password|token|private/i);
});

test('test builds fail closed when public configuration is missing, insecure or mismatched', () => {
  const { EXPO_PUBLIC_API_ORIGIN: _ignored, ...missing } = testEnv;
  expect(() => resolveExpoConfig(missing)).toThrow(/EXPO_PUBLIC_API_ORIGIN/);
  expect(() => resolveExpoConfig({ ...testEnv, EXPO_PUBLIC_API_ORIGIN: 'http://gymone-api-test.up.railway.app' })).toThrow(/API_ORIGIN/);
  expect(() => resolveExpoConfig({ ...testEnv, EXPO_PUBLIC_OIDC_ISSUER: 'http://localhost:5101' })).toThrow(/OIDC_ISSUER/);
  expect(() => resolveExpoConfig({ ...testEnv, EXPO_PUBLIC_API_ORIGIN: 'https://gymone-api-test.up.railway.app/path' })).toThrow(/API_ORIGIN/);
  expect(() => resolveExpoConfig({ ...testEnv, EXPO_PUBLIC_REDIRECT_URI: 'gymonefitness://oidc/callback' })).toThrow(/Redirect URIs/);
  expect(() => resolveExpoConfig({ ...testEnv, EXPO_PUBLIC_POST_LOGOUT_REDIRECT_URI: 'gymonefitness-test://oidc/out' })).toThrow(/Redirect URIs/);
  expect(() => resolveExpoConfig({ ...testEnv, EAS_PROJECT_ID: undefined })).toThrow(/EAS_PROJECT_ID/);
  expect(() => resolveExpoConfig({ ...testEnv, EAS_PROJECT_ID: 'not-a-uuid' })).toThrow(/project UUID/);
  expect(() => resolveExpoConfig({ ...testEnv, EAS_OWNER: '../unsafe' })).toThrow(/EAS_OWNER/);
  expect(() => resolveExpoConfig({ APP_VARIANT: 'production' })).toThrow(/APP_VARIANT/);
  expect(() => resolveExpoConfig({ APP_VARIANT: 'preview' })).toThrow(/APP_VARIANT/);
});

test('development preview explicitly leaves live authentication unconfigured', () => {
  const config = resolveExpoConfig({ EXPO_PUBLIC_AUTH_MODE: 'preview' });
  expect(config.extra).toEqual({ appVariant: 'development', authMode: 'preview', auth: null });
});
