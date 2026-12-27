import * as AuthSession from 'expo-auth-session';
import type { DiscoveryDocument } from 'expo-auth-session';
import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';

import type { PublicAuthConfig } from '@/config/publicConfig';

export const OIDC_SCOPES = ['openid', 'gym.api', 'offline_access'] as const;
const REQUEST_TIMEOUT_MS = 15_000;

export type OidcFailureReason =
  | 'cancelled'
  | 'invalid_callback'
  | 'state_mismatch'
  | 'access_denied'
  | 'invalid_token'
  | 'issuer_mismatch'
  | 'unavailable';

export class OidcError extends Error {
  constructor(readonly reason: OidcFailureReason) {
    super('Sign-in could not be completed.');
    this.name = 'OidcError';
  }
}

export class OidcRejectedError extends OidcError {
  constructor() {
    super('invalid_token');
    this.name = 'OidcRejectedError';
    this.message = 'The sign-in session is no longer valid.';
  }
}

export class OidcUnavailableError extends OidcError {
  constructor() {
    super('unavailable');
    this.name = 'OidcUnavailableError';
    this.message = 'The identity service could not be reached.';
  }
}

export type RawTokens = {
  accessToken: string;
  refreshToken?: string;
  idToken?: string;
  tokenType?: string;
  expiresIn?: number;
  issuedAt?: number;
};

export type VerifiedTokens = {
  accessToken: string;
  refreshToken: string;
  idToken: string;
  expiresIn: number;
  subject: string;
  issuer: string;
};

export type AuthorizationResponse =
  | { kind: 'cancelled' }
  | { kind: 'success'; url: string; codeVerifier: string };

export type EndSessionResponse =
  | { kind: 'success'; url: string }
  | { kind: 'cancelled' }
  | { kind: 'unavailable' };

export type OidcTransport = {
  discovery(config: PublicAuthConfig): Promise<DiscoveryDocument>;
  authorize(input: { config: PublicAuthConfig; discovery: DiscoveryDocument; state: string; nonce: string }): Promise<AuthorizationResponse>;
  exchange(input: { config: PublicAuthConfig; discovery: DiscoveryDocument; code: string; codeVerifier: string }): Promise<RawTokens>;
  refresh(input: { config: PublicAuthConfig; discovery: DiscoveryDocument; refreshToken: string }): Promise<RawTokens>;
  revoke(input: { config: PublicAuthConfig; discovery: DiscoveryDocument; refreshToken: string }): Promise<boolean>;
  endSession(input: {
    config: PublicAuthConfig;
    discovery: DiscoveryDocument;
    idToken?: string;
    state: string;
  }): Promise<EndSessionResponse>;
};

function validEndpoint(value: string, issuer: string, environment: PublicAuthConfig['environment']) {
  try {
    const endpoint = new URL(value);
    const issuerUrl = new URL(issuer);
    if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash) return false;
    if (endpoint.origin !== issuerUrl.origin) return false;
    if (endpoint.protocol === 'https:') return true;
    return environment === 'development'
      && endpoint.protocol === 'http:'
      && ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
  } catch {
    return false;
  }
}

type ProviderMetadata = {
  issuer?: unknown;
};

type ExpoDiscovery = DiscoveryDocument & {
  discoveryDocument?: ProviderMetadata;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rawTokenResponse(data: unknown): RawTokens {
  if (!isRecord(data)) throw new OidcError('invalid_token');
  return {
    accessToken: typeof data.access_token === 'string' ? data.access_token : '',
    refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : undefined,
    idToken: typeof data.id_token === 'string' ? data.id_token : undefined,
    tokenType: typeof data.token_type === 'string' ? data.token_type : undefined,
    expiresIn: typeof data.expires_in === 'number' ? data.expires_in : undefined,
  };
}

// Refresh and revocation credentials go only to same-origin endpoints from validated
// discovery. Redirects are rejected so the TLS/loopback token channel remains the trust
// anchor for decoded ID-token claims; no credential is sent to a redirected origin.
async function formRequest(
  endpoint: string,
  body: Record<string, string>,
  config: PublicAuthConfig,
) {
  if (!validEndpoint(endpoint, config.issuer, config.environment)) {
    throw new OidcError('issuer_mismatch');
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(body).toString(),
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    if (response.url && !validEndpoint(response.url, config.issuer, config.environment)) {
      throw new OidcUnavailableError();
    }
    const text = await response.text().catch(() => '');
    let data: unknown;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = undefined;
      }
    }
    return { status: response.status, data };
  } finally {
    clearTimeout(timeout);
  }
}

async function tokenRequest(
  endpoint: string,
  body: Record<string, string>,
  config: PublicAuthConfig,
) {
  let response: { status: number; data: unknown };
  try {
    response = await formRequest(endpoint, body, config);
  } catch (error) {
    if (error instanceof OidcError) throw error;
    throw new OidcUnavailableError();
  }
  if (isRecord(response.data) && typeof response.data.error === 'string') {
    throw mapRequestError({ error: response.data.error });
  }
  if (response.status >= 200 && response.status < 300) {
    return rawTokenResponse(response.data);
  }
  if (response.status === 400 || response.status === 401) {
    throw new OidcError('invalid_token');
  }
  throw new OidcUnavailableError();
}

export const expoOidcTransport: OidcTransport = {
  discovery(config) {
    // Expo stores the provider issuer under discoveryDocument; endpoints remain on the
    // returned DiscoveryDocument. validateDiscovery checks the nested issuer exactly.
    return AuthSession.fetchDiscoveryAsync(config.issuer);
  },
  async authorize({ config, discovery, state, nonce }) {
    const request = new AuthSession.AuthRequest({
      clientId: config.clientId,
      redirectUri: config.redirectUri,
      responseType: AuthSession.ResponseType.Code,
      usePKCE: true,
      codeChallengeMethod: AuthSession.CodeChallengeMethod.S256,
      scopes: [...OIDC_SCOPES],
      state,
      extraParams: { nonce },
    });
    await request.makeAuthUrlAsync(discovery);
    const result = await request.promptAsync(discovery);
    if (result.type === 'cancel' || result.type === 'dismiss') return { kind: 'cancelled' };
    if (result.type === 'locked') throw new OidcError('unavailable');
    if (result.type === 'error') {
      if (result.url) return { kind: 'success', url: result.url, codeVerifier: request.codeVerifier ?? '' };
      throw new OidcError('invalid_callback');
    }
    if (result.type !== 'success' || !request.codeVerifier) throw new OidcError('invalid_callback');
    return { kind: 'success', url: result.url, codeVerifier: request.codeVerifier };
  },
  async exchange({ config, discovery, code, codeVerifier }) {
    if (!discovery.tokenEndpoint) throw new OidcUnavailableError();
    return tokenRequest(discovery.tokenEndpoint, {
      grant_type: 'authorization_code',
      client_id: config.clientId,
      code,
      redirect_uri: config.redirectUri,
      code_verifier: codeVerifier,
      scope: OIDC_SCOPES.join(' '),
    }, config);
  },
  async refresh({ config, discovery, refreshToken }) {
    if (!discovery.tokenEndpoint) throw new OidcUnavailableError();
    return tokenRequest(discovery.tokenEndpoint, {
      grant_type: 'refresh_token',
      client_id: config.clientId,
      refresh_token: refreshToken,
      scope: OIDC_SCOPES.join(' '),
    }, config);
  },
  async revoke({ config, discovery, refreshToken }) {
    if (!discovery.revocationEndpoint) return false;
    try {
      const response = await formRequest(discovery.revocationEndpoint, {
        client_id: config.clientId,
        token: refreshToken,
        token_type_hint: 'refresh_token',
      }, config);
      return response.status === 200;
    } catch {
      return false;
    }
  },
  async endSession({ config, discovery, idToken, state }) {
    if (!discovery.endSessionEndpoint) return { kind: 'unavailable' };
    const url = new URL(discovery.endSessionEndpoint);
    url.searchParams.set('client_id', config.clientId);
    url.searchParams.set('post_logout_redirect_uri', config.postLogoutRedirectUri);
    url.searchParams.set('state', state);
    if (idToken) url.searchParams.set('id_token_hint', idToken);
    const result = await WebBrowser.openAuthSessionAsync(url.toString(), config.postLogoutRedirectUri);
    if (result.type === 'success' && result.url) return { kind: 'success', url: result.url };
    if (result.type === 'cancel' || result.type === 'dismiss') return { kind: 'cancelled' };
    return { kind: 'unavailable' };
  },
};

type ParsedCallback =
  | { ok: true; code: string }
  | { ok: false; reason: 'invalid_callback' | 'state_mismatch' | 'access_denied' | 'tokens_in_callback' | 'duplicate_parameter' | 'missing_code' | 'error' };

type ParsedQuery =
  | { ok: true; params: Map<string, string> }
  | { ok: false; reason: 'invalid_callback' | 'duplicate_parameter' };

function parseCallbackQuery(url: string, redirectUri: string): ParsedQuery {
  if (url.includes('#')) return { ok: false, reason: 'invalid_callback' };
  const queryAt = url.indexOf('?');
  if (queryAt < 0 || url.slice(0, queryAt) !== redirectUri) return { ok: false, reason: 'invalid_callback' };
  const params = new Map<string, string>();
  for (const part of url.slice(queryAt + 1).split('&')) {
    if (!part) continue;
    const equals = part.indexOf('=');
    const key = equals < 0 ? part : part.slice(0, equals);
    const value = equals < 0 ? '' : part.slice(equals + 1);
    let decodedKey: string;
    let decodedValue: string;
    try {
      decodedKey = decodeURIComponent(key.replace(/\+/g, ' '));
      decodedValue = decodeURIComponent(value.replace(/\+/g, ' '));
    } catch {
      return { ok: false, reason: 'invalid_callback' };
    }
    if (params.has(decodedKey)) return { ok: false, reason: 'duplicate_parameter' };
    params.set(decodedKey, decodedValue);
  }
  return { ok: true, params };
}

export function parseAuthorizationCallback(url: string, expected: { redirectUri: string; state: string }): ParsedCallback {
  const parsed = parseCallbackQuery(url, expected.redirectUri);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const { params } = parsed;
  if (['access_token', 'id_token', 'refresh_token', 'token_type', 'expires_in'].some(name => params.has(name))) {
    return { ok: false, reason: 'tokens_in_callback' };
  }
  const error = params.get('error');
  if (error) return { ok: false, reason: error === 'access_denied' ? 'access_denied' : 'error' };
  if (params.get('state') !== expected.state) return { ok: false, reason: 'state_mismatch' };
  const code = params.get('code');
  if (!code) return { ok: false, reason: 'missing_code' };
  return { ok: true, code };
}

export function parseLogoutCallback(url: string, expected: { redirectUri: string; state: string; issuer: string }) {
  const parsed = parseCallbackQuery(url, expected.redirectUri);
  if (!parsed.ok) return false;
  const { params } = parsed;
  for (const name of params.keys()) {
    if (name !== 'state' && name !== 'iss') return false;
  }
  if (params.get('state') !== expected.state) return false;
  const iss = params.get('iss');
  if (iss !== undefined && iss !== expected.issuer) return false;
  return true;
}

function decodeBase64Url(segment: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) throw new Error('Invalid base64url.');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of segment) {
    const index = alphabet.indexOf(char);
    if (index < 0) throw new Error('Invalid base64url.');
    value = (value << 6) | index;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >> bits) & 0xff);
    }
    if (bits > 24) value &= (1 << bits) - 1;
  }
  if (bits === 6) throw new Error('Invalid base64url.');
  const escaped = bytes.map(byte => `%${byte.toString(16).padStart(2, '0')}`).join('');
  return decodeURIComponent(escaped);
}

export function validateIdTokenClaims(
  idToken: string,
  config: PublicAuthConfig,
  now: number,
  options: { nonce?: string; expectedSubject?: string } = {},
) {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new OidcError('invalid_token');
  const [, payloadPart] = parts;
  try {
    const header = JSON.parse(decodeBase64Url(parts[0]!));
    const payload = JSON.parse(decodeBase64Url(payloadPart!));
    if (!isRecord(header) || !isRecord(payload)) throw new Error();
    if (typeof header.alg !== 'string' || !header.alg || header.alg.toLowerCase() === 'none') throw new Error();
    if (payload.iss !== config.issuer) throw new OidcError('issuer_mismatch');
    const aud = typeof payload.aud === 'string' ? [payload.aud] : Array.isArray(payload.aud) ? payload.aud : [];
    if (!aud.includes(config.clientId)) throw new Error();
    if (payload.azp !== undefined && payload.azp !== config.clientId) throw new Error();
    if (typeof payload.exp !== 'number' || payload.exp <= Math.floor(now / 1000)) throw new Error();
    if (typeof payload.iat !== 'number' || payload.iat > Math.floor(now / 1000) + 60) throw new Error();
    if (typeof payload.sub !== 'string' || !payload.sub) throw new Error();
    if (options.nonce !== undefined && payload.nonce !== options.nonce) throw new Error();
    if (options.expectedSubject !== undefined && payload.sub !== options.expectedSubject) throw new Error();
    return { subject: payload.sub, issuer: payload.iss };
  } catch (error) {
    if (error instanceof OidcError) throw error;
    throw new OidcError('invalid_token');
  }
}

export function validateTokenResponse(
  raw: RawTokens,
  config: PublicAuthConfig,
  now: number,
  options: { nonce?: string; expectedSubject?: string } = {},
): VerifiedTokens {
  if (!raw || typeof raw !== 'object') throw new OidcError('invalid_token');
  if (typeof raw.tokenType !== 'string' || raw.tokenType.toLowerCase() !== 'bearer') throw new OidcError('invalid_token');
  if (typeof raw.accessToken !== 'string' || !raw.accessToken) throw new OidcError('invalid_token');
  if (typeof raw.refreshToken !== 'string' || !raw.refreshToken) throw new OidcRejectedError();
  if (typeof raw.idToken !== 'string' || !raw.idToken) throw new OidcError('invalid_token');
  if (typeof raw.expiresIn !== 'number' || !Number.isFinite(raw.expiresIn) || raw.expiresIn <= 0) throw new OidcError('invalid_token');
  const claims = validateIdTokenClaims(raw.idToken, config, now, options);
  return {
    accessToken: raw.accessToken,
    refreshToken: raw.refreshToken,
    idToken: raw.idToken,
    expiresIn: raw.expiresIn,
    subject: claims.subject,
    issuer: claims.issuer,
  };
}

export function validateDiscovery(discovery: DiscoveryDocument, config: PublicAuthConfig) {
  const metadata = (discovery as ExpoDiscovery).discoveryDocument;
  const issuer = isRecord(metadata) ? metadata.issuer : undefined;
  if (issuer !== config.issuer) throw new OidcError('issuer_mismatch');
  if (!discovery.authorizationEndpoint || !discovery.tokenEndpoint) throw new OidcError('unavailable');
  const endpoints = [discovery.authorizationEndpoint, discovery.tokenEndpoint];
  for (const optional of [discovery.revocationEndpoint, discovery.endSessionEndpoint]) {
    if (optional) endpoints.push(optional);
  }
  if (!endpoints.every(endpoint => validEndpoint(endpoint, config.issuer, config.environment))) {
    throw new OidcError('issuer_mismatch');
  }
  return discovery;
}

function errorCodeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const candidate = error as { error?: unknown; code?: unknown; message?: unknown; cause?: unknown };
  if (typeof candidate.error === 'string') return candidate.error;
  if (typeof candidate.code === 'string') return candidate.code;
  if (typeof candidate.message === 'string') {
    const match = /(invalid_grant|invalid_token|invalid_client|unauthorized_client|invalid_request|access_denied)/.exec(candidate.message);
    if (match) return match[1];
  }
  if (candidate.cause && candidate.cause !== error) return errorCodeOf(candidate.cause);
  return undefined;
}

function mapRequestError(error: unknown) {
  const code = errorCodeOf(error);
  if (code === 'invalid_grant' || code === 'invalid_token' || code === 'invalid_client') return new OidcRejectedError();
  if (code === 'access_denied') return new OidcError('access_denied');
  if (code === 'invalid_request' || code === 'unauthorized_client') return new OidcError('invalid_token');
  return new OidcUnavailableError();
}

export function createOidcClient(
  config: PublicAuthConfig,
  options: {
    transport?: OidcTransport;
    now?: () => number;
    randomToken?: () => Promise<string>;
  } = {},
) {
  const transport = options.transport ?? expoOidcTransport;
  const now = options.now ?? (() => Date.now());
  const randomToken = options.randomToken ?? (async () => {
    const bytes = await Crypto.getRandomBytesAsync(32);
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  });
  let discovery: DiscoveryDocument | null = null;

  async function getDiscovery() {
    if (discovery) return discovery;
    let loaded: DiscoveryDocument;
    try {
      loaded = await transport.discovery(config);
    } catch {
      throw new OidcUnavailableError();
    }
    discovery = validateDiscovery(loaded, config);
    return discovery;
  }

  return {
    async signIn(): Promise<{ kind: 'cancelled' } | { kind: 'success'; tokens: VerifiedTokens }> {
      const currentDiscovery = await getDiscovery();
      const state = await randomToken();
      const nonce = await randomToken();
      const authorized = await transport.authorize({ config, discovery: currentDiscovery, state, nonce });
      if (authorized.kind === 'cancelled') return { kind: 'cancelled' };
      const callback = parseAuthorizationCallback(authorized.url, { redirectUri: config.redirectUri, state });
      if (!callback.ok) {
        if (callback.reason === 'access_denied') throw new OidcError('access_denied');
        if (callback.reason === 'state_mismatch') throw new OidcError('state_mismatch');
        throw new OidcError('invalid_callback');
      }
      let raw: RawTokens;
      try {
        raw = await transport.exchange({
          config,
          discovery: currentDiscovery,
          code: callback.code,
          codeVerifier: authorized.codeVerifier,
        });
      } catch (error) {
        throw error instanceof OidcError ? error : mapRequestError(error);
      }
      return { kind: 'success', tokens: validateTokenResponse(raw, config, now(), { nonce }) };
    },

    async refresh(refreshToken: string, expectedSubject?: string): Promise<VerifiedTokens> {
      const currentDiscovery = await getDiscovery();
      let raw: RawTokens;
      try {
        raw = await transport.refresh({ config, discovery: currentDiscovery, refreshToken });
      } catch (error) {
        throw error instanceof OidcError ? error : mapRequestError(error);
      }
      return validateTokenResponse(raw, config, now(), { expectedSubject });
    },

    async revoke(refreshToken: string) {
      try {
        const currentDiscovery = await getDiscovery();
        return await transport.revoke({ config, discovery: currentDiscovery, refreshToken });
      } catch {
        return false;
      }
    },

    async endSession(idToken?: string) {
      try {
        const currentDiscovery = await getDiscovery();
        if (!currentDiscovery.endSessionEndpoint) return false;
        const state = await randomToken();
        const result = await transport.endSession({
          config,
          discovery: currentDiscovery,
          idToken,
          state,
        });
        if (result.kind !== 'success') return false;
        return parseLogoutCallback(result.url, {
          redirectUri: config.postLogoutRedirectUri,
          state,
          issuer: config.issuer,
        });
      } catch {
        return false;
      }
    },
  };
}
