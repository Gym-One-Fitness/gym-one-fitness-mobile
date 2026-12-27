# Device storage

[Mobile #4](https://github.com/Gym-One-Fitness/gym-one-fitness-mobile/issues/4) covers the local storage foundation for OFF-001–OFF-004, AUTH-017 and SEC-003. Mobile #5 adds the authenticated refresh credential under the same account scope while preserving the fictional preview. Server-side revocation, workout logging, permission checks on reconnect and uploads remain separate work.

## Account boundaries

The [preview screen](../features/foundation/AccountScreen.tsx) uses fictional IDs in the `preview` environment. The native checks use a separate namespace. When connecting the [account client](../api/README.md), use the stable ID from the [account contract](https://github.com/Gym-One-Fitness/gym-one-fitness-docs/blob/main/contracts/README.md#foundation-account-read) and the environment. A hash of both inputs selects a database filename and two SecureStore items. Each database has a random 32-byte key. Only the authentication client should read refresh credentials. Keep credentials out of React state, logs and SQLite. Never save health reports in this cache.

Mobile #5 adds `clearRefreshToken` for remote rejection or replay: it removes only `gym.<hash>.refresh` and the session index metadata, leaving the encrypted database and key intact so pending unsynchronised entries are not silently discarded. Explicit sign-out still checks pending data and requires confirmed discard before deleting the refresh credential, database and key. The session index stores only the environment, hashed scope, original sign-in time and last refresh time — never plaintext account IDs or tokens.

The storage module serialises access and closes each SQLCipher connection after use. It requires a cipher before creating a table. Repeating **Save example entry** uses the same row ID. Sign-out checks for pending entries again before removing the refresh credential, database and key.

If the file exists but the key is missing or cannot unlock it, the app preserves the file. **Try again** checks for access without replacing the key. **Sign out** warns that local data may include unsynchronised changes. **Keep data and stay signed in** cancels deletion. **Discard and sign out** permanently removes local data for this account. A subsequent save creates a new key. A permanently lost key means the original entry cannot be recovered.

### Diagnose a preview failure

| Observation | What to check |
| --- | --- |
| A saved example appears to be missing | Return to the original fictional account on the same installation. Back and account switching leave its entry in place. Saving twice still shows one pending entry. There is no server copy. |
| The account is locked | Preserve the installation and cancel deletion. Retry with the original key available. Reinstalling the app or clearing device storage can lose the only copy. |
| Saving fails on a new build | Check that the installed development client was rebuilt with SQLCipher from [app.config.ts](../../app.config.ts). A Metro restart alone cannot add a native module. Storage refuses to write an unencrypted entry. |

Report the platform, build, action and visible state. Keep database files, key material and credential values off the issue.

## Repeat the native checks

Install the [development builds](../../README.md#launch-locally) first. Start a dedicated Metro session from the mobile repository on a free port. Use a simulator and an emulator with only fictional data.

```sh
CI=1 EXPO_PUBLIC_STORAGE_CHECK=1 npm start -- --localhost --port 8084
```

In another terminal, run the commands for each platform twice. Wait for Metro to report `ready for cold restart` before the second launch. Expect `passed restart, isolation, sign-out and key recovery` on the second launch. The check clears its own fixtures on success. Stop Metro and restart with `npm start` afterwards.

```sh
# iOS
xcrun simctl launch --terminate-running-process booted uk.co.gymonefitness.mobile --initialUrl http://127.0.0.1:8084

# Android
adb -e reverse tcp:8084 tcp:8084
adb -e shell am start -W -S -a android.intent.action.VIEW -d 'exp+gym-one-fitness-mobile://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8084' uk.co.gymonefitness.mobile
```

### Results on 14 December 2026

Both the iPhone 17 simulator on iOS 26.5 and the Pixel 9 emulator on Android API 37 passed the following checks in native debug builds.

- The pending entry and a fictional refresh credential survived process termination. The database had no plaintext SQLite header.
- The second account saw neither the first entry nor its credential. Its key could not unlock the first database.
- Unconfirmed sign-out preserved pending data. Confirmed sign-out removed the first database, key and credential and left the second entry intact.
- Removing the second key blocked saving and unconfirmed deletion. Restoring the key made the original entry readable again. Confirmed deletion allowed a fresh save.

Run `npm run check` and `npm test -- --preset jest-expo/android` for the automated storage and screen tests. These use mocked native services. Only the development builds exercise SQLCipher and SecureStore on each platform.
