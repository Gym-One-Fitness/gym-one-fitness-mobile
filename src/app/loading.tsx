import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';

import { ShellScreen } from '@/features/foundation/ShellScreen';

export default function LoadingRoute() {
  // Simulate a local read until the staging client replaces this preview.
  useFocusEffect(useCallback(() => {
    const timer = setTimeout(() => router.replace('/account'), 1800);
    return () => clearTimeout(timer);
  }, []));

  return (
    <ShellScreen
      title="Loading your account"
      description="Opening the preview…"
      action="Back"
      onPress={() => router.dismissTo('/')}
      busy
    />
  );
}
