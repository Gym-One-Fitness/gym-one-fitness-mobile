import { useFocusEffect } from 'expo-router';
import ArrowLeft from 'lucide-react-native/icons/arrow-left';
import ArrowRight from 'lucide-react-native/icons/arrow-right';
import Dumbbell from 'lucide-react-native/icons/dumbbell';
import { type ComponentRef, type ReactNode, useCallback, useRef } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, Text, useColorScheme, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Kettlebell } from './Kettlebell';

type ShellScreenProps = {
  title: string;
  description: string;
  action: string;
  onPress: () => void;
  onBack?: () => void;
  busy?: boolean;
  children?: ReactNode;
};

export function ShellScreen({
  title,
  description,
  action,
  onPress,
  onBack,
  busy = false,
  children,
}: ShellScreenProps) {
  const dark = useColorScheme() === 'dark';
  const heading = useRef<ComponentRef<typeof Text>>(null);
  const accent = dark ? '#62E3BF' : '#006653';
  const Arrow = busy ? ArrowLeft : ArrowRight;

  useFocusEffect(useCallback(() => {
    const frame = requestAnimationFrame(() => {
      if (heading.current) AccessibilityInfo.sendAccessibilityEvent(heading.current, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, []));

  return (
    <SafeAreaView style={{ flex: 1 }} className="bg-[#F6F8F9] dark:bg-[#0D171C]">
      <ScrollView contentContainerStyle={{ flexGrow: 1 }}>
        <View className="w-full max-w-lg grow self-center px-6 py-4">
          {onBack ? (
            <Pressable
              accessibilityRole="button"
              onPress={onBack}
              className="min-h-12 flex-row items-center gap-2 self-start">
              <ArrowLeft color={accent} size={22} />
              <Text className="text-base font-semibold text-[#006653] dark:text-[#62E3BF]">Back</Text>
            </Pressable>
          ) : (
            <View className="min-h-12 flex-row items-center gap-3">
              <Dumbbell size={30} color={accent} strokeWidth={2.5} />
              <Text className="shrink text-xl font-bold tracking-tight text-[#14252D] dark:text-[#F6FAFB]">
                Gym One Fitness
              </Text>
            </View>
          )}
          <View className="grow justify-center py-8">
            <Kettlebell />
            <Text
              ref={heading}
              accessibilityRole="header"
              accessibilityState={{ busy }}
              className="mt-8 text-[28px] font-bold leading-9 text-[#14252D] dark:text-[#F6FAFB]"
            >
              {title}
            </Text>
            <Text className="mt-2 text-base leading-6 text-[#455963] dark:text-[#B5C8D1]">
              {description}
            </Text>
            {children}
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={onPress}
            className="min-h-14 flex-row items-center justify-center gap-3 rounded-2xl bg-[#006653] px-6 py-4 active:bg-[#004D3D] dark:bg-[#62E3BF] dark:active:bg-[#45C7A6]"
          >
            <Text className="shrink text-center text-base font-semibold text-white dark:text-[#092821]">
              {action}
            </Text>
            <Arrow size={20} color={dark ? '#092821' : '#FFFFFF'} />
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
