import Dumbbell from 'lucide-react-native/icons/dumbbell';
import { type ReactNode, useRef } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BackButton, Button, type ButtonHandle } from '@/ui/Button';
import { ScreenStatus } from '@/ui/ScreenStatus';
import { usePalette } from '@/ui/theme';

import { Kettlebell } from './Kettlebell';

type ShellScreenProps = {
  title: string;
  description?: string;
  error?: string;
  onRetry?: () => void;
  action?: string;
  onPress?: () => void;
  onBack?: () => void;
  onOptions?: () => void;
  busy?: boolean;
  children?: ReactNode;
};

export function ShellScreen({
  title, description, error, action, onPress, onBack, onOptions, onRetry, busy, children,
}: ShellScreenProps) {
  const colours = usePalette();
  const primary = useRef<ButtonHandle>(null);
  const options = useRef<ButtonHandle>(null);
  const returnFocus = useRef<ButtonHandle>(null);

  return (
    <SafeAreaView className="flex-1 bg-canvas">
      <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">
        <View className="w-full max-w-lg grow self-center p-md">
          {onBack ? (
            <BackButton onPress={onBack} />
          ) : (
            <View className="min-h-target flex-row items-center gap-sm">
              <Dumbbell aria-hidden size={30} color={colours.action} strokeWidth={2.5} />
              <Text className="shrink text-xl font-bold tracking-tight text-text">
                Gym One Fitness
              </Text>
            </View>
          )}
          <View className="grow justify-center gap-lg py-lg">
            {!onBack && <Kettlebell />}
            <ScreenStatus
              title={title}
              description={description}
              error={error}
              onRetry={onRetry}
              busy={busy}
              returnFocus={returnFocus}
            />
            {children}
          </View>
          <View className="gap-sm">
            {action && onPress && (
              <Button
                ref={primary}
                label={action}
                onPress={() => {
                  if (onOptions) returnFocus.current = primary.current;
                  onPress();
                }}
              />
            )}
            {onOptions && (
              <Button
                ref={options}
                label="Preview options"
                variant="secondary"
                onPress={() => {
                  returnFocus.current = options.current;
                  onOptions();
                }}
              />
            )}
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
