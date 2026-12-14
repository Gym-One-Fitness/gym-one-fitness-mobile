import type { ExpoConfig } from 'expo/config';

const config: ExpoConfig = {
  name: 'Gym One Fitness',
  slug: 'gym-one-fitness-mobile',
  version: '0.1.0',
  scheme: 'gymonefitness',
  platforms: ['ios', 'android'],
  userInterfaceStyle: 'automatic',
  ios: { bundleIdentifier: 'uk.co.gymonefitness.mobile' },
  android: { package: 'uk.co.gymonefitness.mobile' },
  plugins: [
    'expo-router',
    ['expo-dev-client', { skipOnboarding: true, showMenuAtLaunch: false, toolsButton: false }],
    'expo-secure-store',
    ['expo-local-authentication', {
      faceIDPermission: 'Use Face ID to unlock your Gym One Fitness account.',
    }],
    ['expo-sqlite', { useSQLCipher: true }],
    'expo-notifications',
  ],
  experiments: { typedRoutes: true },
};

export default config;
