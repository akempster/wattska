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
| `gear` | `{n, of, ratio}` \| null (optional) | Virtual gear; null with real gears |
| `realGear` | `{ratio, ring, cog}` \| null (optional) | The bike's own gear, worked out from cadence and `trainerSpeedKmh`. `ring` and `cog` are null while it could be one of several gears. Null when there's nothing to go on (coasting); absent with virtual shifting or no trainer speed |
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
| `ghosts` | `GhostState[]` | `{id, label, distanceM, gapS, kind}`. `distanceM` is in ride distance. In a connected world, ghosts show only while the rider is on the starting course |
| `nav` | `NavSnapshot` \| null (optional) | In a connected world (docs/world.md): `{world, courseId, legs, onCourse, junction, shop, locked}`. `legs` is every leg of the ride road (`{road, reverse}`), ridden and planned, so another screen can rebuild it with `navRoute()`. `junction` is the next junction once it's within 400 m: `{node, name, atD, options: [{leg, road, toward, turn, course}], choice}`, options left to right. An option can also have `locked: {price, afford}` (a closed road) or `turnBack: true` (turn round: offered when every road on is closed). `locked` (optional) lists the roads closed to the rider. `shop` (optional) is the bike shop within 300 m ahead or just passed: `{id, name, inM, side, turn}`, side −1 left, 1 right once in its lane; until then `turn` is which way the lane goes at the junction (radians, right positive) |

## Route geometry

`GET /api/routes/:id` returns a `Route`:
- `points[]` with `{d, ele, lat?, lon?, x?, z?}`, evenly spaced every `spacingM` metres. `x`/`z` (metres, x east, z south) are set on courses laid out in a world;
- `lengthM`, `loop`, `geo`, and `world` on world courses.

In a connected world the snapshot's `routeId` stays the starting course, while `routeLengthM` is the ride road's (it grows as you ride).

Ride uploads (`POST /api/rides`) may carry `sections=` for world rides: `courseId:fromM:toM:courseFromM:movingS` joined by `;`. `POST /api/rides/:id/join` joins a ride to the one that ended up to 15 minutes before it, and `/split` undoes it: the original rides are kept in the joined one's `joined`, and their files stay. Ghosts for a course use only sections that start at the course's start line.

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
| `look` | How the rider and bike look: plain colours and shapes (`RiderLook` in core `looks.ts`). Optional |

The sender's clock can differ from the watcher's, so `snap.t` can't be used as it is. Nor should a frame be timed by when it arrives: one held up on the way would pull the rider back. Watchers take the quickest arrival of the last 30 s as the difference between the clocks, place every frame by that (`SenderClock`), and move the rider on at `speedMs` between frames (`extrapolateSnapshot`).

## Derny

A computer that draws the 3D view for other screens ([derny.md](derny.md)). The server only introduces the two; the video (WebRTC, H.264 where possible) goes straight between them. Each rider has their own derny, like the live ride.

| Endpoint | Purpose |
|---|---|
| `GET /api/derny` | `{here, screens}`: whether there is one, and how many screens are listening |
| `GET /api/derny/stream?role=derny` or `role=screen` | Server-Sent Events. `hello {id}` first; `derny {here}` to screens when one comes or goes; `signal {from, data}`; `gone {from}` to the derny when a screen leaves; `relieved` when another derny takes over |
| `POST /api/derny/signal` | `{from, to, data}`. A screen's always go to the derny. `204`, `400` if it isn't a signal, `404` if nobody's there |

The `data` (`Say` in `apps/client/src/derny/signal.ts`): a screen asks with its size in pixels, the derny offers, the screen answers. When the picture changes size (a phone is turned) it offers again. The offer and the answer carry all their addresses, so nothing follows them.

In a bike shop, a screen sends `{shop: {look, shape}, m}`, again whenever the look changes, and `{shop: null, m}` on leaving. The derny swaps that screen's video over to a turntable, or back to the road, and says `{shown: m}`. Other screens keep the road. Without that answer the screen says it again, then draws the shop itself, or asks for a new video if it's the road that hasn't come back.
