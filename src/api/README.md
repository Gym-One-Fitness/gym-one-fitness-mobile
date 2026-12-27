# Foundation account client

[Mobile #5](https://github.com/Gym-One-Fitness/gym-one-fitness-mobile/issues/5) connects the mobile app to the approved [`GET /api/v1/account` contract](https://github.com/Gym-One-Fitness/gym-one-fitness-docs/blob/3df17fe32503405dbd25476b939d71742e11cf6c/contracts/v1/openapi.json). The contract version is pinned in `openapi.rev`; `openapi.json` is the exact approved snapshot and `src/api/generated/gymOne.ts` is the committed Orval Fetch/TanStack Query output.

## Pin and generate

The approved Foundation revision is `3df17fe32503405dbd25476b939d71742e11cf6c`. Regenerate from the mobile repository root:

```sh
npm ci
npm run api:generate
npm run api:verify
```

`npm run api:verify` checks `openapi.rev` and the SHA-256 digest of `openapi.json`, then runs `orval --outdated` to fail when generated output drifts from the committed snapshot. `npm run check` includes this drift check. To update the pin, obtain owner approval for the new revision, update `openapi.rev`, `openapi.json` and the expected digest in `scripts/verify-api-client.mjs` together, and regenerate; never generate from a moving branch or a running server's latest schema.

## Request and query boundaries

- `src/api/http.ts` is the only request mutator. It allows the account operation only, supplies the configured API origin and bearer access token at call time, requests JSON with `no-store`, rejects redirects, and applies a bounded timeout and caller cancellation. Credentials never appear in generated files, URLs, query keys, logs or error text.
- `src/api/accountClient.ts` interprets HTTP status before rendering: `200` accepts only the strict `{ accountId }` UUID shape; `401` maps to sign-in required; `403` maps to access denied; malformed, unexpected or transport results map to a retryable unavailable state. Sanitized Problem Details `traceId` values are preserved and displayed as support references on failure screens.
- `accountQueryKey(environment, sessionId)` isolates TanStack Query data by environment and the opaque validated session identity. Orval's generated account query key uses `scopedAccountQueryKey` in `src/api/accountQueryScope.ts`, which reads the AuthProvider-published validated scope and throws when no scope is active, so generated hooks cannot share URL-only account keys across sessions. Account data is removed and outstanding requests cancelled on sign-out, denial, revocation or session change.

## Account lifecycle

The auth service keeps access tokens in memory and persists only the rotating refresh credential and hashed account scope metadata in SecureStore. Account mapping is verified against the API result before the credential is saved. Discovery requires Expo's exact `discoveryDocument.issuer` and same-origin endpoints; token, refresh and revocation requests reject redirects, validate the endpoint, and confirm revocation only on HTTP 200. ID-token claims are decoded over that trusted token channel without separate signature verification. End-session requires the exact post-logout callback with the generated state.

Refresh uses one in-flight request per environment/account and session epoch, rotates the stored credential, reuses a replacement token for overlapping rejected reads, applies the 15-minute access-token cap plus 30-day inactivity and 90-day absolute limits, and clears local credentials on provider rejection or replay. Pending encrypted local entries are preserved when credentials are invalidated remotely. Confirmed sign-out immediately removes private access and query data, cancels in-flight work, clears local credentials and the session index before remote revocation/end-session confirmation, cleans only credentials owned by the former operation, reports remote or local cleanup failures, and warns before discarding pending entries. Denied-session sign-out revokes the refresh credential and ends the identity session.
