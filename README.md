# Gym One Fitness · Mobile

The internal v0.1 app runs on iOS and Android with React Native, Expo development builds, TypeScript and Expo Router. In live development builds **Sign in** opens the system browser for the local Duende IdentityServer using authorisation code + PKCE, then reads `GET /api/v1/account`. The local fictional preview remains available through **Preview options** or when live auth is not configured.

## Prepare a checkout

Start from `dev` for the internal build. Use Node 22.21.0 from [.nvmrc](.nvmrc) and npm. No environment file, signing secrets or backend are needed to run the preview or automated checks. Run the following commands at the repository root. If you use a different Node version manager, select that version in place of `nvm use`.

```sh
nvm use
npm ci
npx expo install --check
npm run check
```

`npx expo install --check` compares the locked packages with Expo's current recommendations. On 25 December 2026 the [Foundation baseline](https://github.com/Gym-One-Fitness/gym-one-fitness-mobile/commit/5281f2c534a7b04214e89670d9c496576d85ec81) reported eight version mismatches after a clean install. If this check fails, record the packages and versions, keep the locked install for comparison and run the remaining checks separately. Review dependency changes and native rebuilds in a dedicated update.

`npm run check` runs TypeScript, ESLint, the generated-client drift check (`npm run api:verify`), [UI and route dependency checks](tests/architecture.test.cjs) and the default Jest preset. Also run `npm test -- --preset jest-expo/android` for Android and `node --test .github/scripts/check-pr.test.mjs` for the repository evidence checker. See the [engineering handoff](.github/ENGINEERING.md) and [build verification instructions](AGENTS.md) before submitting a change.

| To investigate | Start here | Check |
| --- | --- | --- |
| Navigation, Back and cancelled loading | [Expo Router routes](src/app) and [Foundation screens](src/features/foundation) | [Shell tests](tests/shell.test.tsx) |
| Busy controls, validation and accessible names | [Shared UI](src/ui) | [Control tests](tests/controls.test.tsx) |
| A pending entry, a locked database or interrupted sign-out | [Account storage](src/database/accountStorage.ts) | [Storage tests](tests/storage.test.tsx) and [native restart checks](src/database/README.md#repeat-the-native-checks) |
| The future authenticated request | [Account client guide](src/api/README.md) | Pinned contract, `npm run api:verify` and account response tests |
| The authenticated account and OIDC client | [Auth entry](src/features/auth/AuthEntry.tsx), [auth service](src/auth/authService.ts) and [OIDC client](src/auth/oidc.ts) | Config, OIDC, session and UI tests under `tests/` |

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

## Authenticated account (Mobile #5)

The narrower ticket scope in [mobile #5](https://github.com/Gym-One-Fitness/gym-one-fitness-mobile/issues/5) connects the internal development build to the local/disposable OIDC authority and API. Live hosted Test checks remain unverified until API #11 and Mobile #6 internal builds exist.

### Local development configuration

Development defaults to the local Compose loopback services and is overridable with public build variables. No client secret belongs in the app.

| Setting | Development default |
| --- | --- |
| API origin | `http://localhost:5100` |
| OIDC issuer / discovery | `http://localhost:5101` |
| Public client ID | `gym-mobile` |
| Sign-in callback | `gymonefitness://oidc/callback` |
| Sign-out callback | `gymonefitness://oidc/signed-out` |
| Native scheme / application IDs | `gymonefitness` · `uk.co.gymonefitness.mobile` |

On the iOS simulator, `localhost` reaches the host machine. On the Android emulator, first map both local services to the host and keep the issuer origin unchanged (`http://localhost:5101`):

```sh
adb -e reverse tcp:5100 tcp:5100
adb -e reverse tcp:5101 tcp:5101
```

Start the API, identity and PostgreSQL services using the [API local Compose guide](https://github.com/Gym-One-Fitness/gym-one-fitness-api#start-with-docker-compose). Request `openid`, `gym.api` and `offline_access`; the provider returns an access token capped to 15 minutes by the client, a rotating refresh credential stored only in SecureStore under the account/environment hash, and ID-token claims validated for exact issuer, audience, subject, nonce, issuance and expiry. Expo exposes the provider issuer in `discoveryDocument.issuer`; the client requires that exact nested issuer and same-origin metadata endpoints. Token exchange, refresh and revocation use direct same-origin requests with redirects rejected, so the TLS or loopback-origin token channel is the trust anchor for the decoded ID-token claims; the client does not perform separate JWT signature verification. Provider rejections such as HTTP 400 `invalid_grant` clear the local session credential, and revocation is confirmed only for HTTP 200.

Test builds require all public settings and distinct identifiers so Development and Test can coexist:

```sh
APP_VARIANT=test \
EXPO_PUBLIC_API_ORIGIN=https://<test-api-origin> \
EXPO_PUBLIC_OIDC_ISSUER=https://<test-issuer-origin> \
EXPO_PUBLIC_OIDC_CLIENT_ID=<public-test-client-id> \
EXPO_PUBLIC_REDIRECT_URI=gymonefitness-test://oidc/callback \
EXPO_PUBLIC_POST_LOGOUT_REDIRECT_URI=gymonefitness-test://oidc/signed-out \
npx expo start --dev-client
```

Test uses scheme `gymonefitness-test` and identifiers `uk.co.gymonefitness.mobile.test`; missing or non-HTTPS Test origins fail configuration. Set `EXPO_PUBLIC_AUTH_MODE=preview` in Development to leave live auth unconfigured and keep the fictional local preview. The preview routes remain reachable from **Preview options** in live builds.

### Session and failure behaviour

- Access tokens stay in memory. Refresh tokens are stored with `WHEN_UNLOCKED_THIS_DEVICE_ONLY` under the existing Mobile #4 `gym.<hash>.refresh` scope keyed by environment and the API-mapped account ID; no account ID, token or workout data is written to SQLite, query keys, deep links or logs.
- Refresh is single-flight per environment/account, rotates on every use, enforces 30-day inactivity and 90-day absolute limits from the original sign-in, and clears local credentials when the provider rejects a replay. Overlapping reads rejected for the same access token reuse any replacement token instead of rotating twice; late credentials from a cancelled or superseded operation are conditionally removed and revoked.
- Confirming sign-out immediately removes private account access and query caches, then clears local credentials and the session index before remote revocation and the end-session browser round trip, so a relaunch during pending remote confirmation cannot restore the former session. Remote confirmation requires an HTTP 200 revocation and the exact registered sign-out callback with the generated state correlation; failures remain visible. Local cleanup failures are reported with what may remain on the device, and pending unsynchronised entries still require explicit discard before deletion. Denied sessions likewise revoke the refresh token and end the identity session on sign-out. Remote 401/403 revocation clears the private view and credentials while preserving pending SQLite data for a safe local decision.
- Account reads map 200 to the single opaque `accountId`, 401 to sign-in-required, 403 to access-denied, and transport/5xx failures to a retryable connection state. Safe opaque `traceId` values from valid Problem Details responses are shown as accessible support references on failure screens. Late responses after sign-out, cancellation, account replacement or session expiry cannot restore, cache or clear the newer state.

### What is verified locally

`npm run check`, the Android Jest preset, `npm run api:verify` and `node --test .github/scripts/check-pr.test.mjs` cover contract pin/reproducibility, generated-client drift, OIDC callback/claim/discovery rejection, refresh races/rotation/replay, limits, sign-out/pending data, query-key/cache isolation and live-screen states with deterministic fixtures. Manual iOS/Android development builds, real system-browser callbacks, VoiceOver/TalkBack, enlarged text and hosted Test evidence remain unverified until run on the declared devices and infrastructure.

## Rights and permissions

All rights reserved. See [LICENSE](LICENSE). Commercial use and general
reuse require a separate written agreement with the relevant rights
holder. Third-party components retain their own terms. Public visibility
also remains subject to GitHub's platform terms.
