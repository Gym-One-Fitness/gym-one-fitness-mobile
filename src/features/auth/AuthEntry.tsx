import { Redirect, router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { accountQueryKey, type AccountReadResult } from '@/api/accountClient';
import { useAuth } from '@/auth/AuthProvider';
import { AccountScreen } from '@/features/foundation/AccountScreen';
import { ShellScreen } from '@/features/foundation/ShellScreen';
import { Button } from '@/ui/Button';
import { useQuery } from '@tanstack/react-query';

function SupportReference({ traceId }: { traceId?: string }) {
  if (!traceId) return null;
  return (
    <Text selectable className="text-hint text-muted">
      Support reference: {traceId}
    </Text>
  );
}

function PreviewSignedOut() {
  return (
    <ShellScreen
      title="You’re signed out"
      description="Sign in to preview a fictional account. You won’t need an email address or password."
      action="Sign in"
      onOptions={() => router.navigate('/preview')}
      onPress={() => router.navigate('/loading')}
    />
  );
}

function signedOutMessage(snapshot: {
  reason?: string;
  localDataRemaining?: 'pending' | 'locked' | 'unknown';
}) {
  const remote = snapshot.reason === 'signout-revoke-failed';
  const local = snapshot.localDataRemaining;
  if (!remote && !local) return 'Sign in with your gym account to see your account ID.';
  const parts = ['You’re signed out on this device.'];
  if (remote) parts.push('The server could not confirm sign-out.');
  if (local === 'pending') {
    parts.push('Some saved local data could not be removed and remains on this device.');
  } else if (local === 'locked') {
    parts.push('Saved local data is locked and could not be removed; it remains on this device.');
  } else if (local) {
    parts.push('Local account data could not be fully removed and may remain on this device.');
  }
  return parts.join(' ');
}

function LiveStatus({ route }: { route: 'signed-out' | 'account' }) {
  const auth = useAuth();
  const { snapshot } = auth;
  const busy = snapshot.status === 'restoring'
    || snapshot.status === 'signing-in'
    || snapshot.status === 'loading-account'
    || snapshot.status === 'signing-out';
  const signingOut = snapshot.status === 'signing-out';
  const redirectToAccount = snapshot.status === 'signed-in' && route === 'signed-out';

  if (redirectToAccount) {
    return <Redirect href="/account" />;
  }
  if (snapshot.status === 'signed-in') {
    return null;
  }
  if (busy) {
    return (
      <ShellScreen
        title={signingOut ? 'Signing you out' : 'Loading your account'}
        busy
        onBack={signingOut ? undefined : () => { void auth.cancelSignIn(); }}
      />
    );
  }
  if (snapshot.status === 'denied') {
    return (
      <ShellScreen
        title="You don’t have access to this account"
        description="Your account could not be opened. Sign out and try again with an account that has access."
        action="Sign out"
        onPress={() => {
          void auth.clearDenied().then(() => router.replace('/'));
        }}
        onBack={() => { void auth.clearDenied().then(() => router.replace('/')); }}
      >
        <SupportReference traceId={snapshot.traceId} />
      </ShellScreen>
    );
  }
  if (snapshot.status === 'unavailable') {
    return (
      <ShellScreen
        title="Connection error"
        error="We couldn’t reach the service. Check your connection and try again."
        onRetry={() => { void auth.retry(); }}
      >
        <SupportReference traceId={snapshot.traceId} />
      </ShellScreen>
    );
  }
  if (snapshot.status === 'sign-in-required') {
    return (
      <ShellScreen
        title="Sign in to view your account"
        description={snapshot.reason === 'expired' ? 'Your session has ended. Sign in again.' : 'Sign in again to open your account.'}
        action="Sign in"
        onPress={() => { void auth.signIn(); }}
        onBack={() => router.replace('/')}
      >
        <SupportReference traceId={snapshot.traceId} />
      </ShellScreen>
    );
  }
  const signOutWarning = snapshot.reason === 'signout-revoke-failed'
    || snapshot.localDataRemaining !== undefined
    || snapshot.reason === 'signout-cleanup-failed';
  const message = snapshot.reason === 'cancelled'
    ? 'Sign-in was cancelled. You can try again.'
    : snapshot.reason === 'sign-in-failed'
      ? 'We couldn’t complete sign-in. Try again.'
      : signedOutMessage(snapshot);
  return (
    <ShellScreen
      title="You’re signed out"
      description={message}
      error={signOutWarning ? message : undefined}
      action="Sign in"
      onOptions={() => router.navigate('/preview')}
      onPress={() => { void auth.signIn(); }}
    />
  );
}

function SignedInAccount() {
  const auth = useAuth();
  const sessionId = auth.snapshot.sessionId;
  const accountId = auth.snapshot.accountId;
  const config = auth.config;
  const [confirmation, setConfirmation] = useState<'pending' | 'locked' | null>(null);
  const [busy, setBusy] = useState(false);

  const query = useQuery<AccountReadResult>({
    queryKey: accountQueryKey(config?.environment ?? 'development', sessionId ?? 'missing'),
    queryFn: ({ signal }) => auth.loadAccount(signal),
    initialData: accountId ? { kind: 'signed-in', accountId } : undefined,
    enabled: !!accountId,
    staleTime: 60_000,
    gcTime: 0,
    retry: false,
  });

  if (!sessionId || !accountId || !config) return null;

  if (confirmation) {
    const warning = confirmation === 'locked'
      ? 'Saved data is locked and may include unsynchronised entries.'
      : 'One entry has not synced.';
    return (
      <ShellScreen
        title="Check before signing out"
        error={`${warning} Signing out will permanently delete this account’s local data.`}
        action="Keep data and stay signed in"
        onPress={() => setConfirmation(null)}
        onBack={() => setConfirmation(null)}
      >
        <Button
          variant="secondary"
          label="Discard and sign out"
          busy={busy}
          onPress={() => {
            if (busy) return;
            setBusy(true);
            void auth.confirmSignOut(true).then(outcome => {
              if (outcome.kind === 'confirmation-needed') {
                setBusy(false);
                setConfirmation(outcome.reason);
                return;
              }
              router.replace('/');
            }, () => setBusy(false));
          }}
        />
      </ShellScreen>
    );
  }

  const result = query.data;
  if (result && result.kind === 'sign-in-required') {
    return (
      <ShellScreen
        title="Sign in to view your account"
        description="Your session has ended. Sign in again."
        action="Sign in"
        onPress={() => { void auth.signIn(); }}
        onBack={() => router.replace('/')}
      >
        <SupportReference traceId={result.traceId} />
      </ShellScreen>
    );
  }
  if (result && result.kind === 'denied') {
    return (
      <ShellScreen
        title="You don’t have access to this account"
        action="Sign out"
        onPress={() => { void auth.clearDenied().then(() => router.replace('/')); }}
        onBack={() => { void auth.clearDenied().then(() => router.replace('/')); }}
      >
        <SupportReference traceId={result.traceId} />
      </ShellScreen>
    );
  }
  if (query.isError || result?.kind === 'unavailable') {
    return (
      <ShellScreen
        title="Connection error"
        error="We couldn’t load your account. Check your connection and try again."
        onRetry={() => { void query.refetch(); }}
        busy={query.isFetching}
      >
        <SupportReference traceId={result?.kind === 'unavailable' ? result.traceId : undefined} />
      </ShellScreen>
    );
  }

  return (
    <ShellScreen
      title="Account loaded"
      description="This account is signed in for this environment."
      onBack={() => router.replace('/')}
    >
      <View className="gap-xs rounded-2xl bg-surface p-md">
        <Text className="text-label text-text">Account ID</Text>
        <Text selectable className="text-body text-muted">{result?.kind === 'signed-in' ? result.accountId : accountId}</Text>
      </View>
      <Button
        label="Sign out"
        busy={busy}
        onPress={() => {
          if (busy) return;
          setBusy(true);
          void auth.signOut().then(outcome => {
            if (outcome.kind === 'confirmation-needed') {
              setBusy(false);
              setConfirmation(outcome.reason);
              return;
            }
            router.replace('/');
          }, () => setBusy(false));
        }}
      />
    </ShellScreen>
  );
}

export function AuthEntry({ route, preview = false }: { route: 'signed-out' | 'account'; preview?: boolean }) {
  const auth = useAuth();
  if (preview || !auth.config) {
    return route === 'signed-out'
      ? <PreviewSignedOut />
      : <AccountScreen onExit={() => router.dismissTo('/')} />;
  }
  if (auth.snapshot.status === 'signed-in' && route === 'account') return <SignedInAccount />;
  return <LiveStatus route={route} />;
}
