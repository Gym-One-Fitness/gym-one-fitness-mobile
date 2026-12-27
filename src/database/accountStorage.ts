import { File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';

import { accountScope, accountScopeHash, type AccountScope, createKey, type Environment, protect, scopeForHash } from './accountScope';

export type StorageStatus = 'empty' | 'pending' | 'locked';

// Serialise first use, writes and sign-out, including calls from different screens.
// Only a completion signal is retained. Never propagate native errors containing SQL.
let complete = Promise.resolve();
function serial<T>(work: () => Promise<T>) {
  const result = complete.then(work).catch(() => {
    throw new Error('Account storage is unavailable.');
  });
  complete = result.then(() => undefined, () => undefined);
  return result;
}

function exists(scope: AccountScope) {
  return new File(Paths.document, 'SQLite', scope.database).exists;
}

async function pending(scope: AccountScope, save: boolean): Promise<StorageStatus> {
  const existing = exists(scope);
  if (!existing && !save) return 'empty';

  let key = await SecureStore.getItemAsync(scope.key);
  if (key === null) {
    // A restore may bring back the database without its device-bound key.
    if (existing) return 'locked';
    key = await createKey(scope.key);
  }
  if (!/^[a-f0-9]{64}$/.test(key)) return 'locked';

  // Never share a keyed connection with another caller or the SQLite inspector.
  const db = await SQLite.openDatabaseAsync(scope.database, { useNewConnection: true });
  try {
    await db.execAsync(`PRAGMA key = "x'${key}'"`);
    const cipher = await db.getFirstAsync<{ cipher_version: string }>('PRAGMA cipher_version');
    if (!cipher?.cipher_version) throw new Error('SQLCipher is required.');

    try {
      await db.getFirstAsync('SELECT count(*) FROM sqlite_master');
    } catch {
      // An incorrect key or unreadable file must never trigger recreation.
      return 'locked';
    }

    await db.execAsync(
      'CREATE TABLE IF NOT EXISTS pending_entries (id TEXT PRIMARY KEY NOT NULL, repetitions INTEGER NOT NULL)',
    );
    if (save) {
      await db.runAsync(
        'INSERT INTO pending_entries (id, repetitions) VALUES (?, ?) ON CONFLICT(id) DO NOTHING',
        'example', 8,
      );
    }
    const entry = await db.getFirstAsync('SELECT id FROM pending_entries LIMIT 1');
    return entry ? 'pending' : 'empty';
  } finally {
    await db.closeAsync();
  }
}

function storage(run: <T>(work: (scope: AccountScope) => Promise<T>) => Promise<T>) {
  return {
    status: () => run(scope => pending(scope, false)),
    saveExample: () => run(scope => pending(scope, true)),

    // The authentication client owns refresh credentials. Never copy them into UI state.
    saveRefreshToken: (token: string) => run(scope => protect(scope.refresh, token)),
    readRefreshToken: () => run(scope => SecureStore.getItemAsync(scope.refresh)),
    clearRefreshToken: () => run(scope => SecureStore.deleteItemAsync(scope.refresh)),
    clearRefreshTokenIfMatches: (token: string) => run(async scope => {
      const current = await SecureStore.getItemAsync(scope.refresh);
      if (current === token) await SecureStore.deleteItemAsync(scope.refresh);
    }),

    signOut: (discard = false) => run(async (scope) => {
      if (!discard) {
        const status = await pending(scope, false);
        if (status !== 'empty') return status;
      }
      await SecureStore.deleteItemAsync(scope.refresh);
      if (exists(scope)) await SQLite.deleteDatabaseAsync(scope.database);
      await SecureStore.deleteItemAsync(scope.key);
      return 'signedOut' as const;
    }),
  };
}

function scoped(load: () => Promise<AccountScope>) {
  return storage(<T>(work: (scope: AccountScope) => Promise<T>) =>
    serial(async () => work(await load())));
}

export function accountStorage(environment: Environment, accountId: string) {
  return scoped(() => accountScope(environment, accountId));
}

export function accountStorageByHash(environment: Environment, hash: string) {
  return scoped(async () => {
    if (environment === 'preview' || environment === 'verification') {
      // Hashes are only persisted for live environments; keep the same guarantee elsewhere.
      if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('Invalid account scope.');
      return scopeForHash(hash);
    }
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('Invalid account scope.');
    return scopeForHash(hash);
  });
}

export async function liveScopeHash(environment: Environment, accountId: string) {
  return accountScopeHash(environment, accountId);
}
