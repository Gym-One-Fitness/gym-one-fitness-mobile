import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

export type Environment = 'preview' | 'verification' | 'staging' | 'production';

export async function accountScope(environment: Environment, accountId: string) {
  if (!accountId.trim()) throw new Error('An account ID is required.');
  const hash = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    JSON.stringify([environment, accountId]),
  );
  return {
    database: `gym-${hash}.db`,
    key: `gym.${hash}.key`,
    refresh: `gym.${hash}.refresh`,
  };
}

export type AccountScope = Awaited<ReturnType<typeof accountScope>>;

export function protect(name: string, value: string) {
  return SecureStore.setItemAsync(name, value, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

// Use the asynchronous native generator even in development builds.
export async function createKey(name: string) {
  const bytes = await Crypto.getRandomBytesAsync(32);
  const key = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  await protect(name, key);
  return key;
}
