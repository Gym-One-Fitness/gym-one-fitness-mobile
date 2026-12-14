import { type ComponentRef, type Ref, useEffect } from 'react';
import { AccessibilityInfo, Text, TextInput, type TextInputProps, View } from 'react-native';

import { useFocusRing, usePalette } from './theme';

type TextFieldProps = TextInputProps & {
  ref?: Ref<ComponentRef<typeof TextInput>>;
  label: string;
  hint?: string;
  error?: string;
};

export function TextField({ ref, label, hint, error, onBlur, onFocus, ...props }: TextFieldProps) {
  const ring = useFocusRing();
  const colours = usePalette();

  useEffect(() => {
    if (error) AccessibilityInfo.announceForAccessibility(error);
  }, [error]);

  return (
    <View className="gap-sm">
      <Text className="text-label text-text" aria-hidden>{label}</Text>
      <TextInput
        {...props}
        ref={ref}
        accessibilityLabel={label}
        accessibilityHint={error ?? hint}
        placeholderTextColor={colours.muted}
        onFocus={event => { ring.onFocus(); onFocus?.(event); }}
        onBlur={event => { ring.onBlur(); onBlur?.(event); }}
        style={[props.style, ring.style]}
        className={`min-h-target min-w-target rounded-xl border bg-surface px-md py-sm text-body text-text ${
          error ? 'border-error' : 'border-border'
        }`}
      />
      {error ? (
        <Text className="text-body text-error">Error. {error}</Text>
      ) : hint ? (
        <Text className="text-hint text-muted">{hint}</Text>
      ) : null}
    </View>
  );
}
