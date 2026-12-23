# Mobile build verification

Use quick CLI checks to verify iOS and Android builds. Do not take screenshots or use image comparisons for build verification.

Run `npm run check` for code changes. For a cold start, use `xcrun simctl` or `adb` to launch the app, confirm the process stays running and check Metro or app logs for errors. Report any checks you could not complete.

## Engineering changes

Read the [engineering handoff](.github/ENGINEERING.md), repository README and workspace instructions before editing. Claim an open milestone issue. Record the audit ID as a public cross-reference, starting revision and implementation plan on the issue. Keep prompts, register details and sensitive material out of this public repository. Use one issue branch from origin/dev and a draft PR to dev. Do not push directly to shared branches.

Post issue updates at milestones, blockers, verification, review and release. Preserve unrelated work. Use fictional fixtures and include AI-Audit and AI-Agent trailers on implementation commits. Run `npm run check`, the Android Jest preset and `node --test .github/scripts/check-pr.test.mjs`. Require a fresh independent review of the exact revision under the owner review policy; documentation-only changes may record the exemption. Never approve your own changes or merge a promotion as an implementation agent.
