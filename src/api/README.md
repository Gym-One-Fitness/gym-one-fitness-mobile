# Foundation account client

The [mobile shell](../../README.md) simulates the account journey locally. The API implements [the approved `GET /api/v1/account` contract](https://github.com/Gym-One-Fitness/gym-one-fitness-docs/blob/3df17fe32503405dbd25476b939d71742e11cf6c/contracts/v1/openapi.json). Connecting a signed-in development build to it belongs to [mobile #5](https://github.com/Gym-One-Fitness/gym-one-fitness-mobile/issues/5).

## Pinned snapshot and generated client

Mobile #6 tracks the approved contract snapshot in `openapi.json`, its pinned docs revision `3df17fe32503405dbd25476b939d71742e11cf6c` in `openapi.rev`, and the committed Orval output in `src/api/generated/gymOne.ts`. Run these from the mobile root after `npm ci`:

```sh
npm run api:verify
npm run api:generate
```

`npm run api:verify` checks the revision pin and snapshot SHA256 and runs `orval --outdated` to detect drift between the snapshot and generated output. If you regenerate, use only the pinned snapshot from the [shared handoff](https://github.com/Gym-One-Fitness/gym-one-fitness-docs/blob/main/contracts/README.md#pin-and-verify-a-revision): update the snapshot, pin and generated output together in a reviewed change, never from a moving branch or a running server's latest schema. `orval` generates `getCurrentAccount` and `useGetCurrentAccount` in `src/api/generated/gymOne.ts`; check the relative path `/api/v1/account` and run `npm run typecheck`.

## Before using the generated code

- Supply the correct environment's API origin and bearer access token at request time outside the generated file. Keep credentials out of query keys, SQLite, logs and error messages.
- The default query key contains only the route. Scope reads to the current environment and session, cancel outstanding work and clear private results on sign-out or account change. A late success must never restore the previous account.
- Check the HTTP status before displaying data. On `200`, treat `accountId` as an opaque string. On `401`, clear private content and offer sign-in. On `403`, clear it and offer sign-out. A connection failure can offer a single retry. The [preview options](../../README.md#accessible-foundation-controls) exercise the interface for these states.
- Verify actual system-browser sign-in, cancellation, expired credentials, access denial and account switching on both platforms before reporting an authenticated result. Compare the ID with the web client in the same isolated environment.
