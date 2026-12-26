# Neutron — implementation plan

*Neutron* is a working name. It is a self-hosted indoor-cycling trainer game with no accounts, no cloud and no subscriptions.

> **Repository hygiene:** the repo is private now and will be open-sourced later. Nothing personal goes in it: rider data, hostnames, IPs, tokens, device IDs, home paths, or real ride/trace files. Runtime config lives in `.env` or the server's `/data` volume, and both are git-ignored. Test fixtures must be synthetic or scrubbed.

## 1. Goals

- Ride a smart trainer from a browser on whatever device is next to the bike, with the server running in Docker at home.
- **Core first.** Get "basically works" (milestone M0) before any expansion.
- All visual styles are kept and chosen per session as **setups**:
  - **A** profile racer (2.5D)
  - **B** low-poly 3D chase cam
  - **C** atlas hub with fog of war
  - **D** high-polish preset of B
- Ride routes built from your own GPX/FIT files, with DEM-corrected elevation.
- Ghost riders, workouts and gamification.
- Rides are recorded to local FIT files. Uploading to Strava or Garmin is manual for now.

**First target hardware:**
- Trainer: Tacx Neo 2T (BLE FTMS).
- Sensors: BLE heart-rate strap and BLE cadence sensor.
- First client: Android phone (Chrome).
- Then: Windows laptop (Chrome or Edge).
- Later: Raspberry Pi 5 kiosk.
- Server: Linux running Docker.

## 2. Architecture

```
 ┌──────── Ride client (phone / laptop / Pi) — Chrome PWA, next to the trainer ────────┐
 │ Device layer ─► Ride engine (authoritative) ─► Views A/B/C/D + HUD                   │
 │  FTMS · HR · CSC · CP     physics · control loop · FIT · ghosts                     │
 │  Simulator · Replay       trace logger · IndexedDB buffer                           │
 └───────────────┬──────────────────────────────────────────────────────────────────────┘
                 │ HTTPS REST + WebSocket (RideSnapshot stream, 10–20 Hz)
 ┌───────────────▼─────────── Server (Docker) ──────────────────────────────────────────┐
 │ PWA static files · REST API · files in /data (fit, routes, traces, dem-cache)        │
 │ Route worker (GPX/FIT → DEM → grade) · WS relay · integrations (Home Assistant fan)  │
 └───────────────┬──────────────────────────────────────────────────────────────────────┘
                 │ WS (RideSnapshot)                    WebRTC video (optional)
 ┌───────────────▼───────── Render node (optional, e.g. desktop GPU) ─┐   ┌─ Viewer ──────┐
 │ View B/D renders from snapshots; no devices attached              ├──►│ any browser   │
 └────────────────────────────────────────────────────────────────────┘   │ (TV, laptop)  │
                                                                          └───────────────┘
```

**Principles:**

1. **The ride client is authoritative.**
   - It owns the Bluetooth connections and the ride engine, and it keeps riding if the server or Wi-Fi drops.
   - It buffers to IndexedDB and syncs the FIT file afterwards.
2. **Views only consume `RideSnapshot`.**
   - `RideSnapshot` is a versioned, documented message. It carries time, position on the route, speed, power, HR, cadence, grade, gear, ghost positions and events.
   - A view can run in the same tab or on another machine over WebSocket. This is how desktop-rendered views work, and it is also the seam for a future native or C++ renderer (§3).
3. **Hardware sits behind interfaces.**
   - `TrainerControl` and `SensorSource` have these implementations: FTMS, Simulator, Replay.
   - Later: Tacx FE-C over BLE, ANT+ FE-C over WebUSB, Zwift Click, and a native bridge.
4. **Ride logic is pure TypeScript** (`packages/core`): no DOM, unit-tested in Node.
5. **Hardware testing is the bottleneck, so capture everything.**
   - The trace logger records raw BLE traffic in both directions.
   - Traces are uploaded to the server's `/data/traces`, **never committed**.
   - The Replay device feeds a trace back through the stack.
6. **Setups.** A setup is a named preset of:
   - ride client
   - view and quality
   - devices to pair
   - controls
   - HUD layout
   - fan rules
   - default ride mode
7. **Android app for Bluetooth (Dec 2026).**
   - Since an Android 17 update, Chromium on Android can't turn on the Tacx Neo's FE-C notifications. Native apps can.
   - A thin Capacitor app (`neutron/android`, a separate repo) opens the server's own
     client in a WebView, so it has the same origin, API, IndexedDB and update flow as the PWA. Client updates still
     ship by deploying the server.
   - Only Bluetooth changes: `packages/devices/src/bluetooth.ts` gives the device classes `navigator.bluetooth` in a
     browser, or a Web Bluetooth-shaped adapter over `@capacitor-community/bluetooth-le` in the app. The GATT queue,
     timeouts, stall recovery and traces are shared. Details in [native-android.md](native-android.md).
   - The browser PWA stays for desktops and for when Chromium is fixed.

### Remote rendering (built: see [domestique.md](domestique.md))

The aim is to render on the desktop GPU and watch on another screen.

1. The ride client (for example the phone on the bike) publishes `RideSnapshot` through the server relay.
2. A **render node** (a browser tab on the desktop, running view B or D at full quality) subscribes and renders.
3. The render node streams its canvas to **viewers** over WebRTC (`canvas.captureStream()` → `RTCPeerConnection`), using the server as the signalling channel. A viewer is any browser on the LAN; it needs no GPU and no Bluetooth.
4. Expected latency is about 100–250 ms, which is fine for scenery. The ride client's own HUD stays real-time.

The **phone as remote** (shift, pause, lap or ERG controls on a phone while another device rides) uses the same relay in reverse.

## 3. Stack, and the C++ question

**Recommendation: TypeScript for M0–M2, with a defined path for C++ later.**

| | TypeScript + Three.js (browser) | C++ native (or Godot/C++ engine) | C++ → WebAssembly in the browser |
|---|---|---|---|
| Bluetooth | Web Bluetooth: one API on Android, Windows and Linux | A separate BLE stack per OS (Android JNI, WinRT, BlueZ) | Still goes through JS Web Bluetooth |
| Clients | Any Chrome, no installs, PWA | A build and installer per platform; Android NDK packaging | Browser, but a heavier toolchain (Emscripten) |
| Visual ceiling | WebGL2 now, WebGPU available; the option-D concept renders were Three.js | Highest (Vulkan/DX, compute) | Same GPU APIs as TS; no visual gain |
| Your ability to help | Low (TS), but **shaders are GLSL/WGSL, which are C-like**; you can help there | High | Medium |
| Time to M0 (Tue) | Achievable | Not achievable | Not achievable |

Visual quality in this project is limited by assets, shaders, lighting and the GPU, more than by the host language. JavaScript costs CPU on scene updates, not GPU fill. The heavy CPU work (terrain meshing, scatter) can go into Web Workers, or later into C++ compiled to WASM.

**How C++ can come in later without a rewrite:**
1. **Native render node.** A C++ renderer (or a Godot project with C++ GDExtension) that subscribes to the same `RideSnapshot` WebSocket. It slots into the remote-render setup above, on the desktop only. Devices and ride logic stay in the browser client.
2. **WASM modules** for CPU-heavy work (DEM processing, terrain generation) where profiling shows a need.
3. **Shaders** that you can co-write in GLSL/WGSL today.

Keeping `RideSnapshot` and the server API language-neutral (JSON, documented in `docs/protocol.md`) keeps all three options open.

**Chosen stack** (confirmed 2026-12-04; C++ may come later as a render node, WASM or shaders):
- Client: TypeScript, Vite, Preact (+ signals), Three.js and Canvas2D.
- Server: Node 24 + Fastify. Storage is JSON indexes and plain files in `/data`, written atomically; SQLite can
  replace the indexes if they outgrow that.
- `@garmin/fitsdk` for FIT; Vitest and Playwright for tests.
- npm workspaces monorepo, one Docker image.

### Repo layout

```
apps/client      PWA: pairing, ride screen, views, setups; app state in src/store/ (one module per area)
apps/server      Fastify API, live relay (SSE), file store, MQTT for Home Assistant
packages/core    physics, ride loop, control loop, FIT, ghosts, routes, the world, exploring (pure TS)
packages/devices FTMS, FE-C, HR, CSC, CP, Zwift Click, Simulator, Replay, trace format
docker/          Dockerfile, Caddyfile (compose.yaml and .env.example sit at the root; no real values)
docs/            PLAN.md, protocol.md, world.md, deploy.md, releasing.md, native-android.md,
                 home-assistant.md, hardware-checklist.md
e2e/             Playwright ride tests
.gitea/          Gitea Actions workflow: checks on every push
```

## 4. Core modules

### Device layer

- **Neo 2T over FTMS (`0x1826`).** Indoor Bike Data (power, cadence, speed); Control Point (request control, simulation parameters, target power, reset); Machine Status.
- **Sensors.** HR (`0x180D`), CSC (`0x1816`) for cadence, CP (`0x1818`) for any future power meter.
  - The Neo reports power and an estimated cadence itself, so the cadence sensor is optional and used when present.
  - A wheel-speed sensor is not used on a direct-drive trainer.
- **Connection manager.** Remembered devices per setup, auto-reconnect with backoff, auto-pause when the trainer drops.
- **Simulator.** Rider power from slider/keys/script/FIT replay; a flywheel model reacting to grade and the real gear (chainring/cog configured); honours the same commands; can inject faults.
- **Trace logger and Replay**, as described above.
- **Controls:** keyboard, on-screen, gamepad, and the Zwift Click as a remote (+/− = up/down). Basic virtual shifting (grade scaling, 24 gears) was pulled forward before M0, because the first ride showed the Zwift Cog's single gear spins out on descents. Reference: BikeControl on GitHub.

### Ride engine

- **Speed model.**
  - Game speed comes from power through a road model: `P = (m·g·Crr·cosθ + m·g·sinθ + ½ρ·CdA·v²)·v + m·a·v`, integrated at 10 Hz. P is power at the back wheel, as a direct-drive trainer measures it.
  - Mass is rider plus bike from the local rider profile.
  - CdA is estimated from height and weight, overridable.
- **Trainer control loop.**
  - Sends FTMS simulation parameters at 1–2 Hz on change.
  - Grade is smoothed with a 5–10 m look-ahead.
  - **Trainer difficulty 50% by default**, adjustable per setup.
  - **Motor-assisted descents** down to −8%.
  - Max +20%.
- **Modes:** sim (route or synthetic road), manual ERG (target watts with +/−), and fixed resistance.
- **Gears.**
  - **M0** supports both: real gears (the trainer simulates the grade), or basic virtual shifting for the single Zwift Cog (grade scaling; Settings → Rider → Shifting).
  - The configured gearing is used only by the Simulator and for an optional gear estimate from cadence and speed.
  - Virtual shifting with the Zwift Cog + Click shipped as grade scaling (24 gears, 0.75–7.5). Gear tables and cadence-ERG are still to do.
- **Ride state machine:** idle → countdown → riding ⇄ paused (auto) → finishing → saved.

### Recording

- **Records:** FIT `cycling/virtual_activity` with per-second power, HR, cadence, speed, distance, altitude, and virtual lat/long on real-world routes. Grade is a developer field.
- **Laps:** manual and auto.
- **Saving:**
  - Written to IndexedDB continuously.
  - At finish: encode, check that the file decodes cleanly, upload to the server's `/data/fit/`, and offer a **Download FIT** button.

### Server

- **REST:** profile, setups, rides, routes, traces, stats, exploration (Gels and unlocked roads).
- **Live relay:** `POST /api/live` from the ride client, `GET /api/live/stream` (Server-Sent Events) to watchers; see `docs/protocol.md`. A WebSocket for signalling and remote controls may come later.
- **Rider profile** (weight, height and so on) lives in the server's `/data` and is editable in the UI. Before that UI exists, it is seeded from `.env`. It is never in the repo.
- **Auth:** none. LAN or VPN only.

### HTTPS (Web Bluetooth requires a secure context)

| Stage | Approach |
|---|---|
| Saturday phone test | The phone's Chrome flag `#unsafely-treat-insecure-origin-as-secure` set to the desktop dev server's LAN address. Alternatively `adb reverse` over USB, so the phone uses `http://localhost`, which counts as secure. No proxy needed |
| M0 (Tuesday) | **Caddy** in `compose.yaml` as the reverse proxy. A real certificate via ACME DNS-01 if the domain's DNS provider has an API (needs a token in `.env`); otherwise Caddy's internal CA with its root installed on the client devices |
| Later | Fold into a house-wide reverse proxy if one gets set up |

## 5. Milestones

### M0 — "Basically works" · Tue 8 Dec 2026 · server on both home server and desktop · client: Android phone first

1. Monorepo, Docker image, and `compose.yaml` (app + Caddy). Runs on both hosts.
2. **Device test page:** pair the Neo 2T (FTMS), HR strap and cadence sensor; live numbers; manual ERG and grade commands; trace record and upload.
3. **Simulator and Replay.** Everything is developed without the trainer.
4. **Ride screen:**
   - Free ride on synthetic roads (flat, rolling, a 6 km 5% climb) or an imported GPX route (smoothed GPS altitude).
   - View A plus the HUD.
   - Sim mode sent to the trainer; manual ERG mode.
5. FIT recording, upload, download and a ride list.

**Not in M0** (as planned on 4 Dec; several came soon after): advanced virtual shifting (Cog-native gear tables, cadence-ERG), road feel, DEM, 3D, ghosts, workouts, gamification, HA fan, remote render, phone-as-remote.

**Schedule:**

| Day | Build | Hardware / you |
|---|---|---|
| Fri 4 Dec | Skeleton, core physics, Simulator, device test page, trace logger | Pre-flight checks; Neo firmware update |
| Sat 5 Dec | Fixes from first contact via traces | Device test page on the phone against the trainer |
| Sun 6 Dec | Ride loop, view A + HUD, FIT, ride state | First real rides on the 11–28 cassette |
| Mon 7 Dec | Docker + Caddy on both hosts, GPX import, ride list, bug bash | Full ride; manual Strava upload |
| Tue 8 Dec | Fix-ups | Use it |

**Drop order if short on time:** gamepad → GPX import → ride list → Caddy/TLS (fall back to the Chrome flag).

### Status (17 Dec 2026)

M0 shipped on 8 Dec. The server runs in Docker behind HTTPS on a home server, and the bike is ridden from the Android
app. Much of M1, M2 and M3 came forward after it: rides now happen in a connected world, Neutron Valley
([world.md](world.md)). v0.1.0 was released on 4 Dec; everything since is in the changelog's Unreleased section, to
go out as v0.2.0 (not cut yet). ✅ done · ◐ partly done · ☐ not started.

- ✅ M0, "Basically works" (above).

### M1 — Daily driver

- ✅ Setups editor and rider profile UI.
- ☐ DEM elevation correction and route library. GPX/FIT import with smoothed GPS altitude works today. The eight
  standalone routes were replaced by Neutron Valley's courses; your own GPX routes stay locked until the second
  region (NEU-17) unless everything is unlocked in Settings.
- ✅ ERG workouts (.zwo, ramp test, 20-minute FTP test) with a heart-rate cap.
- ◐ HA fan control, built differently: the server publishes the live ride to Home Assistant as MQTT sensors with
  discovery (NEU-7), so the fan can be a Home Assistant automation on them. The automation itself is still to do
  (NEU-38).
- ✅ Stand-up prompts.
- ✅ Ride history with a power curve and personal bests.
- ◐ Windows laptop client: the Watch page and the browser PWA should work in Chrome or Edge; not yet checked on the laptop.

### M2 — Racing yourself and shifting

- ✅ Ghosts: your best, your last ride and a pace bot, smoothed between updates.
- ✅ View B, the low-poly 3D chase cam (first version).
- ✅ Virtual shifting with the Zwift Cog + Click: 24 gears by grade scaling, top gear 7.5. Cog-native gear tables and
  a cadence-ERG strategy are not done.
- ◐ Other screens: the **Watch** page follows a live ride through a server relay (HTTP POST in, Server-Sent Events
  out), in 2D or 3D. The **remote render node** is the [domestique](domestique.md): a computer with a big graphics
  card draws View B at its own top level and sends it to the ride and Watch screens over WebRTC.
- ☐ Phone as remote.
- ✅ **Navigation** (NEU-4): lanes and a racing line in the 3D view; Neutron Valley's road network, where Left/Right
  (or a tap) picks the way on at each junction; a village ring road (NEU-15), courses in reverse, turning round
  (NEU-18) and a map of the valley (NEU-19). Junctions where your own GPX routes cross are not done.

### M3 — Progression

- ◐ Gamification: the Career page has levels, XP and achievements. Rides earn **Gels**, spent mid-ride to unlock
  roads behind barriers (NEU-16, NEU-24). **Bike shops** change how you and your bike look, with items unlocked by
  career level (NEU-14, NEU-22). A second region (NEU-17) is not built.
- ◐ View C atlas hub: not built as a view of its own, but the fog of war is there as mist over country you haven't
  ridden, in the 3D view and on the valley maps, cleared by riding (NEU-16).
- ✅ More scenery variety in View B (fields, animals, hedgerows, time of day and weather, skyline movement), and
  courses with tighter corners: the hairpins (NEU-5). Courses start and finish at the village gate they leave by
  (NEU-25).

### M4 — Polish and reach

- ☐ D preset.
- ☐ Raspberry Pi 5 kiosk.
- ☐ Strava API upload (today: download the FIT and upload it by hand).
- ☐ Optional native or C++ render node.
- ☐ OSM features.
- ◐ Open-source release prep: home hostnames are out of the docs (NEU-26); licence and scrubbed history check to do.

### Ideas (to research or decide)

- ~~Garmin Edge 1040 as the sensor hub, reporting to the server~~: decided against (NEU-6).
- A parent "garage" app (NEU-8).

The working list of bugs and ideas lives in the home Vikunja, project **Neutron** (NEU).

## 6. Testing

| Layer | How |
|---|---|
| Physics, control loop, FIT | Vitest; golden FIT files decoded with the official SDK; property tests |
| Protocol parsers | Byte fixtures from the FTMS spec; scrubbed snippets from real traces |
| Ride flow | Playwright with the Simulator: pair → ride → finish → valid FIT |
| World | A fingerprint test pins down Neutron Valley's shape, so a change to the valley is made on purpose (NEU-35; [world.md](world.md)) |
| Real hardware | `docs/hardware-checklist.md`: a scripted 15-minute session, with the trace uploaded to the server |
| Every push | Gitea Actions (`.gitea/workflows/check.yml`): typecheck, unit tests and the client build, then the Playwright tests (NEU-36) |

## 7. Risks

| Risk | Mitigation |
|---|---|
| The HTTPS requirement blocks phone Bluetooth | Chrome flag or `adb reverse` for the Saturday test; Caddy for M0 |
| FTMS quirks on the Neo 2T | Traces + Replay; Tacx FE-C-over-BLE fallback in M1 |
| Tuesday scope is tight | Drop order above; the device test page and FIT come first |
| Phone thermals in 3D | Phone defaults to view A; the remote render node puts 3D on the desktop GPU |
| Chromium's Web Bluetooth breaks on Android (it did with Android 17, Dec 2026) | Android app with native Bluetooth behind the same device classes (`neutron/android`) |
| Capacitor's `server.url` is meant for live reload, not production | Fine for a sideloaded app; fallback is bundling the client into the APK |
| Personal data leaking into the repo before open-sourcing | `.gitignore` for `.env`, `data/` and `traces/`; synthetic fixtures; a pre-release scrub check |
