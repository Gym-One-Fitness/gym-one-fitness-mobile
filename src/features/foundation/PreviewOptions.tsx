import { Text, View } from 'react-native';

import { Button } from '@/ui/Button';
import { useAppearance } from '@/ui/theme';

const appearances = [
  ['system', 'Follow system'],
  ['light', 'Light'],
  ['dark', 'Dark'],
] as const;

const failures = [
  ['offline', 'Connection error'],
  ['expired', 'Sign-in required'],
  ['denied', 'Access denied'],
] as const;

type Result = typeof failures[number][0];

export function PreviewOptions({ onPreview }: { onPreview: (result: Result) => void }) {
  const { preference, select } = useAppearance();

  return (
    <>
      <View className="gap-sm">
        <Text className="text-label text-text">Appearance</Text>
        {appearances.map(([value, label]) => (
          <Button
            key={value}
            variant="secondary"
            label={label}
            selected={preference === value}
            onPress={() => select(value)}
          />
        ))}
      </View>
      <View className="gap-sm">
        <Text className="text-label text-text">Try an account problem</Text>
        <Text className="text-hint text-muted">
          These examples use fictional data. Trying again will open the preview account.
        </Text>
        {failures.map(([value, label]) => (
          <Button key={value} variant="secondary" label={label} onPress={() => onPreview(value)} />
        ))}
      </View>
    </>
  );
}
