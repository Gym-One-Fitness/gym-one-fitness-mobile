import { router } from 'expo-router';

import { PreviewOptions } from '@/features/foundation/PreviewOptions';
import { ShellScreen } from '@/features/foundation/ShellScreen';

export default function PreviewRoute() {
  return (
    <ShellScreen title="Preview options" onBack={() => router.dismissTo('/')}>
      <PreviewOptions
        onPreview={result => router.replace({ pathname: '/loading', params: { result } })}
      />
    </ShellScreen>
  );
}
