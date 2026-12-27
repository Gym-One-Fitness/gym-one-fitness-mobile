import { useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { accountQueryKey, type AccountReadResult } from '@/api/accountClient';
import { setAccountQueryScope } from '@/api/accountQueryScope';
import { getPublicConfig, type PublicAuthConfig } from '@/config/publicConfig';

import { createAuthService, type AuthService, type AuthSnapshot, type SignOutResult } from './authService';

type AuthContextValue = {
  config: PublicAuthConfig | null;
  snapshot: AuthSnapshot;
  signIn: () => Promise<AuthSnapshot>;
  cancelSignIn: () => Promise<AuthSnapshot>;
  restore: () => Promise<AuthSnapshot>;
  retry: () => Promise<AuthSnapshot>;
  signOut: () => Promise<SignOutResult>;
  confirmSignOut: (discard: boolean) => Promise<SignOutResult>;
  clearDenied: () => Promise<{ kind: 'signed-out' }>;
  loadAccount: (signal?: AbortSignal) => Promise<AccountReadResult>;
};

const AuthContext = createContext<AuthContextValue | null>(null);
const previewSnapshot: AuthSnapshot = { status: 'signed-out' };

export function AuthProvider({ children }: { children: ReactNode }) {
  const config = useMemo(() => getPublicConfig(), []);
  const queryClient = useQueryClient();
  const [service] = useState<AuthService | null>(() => config ? createAuthService(config) : null);
  const snapshot = useSyncExternalStore(
    service?.subscribe ?? (() => () => undefined),
    service?.getSnapshot ?? (() => previewSnapshot),
    service?.getSnapshot ?? (() => previewSnapshot),
  );

  // Publish the validated scope before children render so generated account hooks
  // read the current session key synchronously during render.
  setAccountQueryScope(config && snapshot.status === 'signed-in' && snapshot.sessionId && snapshot.accountId
    ? { environment: config.environment, sessionId: snapshot.sessionId }
    : null);

  useEffect(() => {
    if (!service) return;
    void service.restore();
  }, [service]);

  useEffect(() => () => setAccountQueryScope(null), []);

  useEffect(() => {
    if (!config || !service) return;
    if (snapshot.status === 'signed-in' && snapshot.sessionId && snapshot.accountId) {
      const activeKey = accountQueryKey(config.environment, snapshot.sessionId);
      const stale = (query: { queryKey: readonly unknown[] }) =>
        query.queryKey[1] !== activeKey[1] || query.queryKey[2] !== activeKey[2];
      void queryClient.cancelQueries({ queryKey: ['account'], predicate: stale });
      queryClient.removeQueries({ queryKey: ['account'], predicate: stale });
      queryClient.setQueryData(activeKey, {
        kind: 'signed-in',
        accountId: snapshot.accountId,
      });
      return;
    }
    void queryClient.cancelQueries({ queryKey: ['account'] });
    queryClient.removeQueries({ queryKey: ['account'] });
  }, [config, service, snapshot.status, snapshot.sessionId, snapshot.accountId, queryClient]);

  const actions = useMemo<AuthContextValue>(() => {
    if (!service || !config) {
      return {
        config: null,
        snapshot: previewSnapshot,
        signIn: async () => previewSnapshot,
        cancelSignIn: async () => previewSnapshot,
        restore: async () => previewSnapshot,
        retry: async () => previewSnapshot,
        signOut: async () => ({ kind: 'signed-out' }),
        confirmSignOut: async () => ({ kind: 'signed-out' }),
        clearDenied: async () => ({ kind: 'signed-out' }),
        loadAccount: async () => ({ kind: 'sign-in-required' }),
      };
    }
    return {
      config,
      snapshot,
      signIn: service.signIn,
      cancelSignIn: service.cancelSignIn,
      restore: service.restore,
      retry: service.retry,
      signOut: service.signOut,
      confirmSignOut: service.confirmSignOut,
      clearDenied: service.clearDenied,
      loadAccount: service.loadAccount,
    };
  }, [config, service, snapshot]);

  return <AuthContext.Provider value={actions}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('AuthProvider is required.');
  return value;
}
