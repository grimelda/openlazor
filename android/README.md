# OpenLazor for Android

A [Trusted Web Activity](https://developer.chrome.com/docs/android/trusted-web-activity): the app opens
https://grimelda.github.io/openlazor/ full screen in Chrome's engine, so Web Bluetooth works like on a laptop
and every website update reaches the app without a new APK.

- Built by `.github/workflows/android.yml` on every change under `android/`; the APK is attached to the
  **android-latest** release.
- Signed with `openlazor-debug.keystore` (in this folder, password `android`) so each build installs over the
  previous one. To use a private key instead, add repository secrets `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`,
  `KEY_ALIAS`, `KEY_PASSWORD`.
- Without a verified domain Chrome shows a small address bar at the top. To hide it, publish
  `assetlinks.json` (this folder) at `https://grimelda.github.io/.well-known/assetlinks.json`, which needs a
  repository named `grimelda.github.io` (GitHub Pages user site).
