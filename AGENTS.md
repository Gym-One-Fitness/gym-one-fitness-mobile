# Mobile build verification

Use quick CLI checks to verify iOS and Android builds. Do not take screenshots or use image comparisons for build verification.

Run `npm run check` for code changes. For a cold start, use `xcrun simctl` or `adb` to launch the app, confirm the process stays running and check Metro or app logs for errors. Report any checks you could not complete.
