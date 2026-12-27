import * as SecureStore from 'expo-secure-store';

import type { PublicAuthConfig } from '@/config/publicConfig';
import { protect } from '@/database/accountScope';
import { accountStorageByHash, liveScopeHash } from '@/database/accountStorage';

export type StorageStatus = 'empty' | 'pending' | 'locked';

export type PersistedSession = {
  version: 1;
  environment: PublicAuthConfig['environment'];
  scopeHash: string;
  signedInAt: number;
  lastRefreshAt: number;
};

export type AuthStorage = {
  hashAccount(accountId: string): Promise<string>;
  saveRefreshToken(hash: string, token: string): Promise<void>;
  readRefreshToken(hash: string): Promise<string | null>;
  clearRefreshToken(hash: string): Promise<void>;
  clearRefreshTokenIfMatches(hash: string, token: string): Promise<void>;
  status(hash: string): Promise<StorageStatus>;
  signOut(hash: string, discard: boolean): Promise<StorageStatus | 'signedOut'>;
  readIndex(): Promise<PersistedSession | null>;
  saveIndex(session: PersistedSession): Promise<void>;
  clearIndex(): Promise<void>;
  clearIndexIfMatches(session: PersistedSession): Promise<void>;
};

function validIndex(value: unknown): value is PersistedSession {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<PersistedSession>;
  return candidate.version === 1
    && (candidate.environment === 'development' || candidate.environment === 'test')
    && typeof candidate.scopeHash === 'string' && /^[a-f0-9]{64}$/.test(candidate.scopeHash)
    && typeof candidate.signedInAt === 'number' && Number.isFinite(candidate.signedInAt)
    && typeof candidate.lastRefreshAt === 'number' && Number.isFinite(candidate.lastRefreshAt);
}

function sameIndex(left: PersistedSession, right: PersistedSession) {
  return left.version === right.version
    && left.environment === right.environment
    && left.scopeHash === right.scopeHash
    && left.signedInAt === right.signedInAt
    && left.lastRefreshAt === right.lastRefreshAt;
}

export function createAuthStorage(config: PublicAuthConfig): AuthStorage {
  const indexKey = `gym.session.${config.environment}`;
  let indexQueue = Promise.resolve();
  function serialIndex<T>(work: () => Promise<T>): Promise<T> {
    const result = indexQueue.then(work).catch(() => {
      throw new Error('Account storage is unavailable.');
    });
    indexQueue = result.then(() => undefined, () => undefined);
    return result;
  }
  return {
    hashAccount: accountId => liveScopeHash(config.environment, accountId),
    saveRefreshToken: (hash, token) => accountStorageByHash(config.environment, hash).saveRefreshToken(token),
    readRefreshToken: async hash => accountStorageByHash(config.environment, hash).readRefreshToken(),
    clearRefreshToken: async hash => { await accountStorageByHash(config.environment, hash).clearRefreshToken(); },
    clearRefreshTokenIfMatches: async (hash, token) => {
      await accountStorageByHash(config.environment, hash).clearRefreshTokenIfMatches(token);
    },
    status: async hash => accountStorageByHash(config.environment, hash).status(),
    signOut: (hash, discard) => accountStorageByHash(config.environment, hash).signOut(discard),
    readIndex: () => serialIndex(async () => {
      try {
        const raw = await SecureStore.getItemAsync(indexKey);
        if (!raw) return null;
        const parsed: unknown = JSON.parse(raw);
        if (!validIndex(parsed) || parsed.environment !== config.environment) return null;
        return parsed;
      } catch {
        return null;
      }
    }),
    saveIndex: session => serialIndex(async () => {
      await protect(indexKey, JSON.stringify(session));
    }),
    clearIndex: () => serialIndex(async () => {
      await SecureStore.deleteItemAsync(indexKey);
    }),
    clearIndexIfMatches: session => serialIndex(async () => {
      const raw = await SecureStore.getItemAsync(indexKey);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      if (validIndex(parsed) && sameIndex(parsed, session)) {
        await SecureStore.deleteItemAsync(indexKey);
      }
    }),
  };
}
