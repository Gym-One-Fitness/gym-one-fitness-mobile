import { vars } from 'nativewind';
import { useState } from 'react';
import { useColorScheme } from 'react-native';
import { create } from 'zustand';

import { focus, themes } from './tokens.json';

type Scheme = keyof typeof themes;
type Preference = Scheme | 'system';

export const useAppearance = create<{
  preference: Preference;
  select: (preference: Preference) => void;
}>((set) => ({
  preference: 'system',
  select: (preference) => set({ preference }),
}));

export function useThemeName(): Scheme {
  const system = useColorScheme();
  const preference = useAppearance(state => state.preference);
  return preference === 'system' ? system ?? 'light' : preference;
}

function variables(scheme: Scheme) {
  return vars(Object.fromEntries(
    Object.entries(themes[scheme]).map(([name, colour]) => [`--${name}`, colour]),
  ));
}

export const themeVariables = { light: variables('light'), dark: variables('dark') };

export function usePalette() {
  return themes[useThemeName()];
}

export function useFocusRing() {
  const [focused, setFocused] = useState(false);
  const colours = usePalette();
  return {
    onFocus: () => setFocused(true),
    onBlur: () => setFocused(false),
    style: focused ? {
      outlineColor: colours.focus,
      outlineStyle: 'solid' as const,
      outlineWidth: focus.width,
      outlineOffset: focus.offset,
    } : undefined,
  };
}
