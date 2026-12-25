# Foundation account client

The [mobile shell](../../README.md) simulates the account journey locally. The API implements [the approved `GET /api/v1/account` contract](https://github.com/Gym-One-Fitness/gym-one-fitness-docs/blob/3df17fe32503405dbd25476b939d71742e11cf6c/contracts/v1/openapi.json). Connecting a signed-in development build to it belongs to [mobile #5](https://github.com/Gym-One-Fitness/gym-one-fitness-mobile/issues/5).

## Try generation locally

Use a fresh, disposable checkout of mobile `dev` with the docs repository beside it. Run `npm ci` at the mobile root first. Check that `openapi.json` and `src/api/generated/` contain no work you need to keep. The generator can replace its output.

```sh
revision=3df17fe32503405dbd25476b939d71742e11cf6c
git -C ../gym-one-fitness-docs show "${revision}:contracts/v1/openapi.json" > openapi.json.tmp &&
  mv openapi.json.tmp openapi.json &&
  npm run api:generate
```

If Git cannot find the revision, check the sibling path and fetch the missing docs history. Stop until `git show` succeeds. Using a moving branch or a running server's latest schema can silently change the client being tested.

[Orval](../../orval.config.ts) generates `getCurrentAccount` and `useGetCurrentAccount` in `src/api/generated/gymOne.ts`. Check the relative path `/api/v1/account` and run `npm run typecheck`. Use `git check-ignore -v openapi.json src/api/generated/gymOne.ts` to confirm both files stay local. The [shared handoff](https://github.com/Gym-One-Fitness/gym-one-fitness-docs/blob/main/contracts/README.md#pin-and-verify-a-revision) describes the future `openapi.rev`, committed snapshot and CI regeneration check. Adopting that workflow requires reviewing the current ignore rules under mobile #5.

## Before using the generated code

- Supply the correct environment's API origin and bearer access token at request time outside the generated file. Keep credentials out of query keys, SQLite, logs and error messages.
- The default query key contains only the route. Scope reads to the current environment and session, cancel outstanding work and clear private results on sign-out or account change. A late success must never restore the previous account.
- Check the HTTP status before displaying data. On `200`, treat `accountId` as an opaque string. On `401`, clear private content and offer sign-in. On `403`, clear it and offer sign-out. A connection failure can offer a single retry. The [preview options](../../README.md#accessible-foundation-controls) exercise the interface for these states.
- Verify actual system-browser sign-in, cancellation, expired credentials, access denial and account switching on both platforms before reporting an authenticated result. Compare the ID with the web client in the same isolated environment.
