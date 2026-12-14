import ArrowLeft from 'lucide-react-native/icons/arrow-left';
import ArrowRight from 'lucide-react-native/icons/arrow-right';
import Check from 'lucide-react-native/icons/check';
import type { ComponentRef, Ref } from 'react';
import { Pressable, Text } from 'react-native';

import { useFocusRing, usePalette } from './theme';

export type ButtonHandle = ComponentRef<typeof Pressable>;

type ButtonProps = {
  label: string;
  onPress: () => void;
  ref?: Ref<ButtonHandle>;
  variant?: 'primary' | 'secondary' | 'back';
  disabled?: boolean;
  busy?: boolean;
  selected?: boolean;
};

export function Button({
  label, onPress, ref, variant = 'primary', disabled = false, busy = false, selected,
}: ButtonProps) {
  const ring = useFocusRing();
  const colours = usePalette();
  const primary = variant === 'primary';
  const back = variant === 'back';
  const inactive = disabled || busy;
  const Icon = back ? ArrowLeft : selected ? Check : ArrowRight;
  const icon = <Icon aria-hidden size={20} color={primary ? colours.onAction : colours.action} />;

  const labelClass = primary ? 'shrink text-center text-onAction'
    : back ? 'shrink text-action' : 'flex-1 text-action';

  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy, disabled: inactive, selected }}
      disabled={inactive}
      onPress={onPress}
      {...ring}
      className={`min-h-target min-w-target flex-row items-center gap-sm rounded-2xl py-sm ${
        primary ? 'justify-center bg-action px-md active:bg-pressed'
          : back ? 'self-start' : 'border border-border bg-surface px-md'
      }`}
    >
      {back && icon}
      <Text aria-hidden className={`text-label ${labelClass}`}>
        {label}
      </Text>
      {inactive ? (
        <Text className={`shrink text-hint ${primary ? 'text-onAction' : 'text-muted'}`}>
          {busy ? 'Loading…' : 'Unavailable'}
        </Text>
      ) : !back && selected !== false && icon}
    </Pressable>
  );
}

export function BackButton({ onPress }: Pick<ButtonProps, 'onPress'>) {
  return <Button label="Back" onPress={onPress} variant="back" />;
}
