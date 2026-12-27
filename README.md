# Gym One Fitness · Mobile

The internal v0.1 shell runs on iOS and Android with React Native, Expo development builds, TypeScript and Expo Router. **Sign in** previews a fictional account locally. It accepts no credentials and makes no account request. Staging sign-in belongs to [mobile #5](https://github.com/Gym-One-Fitness/gym-one-fitness-mobile/issues/5).

## Prepare a checkout

Start from `dev` for the internal build. Use Node 22.21.0 from [.nvmrc](.nvmrc) and npm. No environment file, signing secrets or backend are needed for the simulator and emulator. Run the following commands at the repository root. If you use a different Node version manager, select that version in place of `nvm use`.

```sh
nvm use
npm ci
npx expo install --check
npm run check
```

`npx expo install --check` compares the locked packages with Expo's current recommendations. On 25 December 2026 the [Foundation baseline](https://github.com/Gym-One-Fitness/gym-one-fitness-mobile/commit/5281f2c534a7b04214e89670d9c496576d85ec81) reported eight version mismatches after a clean install. If this check fails, record the packages and versions, keep the locked install for comparison and run the remaining checks separately. Review dependency changes and native rebuilds in a dedicated update.

`npm run check` runs TypeScript, ESLint, [UI dependency checks](tests/architecture.test.cjs) and the default Jest preset. Also run `npm test -- --preset jest-expo/android` for Android. See the [engineering handoff](.github/ENGINEERING.md) and [build verification instructions](AGENTS.md) before submitting a change.

| To investigate | Start here | Check |
| --- | --- | --- |
| Navigation, Back and cancelled loading | [Expo Router routes](src/app) and [Foundation screens](src/features/foundation) | [Shell tests](tests/shell.test.tsx) |
| Busy controls, validation and accessible names | [Shared UI](src/ui) | [Control tests](tests/controls.test.tsx) |
| A pending entry, a locked database or interrupted sign-out | [Account storage](src/database/accountStorage.ts) | [Storage tests](tests/storage.test.tsx) and [native restart checks](src/database/README.md#repeat-the-native-checks) |
| The future authenticated request | [Account client guide](src/api/README.md) | Generate against the approved contract in a disposable checkout. The preview works without this step. |

## Build variants and internal Test builds

[Mobile #6](https://github.com/Gym-One-Fitness/gym-one-fitness-mobile/issues/6) sets up internal iOS and Android builds for Foundation Test. **Live EAS builds, signing, device installation and Test-backed journeys are unverified** until the project owner configures the protected credentials and API #11 supplies the Test services. See the [internal Test build runbook](docs/release-runbook.md) for setup, evidence, rollback and credential recovery.

`APP_VARIANT` selects the variant. Development keeps `uk.co.gymonefitness.mobile` and `gymonefitness://`; Test uses `uk.co.gymonefitness.mobile.test` and `gymonefitness-test://oidc/callback` plus `gymonefitness-test://oidc/signed-out`. Both can be installed together. Test builds require all public `EXPO_PUBLIC_*` settings, HTTPS origins and the Expo project UUID in `EAS_PROJECT_ID`; only public configuration is embedded. The protected GitHub environment `test` and EAS `test` environment both need the same public values for config evaluation and remote build. Never put tokens, secrets or private signing material in `EXPO_PUBLIC_*`, `.env` files, `app.config.ts` or `eas.json`. See the [runbook](docs/release-runbook.md#ownership-and-protected-configuration) for the required owner configuration.

```sh
npm run api:verify
npm run release:check
npm run release:test
```

`npm run release:check` validates the internal-only EAS profiles and scans tracked files for credential filenames and secret content. `npm run release:test` tests those guards, the workflow boundaries and build-evidence sanitisation. `Mobile quality` runs these checks plus generated-client drift on every pull request and on pushes to `dev` and `test`. Only a push to the protected `test` branch runs `Mobile internal Test build`, and its EAS job requires the protected GitHub `test` environment and owner approval.

## Launch locally

Use the development client for native modules including SQLCipher. The first build generates the ignored native project and downloads dependencies. Keep Metro running while using the app.

### iOS simulator

Install Xcode with an iOS simulator runtime and CocoaPods. Select a simulator when prompted.

```sh
npm run ios -- --device
```

If CocoaPods reports that ReactNativeCore fell back to a source build, check network access and run `(cd ios && pod install)` again. With the precompiled Expo modules, confirm `React-Core-prebuilt` appears in `ios/Podfile.lock` before rebuilding. Otherwise the app can exit on launch with a missing `React.framework`.

### Android emulator

Install JDK 17 and the Android SDK with platform 37, Build Tools 37.0.0, platform tools and an emulator image. Set `ANDROID_HOME` and put its `platform-tools` and `emulator` directories on your path. Start a virtual device in Android Studio, then run the following command.

```sh
npm run android -- --device
```

For local testing over USB or an emulator, you can decline nearby-device discovery and use `adb -e reverse tcp:8081 tcp:8081` on the emulator with Metro on port 8081.

If Metro is already running for the other platform, add `--no-bundler` to the second launch. For subsequent JavaScript changes, use `npm start` and press `i` or `a` to reopen an installed build. Regenerate the relevant native project after changing native plugins or dependencies, then rebuild. Keep native configuration in `app.config.ts` because regeneration replaces local native edits.

## Check a cold start

After opening the development build against Metro once, leave Metro running. With one simulator or emulator running, use the corresponding pair of commands. On Android, map Metro's port to the emulator and reopen the development client URL so a cold start opens the shell instead of the Expo launcher.

```sh
# iOS
xcrun simctl terminate booted uk.co.gymonefitness.mobile
xcrun simctl launch booted uk.co.gymonefitness.mobile

# Android
adb -e reverse tcp:8081 tcp:8081
adb -e shell am force-stop uk.co.gymonefitness.mobile
adb -e shell am start -W -a android.intent.action.VIEW -d 'exp+gym-one-fitness-mobile://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8081' uk.co.gymonefitness.mobile
```

1. Confirm **You’re signed out** and **Sign in** appear with no account details.
2. Choose **Sign in**, then **Back** during loading. The account must stay closed.
3. Repeat and wait for **Account loaded**. Check the fictional ID wraps. Back should return directly to sign-in.
4. Repeat and choose **Sign out**. System Back must not restore the preview.
5. Open an unknown route such as `gymonefitness://missing` and use **Return to sign in**.

[Mobile #2](https://github.com/Gym-One-Fitness/gym-one-fitness-mobile/issues/2) covers APP-001 and MOB-001. See the [requirements](https://github.com/Gym-One-Fitness/gym-one-fitness-docs/blob/main/requirements.md), [Foundation screen conventions](https://github.com/Gym-One-Fitness/gym-one-fitness-docs/blob/main/design/README.md) and [shared API contracts](https://github.com/Gym-One-Fitness/gym-one-fitness-docs/tree/main/contracts).

## Accessible foundation controls

[Mobile #3](https://github.com/Gym-One-Fitness/gym-one-fitness-mobile/issues/3) covers APP-002 and ACC-001–ACC-004. The shared controls in [src/ui](src/ui) use a local copy of the [proposed Foundation tokens](https://github.com/Gym-One-Fitness/gym-one-fitness-docs/blob/31cb5e564b4bfdbe14a9c793c972be0749be9b82/design/tokens.json). Keep the snapshot in sync when adopting a new design revision.

From **You’re signed out**, open **Preview options**. Choose **Follow system**, **Light** or **Dark** for this app session. Select a fictional failure to exercise its recovery action.

| Example | Expected result |
| --- | --- |
| Connection error | **Try again** stays in place and becomes busy while one retry runs. Success moves focus to **Account loaded**. |
| Sign-in required | The previous ID stays hidden. **Sign in** loads the fictional account. |
| Access denied | **Sign out** returns to the signed-out screen without exposing an ID. |

The reusable text field accepts a label, hint, correction and native input ref. Forms should focus the first invalid field through its ref on submission. The preview requires no credentials. Run `npm run check` and `npm test -- --preset jest-expo/android` for both test presets.

### Device observations · 14 December 2026

- iPhone 17 simulator, iOS 26.5. The app connected to Metro and stayed running with dark appearance and the largest accessibility text setting.
- Pixel 9 emulator, Android API 37. The accessibility tree exposed named buttons and the selected appearance. The Back label initially wrapped at default scale. After the layout fix the control measured 64 × 48 logical units. A double tap on **Try again** reached the account. At 200% text the full fictional ID occupied two lines and **Sign out** remained available.
- Automated tests check focus events, loading and retry announcements, error recovery, button states and field validation. Manual VoiceOver and TalkBack speech, swipe order and visual clipping checks remain open. Use the [manual acceptance steps](https://github.com/Gym-One-Fitness/gym-one-fitness-docs/blob/31cb5e564b4bfdbe14a9c793c972be0749be9b82/design/README.md#manual-acceptance) before sign-off.

## Encrypted storage preview

[Mobile #4](https://github.com/Gym-One-Fitness/gym-one-fitness-mobile/issues/4) adds a fictional pending entry to the local account preview. Rebuild the native client after installing the dependencies.

1. Choose **Sign in** and **Save example entry**. Close the app, relaunch it and sign in again. The pending entry should still be there.
2. Choose **Switch fictional account**. The second account starts empty. Switch back to see the first entry again.
3. Choose **Sign out**. The warning explains that the entry has not synced and will be permanently deleted. Choose **Keep data and stay signed in** to cancel or **Discard and sign out** to clear this account on the device. Back from the preview leaves the saved entry in place.

See [device storage](src/database/README.md) for the CLI checks, key recovery and results. The preview does not upload data or contact an identity service.

## Rights and permissions

All rights reserved. See [LICENSE](LICENSE). Commercial use and general
reuse require a separate written agreement with the relevant rights
holder. Third-party components retain their own terms. Public visibility
also remains subject to GitHub's platform terms.
