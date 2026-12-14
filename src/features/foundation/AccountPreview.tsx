import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { ShellScreen } from './ShellScreen';

type PreviewProps = {
  result?: 'expired' | 'denied' | 'offline';
  onCancel: () => void;
  onLoaded: () => void;
};

export function AccountPreview({ result, onCancel, onLoaded }: PreviewProps) {
  const [phase, setPhase] = useState<'loading' | 'failed' | 'retrying'>('loading');
  const failed = phase === 'failed';

  // Only one timer can be active. Repeated retry taps select the same phase.
  useFocusEffect(useCallback(() => {
    if (phase === 'failed') return;
    const timer = setTimeout(() => {
      if (phase === 'loading' && result) setPhase('failed');
      else onLoaded();
    }, 1800);
    return () => clearTimeout(timer);
  }, [phase, result, onLoaded]));

  const retry = () => setPhase('retrying');
  if (failed && result === 'expired') {
    return (
      <ShellScreen
        title="Sign in to view your account"
        action="Sign in"
        onPress={retry}
        onBack={onCancel}
      />
    );
  }
  if (failed && result === 'denied') {
    return (
      <ShellScreen
        title="You don’t have access to this account"
        action="Sign out"
        onPress={onCancel}
        onBack={onCancel}
      />
    );
  }

  return (
    <ShellScreen
      title={failed ? 'Connection error' : 'Loading your account'}
      error={failed ? 'We couldn’t load your account. Check your connection and try again.' : undefined}
      onRetry={phase === 'loading' ? undefined : retry}
      busy={!failed}
      onBack={onCancel}
    />
  );
}
