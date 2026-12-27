import '../../global.css';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { View } from 'react-native';

import { AuthProvider } from '@/auth/AuthProvider';
import { themeVariables, useThemeName } from '@/ui/theme';

if (__DEV__ && process.env.EXPO_PUBLIC_STORAGE_CHECK === '1') {
  void import('@/database/verifyStorage').then(({ verifyStorage }) => verifyStorage());
}

export const unstable_settings = { anchor: 'index' };

export default function RootLayout() {
  const theme = useThemeName();
  const dark = theme === 'dark';
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: { queries: { retry: false } },
  }));

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ThemeProvider value={dark ? DarkTheme : DefaultTheme}>
          <View className="flex-1" style={themeVariables[theme]}>
            <StatusBar style={dark ? 'light' : 'dark'} />
            <Stack screenOptions={{ headerShown: false, animation: 'none' }} />
          </View>
        </ThemeProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
