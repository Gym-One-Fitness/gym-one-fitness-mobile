import { router } from 'expo-router';

import { ShellScreen } from '@/features/foundation/ShellScreen';

export default function NotFoundRoute() {
  return (
    <ShellScreen
      title="Page not found"
      description="This link doesn’t open a screen in this version of the app."
      action="Return to sign in"
      onPress={() => router.dismissTo('/')}
    />
  );
}
