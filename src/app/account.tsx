import { router } from 'expo-router';
import { Text, View } from 'react-native';

import { ShellScreen } from '@/features/foundation/ShellScreen';

export default function AccountRoute() {
  return (
    <ShellScreen
      title="Account loaded"
      description="This fictional account is for testing only."
      action="Sign out"
      onBack={() => router.dismissTo('/')}
      onPress={() => router.dismissTo('/')}
    >
      <View className="gap-xs rounded-2xl bg-surface p-md">
        <Text className="text-label text-text">Account ID</Text>
        <Text selectable className="text-body text-muted">
          01a27100-0000-7000-8000-000000000001
        </Text>
      </View>
    </ShellScreen>
  );
}
