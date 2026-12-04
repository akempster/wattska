# RideSnapshot protocol (v1)

Every view consumes one message type, `RideSnapshot`, defined in `packages/core/src/snapshot.ts`. It is plain JSON, so a view can be:
- in the same browser tab (today),
- in another browser, as a remote render node (planned for M2), or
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
| `workout` | `WorkoutStatus` \| null | Present in workout mode: `{id, name, index, count, label, kind, stepElapsedS, stepRemainingS, elapsedS, totalS, targetW, nextTargetW, cadenceRpm, intensityPct, hrCapped, ftpW, done}`. `targetW` is null on free-ride steps |
| `ghosts` | `GhostState[]` | `{id, label, distanceM, gapS, kind}`. Empty until M2 |

## Route geometry

`GET /api/routes/:id` returns a `Route`:
- `points[]` with `{d, ele, lat?, lon?}`, evenly spaced every `spacingM` metres;
- `lengthM`, `loop` and `geo`.

Renderers interpolate along `d`.
