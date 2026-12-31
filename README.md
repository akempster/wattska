# Wattska

A self-hosted indoor-cycling game. Put your bike on a smart trainer, open Wattska in a browser, and ride a 3D valley where the trainer gets harder on the climbs. It runs on your own computer or home server, with no subscription and no cloud, and your rides stay with you.

![Coming up to a junction in the beech woods, with a choice of roads](docs/images/ride.jpg)

- **Rides:** a connected world to explore, with courses, junctions, climbs, bike shops and roads to unlock. Or import your own GPX routes.
- **Workouts:** fixed power (ERG), built-in and imported Zwift `.zwo` workouts, a ramp test and a 20-minute FTP test, with an optional heart-rate cap.
- **Racing yourself:** ghosts of your best and last rides, personal bests, a power curve, levels and achievements.
- **Your data:** every ride is a standard FIT file that you can upload to Strava or Garmin Connect.

Wattska is young and has mostly been ridden by one person, on one trainer. See [ROADMAP.md](ROADMAP.md) for where it's going.

**Contents:** [Three ways to see the ride](#three-ways-to-see-the-ride) · [What you need](#what-you-need) · [Try it](#try-it-without-a-trainer) · [Set it up](#set-it-up) · [Your first ride](#your-first-ride) · [Common settings](#common-settings) · [Optional extras](#optional-extras) · [Problems](#if-something-doesnt-work) · [Development](#development)

## Three ways to see the ride

The same stretch of road in each. You can switch during a ride.

**2D:** the road from the side, coloured by how steep it is, with the climb ahead in view. The lightest to run, so it suits an older phone.

![The 2D view: the road ahead in profile, with a climb coming up](docs/images/view-2d.jpg)

**3D:** drawn by the device you ride with. There are four levels, Low to Ultra, and it picks one to suit the device. This is High.

![The 3D view: the road between hedges, with hills beyond](docs/images/view-3d.jpg)

**HD, from a derny:** another computer with a good graphics card draws the ride with leafy trees, grass and clouds, and sends the picture to your phone, tablet or TV. See [docs/derny.md](docs/derny.md).

![The same view drawn by the derny, with leafy hedges, grass and clouds](docs/images/view-derny.jpg)

## What you need

| | |
|---|---|
| **Trainer** | A Bluetooth smart trainer that supports FTMS, as most recent ones do. The Tacx Neo range can also use Tacx's own FE-C protocol. **Tested on:** Tacx Neo 2T. Others should work, but nobody has tried them yet |
| **Something to ride with** | A phone, tablet or laptop with Bluetooth and Chrome or Edge. Safari and Firefox can't use Bluetooth devices, so iPhones and iPads can only [watch](#optional-extras). There's also an [Android app](https://github.com/akempster/wattska-android) for phones where Chrome's Bluetooth falls short, such as Android 17 with a Tacx Neo |
| **Somewhere to run it** | A computer or home server with Docker |
| **Sensors, if you like** | A Bluetooth heart-rate strap and a cadence sensor |

## Try it without a trainer

You need [Node](https://nodejs.org) 24 or later, and git.

```bash
git clone https://github.com/akempster/wattska.git
cd wattska
npm install
npm run dev
```

Open http://localhost:5173, choose **Use simulator** on the **Ride** page, then **Go to start line** and **Start**. The simulator pedals for you.

## Set it up

Browsers only allow Bluetooth on a secure page, so the ride device needs an `https://` address. The setup includes a web server (Caddy) that takes care of it. You only need Docker on the server: the app comes ready-made, for ordinary PCs and for 64-bit ARM, such as a Raspberry Pi 4 or 5 with a 64-bit system. (So far it has only been run on an ordinary PC.)

Get the setup files, which are in this repository:
```bash
git clone https://github.com/akempster/wattska.git
cd wattska
```

1. **Pick a name** for the server, such as `wattska.home.example.org`, and point it at the server in your router's DNS.
2. **Make your settings file and a data folder:**
   ```bash
   cp .env.example .env
   chmod 600 .env
   mkdir -p data
   ```
   In `.env`, set `WATTSKA_HOST` to the name you picked.
3. **Start it:**
   ```bash
   docker compose --profile tls up -d --build
   ```
4. **Trust the certificate.** By default the server makes its own, which you install once on each phone or laptop. If you own a domain, it can get a normal one instead, with nothing to install. [docs/deploy.md](docs/deploy.md#https) covers both.
5. **Open** `https://<your name>` on the device you ride with, and make your account with the code that `docker compose logs wattska` shows. In Chrome, use ⋮ → **Add to home screen** to install it as an app. If the trainer connects there but sends nothing, use the [Android app](https://github.com/akempster/wattska-android#get-the-app) instead.

Updates, backups, going back a version and using your own reverse proxy are in [docs/deploy.md](docs/deploy.md).

> **Keep it on your home network,** and use a VPN to reach it from elsewhere. With the settings above, nobody gets in without signing in. That protects your rides from others on your network, but it hasn't been tested against the open internet. If you change `WATTSKA_LOGINS`, anyone who can reach the server may be able to see and change your rides: see [Logins](docs/logins.md).

## Your first ride

1. **Free the trainer.** Close other cycling apps, on every device: a trainer takes orders from only one at a time.
2. **Settings → Rider:** enter your weight, your bike's weight and your height. They set how fast you go. Add your FTP and maximum heart rate if you know them, then **Save rider**.
3. **Devices:** wake the trainer by pedalling, then pair it. Do the same for your sensors, one at a time.
4. **Ride:** pick a course, choose **Go to start line**, then **Start**. It pauses when you stop pedalling.
5. **End** the ride and save it. It appears under **Rides**, where you can download the FIT file.

## Common settings

**In the app**, under **Settings**:

| I want to… | Setting |
|---|---|
| Make hills easier or harder | **Trainer feel → Difficulty.** It starts at 50%, so a 10% climb feels like 5%. 100% is the real road. Your speed in the game is the same either way |
| Stop the trainer pushing me downhill | **Trainer feel → Steepest descent sent to trainer:** 0% |
| Use my bike's own gears, or a single cog | **Rider → Shifting.** Choose real gears and enter your chainrings and cassette, or virtual gears for a trainer with one fixed cog |
| Ride everything straight away, or ride my own GPX routes | **Exploring → Unlock everything.** Otherwise you earn Gels by riding and spend them on new roads, and your own routes stay locked |
| Keep different preferences for different sessions | **Setups.** Each has its own view, devices, tiles, trainer feel and buttons |
| Use a remote, keyboard, gamepad or Zwift Click | **Controls & remotes.** Press a button there to see it and choose what it does |
| Make the 3D smoother | **Setups → 3D quality on this device:** a lower level. Or switch to **2D** during the ride |

**On the server**, in `.env`. Run `docker compose up -d` after a change (add `--profile tls` if you use it):

| Setting | What it does |
|---|---|
| `WATTSKA_IMAGE` | Which version to run: the newest release, unless you name another |
| `WATTSKA_HOST` | The name people use to open it |
| `WATTSKA_DATA` | Where rides and settings are kept. **Back this folder up** |
| `WATTSKA_TLS` | `internal` for its own certificate, `dns` for a public one |
| `WATTSKA_PORT` | The plain HTTP port. `127.0.0.1:8787` keeps it off the network |
| `WATTSKA_LOGINS` | `required`: nobody gets in without signing in. `1`: accounts are optional. `0`: none |

Every setting is explained in [`.env.example`](.env.example).

## Optional extras

- **[More than one rider](docs/logins.md):** accounts with their own rides and progress.
- **Watch:** open the **Watch** page on a TV or tablet to follow the ride being ridden.
- **[Better graphics from another computer](docs/derny.md):** a PC with a good graphics card draws the 3D and sends it to your phone or TV.
- **[Home Assistant](docs/home-assistant.md):** the live ride as sensors, for example to run a fan by heart rate.
- **[OwnHub](docs/ownhub.md):** share rides, weight and FTP with a separate health and planning app.

## If something doesn't work

| Problem | Try |
|---|---|
| Pairing isn't offered | Open the `https://` address, in Chrome or Edge |
| The trainer isn't listed, or won't connect | Close Zwift, Tacx Training and Garmin Connect on every device, turn Bluetooth off and on, and pedal to wake the trainer |
| It connects, but hills don't change anything | On a Tacx, **Disconnect** and use **Pair (Tacx FE-C)**. Check that Difficulty isn't 0% |
| A Tacx Neo connects on Android but sends nothing | A known fault in Chrome on Android 17. Use [the Android app](https://github.com/akempster/wattska-android#get-the-app) |
| Certificate warnings, or the name isn't found | [Troubleshooting](docs/deploy.md#troubleshooting) |

When reporting a problem, include **Settings → About this version → Copy details for a bug report**. A trace recorded on the **Devices** page helps with trainer problems, but it can contain device names, so look through it before posting it in public. [Open an issue](https://github.com/akempster/wattska/issues/new/choose), or see [SECURITY.md](SECURITY.md) for a security problem.

## Development

```bash
npm run dev         # app on :5173, API on :8787
npm test            # unit tests
npm run typecheck
npm run e2e         # browser tests, using the installed Chrome
```

| Path | What |
|---|---|
| `packages/core` | The ride itself: physics, routes, the world, workouts, FIT files. Plain TypeScript, no browser |
| `packages/devices` | Trainers, sensors, remotes and the simulator |
| `apps/server` | The API, and storage as plain files |
| `apps/client` | The app: Preact, with Three.js for the 3D |

**Want to help?** See [CONTRIBUTING.md](CONTRIBUTING.md). `main` holds released versions, and work happens on `develop`: start your branch from there.

Start with [docs/architecture.md](docs/architecture.md). Then: [protocol](docs/protocol.md) · [the world](docs/world.md) · [testing on a real trainer](docs/hardware-checklist.md) · [Android app](docs/native-android.md) · [versions and releases](docs/releasing.md) · [changelog](CHANGELOG.md).

**Nothing personal goes in this repository:** no rider data, host names, addresses, tokens, device ids or real ride and trace files. Settings live in `.env` and data in the data folder, both ignored by git. Test data is made up.

## Licence

Copyright © 2026 Alex Kempster and the Wattska contributors. Wattska is free software under the [GNU Affero General Public License, version 3](LICENSE) (AGPL-3.0-only), and comes without any warranty. In short: use it, change it and share it as you like. If you pass on a changed version, or let other people use one over a network, you must offer them its source code under the same licence.

The libraries it ships with have [their own licences](apps/client/public/third-party-licences.txt). After adding or updating one, run `npm run licences`.

Wattska isn't connected with or endorsed by Garmin, Tacx, Zwift or Strava. Their names are used only to say what it works with.
