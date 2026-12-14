import * as Crypto from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { accountScope, type AccountScope, protect } from './accountScope';
import { accountStorage } from './accountStorage';

async function cleared(scope: AccountScope) {
  return !new File(Paths.document, 'SQLite', scope.database).exists
    && await SecureStore.getItemAsync(scope.key) === null
    && await SecureStore.getItemAsync(scope.refresh) === null;
}

// Run only in a development client. The two launches use a dedicated fictional namespace.
export async function verifyStorage() {
  let step = 'initialisation';
  const label = `Storage check (${Platform.OS})`;
  try {
    const a = accountStorage('verification', 'first');
    const b = accountStorage('verification', 'second');
    const first = await accountScope('verification', 'first');
    const second = await accountScope('verification', 'second');

    if (await a.status() === 'empty') {
      step = 'seed';
      await a.saveRefreshToken(Crypto.randomUUID());
      await Promise.all([a.saveExample(), a.saveExample()]);
      if (await a.status() !== 'pending') throw new Error();
      console.info(label, 'ready for cold restart');
      return;
    }

    step = 'restart and isolation';
    if (await a.status() !== 'pending' || !await a.readRefreshToken()) throw new Error();
    if (await b.status() !== 'empty' || await b.readRefreshToken() !== null) throw new Error();

    step = 'pending sign-out';
    if (await a.signOut() !== 'pending' || !await a.readRefreshToken()) throw new Error();
    if (await a.status() !== 'pending') throw new Error();

    step = 'independent encryption keys';
    await b.saveExample();
    const keyA = await SecureStore.getItemAsync(first.key);
    const keyB = await SecureStore.getItemAsync(second.key);
    if (!keyA || !keyB || keyA === keyB) throw new Error();
    await protect(first.key, keyB);
    try {
      if (await a.status() !== 'locked') throw new Error();
    } finally {
      await protect(first.key, keyA);
    }
    if (await a.status() !== 'pending') throw new Error();

    step = 'sign-out cleanup';
    await a.signOut(true);
    if (!await cleared(first) || await b.status() !== 'pending') throw new Error();

    step = 'missing key';
    await SecureStore.deleteItemAsync(second.key);
    if (await b.saveExample() !== 'locked' || await b.signOut() !== 'locked') throw new Error();
    if (await SecureStore.getItemAsync(second.key) !== null) throw new Error();
    await protect(second.key, keyB);
    if (await b.status() !== 'pending') throw new Error();

    step = 'confirmed reset';
    await SecureStore.deleteItemAsync(second.key);
    await b.signOut(true);
    if (!await cleared(second) || await b.saveExample() !== 'pending') throw new Error();
    await b.signOut(true);
    if (!await cleared(second)) throw new Error();
    console.info(label, 'passed restart, isolation, sign-out and key recovery');
  } catch {
    console.error(label, 'failed at', step);
  }
}
