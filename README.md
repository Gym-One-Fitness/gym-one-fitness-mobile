# Gym One Fitness · Mobile

The internal v0.1 shell runs on iOS and Android with React Native, Expo development builds, TypeScript and Expo Router. **Sign in** previews a fictional account locally. It accepts no credentials and makes no account request. Staging sign-in belongs to [mobile #5](https://github.com/Gym-One-Fitness/gym-one-fitness-mobile/issues/5).

## Prepare a checkout

Use Node 22.21.0 from `.nvmrc` and npm. No environment file, signing secrets or backend are needed for the simulator and emulator.

```sh
nvm use
npm ci
npx expo install --check
npm run check
```

The last command runs TypeScript, ESLint and Jest. Tests use Expo Router and React Native Testing Library to exercise the actual routes in `src/app`. Screen content lives in `src/features/foundation`.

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

After opening the development build against Metro once, leave Metro running. With one simulator or emulator running, use the corresponding pair of commands.

```sh
# iOS
xcrun simctl terminate booted uk.co.gymonefitness.mobile
xcrun simctl launch booted uk.co.gymonefitness.mobile

# Android
adb -e shell am force-stop uk.co.gymonefitness.mobile
adb -e shell am start -W -n uk.co.gymonefitness.mobile/.MainActivity
```

1. Confirm **You’re signed out** and **Sign in** appear with no account details.
2. Choose **Sign in**, then **Back** during loading. The account must stay closed.
3. Repeat and wait for **Account loaded**. Check the fictional ID wraps. Back should return directly to sign-in.
4. Repeat and choose **Sign out**. System Back must not restore the preview.
5. Open an unknown route such as `gymonefitness://missing` and use **Return to sign in**.

[Mobile #2](https://github.com/Gym-One-Fitness/gym-one-fitness-mobile/issues/2) covers APP-001 and MOB-001. See the [requirements](https://github.com/Gym-One-Fitness/gym-one-fitness-docs/blob/dev/requirements.md), [foundation screen conventions](https://github.com/Gym-One-Fitness/gym-one-fitness-docs/blob/dev/design/README.md) and [shared API contracts](https://github.com/Gym-One-Fitness/gym-one-fitness-docs/tree/dev/contracts).
