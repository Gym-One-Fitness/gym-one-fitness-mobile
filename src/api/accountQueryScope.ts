import type { PublicAuthConfig } from '@/config/publicConfig';

export type AccountQueryScope = {
  environment: PublicAuthConfig['environment'];
  sessionId: string;
};

let activeScope: AccountQueryScope | null = null;

export function setAccountQueryScope(scope: AccountQueryScope | null) {
  activeScope = scope;
}

export function accountQueryKey(environment: PublicAuthConfig['environment'], sessionId: string) {
  return ['account', environment, sessionId] as const;
}

// Orval queryKey mutator for the generated account hook. It refuses an unscoped
// key so generated hooks cannot accidentally share account data across sessions.
export function scopedAccountQueryKey(
  _params: Record<string, never> = {},
  meta?: { url?: string; queryOptions?: { queryKey?: readonly unknown[] } },
): readonly ['account', PublicAuthConfig['environment'], string] | readonly unknown[] {
  if (meta?.queryOptions?.queryKey) return meta.queryOptions.queryKey;
  if (!activeScope) throw new Error('Account query requires an active environment and session scope.');
  return accountQueryKey(activeScope.environment, activeScope.sessionId);
}
