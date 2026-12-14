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
      <View className="mt-6 rounded-2xl bg-white p-4 dark:bg-[#19282F]">
        <Text className="text-base font-semibold text-[#14252D] dark:text-[#F6FAFB]">Account ID</Text>
        <Text selectable className="mt-1 text-base text-[#455963] dark:text-[#B5C8D1]">
          01a27100-0000-7000-8000-000000000001
        </Text>
      </View>
    </ShellScreen>
  );
}
