import { useLocalSearchParams } from 'expo-router';

import { AuthEntry } from '@/features/auth/AuthEntry';

export default function AccountRoute() {
  const { preview } = useLocalSearchParams<{ preview?: string }>();
  return <AuthEntry route="account" preview={preview === '1'} />;
}
