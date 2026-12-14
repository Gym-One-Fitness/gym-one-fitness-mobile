import { router, useLocalSearchParams } from 'expo-router';

import { AccountPreview } from '@/features/foundation/AccountPreview';

function showAccount() {
  router.replace('/account');
}

export default function LoadingRoute() {
  const { result } = useLocalSearchParams();
  const failure = result === 'offline' || result === 'expired' || result === 'denied'
    ? result : undefined;

  return (
    <AccountPreview
      result={failure}
      onCancel={() => router.dismissTo('/')}
      onLoaded={showAccount}
    />
  );
}
