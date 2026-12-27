const ALLOWED_PATHS = new Set(['/api/v1/account']);

export type ApiRequestContext = {
  origin: string;
  accessToken: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export type ApiFetchOptions = RequestInit & {
  requestContext?: ApiRequestContext;
};

export async function apiFetch<T>(path: string, options: ApiFetchOptions = {}): Promise<T> {
  const { requestContext, signal, ...init } = options;
  if (!requestContext) throw new Error('Missing API request context.');
  if (!ALLOWED_PATHS.has(path)) throw new Error('Unsupported API operation.');
  if (!requestContext.accessToken || !requestContext.origin) throw new Error('Missing API credentials.');
  const method = (init.method ?? 'GET').toUpperCase();
  if (method !== 'GET') throw new Error('Unsupported API method.');

  const originUrl = new URL(requestContext.origin);
  const target = new URL(path, originUrl);
  if (target.origin !== originUrl.origin || target.pathname !== path || target.search || target.hash) {
    throw new Error('Invalid API operation target.');
  }
  if (signal?.aborted) throw new Error('Request cancelled.');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), requestContext.timeoutMs ?? 10_000);
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel);
  const headers = new Headers(init.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  headers.set('Authorization', `Bearer ${requestContext.accessToken}`);

  try {
    const response = await (requestContext.fetchImpl ?? fetch)(target.toString(), {
      ...init,
      method,
      headers,
      cache: 'no-store',
      redirect: 'error',
      signal: controller.signal,
    });
    const text = await response.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = undefined;
      }
    }
    return { data, status: response.status, headers: response.headers } as T;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', cancel);
  }
}
