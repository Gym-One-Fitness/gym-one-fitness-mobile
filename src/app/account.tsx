import { router } from 'expo-router';

import { AccountScreen } from '@/features/foundation/AccountScreen';

export default function AccountRoute() {
  return <AccountScreen onExit={() => router.dismissTo('/')} />;
}
