# Lovely Draw: Bluetooth protocol and rebuild plan

Source: `Lovely Draw.apks` (base.apk). The app is a **uni-app (Vue in a WebView)**, so all logic lives in one JavaScript bundle, `assets/apps/__UNI__5C6680D/www/app-service.js`. A de-minified copy is at `/mnt/project-files/lovely-draw-re/app-service.pretty.js`; line numbers below refer to it. The device is a **laser projector** (the code says "laser output", "scanner rate", "ILDA-like point data").

Note on REA: the REA toolkit is built to run *on an Android phone* (arm64 JDK, Shizuku), so it can't run on the Mac. I used the same decompiler it bundles (jadx) plus plain unzip; since the app is JavaScript, no Java/native decompiling was actually needed.

---

## 1. Transport

| Item | Value |
|---|---|
| Advertised name | `BLEAPP_xxxx` (yours: `BLEAPP_C98E`). The app scans for the prefix `BLEAPP`. |
| Service | `0000FFE0-0000-1000-8000-00805F9B34FB` |
| Characteristic | `0000FFE1-…` (same one for write **and** notify) |
| Write type | write-with-response |
| Flow | strict request → response: send one packet, wait for one notification (timeout ≈ 5 s) |

This is the classic HM-10 style UART service, which Web Bluetooth supports fine (Chrome on Android/Windows/Mac/Linux; not iOS Safari).

## 2. Encryption

Every packet: **byte 0 is plain, the rest is AES-128-CTR** (CryptoJS, zero padding, so ciphertext is padded to a multiple of 16). If the body is longer than 240 bytes, only the first 240 are encrypted and the rest is sent in plain.

Key and IV are 16-char ASCII strings (right-padded with `0`):

| Device state | Key | IV |
|---|---|---|
| Handshake / no session yet (default) | 16 chars from a fixed 256-byte table starting at index `N` | 16 chars from index `N+16` |
| Device not activated (`activateType=0`) | `productKey` | `productKey` |
| Device activated (`activateType=1`) | `deviceSecret` | `deviceKey` |

`N` comes from the name: for `BLEAPP_C98E` take chars 2 and 4 of `C98E` → `9E` → 158. That gives
key `R$&Vh{z9I>)A,#P/`, IV `!@()TGSQyCM6/,R{`. The table is saved in `key-table.txt`.

**The important part:** the device itself returns `productKey`, `deviceKey` and `deviceSecret` in its handshake reply. The app then calls the vendor cloud ("acquire gateway device") but that only adds metadata. So **we can do everything offline, with no account and no cloud**. (To confirm on hardware: which key the device expects right after the handshake.)

## 3. Packet framing

All multi-byte numbers are big-endian.

**Command packet (first chunk), header 0xAD**
```
AD 12 34 | len(2) | function(1) action(1) a(1) formatType(1) totalLen(4) r(1) l(1) "A"+yyyymmddhhMMss padded to 30 bytes  i(2) | data…
```
**Continuation chunk, header 0xA5**: `A5 12 34 | len(2) | data…`
Chunk size comes from the device (`bufferMax` in the handshake): first chunk carries `bufferMax-47` data bytes, later ones `bufferMax-5`.

**Reply, header 0x85**: `85 | addr(2) | status(1) | …`. Status 0 = ok, 1 = resend this chunk, 2 = done (resend end), 3 = ok/continue, 128 = abort frame. Query replies carry `AA 55 totalBytes …` starting at byte 4.

**Other headers**: `AB` handshake → reply `8B`; `AC` activate → `8C`; `AA` short command → `8A`.

## 4. Connect sequence (why the current app is slow)

Current app: scan → connect → wait 1.5 s → get services → wait 1.5 s → get characteristics → wait 1 s → handshake → **cloud call** → activate if needed → turn laser off → bind/lock check → read device settings, library list, timer list → **cloud firmware-version check**. That is 6+ seconds of fixed sleeps plus two network round trips, and the "verification" steps are vendor account/lock checks.

Minimal sequence for the new app: connect → subscribe FFE1 → handshake (`AB`) → switch to session key → ready. Expected well under 2 s, and the browser remembers the device so reconnect is one tap.

**Handshake request** (`AB 12 34 len …`): userId(4) 0(4) 2(4) appVersion(3) 0(1) `"ChinaTemeiAI"`(16) [1,0,0](3) 0(1) [0,0,0](3) random(4).
**Handshake reply** gives: bufferMax(2), connInterval(2), BLE firmware(3), CPU firmware(3), dataFormatType(1), sceneNumberMax(1), activateType(1), deviceKey(32), deviceSecret(32), productKey(32), makerKey(4), hardware keys, then optional extension (appCompany must be `ChinaTemeiAI`, protocols, random…).

## 5. Commands

`function` byte: 1 MY_DEVICE (settings/storage), 2 REAL_TIME_PLAY, 3 PATTERN_LIBRARY, 4 SCENE_EDIT, 5 SCENE_PLAY.

MY_DEVICE actions (most useful):

| # | Action | Payload | Notes |
|---|---|---|---|
| 5 | ENABLE_LASER_OUTPUT | on(1), mode(1) | |
| 10 | SEARCH_LIB_FILE | libNumber(1) | lists the on-device libraries (page, file count, steps…) |
| 11 / 1 | read / write DEVICE_SET_MODEL | 30 fields + 96 reserved | scanner rate, size, position, invert, RGB max, address… |
| 12 | SET_RUN_PARAMETERS | 26 fields | RGB max, color mode/speed, **playMode** (0 loop, 1 random, 2 sequence, 3 single), workMode, **autoSpeed**, size, position, rotation XYZ, frame rate… |
| 13 | SAVE_PLAY_LIST | | stores which list plays offline |
| 15 / 16 | write / read PLAY_LIST | listIndex, count, then (page, file) pairs | 8 lists |
| 17 | SEARCH_PATTERN_LIB_DATA | lib, pattern, offset… | **reads pattern points back** (paged) |
| 18 | SEARCH_EFFECT_LIB_DATA | lib, 0, step | **reads effect steps back**: duration (×50 ms) + channel values |
| 27 / 28 / 29 | read / write / live-preview EDIT_EFFECT | steps of (duration, channel values) | user-editable on-device effect |
| 19–23 | timed play list, clock sync | | |

PATTERN_LIBRARY actions: 2 LIB_PLAYING (upload and play a drawing), 4 PLAYING_EFFECT (play a step: duration + channel values), 5 FRAME_PLAYING (play stored preset `page, file`).

**Point formats** (from `dataFormatType`): 0 = 8-bit XY + color index, 1/2 = 12-bit XY + index/RGB, 3/4 = 16-bit XY + index/RGB. Each point also has a blanking/corner flag byte.

## 6. Answers to your questions

* **Hotspot** is built-in library **file 7** on the device (others: geometry 12, lines 9, highlight 14, point beams 2, aurora 4, time tunnel 5, outdoors 6…).
* **Can presets be read back?** Yes. Library list (10), pattern points (17) and effect steps with timing and channel values (18) can all be read. Point read-back looks lower-resolution than upload (7-bit), to be checked on hardware.
* **Why loop timing can't be set per preset:** the device play list only stores (page, file) pairs, no duration. Loop speed is one global value (`autoSpeed`). Two ways around it: (a) the app plays the timeline itself and sends "play preset X" at each chapter boundary (needs the phone connected), or (b) write the timeline into an on-device **edit effect** (28), which does store a duration per step (50 ms resolution) and plays offline.
* **What's unknown until we test on the device:** the exact meaning of each "channel" in an effect step (the vendor app downloads that layout from its cloud per product). We can learn it by reading the hotspot effect steps and tweaking values live.

---

## 7. Proposed plan (economical)

**Phase 1 – Connect and control (small, high value).** Static web app (plain JS or Preact, no build server, no login) on GitHub Pages, installable as a PWA. A GitHub Action wraps the same site into an Android APK (Trusted Web Activity, so Web Bluetooth keeps working). Features: one-tap connect, laser on/off, brightness/RGB max, size/position/rotation, play mode, play any library preset, plus a **"protocol console"** debug view to confirm the unknowns above. Data model in place: Timeline → Chapters (preset, duration, brightness, color, speed, pause) → saved locally and exportable as JSON. App-driven timeline playback gives per-chapter timing immediately.

**Phase 2 – Preset download/edit format.** Read hotspot and other libraries/effects off the device into a readable JSON file (pattern points as SVG-like paths, effect steps as `{duration, channels}`), edit them outside the app (by hand or by prompting an AI), import, preview in the browser, and upload back (as live play or an on-device edit effect for offline loops).

**Phase 3 – Generators and drawing animation.** Procedural pattern generators (Lissajous, spirographs, slow rotating polygons, phyllotaxis, noise-warped rings) with "soft / psychedelic / intricate / quiet" presets, keyframe animation for drawings (morph between shapes, rotate, trace on), and a prompt → JSON pattern flow.

Recommendation: do Phase 1 now; it fixes the connection pain, the UI, and per-chapter timing, and it gives us the tool to confirm the channel layout that Phase 2 depends on.
