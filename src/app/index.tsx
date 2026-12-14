import { router } from 'expo-router';

import { ShellScreen } from '@/features/foundation/ShellScreen';

export default function SignedOutRoute() {
  return (
    <ShellScreen
      title="You’re signed out"
      description="Sign in to preview a fictional account. You won’t need an email address or password."
      action="Sign in"
      onPress={() => router.navigate('/loading')}
    />
  );
}
