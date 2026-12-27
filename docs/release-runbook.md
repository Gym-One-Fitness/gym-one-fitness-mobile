# Internal Test build runbook

Mobile [#6](https://github.com/Gym-One-Fitness/gym-one-fitness-mobile/issues/6) · [Test environment plan](https://github.com/Gym-One-Fitness/gym-one-fitness-docs/blob/main/docs/staging.md) · [Release safeguards](https://github.com/Gym-One-Fitness/gym-one-fitness-docs/blob/main/docs/security-operations.md#release-safeguards) · [Release manifests](https://github.com/Gym-One-Fitness/gym-one-fitness-docs/blob/main/docs/release-manifests.md)

**Internal Test builds only.** This runbook covers traceable internal iOS and Android builds for fictional accounts. It does not authorise a production build, store submission, public tester link, live payment, entry or notification integration, or real member data. The automation and local checks are implemented; live EAS, signing, installation and Test-backed evidence remain **unverified** until the project owner supplies the protected credentials and API #11 supplies the Test service registrations.

## Ownership and protected configuration

The project owner is the sole accountable operator for the Expo/EAS account, Apple distribution certificate and provisioning profile, Android signing key, recovery material, device registration and tester access. Record the credential owner, private expiry date, renewal date and access review privately; never put credential values, raw profiles, signing keys, private testers or install links in this repository, tickets, logs or build evidence.

The owner must configure these GitHub and EAS controls before the first live build:

1. **Protected GitHub environment `test`** in this repository. On 27 December 2026 the environment was created with required reviewer `FahmidulHaque97` (`prevent_self_review: false`) and a custom deployment branch policy allowing only `test`. No secret or variable is configured yet. The owner must add `EXPO_TOKEN` as an environment secret, not a repository or organisation-wide secret. The token should be scoped to the intended Expo account and project and must not have Production or unrelated-service access. The first live build stays blocked until the owner supplies the secret, public variables and EAS setup below.
2. **Protected branches** on `test` and `dev` keeping the required `verify` check from `Mobile quality`. Do not make `Engineering evidence` or any manual metadata job a substitute for application verification.
3. **Public Test configuration in two places with identical values.** The protected workflow maps GitHub environment `test` variables into the build steps so local EAS config evaluation sees them; the remote EAS build reads the same names from EAS environment `test` (selected by the `test` profile). Configure the following public values in **both** GitHub environment variables and EAS `test` environment variables. They are safe to embed in the app; secrets and private credentials must never be placed in any of them:
   - `EAS_PROJECT_ID` — UUID of the Expo project linked to this repository; it becomes `extra.eas.projectId` in the app config required for non-interactive linking. `eas init` cannot edit a dynamic `app.config.ts`, so the owner supplies this UUID as reviewed public configuration;
   - `EAS_OWNER` — optional Expo account or organisation that owns the project if the token account is not sufficient to resolve it; it becomes the top-level app config `owner`;
   - `EXPO_PUBLIC_API_ORIGIN` — HTTPS API origin supplied by API #11;
   - `EXPO_PUBLIC_OIDC_ISSUER` — HTTPS issuer/discovery origin supplied by API #11;
   - `EXPO_PUBLIC_OIDC_CLIENT_ID` — the public Test mobile client registration;
   - `EXPO_PUBLIC_REDIRECT_URI` — exactly `gymonefitness-test://oidc/callback`;
   - `EXPO_PUBLIC_POST_LOGOUT_REDIRECT_URI` — exactly `gymonefitness-test://oidc/signed-out`.
4. **EAS credentials:** internal distribution uses Apple ad hoc distribution with registered test devices, and an Android keystore for the APK. Keep credentials in EAS, never in Git or workflow files. Confirm the EAS project linked by `EAS_PROJECT_ID` belongs to the token account/organisation and has no Production access configured for this workflow.
5. **Tester access:** invite testers through EAS internal distribution so links and builds are visible only to authorised testers. Do not publish EAS links in issues or commits.

The workflow uses GitHub environment `test`, not an unreviewed branch. If required reviewers, deployment branch restrictions or scoped `EXPO_TOKEN` are missing, stop and record the blocker rather than bypassing the environment or weakening branch protection.

## Build variants

`APP_VARIANT` selects the variant. `development` is the default; the protected workflow always builds `test`. Both variants can be installed on the same device because their identifiers and schemes differ.

| Setting | Development | Test |
| --- | --- | --- |
| `APP_VARIANT` | `development` | `test` |
| iOS bundle identifier | `uk.co.gymonefitness.mobile` | `uk.co.gymonefitness.mobile.test` |
| Android package | `uk.co.gymonefitness.mobile` | `uk.co.gymonefitness.mobile.test` |
| URL scheme | `gymonefitness` | `gymonefitness-test` |
| Sign-in callback | `gymonefitness://oidc/callback` | `gymonefitness-test://oidc/callback` |
| Post sign-out URI | `gymonefitness://oidc/signed-out` | `gymonefitness-test://oidc/signed-out` |
| API and issuer | loopback HTTP defaults in Development, overridable by public environment values | HTTPS values supplied by API #11; missing or insecure values fail the configuration |
| Distribution | internal development client | internal Test APK and ad hoc iOS build |

Only the named public settings are included in `extra.auth`; `EAS_PROJECT_ID` is public and exposed as `extra.eas.projectId`, and optional `EAS_OWNER` as the top-level `owner`. Never add tokens, client secrets, session/database secrets, passwords or private signing material to `app.config.ts`, `eas.json`, `.env.example` or the bundle. The configuration test checks the dev/default identifiers, the distinct Test identifiers, exact callback URIs, HTTPS requirements, EAS project/owner validation, missing values and unsupported variants.

## Workflows and checks

`Mobile quality` (`quality.yml`) runs on every pull request and on pushes to `dev` and `test`. Its read-only `verify` job runs:

```sh
npm ci
npm run check
npm test -- --preset jest-expo/android
node --test .github/scripts/check-pr.test.mjs
npm run api:verify
npm run release:check
npm run release:test
npm audit --omit=dev --audit-level=critical
```

The checks have no EAS, signing, deployment or other repository secrets. `actions/checkout` uses `persist-credentials: false`; all workflow files (`quality.yml`, `internal-build.yml` and `engineering.yml`) pin their actions to commit SHAs. `npm run api:verify` checks `openapi.rev`, the approved `openapi.json` digest and generated-client drift. `npm run release:check` validates the EAS profiles and scans tracked source for credential files and secret content. `npm run release:test` tests those guards, workflow boundaries and build-evidence sanitisation. `npm audit --omit=dev --audit-level=critical` reports all advisories and fails critical ones; current high advisories are recorded below and need an owner decision before relying on a live build.

`Mobile internal Test build` (`internal-build.yml`) triggers only on a push to the protected `test` branch. Its `verify` job repeats the same checks without secrets. The `build` job then waits for the protected GitHub environment `test` and owner approval, installs locked dependencies with `npm ci` so EAS can resolve Expo plugins, installs pinned `eas-cli@28.5.0`, checks that the protected Test configuration values are present, and runs `eas build --profile test` for iOS and Android with the environment-scoped `EXPO_TOKEN` and public variables. No pull request, `workflow_dispatch`, untrusted branch or other workflow receives that token.

The release evidence written by the build job includes repository, commit, ref, workflow run link, variant and `internal` distribution channel, contract pin, `.nvmrc` Node version, lockfile SHA256, one EAS build ID and any EAS-reported expiry date per platform. It is added to the GitHub job summary and uploaded as the short-retention `mobile-test-build-evidence-<run-id>` artifact. A separate check fails the job if both platforms are not finished with build IDs, even when an EAS command exits without usable JSON; raw EAS JSON is not published, only the sanitised record is retained. Never add raw signing profiles, tokens, install links or tester details to the record.

For a deliberately failing or disposable untrusted change, confirm that `verify` fails and that no `Mobile internal Test build` run, EAS build ID or distribution change appears. Confirm protected-environment access is refused without owner approval; inspect EAS project activity independently. Repeat the authorised build only after the review and required checks pass.

## Build and distribute a Test candidate

Prerequisites: the reviewed change is merged into `dev`; the formal `dev` → `test` promotion is reviewed and merged under branch protection; API #11 supplies the Test origins and registered public client; the owner has set `EXPO_TOKEN` and the public variables (including `EAS_PROJECT_ID`) in the protected GitHub environment and the matching public variables in EAS environment `test`; owner environment approval and EAS credentials are available. Promotion to `test` does not require a release manifest.

1. Merge the approved `dev` → `test` pull request. The push of the exact reviewed commit starts `Mobile internal Test build`.
2. Wait for `verify` to pass. If any check fails, no build job or EAS request is made.
3. The owner reviews the pending `test` environment deployment and approves only that exact commit. Reject or cancel approval if the commit, workflow file or environment changed unexpectedly.
4. The build job runs both platforms. If either fails or is unavailable, no complete evidence record exists; fix the problem through a reviewed change and repeat. Do not treat a partially built or cancelled platform as a successful release.
5. Read the job summary and `mobile-test-build-evidence-<run-id>` artifact. Confirm both platforms show `finished` and non-empty EAS build IDs; record the workflow run, build IDs, any expiry/provisioning-profile date from EAS or Apple and the sanitised outcome on mobile #6 and the Foundation evidence log. Do not copy install links into public records.
6. Follow [Install a Test build](#install-a-test-build) on a supported device. Record the actual device/OS, build ID, expiry/provisioning-profile validity, outcome and remaining unverified checks; provisioning-profile and build-retention expiry dates stay in the owner’s private credential inventory as well as any sanitised date recorded in evidence.

## Install a Test build

1. Confirm the tester is invited to the restricted EAS internal distribution group. Sign in to Expo with that account and open the Test build page for the recorded workflow revision; do not reshare direct install URLs.
2. **iOS:** register the tester's device with EAS ad hoc distribution if it is new. Install the signed internal build from its EAS page; if the provisioning profile does not include the device, the owner must add it and rebuild through the same approved workflow.
3. **Android:** download the internal APK from the same Test build page and allow installation from the approved source. Install it alongside the Development app; the package `uk.co.gymonefitness.mobile.test` and scheme `gymonefitness-test` are distinct.
4. Launch the app from the Test build and complete the Mobile #5 sign-in/callback and account journeys against the API #11 Test services. Use fictional accounts only. Record signed-out, account-read, denial, interruption, retry, sign-out and relaunch outcomes separately from simulator results.
5. If an existing Development build is installed, verify it remains untouched and that Test links use `gymonefitness-test://`. Uninstall only when performing a rollback or credential rotation that requires a clean install. Record any provisioning-profile, device-registration, build-retention or distribution-link expiry in the private inventory; the build evidence records an EAS-reported expiry when supplied and marks it `not supplied` otherwise, in which case the owner records it separately before distribution.

**Launch smoke flow:** `.maestro/smoke.yaml` is the initial launch/signed-out smoke target for the Test app ID. Run `npm run test:e2e` only where Maestro and a supported build/simulator are available. The full account, denial, callback and accessibility flow depends on the Mobile #5 implementation and must be recorded there; do not claim those journeys from this launch smoke flow.

## Rolling back and cancelling

- **Cancel before distribution:** GitHub cancellation stops the job; cancel the queued or running build for the affected commit with `eas build:cancel <build-id>` (or the EAS dashboard). A cancelled build has no installable artifact and must not be reported as a successful build.
- **Failed or withdrawn build:** preserve the build ID and redacted error, withdraw access to the failed link where the provider permits, and keep the last compatible reviewed Test artifact available only to authorised testers. Rebuild from a reviewed, compatible revision and assign a new build ID. Do not rewrite build records or silently swap a signing credential under an existing build ID.
- **Application rollback:** use the previous compatible EAS internal build ID for the same variant and source compatibility. The owner authorises rollback and reopening after confirming the previous build still installs and reaches the intended Test state. Record the before/after build IDs. Never point testers at Production or remove the protected workflow as a shortcut.
- **Provider outage or quota:** record the blocked build, keep the last verified build if it remains compatible, and wait for owner decision. Do not add unreviewed credentials or ad hoc signing files to bypass the workflow.

## Credential expiry, revocation and recovery

Rehearse recovery with fictional data only. Stop promotion and cancel affected queued/running builds immediately; revoke access from the provider console before rebuilding. Do not reuse an exposed credential or overwrite signing history. Keep the old build ID and the replacement build ID in the sanitised record.

| Credential or event | Contained action and recovery | Verification before reopening |
| --- | --- | --- |
| `EXPO_TOKEN` expires or is exposed | Remove the `EXPO_TOKEN` secret from the GitHub environment or replace it with a newly scoped owner token; revoke the old token in Expo. Cancel any run that could have used it. | The old token is rejected (`eas whoami` fails); the new token works only in the protected `test` environment job; repository/PR jobs still contain no secret; a new approved build produces a new commit-traceable build ID. |
| Apple distribution certificate or provisioning profile expires or is compromised | Cancel queued/running builds. Revoke the affected certificate/profile in the Apple Developer account, remove its EAS credential, and issue a replacement certificate/profile for the intended project only. Withdraw affected EAS build links or distribution access where supported; if an already-distributed IPA cannot be remotely withdrawn, record it, restrict tester access, notify testers to remove it, and rebuild with a new build ID. | Old signing material is rejected by the provider; a new internal build installs on a registered device; new provisioning includes only intended devices; old links are inaccessible or explicitly recorded as untrusted with owner decision. Never reuse the revoked signing material. |
| Android signing keystore expires or is compromised | Cancel builds and revoke download access. In EAS, replace the Android keystore with a newly generated key; never reuse the exposed keystore. Because an installed APK cannot be cryptographically revoked, instruct testers to uninstall the old Test app and install the new build with a new build ID; if the package identity must remain, confirm clean installs and record the residual risk/owner decision. Withdraw affected links where possible. | Old keystore no longer signs new builds; the new build installs after clean uninstall and reaches the documented Test state; build ID is traceable to the approved revision; residual risk and any package change are recorded privately and in sanitised evidence. |
| EAS account, Apple account or recovery access is lost | Owner uses the tested account recovery route, rotates credentials, removes lost sessions/tokens and restores the protected environment only after confirming the account owner. | Recovered operator can approve and build; former access is rejected; no credential or tester detail appears in logs. |
| Suspicious log, source map, native configuration or archive contents | Stop distribution and promotion, cancel in-flight builds, revoke any credential found, preserve minimal redacted evidence and scan the affected source/config/artifact directories with `npm run release:check` and `node scripts/check-release-policy.mjs --artifacts <extracted-dir>`. Quarantine affected testers' install links and follow the [incident response](https://github.com/Gym-One-Fitness/gym-one-fitness-docs/blob/main/docs/security-operations.md#respond-to-an-incident). | Secret is invalidated first; scan and fresh source/config checks pass; new build ID from a new revision is distributed; affected old build is withdrawn or marked untrusted; incident record records what was exposed, containment, notification decision and owner approval to reopen. |

Expiry reminders, private credential inventory, exact provider console actions and recovery dates stay with the owner outside the repository. Evidence in tickets and audit records is limited to the sanitised build IDs, revision, workflow link, commands, observed results and unresolved risks.

## Dependency and scanner status

Supported toolchain: Node `22.21.0` from `.nvmrc`, npm with the locked `package-lock.json`, Expo SDK 58.1.3 with React Native 0.88.2, and `eas-cli@28.5.0` in the protected build job. Depend on lockfile installs (`npm ci`), not floating upgrades; review Expo dependency diagnostics separately as recorded in the [mobile guide](README.md#prepare-a-checkout).

On 27 December 2026, local `npm audit --omit=dev` reported 23 moderate and 2 high production advisories through `react-native-svg` → `css-select` → `domutils`/`css-what`, with no automatic fix offered; the all-dependency audit output varied between 6 and 7 high advisories across commands, so record counts with the exact command and date rather than relying on a fixed total. `npm audit --omit=dev --audit-level=critical` passes (no critical advisories) and still prints the findings. The owner must review or track these production high advisories before treating a live distribution as risk-accepted; do not suppress the audit or force an unsafe dependency change solely to make the report green.

`npm run release:check` fails on tracked secret-style filenames (`.env` except `.env.example`, `*.p8`, `*.p12`, `*.key`, `*.mobileprovision`, `*.jks`, `credentials.json`, `google-services.json`, `GoogleService-Info.plist`), private-key blocks, GitHub/Expo token patterns and unsafe EAS profiles. `node scripts/check-release-policy.mjs --artifacts <extracted-dir>` scans an extracted build directory for the same credential patterns. These automated checks are necessary but not sufficient: they skip binary or very large tracked files and use a focused pattern list, so inspect built logs, source maps, native configuration, archive contents and EAS provider activity manually as part of the live evidence before release; any hit blocks distribution until contained and rebuilt.

## Live evidence still required

The following checks cannot be completed in a repository-only change without owner credentials, devices, API #11 Test services and the Mobile #5 account implementation. They are **unverified**, not passed:

- AC2 — an approved Test revision actually produces iOS and Android internal builds with recorded EAS build IDs and embedded public Test configuration;
- AC3 — a deliberately failing check or disposable untrusted change is refused and protected environment access is denied in the live GitHub/EAS configuration, with existing build IDs unchanged; repeat an authorised build;
- AC4 — live build logs, source maps, native configuration and archive contents are inspected and contain no credentials, secrets or private signing material;
- AC5 — installation on supported physical iOS and Android devices, launch, signed-out/account/denial/sign-out journeys against Test, plus the Mobile #5 native callback/accessibility observations; simulator results stay separate;
- AC6 — owner-operated rotation/recovery is rehearsed with disposable credentials and recorded with rejection and replacement build evidence.

AC1 is local/CI-verifiable and is evidenced by the workflow commands and tests on the implementation commit. Implementation and local checks do not substitute for the live evidence above.
