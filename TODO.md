# Security rebuild: per-device keys (Option B)

Goal: the server runs on the public internet, and only paired phones can open the doors.
Each phone makes a P-256 key pair inside the Android Keystore. The private key never leaves the phone.
The Pi stores only public keys, and every request is signed.

**Scope (2026-12-19):** updating Node/the platform, per-device rolling security for phones, and a web **admin panel**
(password + TOTP) for light schedules, phones, the audit log, and doors and pins.
Hardware behaviour stays exactly as it is today (relays pulse the wall-button terminals, GPIO 17 sensor, GPIO 6 light).

**Parked, not part of this work:**
- Controlling the openers' own lights. Relays can't send the LiftMaster wall-panel signal; it'd take a ratgdo board per opener.
- Reliable door-state sensing. The GPIO 17 reed sensors were finicky and shared by all three doors; sensors become optional and off by default (6d).
  A ratgdo board per opener would give real door state if wanted later.
- **Future add:** per-phone permissions and expiry (allowed doors, time windows, expiry dates; e.g. a dog-walker phone).
- **Skipped (decided 2026-12-19):** push notifications, Wi-Fi watchdog, health panel. Outages are usually Comcast, which the Pi can't fix.

## 0. Remove the old API-key scheme and the Expo web build
The server is down, so this is a clean break: no migration and no fallback to the old key.
Done 2026-12-19 (subagent; reviewed). Not type-checked yet, because `Server/node_modules` doesn't exist. That happens in step 1e.
- [x] Remove `express.static(HTML_PATH)` and the `Server/Client` Expo web-build hosting.
      The server currently answers 404 to everything; `/api/*` (phones) and `/admin` (step 6) get added later.
- [x] Remove the README's `expo build:web` / `mv web-build ../Server/Client` steps (and `npm run web`).
- [x] Delete `API_KEY` and the hardcoded `URI` from `Client/GarageItemContainer.tsx`. The URL now comes from `Client/config.ts`
      (`EXPO_PUBLIC_SERVER_URL`, default `http://localhost:9000`; that env var only works after the SDK upgrade). Pairing replaces it in step 5.
- [x] Delete `apiKey` from `Server/config.ts` and `Server/config.json`.
- [x] Delete every `/:key/` URL route. The door/light/status logic now lives in `Server/garageService.ts`
      (`getDoors`, `getLights`, `getStatus`, `triggerDoor`, `toggleLight`), ready for the signed routes in step 3.
- [x] `.gitignore`: `.env.local`, `Client/.env.local`, `Server/devices.json`, `Server/admins.json`, `Server/data/`, `Server/data.dev/`, `Server/dist/`.
- [x] Keep the real domain out of commits (`.env.local` / secure store only). **Standing rule: check before every push.**
      Checked 2026-12-19 (the old key and the domain appear nowhere in the project) and before each commit on
      `alpine-security-rebuild` (no domain, home IPs, Wi-Fi details or keys).
- Leftovers were cleared later: `cors()` was removed in 1e and the Client's `"web"` blocks in 1f.

## 1. Platform and package updates
Decisions (2026-12-19):
- **OS:** a fresh **Alpine Linux 3.25 (armhf)** image on a new SD card. Keep the current Bullseye card untouched as a fallback.
- **Node:** **26 LTS** from Alpine's main repo, updated with `apk upgrade`.
- **Hardware access:** **no native Node modules at all.** GPIO goes through the libgpiod 2.x command-line tools and I2C through
  `i2c-tools`, both run with `execFile` (no shell).
- **Network:** HTTPS is handled by the existing **Nginx Proxy Manager** (Let's Encrypt cert for `garage.<domain>`), which forwards
  to the Pi over **plain HTTP on the LAN, port 9000**. No TLS on the Pi.

### 1a. Why (findings from the current SD card and package indexes)
- [x] **Board:** original **Pi Zero, no W** (BCM2835, ARMv6, 512 MB, one core). The top chip is marked `B4432…`, the Elpida
      memory chip stacked on the BCM2835. Wi-Fi comes from a **USB dongle** on the OTG port.
- [x] **Current card:** Raspbian 11 Bullseye 32-bit, glibc 2.31, Node 12.22.5 (Debian `nodejs`).
      `dtparam=i2c_arm=off` and `dtoverlay=gpio-no-irq` in `config.txt`. rpio drove I2C straight through `/dev/mem`.
      Bullseye is past end of support, and Node 12 has been end-of-life since 2022.
- [x] **Real deployed config** (`E:\dev\administrator\server\dist\config.json`, a copy of the Pi's home folder; source `.ts`
      matches the repo apart from formatting):

      | Item                         | Hardware                                      | Notes |
      |------------------------------|-----------------------------------------------|-------|
      | LeftDoor / CenterDoor / RightDoor | relays **1 / 2 / 3** on the EP-0099 at I2C `0x10`, active-high, 1 s pulse | relay 4 unused |
      | Door sensor (all three doors)| **GPIO 17** input, `1` = open                 | **one shared pin**, so all three always report the same state |
      | Front Lights                 | **GPIO 6** output, active-high                | schedule 21:30–21:45 in `dist`, 22:30–22:45 in the source copy |
      | Port                         | 9000                                          | |

- [x] **How it ran:** `.bash_history` shows a systemd unit `garagedoor` running `sudo node ./dist/index.js` (**as root**),
      and no TLS setup on the Pi. HTTPS to `garage.<domain>` is handled **off the Pi** by Nginx Proxy Manager (confirmed 2026-12-19).
- [x] **Node for ARMv6 elsewhere:** nodejs.org has none past 16, and unofficial-builds stops at 22 (EOL 2027-04-30).
      Raspberry Pi OS Trixie 32-bit runs on the Zero but ships Debian's Node 20.
- [x] **Alpine 3.25 armhf** (pkgs.alpinelinux.org, checked 2026-12-19):
  - `nodejs` **26.15.0** (main)
  - `libgpiod` **2.3.2**, `i2c-tools` **4.4** (community)
  - `linux-rpi` **6.18**
- [x] **Why the `rpio` fork existed:** one commit (0e1c89a, Mar 2022, upstream PR #165, never merged) bumping `nan` so it
      built on Node 15/16. Upstream rpio is unmaintained (last release Jan 2021; Node 20+ issue #177 still open). → Dropped.
- [x] **Why not rpi-io:** it's maintained, but it's untested on the original Zero and on musl (Alpine's C library),
      and its native addon has to compile on a single core. The command-line tools avoid all of that.

### 1b. Prepare before reimaging (from the old card in the Linux VM)
**Done / moot (2026-12-19).** The TP-Link mini dongle worked on Alpine with no extra firmware, so there was no chipset hunt or
firmware pre-staging. SSH uses passwords, so there were no keys to copy. The pin map and config are backed up in
`E:\dev\administrator\server` (see 1a). The old Raspbian card is kept as a fallback.

### 1c. Install Alpine 3.25 on a new SD card
**Full step-by-step build guides: [docs/pi-setup/](docs/pi-setup/README.md)** (Windows or Linux card prep, then the on-Pi install).

- [x] **Alpine 3.25.1 armhf installed in sys mode** (2026-12-19), using the docs/pi-setup guides (Windows card prep). **armhf, not armv7**: the original Zero is ARMv6.
- [x] First attempt flashed `alpine-rpi-3.25.1-armhf.img.gz` with Raspberry Pi Imager, then abandoned.
  - ⚠️ Lesson: the `.img.gz` makes a **129 MB FAT16** boot partition, too small for a sys install (the kernel install ran out of space).
    **Rebuilt 2026-12-19 from the tarball**: on Windows, diskpart made a **1 GB FAT32** partition labelled `PIBOOT` (never `boot`),
    `tar -xzf` put the tarball on it, and the rest of the card was left unpartitioned. The Pi then creates the ext4 root (p2) with
    `sfdisk --append`, `partx -a` and `mkfs.ext4`.
  - At `setup-alpine`, type `none` at "where to store configs" and "apk cache directory" (pressing Enter puts them on the boot partition).
- [x] **Headless first boot** works (2026-12-19): the TP-Link mini dongle came up on Alpine without extra firmware; SSH in as root.
      Set up with `macmpi/alpine-linux-headless-bootstrap` (MIT, v2.0): put `headless.apkovl.tar.gz`,
      `wpa_supplicant.conf` and an `opt-out` file (disables its telemetry and version check) on the boot partition.
      No `authorized_keys` (decided 2026-12-19): during the bootstrap, root logs in over SSH with **no password**, LAN only, until `setup-alpine` sets one.
      It brings up Wi-Fi + SSH (`ssh root@alpine-headless.local`) for the install only; nothing persists.
  - Fallback if the dongle's Wi-Fi doesn't come up: USB-gadget mode. Add `dtoverlay=dwc2,dr_mode=peripheral` to `usercfg.txt`,
    plug the Pi's **USB** (not PWR) port into the PC, then `ssh root@10.42.0.2`.
- [x] `setup-alpine` + **"sys" install** (persistent root on p2), user `administrator` with `doas`, SSH password login, root login off.
- [x] **`Tools/setup_alpine.sh` written** (2026-12-19; not yet run on the Pi). It's idempotent and run as `doas sh setup_alpine.sh`. It covers:
  - community repo; `apk add nodejs npm libgpiod i2c-tools`
  - `dtparam=i2c_arm=on` in `/boot/usercfg.txt` and `i2c-dev` in `/etc/modules` (warns about any leftover `gpio-no-irq`)
  - device permissions: mdev rules at the top of `/etc/mdev.conf` (or a udev rule if udev is in use) for `gpiochip*` → `gpio` and `i2c-*` → `i2c`, mode 0660
  - system user `garage` (no login shell, home `/opt/garage`) in `gpio` and `i2c`; nothing runs as root
  - read-only checks as `garage`: Node version, `gpiodetect`, `gpioget` on GPIO 17, `i2cdetect` finds `0x10`. It never moves a door.
- [x] Ran `setup_alpine.sh` on the Pi (2026-12-20): finished clean, no reboot needed.
- [x] Front Lights relay on **GPIO 6** switches with `doas gpioset -c gpiochip0 6=1` / `6=0` on Alpine (2026-12-19; needed the community repo enabled for `libgpiod`).
- [x] **I2C door relays work** on Alpine (2026-12-19): `dtparam=i2c_arm=on` in `/boot/usercfg.txt`, `i2c-dev` in `/etc/modules`,
      board found at `0x10` on bus 1, and `i2cset -y 1 0x10 <0x01|0x02|0x03> 0xff`, `sleep 1`, then `… 0x00` moved each door.
- [x] Manual check that `garage` can **write** too: `gpioset -c gpiochip0 6=1` / `6=0` as `garage` switched the lights (2026-12-20).
- [ ] Twice a year: upgrade Alpine to the next release (community-repo packages are only supported until the next release; Node in main gets ~2 years).

### 1d. Hardware layer: command-line tools instead of rpio
**Done 2026-12-20 (subagent), verified on Windows only:** `tsc` clean, mock smoke test OK, and the `gpioset` spawn/kill/restart
logic exercised with a fake `gpioset`. **Not yet run against the real tools on the Pi.** The provider interface is now async
(Promise-returning `set`/`get`/`enable_*`). Unsigned `/api/*` routes are mounted **only** with mock hardware or `GARAGE_UNSIGNED_API=1`
(for hand tests on the LAN); step 3 replaces that gate with signing. `config.json` door/light names now match the real install
(`LeftDoor`/`CenterDoor`/`RightDoor`, `FrontLights`).
- [x] Removed `rpio` from `Server/package.json` (2026-12-19). `gpioProvider.ts`/`i2cProvider.ts` deleted 2026-12-20; no `rpio` left anywhere.
- [ ] Archive the `JesseRedfield/node-rpio` fork on GitHub (Settings → Danger Zone → Archive), done by you.
- [x] **Rule: no native dependencies in `Server/`.** The build happens on Windows (`tsc`), and so does `npm ci --omit=dev`;
      the Pi gets `dist/` **plus a ready-made `node_modules/`** (68 packages, ~3 MB, pure JS). Checked 2026-12-20: no `.node`/`binding.gyp`
      in the production tree; only dev-only `tsx` → `esbuild` has a native binary.
- [x] ⚠️ **npm can't run on the original Pi Zero** (2026-12-20). `npm ci` on the Pi died with a V8 "Fatal error … unreachable code"
      (SIGTRAP). Plain `node` runs normal JavaScript fine on the ARMv6 CPU; even V8's optimizing compilers apparently never engage in
      Alpine's armhf build (a hot loop ran equally slowly with and without `--no-opt`/`--no-maglev`). Likely trigger: WebAssembly
      (npm → Node's built-in fetch/undici → wasm parser); unconfirmed. So **never run npm on the Pi**. `setup_alpine.sh` no longer
      installs npm and now checks that Node really runs JS. Fallback if the server ever hits the same crash: `node --jitless`
      (works, ~2× slower on a hot loop; fine for this server).
- [x] **First run on the Pi: lights only** (2026-12-20). The test config had no doors (I2C never touched) and used port 9123 (out of
      NPM's reach while unauthenticated). `GARAGE_UNSIGNED_API=1 GARAGE_CONFIG=config.lights-test.json node dist/index.js` as
      `garage`, no `--jitless`. `GET /api/status` and `POST /api/lights/FrontLights/toggle` switched the front lights on and off.
  - Shutdown now drives each GPIO output to its off level before releasing it (a released libgpiod line can stay at its last level).
    Not yet re-tested on the Pi.
- [ ] Door press through the server on the Pi (one door, door clear), and a SIGTERM check that leaves no `gpioset` behind.
- [x] `cliGpioProvider.ts` (libgpiod 2.x) (2026-12-20; inputs poll `gpioget` with a 300 ms cache, no `gpiomon`; output `gpioset`
      children are serialised per pin, auto-restarted after an unexpected exit, released on SIGTERM/SIGINT):
  - **Input (door sensor, GPIO 17):** `gpioget -c gpiochip0 17`, or one long-running `gpiomon -c gpiochip0 17`
    for instant open/close events instead of polling.
  - **Output (light, GPIO 6):** v2 `gpioset` holds the line only while it runs. Keep one `gpioset -c gpiochip0 6=<v>` child per output;
    to change the value, kill it and start a new one. Handle child exits and restart cleanly on `SIGTERM`.
  - Light state resets when the service restarts. Fine; the schedule re-applies it.
- [x] `cliI2cProvider.ts` for the EP-0099: `i2cset -y 1 0x10 <0x01–0x04> <0x00|0xFF>`.
      Arguments come only from validated config numbers, never from request text.
      Tidy the old `0x255` "no address" sentinel (it's 597, not a byte; use `null` and reject unknown relays).
      (2026-12-20: bus/address from `config.json` `"i2c"`, default 1 / 0x10; relays released at startup and on shutdown.)
- [x] All calls through one `runTool(cmd, args)` helper: `execFile`, fixed binary paths, a timeout, and stderr to the log.
      (2026-12-20: `Server/runTool.ts`, 5 s timeout; paths overridable via `config.json` `"tools"`, absolute only. The long-running
      `gpioset` uses `spawn` with the same fixed path.) `config.ts` now validates every pin, relay, state, name and path at load.
- [x] Replace `rpio.msleep(1000)` in the trigger route with `await sleep(1000)` (non-blocking), plus a per-door debounce of only ~2 s
      (just enough to swallow an accidental double-tap), so quick repeated presses, like re-closing after the dog trips the beam, still work.
      (2026-12-20: a press within 2 s of the last accepted one returns `{"result":"debounced"}`; verified in the mock smoke test.)
- [x] `mockProvider.ts` for dev on Windows (step 4). Pick the provider from config: `"hardware": "cli" | "mock"`.
      (2026-12-20: `--mock` flag > `GARAGE_HARDWARE` env var > `config.json` `"hardware"` > `"cli"`; `npm run dev` passes `--mock`.)
- [x] `Tools/setup_alpine.sh` replaces `Tools/setup_pi.sh` for the post-install part of 1c (see above).
- [ ] Delete `Tools/setup_pi.sh` (Raspbian-specific, `/dev/mem`, `kmem`) once the Pi runs the new server.

### 1e. Server packages (Node 26)
**Node target: 26 everywhere** (decided 2026-12-19). That's what Alpine 3.25 ships on the Pi (`nodejs` 26.15.0 in main), and it's the
current LTS line. Use Node 26 LTS on Windows for builds and dev too (Expo SDK 58 supports `^26`). Pinned by `.nvmrc` (`26`)
and `"engines": { "node": "^26.0.0" }` in `Server/package.json`; `@types/node` ~26 to match.
**Done 2026-12-20 (subagent):** `npm install` with Node 26.15.1 / npm 11.21.3, `tsc` clean, `npm audit` 0 vulnerabilities,
mock smoke test OK (`npm run build` + `node dist/index.js --mock`, and `npm run dev`). Scripts: `build`, `start`, `dev`, `typecheck`.
`tsconfig.json`: `target`/`lib` es2024, `module`/`moduleResolution` nodenext (still CommonJS output), `types: ["node"]`, output in `dist/`.
- [x] `express` 4.17 → **5.x** (catches errors from async route handlers; mind the new route-path syntax). → `^5.3.0`; generic 500 handler.
- [x] Remove `cors` (not needed once CORS is off), add `helmet` and `express-rate-limit`. Check that each is pure JS.
      → `helmet` `^9.0.0` (no deps), `express-rate-limit` `^8.7.6` (deps `debug`, `ip-address`: pure JS); 120 req/min per IP for now.
- [x] `typescript` 4.6 → 5.x; `@types/node` **26**; `@types/express` 5. → `typescript` `~6.0.3` (same as the Client; 7.x not used),
      `@types/node` `~26.6.12`, `@types/express` `^5.0.6`.
- [x] Add `tsx` for the missing `npm run dev` script. → `tsx` `^4.23.16`, `"dev": "tsx watch index.ts --mock"`.
      npm 11 skips `esbuild`'s postinstall (not in `allowScripts`); tsx works anyway via the `@esbuild/win32-x64` package.
- [ ] For the admin panel (step 6): `otpauth` (TOTP), `qrcode` (pairing QR codes and the TOTP setup QR), `cookie-parser`,
      `suncalc` (sunset/sunrise). All pure JS.
      Password hashing uses built-in `crypto.scrypt`.
- [x] `npm audit` clean, lockfile regenerated. (2026-12-20: fresh `package-lock.json`, 0 vulnerabilities, with and without `--omit=dev`.)

### 1f. Client packages
**Ported 2026-12-19 to Expo SDK 58** (expo 58.1.4, React 19.3.0, React Native 0.88.2, TypeScript ~6.0.3, versions from the
SDK-58 blank-typescript template and `expo/bundledNativeModules.json`). **Verified 2026-12-19 with Node 26.15.1:** `npm install` OK,
`tsc --noEmit` clean, `expo install --check` up to date, `expo-doctor` 20/20. Not yet run on a phone.
- `dependencies` = runtime only: `expo`, `expo-status-bar`, `react`, `react-native`, `react-native-safe-area-context`.
  `devDependencies` = dev/build tools: `typescript`, `@types/react`. Scripts: `start`, `android`, `typecheck`, `doctor`, `prebuild`.
- Removed `babel.config.js` (SDK 58 needs none), `.expo-shared/`, the old lockfile, `react-dom`, `react-native-web`, `expo-updates`,
  `@babel/core`, `@types/react-native`, and the `web`/`ios`/`eject` scripts. Entry is now `index.ts` (`registerRootComponent`).
- Code fixes: `useWindowDimensions` instead of the removed `Dimensions.removeEventListener` (sizes now follow rotation);
  the polling interval is cleared on unmount; `key` props; `response.ok` checks; `encodeURIComponent` on names;
  `Item` is a real `"door" | "light"` union; `react-native-safe-area-context` + `expo-status-bar` for Android 15 edge-to-edge
  (the old `StatusBar backgroundColor` is ignored there).

- [x] Expo SDK 44 → current SDK. That jump is too big to upgrade one SDK at a time; it's cleaner to start a fresh
      `create-expo-app` (TypeScript) and port the 4 source files and assets across.
- [x] **Update every client library**, not just Expo, to the versions the current SDK pins (`npx expo install --check` / `--fix`):
  - `react` 17.0.1 and `react-native` 0.64.3 → the SDK's versions
  - `typescript` ~4.3 → 5.x; `@types/react` matching React (drop `@types/react-native`: RN ships its own types now)
  - `@babel/core` and `babel.config.js` → the template's `babel-preset-expo` setup
  - `expo-status-bar` → SDK version
  - remove dead config: `.expo-shared/`, `"eject"` script, the stray `android` block in `package.json`
- [x] Port-time cleanups: `Dimensions.removeEventListener` no longer exists (use the subscription's `.remove()`);
      add `key` props to the mapped lists; clear the polling interval on unmount.
- [x] Fresh `package-lock.json`, `npx expo-doctor` clean, `npm audit` clean (or each remaining advisory noted).
  - Remaining: 3 moderate, all one `minimatch` advisory (GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4) via `expo` → `@expo/fingerprint`.
    That's build-time tooling on the PC, not code in the APK. `npm audit fix --force` would downgrade to Expo 52: **don't**.
    Recheck when Expo ships a patch release.
- [x] Drop `expo-updates` unless OTA updates are wanted (they aren't for a sideloaded APK).
- [x] Drop `react-native-web` / `react-dom` and the `web` script (no web client anymore).
- [ ] Add `expo-secure-store`, a Keystore signing module (see step 5), and `@noble/curves` (dev signer only).
- [x] Fix the `android.package` mismatch: keep `com.jesseredfield.garagedooropener`.
- [ ] Confirm a local APK build works (`npx expo prebuild` + Gradle, or `eas build --local`) before any feature work.

## 2. Request signing protocol (shared by server and client)
- [ ] Write the spec in `docs/auth.md`:
  - Headers: `X-Device-Id`, `X-Key` (`status` | `door`), `X-Timestamp` (ms), `X-Nonce` (16 random bytes, base64url), `X-Signature` (ECDSA P-256 / SHA-256, base64)
  - Signed string: `METHOD\nPATH\nTIMESTAMP\nNONCE\nSHA256_HEX(body)`
- [ ] Add test vectors (a known key, request and signature) so the server and client can be checked against each other.

## 3. Server
**Several household phones** get paired (decided 2026-12-19), each with its own key, name and revoke switch.
- [ ] Device store `devices.json` (gitignored): `{ id, name, statusKeyPem, doorKeyPem, dev, createdAt, revokedAt, lastSeenAt }`
- [ ] Key policy per route:
  - `POST /api/doors/:name/trigger` accepts **only `door`-key signatures** (fingerprint-gated on the phone)
  - `GET /api/status` and `POST /api/lights/:name/toggle` accept the `status` key
  - Wrong key for a route → 403, and it's logged
- [ ] Auth middleware, checked in this order:
  - device exists and isn't revoked
  - timestamp within ±30 s
  - nonce not seen in the last 60 s (in-memory cache)
  - `crypto.verify` passes
- [ ] Replace the GET action routes with POST routes:
  - `POST /api/doors/:name/trigger`
  - `POST /api/lights/:name/toggle`
  - `GET /api/status` (signed too)
- [ ] Pairing:
  - CLI `npm run pair -- --name "Jesse A17"` prints a one-time code (10 min, single use)
  - `POST /api/pair { code, statusKeyPem, doorKeyPem }` registers the device under the name set when the code was created
  - Optional hardening: also send the Android **key attestation** certificate chain, so the Pi can check that the door key really is
    hardware-backed and fingerprint-bound (verify against Google's attestation root). Nice to have; not needed for v1.
  - Rate-limit it hard
- [ ] CLI `npm run devices` lists devices (name, created, last seen, last IP), and `npm run revoke -- <id>` removes one
- [ ] Device names must be unique and are shown in the audit log, so you can see which phone opened which door
- [ ] Revoking or re-pairing one phone never affects the others; a pairing code is single-use and tied to the name given when it was created
- [ ] Rate limiting:
  - by IP before auth
  - by device after auth
  - temporary lockout after repeated failures
- [ ] Audit log of every trigger and toggle (time, device, IP, result) in a rotating file
- [ ] `helmet`, `express.json({ limit: "1kb" })`, CORS off or limited to our own origin
- [ ] Stop sending `ex` to callers: generic 500 message to the client, details to the log only
- [ ] `trust proxy` set to **the Nginx Proxy Manager host's LAN IP only** (configurable), so `req.ip` is the real client IP
      from `X-Forwarded-For` for rate limits and the audit log. Never `trust proxy: true`.
- [ ] Node listens on `0.0.0.0:9000` (LAN). The Pi's firewall only lets the NPM host reach 9000 (see step 6).
- [ ] The signature covers the method, path, query, timestamp, nonce and body hash, so a request can't be altered or replayed
      on the plain-HTTP LAN hop either. NPM must pass the path through unchanged (no rewrites).

## 4. Dev mode (Expo app + server on this Windows machine)
- [ ] `config.dev.json` with `"devMode": true`, `"hardware": "mock"`, bound to the LAN/localhost only
- [ ] Mock hardware provider:
  - `mockProvider` logs pin and relay writes and keeps state in memory
  - optional `/dev/sim` page to flip door sensor states
- [ ] Dev key: a **software** P-256 key pair, same protocol, same verification code
  - `npm run dev:keygen` makes software `status` and `door` keys (no fingerprint in dev) and writes both public keys to `devices.json` as `{ id: "dev", dev: true }`
    and the private key to `Client/.env.local` (gitignored)
  - Server rejects any `dev: true` device unless `devMode` is on **and** the request comes from a loopback or private IP
  - Production startup refuses to run if a `dev: true` device exists while `devMode` is off (startup check)
- [ ] Dev admin account: `npm run admin:create` works locally too (data in a gitignored `data.dev/`).
      `__Host-` / `Secure` cookies work on `http://localhost` in Chrome and Firefox, so dev uses the same cookie settings as production.
- [ ] Client `Signer` interface:
  - `KeystoreSigner`, the real one (native module)
  - `DevSigner`: JS signing with `@noble/curves`, using the key from env
  - `DevSigner` only used when `__DEV__` and the env key is present, so it is stripped from release builds

## 5. Client (Expo → sideloaded APK)
(SDK upgrade and package fixes are in step 1f.)
- [ ] Keystore signing via a **small local Expo module** (Kotlin, `AndroidKeyStore` + `androidx.biometric`). **Two keys per phone**,
      both EC P-256, `SHA256withECDSA`, hardware-backed / StrongBox when available:
  - **`status` key: no user authentication.** Signs the 10-second status check and light toggles silently.
  - **`door` key: fingerprint OR PIN/pattern, with a time window** (decided 2026-12-19):
    `setUserAuthenticationParameters(DOOR_AUTH_WINDOW_S, AUTH_BIOMETRIC_STRONG | AUTH_DEVICE_CREDENTIAL)`, default window **300 s**
    (a setting in the app).
    - The app shows the fingerprint/PIN prompt **when it opens or comes back to the foreground**, if the window has run out.
    - **Inside the window, door taps sign with no prompt**, so you can hit the button over and over (dog breaking the safety beam, etc.).
    - After the window expires, the next door tap shows the prompt first.
    - The Keystore enforces the window itself: it refuses to sign once the window has lapsed (`UserNotAuthenticatedException`),
      so a hacked app can't stretch it. Unlocking the phone also counts as authenticating.
    - Trade-off, accepted: within the window, anything running as the app could trigger doors without a new prompt.
  - Module functions: `generateKeys()` returns both public keys as SPKI PEM; `authenticate()` shows the prompt;
    `sign(kind, data)` returns a DER signature (Node's `crypto.verify` accepts it as-is), and for `door` reports "needs auth"
    when the window has lapsed; `deleteKeys()` for re-pairing.
  - Handle `KeyPermanentlyInvalidatedException` (e.g. screen lock removed or fingerprints changed) by sending the user to re-pair.
  - Not `react-native-biometrics`: it doesn't do the two-key split this needs.
- [ ] Pairing screen: scan the admin panel's QR code (or type the server URL and code), generate both keys, send both public keys, then save `deviceId` and URL in `expo-secure-store`
- [ ] API layer: one `signedFetch(method, path, body)` used by every call
- [ ] **Server URL configured in the app** (decided 2026-12-19), never built into the APK:
  - set on the pairing screen, typed in or filled from the admin panel's pairing QR code
  - editable later in Settings, saved in `expo-secure-store`
  - must be `https://`; plain `http://` allowed only for private/LAN addresses in dev builds
  - "Test connection" button: a signed `GET /api/status` with the status key
  - changing to a different server means re-pairing with that server (keys are per server)
  - `Client/config.ts`'s `EXPO_PUBLIC_SERVER_URL` becomes only the dev default
- [x] **APK distribution: shared by hand, never hosted** by the Pi or admin panel (decided 2026-12-19).
      The pairing QR holds only the server URL and the pairing code.
- [ ] **APK signing key:** generate a release keystore once, keep it out of the repo (gitignored), and back it up offline.
      Android only installs updates signed with the same key; losing it means every phone uninstalls and re-pairs.
- [ ] Settings: show device ID and server URL, door-auth window (default 300 s), forget server or re-pair
- [ ] Handle 401 (re-pair), 429 (slow down) and offline states in the UI
- [x] Expo web build: **dropped** (decided 2026-12-19). Door control is Android APK only; the browser gets the separate admin panel (step 6).
- [x] **Door triggers need a recent fingerprint or PIN** (decided 2026-12-19): asked when the app opens or after the 300 s window,
      not on every tap. Status checks and lights never prompt.
- [ ] Phones with no screen lock set: pairing fails with a clear message (the door key needs one).

## 6. Admin web panel (internet-facing via NPM, password + TOTP)
Decided 2026-12-19: reachable from the internet at `https://garage.<domain>/admin`. Login is **username + password + TOTP**.
It manages **lighting schedules, phones, the audit log, and doors and pins**.
This is now the most sensitive surface on the box, so it gets its own auth, completely separate from phone signing.

### 6a. Shape
- [ ] Small static SPA in `Admin/` (Vite + Preact or plain TS; no Expo), built on Windows, served by Express at `/admin` from `dist/admin`.
- [ ] Separate Express router `/admin/api/*`. The **admin session cookie is never accepted on `/api/*`**, and **phone signatures are never accepted on `/admin/api/*`**.
- [x] **No door-trigger button in the admin panel** (decided 2026-12-19). Opening doors stays phone-key-only, the stronger security,
      so a stolen admin login can't open the garage. The only exception is the step-up-protected relay test in 6d.
- [ ] Strict security headers on `/admin`: CSP `default-src 'self'` (no inline scripts), `frame-ancestors 'none'`, `Referrer-Policy: no-referrer`,
      `Cache-Control: no-store` on API responses.

### 6b. Accounts and login
- [ ] Admin store `admins.json` (gitignored): `{ username, passwordHash, totpSecret (encrypted at rest), lastTotpStep, recoveryCodeHashes[], createdAt }`.
- [ ] **No sign-up page.** CLI on the Pi only: `npm run admin:create -- --user <name>` prompts for a password and prints an `otpauth://` QR
      code in the terminal for your authenticator app, plus **10 single-use recovery codes** (stored hashed).
      `admin:reset-totp`, `admin:passwd` and `admin:delete` are CLI-only too.
- [ ] Passwords: Node's built-in `crypto.scrypt` (N=2^15, r=8, p=1, 16-byte salt). No native argon2 module, by the no-native-deps rule.
      Minimum 12 characters; reject very common passwords.
- [ ] TOTP: RFC 6238, SHA-1, 6 digits, 30 s, ±1 step. **Reject reuse of a code** (store the last accepted step).
      Pure-JS library (`otpauth`) or ~30 lines on `crypto.createHmac`.
- [ ] Login flow: password and TOTP checked in one POST. Same generic error for any failure; constant-time compares; fixed minimum response time.
- [ ] Lockout:
  - per account: 5 failures → 15 min lock, doubling on repeats
  - per IP: tight `express-rate-limit` on `/admin/api/login`
  - every failure goes to the audit log (and fail2ban, if used)
- [ ] TOTP secret encrypted at rest with a key from a file outside the app directory (`/etc/garage/secret.key`, `root:garage 0640`, read-only to the app),
      so a leaked `admins.json` or app-directory backup alone isn't enough.

### 6c. Sessions and CSRF
- [ ] Server-side sessions: random 256-bit ID, stored hashed. Cookie `__Host-garage_admin`: `HttpOnly; Secure; SameSite=Strict; Path=/`.
- [ ] Idle timeout 15 min, absolute 8 h. New session ID at login, deleted at logout. Admin CLI `admin:logout-all`.
- [ ] `Secure` cookies work behind NPM because `trust proxy` = NPM's IP gives Express the `X-Forwarded-Proto: https`.
- [ ] CSRF: `SameSite=Strict` **plus** a per-session CSRF token sent in an `X-CSRF-Token` header on every state-changing request,
      **plus** an `Origin` check against `https://garage.<domain>`.
- [ ] **Step-up TOTP** (a fresh code required) for: changing doors and pins, creating pairing codes, revoking phones, changing admin settings.

### 6d. Features
- [ ] **Lighting schedules**
  - Per light: a list of on/off windows, optional days of the week, and an enable switch.
  - **Each on/off time is one of** (decided 2026-12-19): a clock time (`23:30`), **sunset ± offset** or **sunrise ± offset** (e.g. `sunset+15m`).
    **Default for Front Lights: on at sunset, off at 23:30.**
  - Sun times are computed on the Pi from a configured latitude/longitude (set in the panel). Use a small pure-JS sun calculator
    (`suncalc`, or the NOAA formula in ~60 lines). No internet lookup, so it keeps working when Comcast is down.
    Recompute daily; the panel shows today's actual on/off times.
  - Handle windows that cross midnight (sunset → 01:00), and the rare case where an offset puts "on" after "off" (skip that day, and log it).
  - Fix the old schedule bugs: `onDate.getHours() &&` treats any 00:xx time as "no schedule", windows past midnight (22:00–02:00) don't work,
    and the on/off boundaries are exclusive. Use plain `HH:MM` strings with proper comparison.
  - Timezone: set the Pi's TZ (`apk add tzdata`, `/etc/localtime`); show the Pi's current time in the panel.
  - Manual light on/off from the panel is fine (it's a light, not a door).
- [ ] **Phones**
  - Create a pairing code for a given name. The panel shows the code and a **QR code** (server URL + code) for the app to scan.
  - List phones (name, paired, last seen, last IP), rename, revoke. The CLI equivalents stay available.
- [ ] **Audit log**
  - Paged, filterable view: door triggers, light changes, pairing/revokes, admin logins (success and failure), config changes, rejected phone requests.
  - Config changes record before/after values.
- [ ] **Doors and pins**
  - Edit door names, relay number (1–4 on the EP-0099 at `0x10`), sensor GPIO and active level, light GPIO.
  - Validate against an allowlist: relays 1–4; GPIO only from the general-purpose set (5, 6, 12, 13, 16–27); no pin used twice for outputs.
  - Saving writes the config **atomically** (temp file + rename), keeps the last N versions, and reloads the providers without a restart.
    One-click **roll back to the previous version**.
  - A "test relay" button (kept, decided 2026-12-19) that pulses one relay, behind a confirmation dialog **and** step-up TOTP.
    (It does physically move a door, so it's logged like a phone trigger.)
  - **Door sensor optional per door** (the GPIO 17 reed sensors never worked reliably). Default: no sensor. The app then shows plain
    door buttons with no open/closed state instead of a guessed one.
- [ ] **Vacation lockout** (decided 2026-12-19)
  - One switch: **door triggers are refused for every phone** (HTTP 423, and the app shows "Remote opening is locked").
    Status, lights and schedules keep working. The relay-test button is blocked too.
  - Turning it **on** needs a normal admin session; turning it **off** needs step-up TOTP. Both are logged.
  - Persisted in config, so it survives reboots and power cuts.
  - Optional auto-off date ("lock until Jan 5").
- [ ] **Security alerts** (decided 2026-12-19; shown in the admin panel, no push service)
  - Triggers: new phone paired, phone revoked, admin login from an IP never seen before, a burst of failed admin logins,
    a burst of rejected phone signatures, vacation lockout changed, config/pins changed, backup restored.
  - An unread-alerts badge and list at the top of the panel; acknowledge to clear. Each alert links to its audit-log entries.
  - Built so a delivery channel (email/ntfy) can be bolted on later without changing the triggers.
- [ ] **Backup / restore** (decided 2026-12-19)
  - Download one **encrypted** file: config (doors, pins, schedules, location), phones (public keys only), admin accounts, alert settings.
    Audit log optional.
  - Encrypted with a passphrase you type at download time (scrypt → AES-256-GCM). No private keys exist on the Pi to leak anyway.
  - Restore: upload + passphrase + step-up TOTP. Shows a summary of what will change, keeps the current state as an automatic
    pre-restore backup, then reloads.
  - Main use: moving to the eventual Zero 2 W, or recovering from a dead SD card.
  - Admin TOTP secrets are re-encrypted with the new Pi's `secret.key` on restore.

### 6e. NPM settings for `/admin`
- [ ] Same proxy host. Optionally a custom location `/admin` with a stricter nginx `limit_req`.
- [ ] Optional extra layer: an NPM Access List on `/admin` (IP allowlist or basic auth) in front of the app's own login.

## 7. Pi deployment (Alpine 3.25, behind Nginx Proxy Manager)
Path: phone → `https://garage.<domain>` → **Nginx Proxy Manager** (Let's Encrypt, TLS) → `http://<pi-lan-ip>:9000` → Node.
- [ ] **NPM proxy host** for `garage.<domain>`:
  - Force SSL, HSTS on, HTTP/2, "Block Common Exploits".
  - Forward to the Pi's LAN IP:9000 over HTTP. Give the Pi a DHCP reservation so the IP doesn't change.
  - No path rewriting (signatures cover the path). Keep `X-Forwarded-For` / `X-Real-IP` headers (NPM sends them by default).
  - Optional extra layer: an nginx `limit_req` rate limit in the proxy host's custom config.
- [ ] Note which router port forward reaches NPM, and keep NPM itself updated: it's now the internet-facing piece.
- [ ] OpenRC service `/etc/init.d/garage`: `supervise-daemon`, `command_user="garage:garage"`, restart on crash, logs to `/var/log/garage/`.
- [ ] Firewall on the Pi (`nftables` or `awall`): port 9000 accepted **only from the NPM host's IP**; SSH (22) accepted **only from the LAN**.
      The router never forwards 22.
- [ ] SSH: **password login allowed** (decided 2026-12-19), so any Windows PC's built-in `ssh` works.
  - Log in as a normal admin user (created in `setup-alpine`) with a long, unique password, then `doas` for root.
  - `sshd_config`: `PermitRootLogin no`, `PasswordAuthentication yes`, `MaxAuthTries 3`, `LoginGraceTime 30`.
  - Optional: fail2ban on sshd as well.
      Nothing on the Pi is forwarded directly from the router.
- [ ] Optional: fail2ban on the auth-failure log.
- [ ] Deploy script from Windows: build `dist/`, run `npm ci --omit=dev` into a staging folder **on Windows** (npm crashes on the
      Pi Zero, see 1d), copy `dist/`, `node_modules/`, `package*.json` and the config over SSH, `chown -R garage:garage`, restart the service.
- [ ] Update the README for the Alpine setup, pairing and dev workflow.

## 8. Tests
- [ ] Signature check: valid, wrong key, tampered path or body, stale timestamp, replayed nonce, revoked device
- [ ] Key policy: a door trigger signed with the `status` key is rejected; the `door` key works for doors
- [ ] On the phone: the prompt shows on app open; repeated door taps inside the window don't prompt; after the window lapses the next tap prompts;
      cancelling sends nothing; PIN works as well as a fingerprint; removing the screen lock forces a re-pair
- [ ] Dev device rejected from a public IP and when `devMode` is off
- [ ] Pairing code: expiry, single use, rate limit
- [ ] Multiple devices: two paired phones both work; revoking one leaves the other working; duplicate names rejected
- [ ] Paths other than `/api/*` and `/admin*` return 404
- [ ] Admin login: wrong password, wrong TOTP, reused TOTP code, lockout after 5 failures, recovery code works once
- [ ] Admin sessions: idle and absolute expiry, logout invalidates, cookie flags present, session ID changes at login
- [ ] CSRF: missing or wrong token rejected, foreign `Origin` rejected
- [ ] Separation: admin cookie rejected on `/api/*`, phone signature rejected on `/admin/api/*`, no door trigger reachable from admin routes
      except the step-up-protected relay test
- [ ] Config editing: invalid pins and duplicate outputs rejected, atomic write, rollback restores the previous version, providers reload
- [ ] Schedules: windows past midnight, 00:xx times, day-of-week filter, timezone; sunset/sunrise ± offset on known dates
      (compare to published times for your location within ~2 min); "sunset → 23:30" across the year, including DST changes
- [ ] Vacation lockout: door triggers return 423 for every phone and the relay test; status and lights still work; it survives a restart;
      turning it off needs TOTP
- [ ] Alerts: each trigger creates exactly one alert; acknowledging clears the badge
- [ ] Backup/restore: round trip restores identical state; a wrong passphrase fails cleanly; a tampered file is rejected (GCM tag);
      a pre-restore backup is created
- [ ] Hardware providers: argument validation (unknown relay/pin rejected), tool timeout, `gpioset` child restart
- [ ] End to end: Expo dev app → local server (mock hardware) → door state changes
- [ ] On the Pi: real relay click and sensor read through the CLI providers
