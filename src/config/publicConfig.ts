import Constants from 'expo-constants';

import { schemasForVariant, type AppVariant, type PublicAuthConfig } from '../../app.config';

export type { PublicAuthConfig } from '../../app.config';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parsePublicConfig(extra: unknown): PublicAuthConfig | null {
  if (!isRecord(extra) || extra.authMode !== 'live' || !isRecord(extra.auth)) return null;
  const auth = extra.auth;
  const variant = auth.environment;
  if (variant !== 'development' && variant !== 'test') return null;
  const apiOrigin = auth.apiOrigin;
  const issuerValue = auth.issuer;
  const clientId = auth.clientId;
  const redirectUri = auth.redirectUri;
  const postLogoutRedirectUri = auth.postLogoutRedirectUri;
  if (
    typeof apiOrigin !== 'string' || !apiOrigin || apiOrigin.trim() !== apiOrigin
    || typeof issuerValue !== 'string' || !issuerValue || issuerValue.trim() !== issuerValue
    || typeof clientId !== 'string' || !clientId || clientId.trim() !== clientId
    || typeof redirectUri !== 'string' || !redirectUri || redirectUri.trim() !== redirectUri
    || typeof postLogoutRedirectUri !== 'string' || !postLogoutRedirectUri || postLogoutRedirectUri.trim() !== postLogoutRedirectUri
  ) {
    return null;
  }
  const defaults = schemasForVariant[variant as AppVariant];
  if (redirectUri !== defaults.callback || postLogoutRedirectUri !== defaults.signedOut) return null;
  const parseUrl = (value: string) => {
    try {
      const url = new URL(value);
      if (url.username || url.password || url.search || url.hash) return null;
      if (url.protocol === 'https:') return url;
      if (variant === 'test' || url.protocol !== 'http:') return null;
      return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ? url : null;
    } catch {
      return null;
    }
  };
  const api = parseUrl(apiOrigin);
  const issuer = parseUrl(issuerValue);
  if (!api || api.pathname !== '/' || !issuer) return null;
  return {
    environment: variant,
    apiOrigin,
    issuer: issuerValue,
    clientId,
    redirectUri,
    postLogoutRedirectUri,
  };
}

export function getPublicConfig(): PublicAuthConfig | null {
  return parsePublicConfig(Constants.expoConfig?.extra);
}
