# RideSnapshot protocol (v1)

Every view consumes one message type, `RideSnapshot`, defined in `packages/core/src/snapshot.ts`. It is plain JSON, so a view can be:
- in the same browser tab (today),
- in another browser, following the live relay below (the #watch page), or
- a native renderer written in any language, for example C++ (later).

The ride client is authoritative. It produces about 10 snapshots a second.

| Field | Type | Meaning |
|---|---|---|
| `v` | `1` | Protocol version. Bumped on breaking changes |
| `t` | number | Epoch ms when taken. Extrapolate position as `distanceM + speedMs·(now − t)/1000` |
| `rideId` | string | Ride identifier |
| `state` | `ready \| riding \| paused \| finished` | Ride state |
| `autoPaused` | boolean | Paused because the rider stopped pedalling |
| `mode` | `sim \| erg \| resistance \| workout` | Ride mode. `workout` sends ERG at the step target, or sim on free-ride steps |
| `ergWatts` | number | ERG target |
| `difficultyPct` | number | Trainer difficulty setting |
| `routeId` | string | `GET /api/routes/:id` returns the route geometry |
| `distanceM` / `routeLengthM` | number | Position along the route (loops wrap) |
| `lapDistanceM`, `lapCount` | number | Lap info |
| `elapsedMs`, `movingMs` | number | Timers |
| `speedMs` | number | Game speed, from the physics model |
| `altitudeM`, `grade` | number | Road at the rider. Grade is a fraction (0.05 = 5 %), *before* difficulty scaling |
| `powerW`, `power3sW`, `cadenceRpm`, `heartRateBpm` | number \| null | null = no fresh data |
| `trainerSpeedKmh` | number \| null | The trainer's own speed reading (informational) |
| `position` | `{lat, lon}` \| null | Virtual GPS position on real-world routes |
| `lateralM` | number (optional) | Where across the road the rider is: metres from the centre line, positive to the right. The road is 6 m wide; lanes are at −2.2, −1.2, −0.2, 0.8 and 1.8 m. Views only: it doesn't change the distance ridden |
| `racingLine` | boolean (optional) | True while following the racing line on its own |
| `workout` | `WorkoutStatus` \| null | Present in workout mode: `{id, name, index, count, label, kind, stepElapsedS, stepRemainingS, elapsedS, totalS, targetW, nextTargetW, cadenceRpm, intensityPct, hrCapped, ftpW, done}`. `targetW` is null on free-ride steps |
| `ghosts` | `GhostState[]` | `{id, label, distanceM, gapS, kind}`. Empty until M2 |

## Route geometry

`GET /api/routes/:id` returns a `Route`:
- `points[]` with `{d, ele, lat?, lon?}`, evenly spaced every `spacingM` metres;
- `lengthM`, `loop` and `geo`.

Renderers interpolate along `d`.

## Live relay

The riding client sends its ride to the server so other screens can watch it (the app's **Watch** page, `#watch`). The server keeps only the latest frame, in memory; the saved ride is still the FIT upload at the end.

| Endpoint | Purpose |
|---|---|
| `POST /api/live` | The rider sends a `LiveFrame` (JSON, at most 64 KB) about every 250 ms. `204`, or `400` if it isn't a frame |
| `DELETE /api/live?ride=<rideId>` | The ride ended or was abandoned. Ignored unless it names the current ride. Watchers get an `end` event |
| `GET /api/live` | `{frame, ageMs, watchers}`: the latest frame if it is under 60 s old, else `frame: null` |
| `GET /api/live/stream` | Server-Sent Events. `event: frame` with a `LiveFrame` (the latest one straight away, if fresh), `event: end` with `{rideId}`, and a `: ping` comment every 15 s |

`LiveFrame` (`packages/core/src/live.ts`):

| Field | Meaning |
|---|---|
| `v` | `1` |
| `snap` | The `RideSnapshot` |
| `ftpW` | Rider FTP for power zones, or null |
| `hud` | HUD tile ids from the rider's setup |
| `standUp`, `standUpScore` | Current stand-up prompt (or null) and score |

Watchers should time frames by when they arrive, not by `snap.t` (the sender's clock can differ), and move the rider on at `speedMs` between frames (`extrapolateSnapshot`).
