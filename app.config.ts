export type AppVariant = 'development' | 'test';

export type PublicAuthConfig = {
  environment: AppVariant;
  apiOrigin: string;
  issuer: string;
  clientId: string;
  redirectUri: string;
  postLogoutRedirectUri: string;
};

export const schemasForVariant = {
  development: {
    scheme: 'gymonefitness',
    callback: 'gymonefitness://oidc/callback',
    signedOut: 'gymonefitness://oidc/signed-out',
    bundleIdentifier: 'uk.co.gymonefitness.mobile',
  },
  test: {
    scheme: 'gymonefitness-test',
    callback: 'gymonefitness-test://oidc/callback',
    signedOut: 'gymonefitness-test://oidc/signed-out',
    bundleIdentifier: 'uk.co.gymonefitness.mobile.test',
  },
} as const;

type Env = Record<string, string | undefined>;

function validUrl(value: string) {
  try {
    const url = new URL(value);
    return url.username === '' && url.password === '' && url.search === '' && url.hash === '';
  } catch {
    return false;
  }
}

function validOrigin(value: string, variant: AppVariant) {
  if (!validUrl(value)) return false;
  const url = new URL(value);
  if (url.pathname !== '/') return false;
  if (url.protocol === 'https:') return true;
  if (variant === 'test' || url.protocol !== 'http:') return false;
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

function validIssuer(value: string, variant: AppVariant) {
  if (!validUrl(value)) return false;
  const url = new URL(value);
  if (url.protocol === 'https:') return true;
  if (variant === 'test' || url.protocol !== 'http:') return false;
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

export function resolveExpoConfig(env: Env = process.env) {
  const rawVariant = env.APP_VARIANT ?? 'development';
  if (rawVariant !== 'development' && rawVariant !== 'test') {
    throw new Error('APP_VARIANT must be development or test.');
  }
  const variant: AppVariant = rawVariant;
  const defaults = schemasForVariant[variant];
  const preview = variant === 'development' && env.EXPO_PUBLIC_AUTH_MODE === 'preview';

  const required = (name: string) => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`${name} is required for the ${variant} build.`);
    return value;
  };
  const fallback = (name: string, development: string) => {
    if (variant === 'development') return env[name]?.trim() || development;
    return required(name);
  };

  const auth = preview ? undefined : {
    environment: variant,
    apiOrigin: fallback('EXPO_PUBLIC_API_ORIGIN', 'http://localhost:5100'),
    issuer: fallback('EXPO_PUBLIC_OIDC_ISSUER', 'http://localhost:5101'),
    clientId: fallback('EXPO_PUBLIC_OIDC_CLIENT_ID', 'gym-mobile'),
    redirectUri: fallback('EXPO_PUBLIC_REDIRECT_URI', defaults.callback),
    postLogoutRedirectUri: fallback('EXPO_PUBLIC_POST_LOGOUT_REDIRECT_URI', defaults.signedOut),
  };
  const projectId = env.EAS_PROJECT_ID?.trim();
  const owner = env.EAS_OWNER?.trim();

  if (variant === 'test' && !projectId) throw new Error('EAS_PROJECT_ID is required for the test build.');
  if (projectId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(projectId)) {
    throw new Error('EAS_PROJECT_ID must be a project UUID.');
  }
  if (owner && !/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(owner)) throw new Error('EAS_OWNER is invalid.');

  if (auth) {
    if (!validOrigin(auth.apiOrigin, variant)) {
      throw new Error(`EXPO_PUBLIC_API_ORIGIN must be a valid ${variant === 'test' ? 'HTTPS' : 'loopback HTTP or HTTPS'} origin.`);
    }
    if (!validIssuer(auth.issuer, variant)) {
      throw new Error(`EXPO_PUBLIC_OIDC_ISSUER must be a valid ${variant === 'test' ? 'HTTPS' : 'loopback HTTP or HTTPS'} issuer URL.`);
    }
    if (auth.redirectUri !== defaults.callback || auth.postLogoutRedirectUri !== defaults.signedOut) {
      throw new Error(`Redirect URIs must be exactly ${defaults.callback} and ${defaults.signedOut}.`);
    }
  }

  return {
    name: 'Gym One Fitness',
    ...(owner ? { owner } : {}),
    slug: 'gym-one-fitness-mobile',
    version: '0.1.0',
    scheme: defaults.scheme,
    platforms: ['ios', 'android'],
    userInterfaceStyle: 'automatic',
    ios: { bundleIdentifier: defaults.bundleIdentifier },
    android: { package: defaults.bundleIdentifier },
    plugins: [
      'expo-router',
      ['expo-dev-client', { skipOnboarding: true, showMenuAtLaunch: false, toolsButton: false }],
      'expo-secure-store',
      ['expo-local-authentication', {
        faceIDPermission: 'Use Face ID to unlock your Gym One Fitness account.',
      }],
      ['expo-sqlite', { useSQLCipher: true }],
      'expo-notifications',
    ],
    experiments: { typedRoutes: true },
    extra: {
      appVariant: variant,
      authMode: auth ? 'live' : 'preview',
      auth: auth ?? null,
      ...(projectId ? { eas: { projectId } } : {}),
    },
  };
}

export default function config(): ReturnType<typeof resolveExpoConfig> {
  return resolveExpoConfig(process.env);
}
