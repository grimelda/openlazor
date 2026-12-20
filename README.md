# OpenLazor

A lightweight, login-free web app for **BLEAPP_xxxx Bluetooth laser projectors** (the devices sold with the "Lovely Draw" app). It runs in the browser over Web Bluetooth. There's no account, no cloud and no install.

## ▶ Try the draft: [grimelda.github.io/openlazor](https://grimelda.github.io/openlazor/)

> **Draft / work in progress.** The live site updates automatically with every push to `main`.

Open it in **Chrome or Edge** on a laptop (Mac/Windows/Linux) or **Chrome on Android**, and click **Connect laser**. Safari and iOS have no Web Bluetooth. On Android you can also install the [draft APK](https://github.com/grimelda/openlazor/releases/download/android-latest/openlazor.apk), which wraps the same site.

## What works now
- One-click connect (scan → handshake → ready, no vendor verification steps), auto-reconnect on reload
- **Master bar**: brightness, size, speed, step length, fade and run color speed, colors and color mixes, flow styles with icons
- **Library** with previews of the laser's own patterns and effects, your own banks, and import of step/bank/timeline files
- **Timeline** dashboard with per-timeline settings, step length factors and variance (LFO)
- **Sound mode**: calm, meditative reactions to the computer microphone
- Laser on/off, play any on-device preset (e.g. **Hotspot = library 7**), next/previous
- Look controls: brightness, RGB, speed, size, position, rotation, device play mode
- **Timelines** made of chapters (preset, seconds, pause, brightness, color, speed, size, rotation) that the app plays with per-chapter timing, saved in the browser and import/export as JSON
- **Device presets**: read the library list, play lists, effect steps and pattern points from the device, and download everything as JSON
- **Console**: raw protocol commands and a full decrypted packet log, for figuring out the rest

## Status
Draft. Tested on a BLEAPP_C98E; the protocol was reverse-engineered from the vendor app, so some channels are still guesses. If something fails, open the **Console** tab, copy the log and file an issue. The "Key mode" setting there is the first thing to try.

## Docs
- [docs/PROTOCOL.md](docs/PROTOCOL.md): BLE protocol (service FFE0/FFE1, AES-CTR, framing, commands)
- [docs/RESEARCH.md](docs/RESEARCH.md): how Pangolin/ShowEditor do it, and open formats (ILDA)

## Develop
Plain HTML + ES modules, no build step. `python3 -m http.server` and open http://localhost:8000 (Web Bluetooth works on localhost).
Tests: `npm install --no-save crypto-js@4 && node tools/test-protocol.mjs` (checks our crypto against the vendor's CryptoJS byte for byte).

## Roadmap
1. ✅ Connect + control + timelines (this)
2. Preset download → ILDA/JSON editing → upload; on-device timelines via "edit effects"
3. Pattern generators (soft/psychedelic/intricate), drawing animation, prompt → pattern
4. ✅ Android APK (Trusted Web Activity) built by GitHub Actions
