# Neutron

A self-hosted indoor-cycling trainer game: no accounts, no cloud, no subscriptions. *Neutron* is a working name.

- **Server:** a Docker container (Node + Fastify) that serves the web app and stores rides, routes and traces.
- **Client:** a PWA in Chrome on whatever device is next to the bike. It talks to the smart trainer and sensors over Web Bluetooth (FTMS, heart rate, cadence).
- Rides are saved as FIT files (`cycling / virtual_activity`) that Strava and Garmin Connect accept.

Status: **M0 in progress.** Working so far:
- Trainers: Bluetooth FTMS, plus a Tacx FE-C-over-BLE fallback for the Neo range; HR and cadence sensors; simulator, trace recorder and replay.
- Ride modes: route (gradient sim), fixed-watt ERG, and structured ERG workouts (built-ins, ramp test with FTP estimate, Zwift `.zwo` import, intensity ±, optional heart-rate cap).
- Optional stand-up prompts, scored per ride.
- Remote controls: keyboard-style Bluetooth remotes and gamepads.
- FIT recording with laps, crash recovery, ride list, ride detail charts (power, HR, cadence, speed, elevation, power curve, zones, laps), power curve and personal bests, GPX route import.

See [docs/PLAN.md](docs/PLAN.md).

## Quick start (development)

Requires Node 24+.

```bash
npm install
npm run dev     # API on :8787, app on :5173 (LAN-visible)
npm test        # unit tests (Vitest)
npm run typecheck
npm run e2e      # browser tests (Playwright, uses the installed Chrome)
                 # in parts, side by side: E2E_SLOT=1 npm run e2e -- --shard=1/3, and so on
```

Open http://localhost:5173. On the **Devices** tab, choose **Simulator** to ride without hardware. To use a phone with real hardware, see [docs/hardware-checklist.md](docs/hardware-checklist.md).

## Deploy

See [docs/deploy.md](docs/deploy.md). The short version: `npm run docker:build && docker compose up -d`, with an optional Caddy HTTPS profile.

More than one rider can have an account, if you switch that on: see [docs/logins.md](docs/logins.md).

Neutron can share rides, weight and FTP with Nucleus, a separate health and fitness app you host yourself: see [docs/nucleus.md](docs/nucleus.md).

A computer with a big graphics card can draw the 3D view in high quality and send it to the phone, tablet or TV you ride with: see [docs/domestique.md](docs/domestique.md).

The live ride can also appear as Home Assistant sensors over MQTT: see [docs/home-assistant.md](docs/home-assistant.md).

## Versions

Releases use [semantic versioning](https://semver.org) and are tagged `vX.Y.Z`; every build carries its version and commit (Settings → *About this version*, the server's `/api/health`, FIT files and traces). The app warns when it and the server are on incompatible versions. See [docs/releasing.md](docs/releasing.md) and [CHANGELOG.md](CHANGELOG.md).

## Layout

| Path | What |
|---|---|
| `packages/core` | Pure TS: physics, routes (GPX import), ride engine, trainer control, FIT encode/decode, stats |
| `packages/devices` | FTMS / HR / CSC protocol codecs, Web Bluetooth devices, simulator, trace recorder, replay |
| `apps/server` | Fastify API and static hosting; file-backed storage in `$NEUTRON_DATA_DIR` |
| `apps/client` | Preact PWA: ride, devices, rides, settings |
| `docs/` | Plan, protocol, hardware checklist, deploy notes |

## Privacy

Personal data (rider profile, rides, traces, hostnames, tokens) lives only in the data volume and `.env`, both git-ignored. Test fixtures are synthetic.
