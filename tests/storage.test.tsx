import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';

import { accountScope } from '@/database/accountScope';
import { accountStorage } from '@/database/accountStorage';

jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA256' },
  digestStringAsync: async (_: string, input: string) =>
    jest.requireActual('node:crypto').createHash('sha256').update(input).digest('hex'),
  getRandomBytesAsync: jest.fn(async (size: number) => new Uint8Array(size)),
}));

jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

let mockExists = false;
jest.mock('expo-file-system', () => ({
  Paths: { document: 'documents' },
  File: class { exists = mockExists; },
}));

jest.mock('expo-sqlite', () => ({
  openDatabaseAsync: jest.fn(),
  deleteDatabaseAsync: jest.fn(),
}));

const db = {
  execAsync: jest.fn(),
  getFirstAsync: jest.fn(),
  runAsync: jest.fn(),
  closeAsync: jest.fn(),
};
const account = accountStorage('preview', 'first');
const vault = new Map<string, string>();

beforeEach(() => {
  jest.clearAllMocks();
  vault.clear();
  mockExists = false;
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async name => vault.get(name) ?? null);
  jest.mocked(SecureStore.setItemAsync).mockImplementation(async (name, value) => {
    vault.set(name, value);
  });
  jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async name => { vault.delete(name); });
  jest.mocked(SQLite.openDatabaseAsync).mockImplementation(async () => {
    mockExists = true;
    return db as unknown as SQLite.SQLiteDatabase;
  });
  jest.mocked(SQLite.deleteDatabaseAsync).mockImplementation(async () => { mockExists = false; });
  db.getFirstAsync.mockImplementation(async (query: string) =>
    query === 'PRAGMA cipher_version' ? { cipher_version: 'test' } : { id: 'example' });
});

test('refresh credentials are scoped to both environment and account and never open SQLite', async () => {
  await account.saveRefreshToken('fictional');
  expect(await accountStorage('preview', 'second').readRefreshToken()).toBeNull();
  expect(await accountStorage('staging', 'first').readRefreshToken()).toBeNull();
  expect(await account.readRefreshToken()).toBe('fictional');
  expect(await account.signOut()).toBe('signedOut');
  expect(await account.readRefreshToken()).toBeNull();
  expect(SQLite.openDatabaseAsync).not.toHaveBeenCalled();
});

test('concurrent first writes share a key and sign-out rechecks pending work', async () => {
  await account.saveRefreshToken('fictional');
  const results = await Promise.all([account.saveExample(), account.saveExample(), account.signOut()]);
  expect(results).toEqual(['pending', 'pending', 'pending']);
  expect(Crypto.getRandomBytesAsync).toHaveBeenCalledTimes(1);
  expect(Crypto.getRandomBytesAsync).toHaveBeenCalledWith(32);
  const scope = await accountScope('preview', 'first');
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith(scope.key, '00'.repeat(32), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  expect(db.execAsync.mock.calls[0][0]).toMatch(/^PRAGMA key/);
  expect(db.runAsync).toHaveBeenCalledWith(expect.stringContaining('ON CONFLICT'), 'example', 8);
  expect(db.closeAsync).toHaveBeenCalledTimes(3);
  expect(SQLite.deleteDatabaseAsync).not.toHaveBeenCalled();
  expect(await account.readRefreshToken()).toBe('fictional');
  await account.signOut(true);
  expect(SQLite.deleteDatabaseAsync).toHaveBeenCalledWith(scope.database);
  expect(vault.size).toBe(0);
});

test.each([null, 'malformed'])('a missing or invalid key preserves an existing file (%s)', async key => {
  mockExists = true;
  if (key) vault.set((await accountScope('preview', 'first')).key, key);
  expect(await account.saveExample()).toBe('locked');
  expect(await account.signOut()).toBe('locked');
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  expect(SQLite.openDatabaseAsync).not.toHaveBeenCalled();
  expect(SQLite.deleteDatabaseAsync).not.toHaveBeenCalled();
});

test('without SQLCipher no schema or entry is written and the connection closes', async () => {
  db.getFirstAsync.mockResolvedValueOnce(null);
  await expect(account.saveExample()).rejects.toThrow('Account storage is unavailable.');
  expect(db.execAsync).toHaveBeenCalledTimes(1);
  expect(db.runAsync).not.toHaveBeenCalled();
  expect(db.closeAsync).toHaveBeenCalled();
});

test('native errors stay private and an interrupted deletion can be retried', async () => {
  await account.saveExample();
  jest.mocked(SQLite.deleteDatabaseAsync).mockRejectedValueOnce(new Error('sensitive native error'));
  await expect(account.signOut(true)).rejects.toEqual(new Error('Account storage is unavailable.'));
  expect(await account.status()).toBe('pending');
  expect(await account.signOut(true)).toBe('signedOut');
  expect(vault.size).toBe(0);
});
