import { useFocusEffect } from 'expo-router';
import { type ComponentRef, type RefObject, useCallback, useRef } from 'react';
import { AccessibilityInfo, Text, View } from 'react-native';

import { Button, type ButtonHandle } from './Button';

type StatusProps = {
  title: string;
  busy?: boolean;
  description?: string;
  error?: string;
  onRetry?: () => void;
  returnFocus?: RefObject<ButtonHandle | null>;
};

// A single focus event reads the new heading. A second live announcement would
// repeat it and could interrupt a screen reader already reading the screen.
export function ScreenStatus({
  title, description, error, onRetry, busy = false, returnFocus,
}: StatusProps) {
  const announcement = error ? `${title}. ${error}` : title;
  const retrying = busy && !!onRetry;
  const heading = useRef<ComponentRef<typeof Text>>(null);
  useFocusEffect(useCallback(() => {
    const frame = requestAnimationFrame(() => {
      const target = returnFocus?.current ?? heading.current;
      // Keep focus on the retry control until the result replaces it.
      if (target && !retrying) AccessibilityInfo.sendAccessibilityEvent(target, 'focus');
      else AccessibilityInfo.announceForAccessibility(announcement);
      if (returnFocus) returnFocus.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [announcement, retrying, returnFocus]));

  return (
    <View className="gap-md">
      <View className="gap-sm">
        <Text
          ref={heading}
          accessibilityRole="header"
          accessibilityLabel={announcement}
          accessibilityState={{ busy }}
          className="text-heading text-text"
        >
          {title}
        </Text>
        {error && <Text aria-hidden className="text-body text-error">{error}</Text>}
        {description && <Text className="text-body text-muted">{description}</Text>}
      </View>
      {onRetry && <Button label="Try again" onPress={onRetry} busy={busy} />}
    </View>
  );
}
