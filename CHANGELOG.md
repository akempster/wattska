# Changelog

All notable changes are listed here. Versions follow [semantic versioning](https://semver.org); see [docs/releasing.md](docs/releasing.md).

## [Unreleased]

### Added
- **Test rides on the simulator:** a ride on the simulator (or a replayed Bluetooth trace) is a test ride, marked on the ride screen. It is saved apart from your rides (`/api/test-rides`, in `test-rides/` in the data folder) and never counts in the ride list, stats, bests, career, ghosts or max HR offers. On the simulator only, a test ride can be fast-forwarded (1×, 2×, 5×, 10×, 30×) and jumped along the road (−1 km, +1 km, +5 km, or drag the slider). **Mark** (or the M key) drops a numbered marker where you are, recording distance, road, grade, speed, power, position and what the screen showed (3D quality and frame rate). Markers show on the route strip. On the finish screen each marker can take a note, and the list can be copied as text for a bug report. Past test rides are under Rides → Test rides.
- **Water and landmarks in Neutron Valley** (3D view, part of NEU-5): the sea along the south coast with beaches, and a river from the hills past the mill, under a stone bridge on Orchard road and down to the estuary. At the named places: the village's houses and church, the mill with a turning water wheel, the harbour's quay, lighthouse and bobbing boats, the orchard's rows of fruit trees and a barn, rocks, boulders and snow at the pass, and willows along Willow lane. Laid out from the roads in core (`worldScenery`), with tests that nothing stands on a road or in the water and the river only meets a road at its bridge.
- **3D quality that suits the device:** it starts from what the device says about itself (phone or desktop, memory, cores, GPU) and then watches the frame rate, stepping down (resolution, shadows, scenery detail, tree count, view distance) when frames come too slowly and back up when there's headroom. If drawing less doesn't help (a 30 Hz screen, a battery saver) it goes back and stays. Settings → setup → **3D quality on this device** can fix it at Low, Medium or High instead (kept per device, since setups are shared).
- **Heart-rate zone** on the HR tile, to one decimal ("HR · zone 3.7"), coloured by zone, once your max heart rate is set in Settings → Rider (five zones of 10 % of max HR from 50 %). In the snapshot as `hrZone`, so Watch screens show it too.
- **3D quality badge:** bottom left of the 3D view, the level it draws at and the frame rate ("Medium 1.5× · 52 fps"; "(fixed)" when set in Settings). Tap to fold it to a dot (remembered per device). The starting level, what the device reported, and every change the governor makes go to the ride log and the Bluetooth trace, with the frame rate every 30 s, so one ride shows how the phone copes.
- **Sheep, cows and hay bales** in the fields beside the 3D lanes: flocks up high and in the lowlands, herds of cows, and rows of straw or wrapped round bales, in open ground past the hedges (not in woods, water, villages or on steep slopes). Drawn as far as the hedges.
- **Hedges and stone walls** along the 3D lanes: hedgerows in the lowlands, dry-stone walls above about 110 m, with open stretches and gateways, kept clear of junctions, water, the bridge and buildings. Drawn within 900 m on high quality, 600 m on medium and 350 m on low.
- **New 3D rider:** rounded limbs and joints, head with helmet and glasses, jersey and shorts, shoes, saddle and drop bars, deep-rim wheels whose spokes turn with your speed; standing, the bike rocks side to side under you. Pick the jersey colour in Settings → Rider (the 2D view uses it too). Limbs are closed tubes and each hip has a joint in shorts colour, so no skin shows through the shorts on the upstroke.
- **Distant hills in the 3D view:** a ring of hills and snow-capped mountains round the horizon, falling away over the sea. The fog is now a haze: far valley hills stay visible as pale shapes instead of vanishing at the view distance, and the mountains rise behind them.
- **Phone battery and heat in the 3D log:** every 30 s the trace records battery level (and whether it's charging) next to the frame rate; in the Android app also the phone's thermal status and headroom, with a ride-log line whenever the heat level changes. Shows whether a drop in fps is the phone throttling.
- **Heart-rate drift** on the ride page: power per heartbeat in the first half against the second (after a 5-minute warm-up, rides of 25 minutes or more). Under 5% on a steady ride means the aerobic base held up.
- **Time in heart-rate zones** on the finish screen and the ride page, next to the power zones (needs your max heart rate).
- **Max heart rate from your rides:** each ride's peak (the highest heart rate held for 5 seconds, so a strap glitch doesn't count) is kept with its facts. When a ride beats your max, the finish screen offers it ("Use 194 bpm as my max" or "Keep 185 bpm"), and Settings → Rider offers the highest across your stored rides. Nothing changes without your OK; a peak you turn down isn't offered again (a higher one is), and you can always type your own max. `GET /api/stats/max-hr`; ride facts are now v3 and are worked out again once.
- **Neutron Valley**, a connected world (NEU-4; design in `docs/world.md`): ten roads about 10 km across (a village, a river and coast road, beech woods and a 4.3 km climb to a pass at 6.6 %), and five courses through it from 11 to 33 km, listed with the routes. In the 3D view the whole valley is there, with side roads, junction pads and signposts.
  - **Junctions:** from 400 m out, a callout shows the ways on, left to right, with your course starred; Left/Right pick one (and you drift to that side), otherwise you stay on your course. Take another road and the ride carries on along it: straight on at later junctions unless you choose, distance counting up as normal. Watch screens follow the same roads.
  - **Records per course section:** a ride is saved once, with the stretches that followed each course. Bests and "last ride" ghosts on a course come from stretches that started at its start line, so turning off early never spoils a best. Ghosts ride with you while you're on your starting course and hide when you leave it.
  - The classic routes and your GPX routes are unchanged.
- Navigation in the 3D view (first part of NEU-4): Left/Right (Click, arrow keys, d-pad) move you a lane across the road (five lanes, you start in the left one), and you drift over smoothly as you ride. **Racing line** follows the shortest way along the road on its own, cutting to the inside of bends; turn it on in the ride setup or with the **Line** button on the ride screen, and steering by hand takes over from it. A new "Racing line on / off" action can be bound to any button. Where you are across the road is sent to Watch screens too (`lateralM` in the snapshot). It doesn't change the distance ridden, so ghosts and records stay fair.
- View B, a low-poly 3D chase cam (first version). Pick it per setup in Settings, or switch at any time with the **3D / 2D** button on the ride screen. Each Watch screen has its own switch, so a desktop can show 3D while the phone shows 2D.
  - A world built around the route: faceted hills that follow the road's climbs, woods and copses, a road with edge lines and centre dashes, km boards, a start/finish arch and flags at climb summits.
  - Real (GPX/FIT) routes follow their GPS track. The built-in routes get a fixed winding road of their own, and loops close up.
  - Your rider and ghosts ride side by side, pedalling at their cadence, with name tags. The sun casts shadows near the rider, and a chase camera follows from behind.
  - The route strip from the profile view runs along the bottom. Three.js only downloads when the 3D view is used, and if WebGL isn't available the profile view is shown instead.
- Watch a ride on other screens: the new **Watch** page (`#watch`) on any browser (laptop, desktop, TV) follows the ride running on the phone, with the same profile view, HUD, climb and ghost callouts, workout panel and stand-up prompts, but no controls and no Bluetooth. The riding device sends its ride to the server about four times a second (only kept in memory), and the watch screen moves the rider smoothly in between. It says when the bike goes quiet, keeps the screen awake and has a full-screen button.
- Profile view graphics:
  - Motion: two parallax hill ranges, drifting clouds, a textured ground, centre-line dashes and verge posts that stream past at your speed.
  - Riders: you are a cyclist whose legs turn at your cadence and who stands for stand-up prompts; ghosts are translucent cyclists in their own colour, with a short trail showing whether they're gaining or dropping back.
  - Climbs: found automatically on every route (`findClimbs` in core). Each is shaded with a summit flag, and a callout under the HUD reads "Climb in 400 m: 2.0 km at 6.8 %", then "1.2 km to the top" with a progress bar. The view zooms out to fit a long climb and eases back afterwards, less on narrow portrait screens.
  - Kilometre posts, lap lines on loops and a finish banner on point-to-point routes; the gradient is shown on the road under the rider.
  - Ghost markers on the whole-route strip, and off-screen ghost arrows show the gap in metres.
- Ghosts on route rides: your best ride on the route (fastest over most of its length), your last ride, and a pace bot holding a steady power with your own physics. Choose them on the ride setup (saved per setup). They show on the elevation profile (arrows when off screen) and as a gap bar: + seconds = ghost ahead. Rides now record their route (older rides are matched by name), and `GET /api/ghosts?route=…` serves the tracks.
- 20-minute FTP test workout: warm-up, openers, 5 minutes hard, then 20 minutes all-out on your gears; FTP ≈ 95 % of the 20-minute average, offered on the finish screen like the ramp test.
- Android app support: inside the new Android app ([`neutron/android`](https://git.example.org/neutron/android)), Bluetooth goes through Android's own API instead of Chromium's Web Bluetooth, which since an Android 17 update can't turn on the Tacx Neo's FE-C notifications. The device code is unchanged; a small adapter (`packages/devices/src/bluetooth.ts`) stands in for Web Bluetooth and rediscovers services when Android 17 returns an empty list after connecting. The plugin's code loads only inside the app. See `docs/deploy.md` → Android app.
- Traces record whether Bluetooth went through the Android app or the browser (`shell: native | browser`), and Settings → About shows it in the bug-report text.
- Traces record each Bluetooth device's firmware and software revision when it offers them.
- Five more sample routes, about an hour each at 200 W: Valley loop (30 km), Coast road (36 km, short sharp kickers), Two climbs (32 km, 4 % and 6 %), Hill repeats (8 km lap, 2 km at 7 %) and Endurance ramble (40 km, gentle).
- HTTPS for deploys: the `tls` profile takes `NEUTRON_TLS=internal` (Caddy's own CA, root certificate also served at `/neutron-ca.crt`) or `NEUTRON_TLS=dns` (publicly trusted Let's Encrypt certificate through ACME DNS-01, with the `CADDY_DNS_PROVIDER` module built into a small Caddy image and its token read from `.env`). `CADDY_DATA` can keep Caddy's certificates and CA key in a host folder.
- `docs/deploy.md` rewritten: first deploy, both certificate options with Android, Linux and Windows steps, version checks, updates, data and backups, rollback, running behind an existing reverse proxy, and troubleshooting.
- Career page: level and XP (base: 2 per minute, 5 per km, 1 per 10 m climbed; effort bonus per minute against your FTP: tempo +1, threshold +3, above threshold +5; plus achievement bonuses; levels have no cap), totals for all time and the past 12 months, weekly streak, records (fastest 5/10/20/40/50/100 km, top speed, longest ride and time, most climbing and work, 5 s to 60 min power) for all time and the past 12 months, and 30 achievements with progress. All worked out from stored rides, so past rides count. The end-of-ride screen shows the XP, level, achievements and records the ride earned.
- `GET /api/career`; ride uploads also return what the ride earned. Each stored ride gains `facts` (top speed, fastest efforts), worked out once for older rides.
- Remappable controls: Settings → Controls lists every Zwift controller button, key and gamepad button with what it does; change any of them, add a new one by pressing it, or reset. Stored per setup.
- Shift feedback: a gear tile with a bar from easiest to hardest, and a brief "▲ 15 · Click up" on each shift.
- Virtual shifting for a fixed physical gear such as the Zwift Cog: 24 gears, shifted with the Click's + and −, the arrow keys or on-screen buttons, and shown on the ride screen. Turn it on in Settings → Rider → Shifting. Works through the trainer's simulation mode, so it suits FE-C and FTMS alike.
- Zwift Click (and Play/Ride) as a Bluetooth remote: + and − act as Up/Down (ERG watts, workout intensity or trainer difficulty). Untested on real hardware; raw messages are logged and shown on the Devices page.
- Setups: named presets for the view, which devices to pair, ride screen tiles, trainer feel, stand-up prompts and the last ride choices. Stored on the server; each device picks its own. Edit them in Settings → Setups and choose one on the Ride page.
- `GET/PUT /api/setups`.

### Changed
- **Junctions in the 3D view look like real ones:** the corner between neighbouring roads is filled to a rounded kerb with its own edge line, edge lines stop where the kerb starts instead of running into the junction, side roads end in give-way lines, the outside of a junction has a round kerb, and plain bends are marked through.
- **The rider turns smoothly through bends and junctions:** position and heading follow a smooth curve through the road's points instead of turning in a step every 10 m.
- **Junctions in the 3D view are rounded** like real road junctions: turning from one road onto another follows a curve (about 18 m radius), drawn as asphalt at every junction, instead of snapping round a point. Distances, course sections and records are unchanged. In lane mode the rider swings out wide on the way in, takes the inside at the apex and runs out wide again; the racing line does the same on its own.
- **Gear shown once:** with a Zwift Click connected, the gear is in the HUD at the top; without one, shift buttons at the bottom show it and the HUD tile is hidden.
- **Workout panel out of the way:** in the 3D view it's a slim panel (target, time left, step name, intensity) without the workout chart, so the road ahead stays visible. A countdown bar for the step runs down the right edge in portrait (bottom edge in landscape) with marks at 15, 10, 5 and 1 minutes left, and "10 minutes left" style call-outs as each passes. The 2D view keeps the chart.
- Virtual shifting goes higher: the top gear is now about 7.5 (was 5.5), so descents no longer run out of gears at 40–55 km/h, and the pedals keep some resistance there. Gears are about 10 % apart instead of 9 %; your old top gear is now about gear 21, and rides start in gear 12, which feels like the old gear 14.

### Fixed
- After a server update, an app opened before it couldn't switch to the 3D view (it stayed on 2D): the server answered requests for the old build's 3D code with the app page, and the offline cache kept that. Missing files are now a 404, built files are cached for good, the 3D code loads in the background at start, and if 3D still can't start the ride screen says why (with a Reload button when not riding).
- FTP tests (and any free-ride workout step) kept the route's gradient on the trainer, so a long descent took the resistance away mid-effort. Free-ride steps now ride a flat road; gears still work.
- A Bluetooth device that dropped mid-ride (a Zwift Click going to sleep) was given up on after about a minute. Devices now keep trying, quickly at first and then every 15 s, until they're back or you disconnect them.
- In the Android app, devices you've connected before are remembered (on the phone only) and connected on their own when they're switched on or wake up, at start or mid-ride; disconnecting one by hand forgets it.
- 3D view: the ground no longer pokes up through the road on steep sections and crests. Where the coarse ground had to be lowered, a grass bank now runs down from each road edge.
- 3D view: the cranks are dark now; in the rider's yellow they flashed as a line under the foot once per pedal turn.
- Ghosts (the pace bot most of all) moved in small jumps, each time a ride update arrived, while your rider moved smoothly. Both the 2D and 3D views now move them on smoothly between updates, and a ghost that has finished its ride settles where it stopped.
- The pace bot watts box no longer jumps while you type (deleting the 3 of 130 W used to make it 505 W); out-of-range entries snap back when you leave the box.
- Cyclists in the profile view now follow the road as drawn: they used to tip the wrong way, nose down going uphill.
- In the Android app the top bar was hidden under the status bar: the page is drawn edge to edge there, so the top bar, the ride screen's tiles and page margins now leave room for the status bar and screen cutouts.
- Tacx trainer that accepts the Bluetooth link but never confirms data: no pause after link-up any more (the Neo connected straight away without one), and if Chrome doesn't confirm notifications the app waits 6 s for trainer data before giving up, since they may be on anyway, and sends nothing to the trainer until data flows (writes queue behind the stalled request and hang too). The final error now also points at a stale or missing Android pairing. Any sensor that still never sends data: the app drops the link, waits 3 s and connects once more by itself. If that stalls too, the error names the usual causes (another app, device or browser tab using the trainer) and how to free it.
- Route profile: a road at exactly 5 % no longer flickers between yellow and orange, and the ground no longer shows thin vertical stripes.
- Zwift Click v2 battery level (protobuf field 2) and repeated "unknown message" log lines; Z (bit 7) is mapped, and any unmapped button shows as `bitN` on the Devices page.

### Changed
- Default controls: Up/Down shift (harder/easier); Left/Right on the Click, arrow keys and d-pad no longer shift, and are kept for turning at junctions later.
- Trainer difficulty now scales climbs only. Descents are sent in full, so the trainer's motor can keep the flywheel turning when you coast.
- Trainer feel and stand-up prompt settings are now part of the active setup (carried over from earlier per-device settings).
- Bluetooth connects now time out after 20 s with a hint (the device is usually held by another app) instead of hanging; they run one at a time, and each step (link up, services, ready) is logged to the trace.
- Bluetooth devices get a 1 s pause after the link comes up before any requests. This made a Garmin HRM 200 work on Android Chrome; without it, heart-rate notifications never started. HR and cadence sensors also stay connected if Chrome doesn't confirm notifications, and log whether data arrives.
- A trainer used for two roles (e.g. also as the cadence sensor, or FTMS then FE-C) shares one link; disconnecting one role no longer drops the other.
- `npm run dev` stops with a clear message if its ports are taken or either process dies, and prints the server's version when it is up.

### Security
- `@fastify/static` 9 → 11, which also brings `glob` 14 and `minimatch` 10.2.x: fixes an authorization bypass and a path traversal in static file serving (GHSA-8pvw-jcv7-9cmj, GHSA-83w8-p2f5-377r) and two moderate `glob`/`minimatch` advisories. `npm audit` is clean. Dotfiles in the client build are no longer served (11's new default); there are none.

## [0.1.0] - 2026-12-04

### Added
- Version and build information in every build: semantic version plus commit, shown in Settings → About, `/api/health`, FIT files and traces.
- App/server compatibility check with a banner and "Reload app".
- Release tooling: `npm run release`, `npm run docker:build` (image tagged with its version), this changelog.

### Fixed
- The ride screen's top row was hidden under the navigation bar at the start line.
- Remote keys stopped working after tapping a checkbox or slider.

## Before 0.1.0

Development snapshots, not released:
- M0 skeleton: Web Bluetooth FTMS trainer, heart-rate and cadence sensors, simulator, trace recording and replay, ride engine and physics, FIT recording, Fastify server, Preact PWA, Docker and Caddy.
- Tacx FE-C over BLE fallback; Playwright end-to-end tests.
- ERG workouts (built-ins, ramp test, `.zwo` import, intensity, heart-rate cap), stand-up prompts, remote and gamepad controls, power curve and personal bests, ride detail page.
