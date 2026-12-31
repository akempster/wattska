# The connected world: Wattska Valley

The valley's roads, junctions and courses, how a ride finds its way through them, bike shops, and exploring
(unlocking roads with Gels, and the mist). First built for NEU-4 (junctions), 11 Dec 2026 (steps 1–5 below). Lanes and the racing line: `packages/core/src/lanes.ts`.
World and courses: `world.ts`; junction navigation and sections: `nav.ts`.

## What it is

One road network, **Wattska Valley**, where courses share roads and branch at junctions. You ride a course,
and at any junction Left/Right (or straight on) takes you somewhere else mid-ride. The 3D view shows the
whole valley, with side roads branching off and signposts at junctions.

Decisions taken:
- **Records count per course section.** A ride is saved once, split into sections, one per stretch where
  you followed a course. Each section can set a best on its course and becomes a "last ride" ghost there.
- **The eight classic standalone routes were kept at first, and removed on 15 Dec 2026.** Rides on them keep their
  name, data and stats; setups that used one fall back to River and coast.
- **GPX/FIT routes stay standalone.** Junctions where your own routes cross can come later.
- **Courses start and finish at a village gate (NEU-25, 17 Dec 2026),** the one they leave by, not in the
  village centre. They still come back through the centre to it, so most are the same length; the hairpins,
  out and back by the same gate, lost its 500 m spur to the centre. The new shapes have new ids (`-2`, before
  any `-reverse`), so bests and ghosts started afresh. The old shapes are kept in `World.retired`, each with
  `replacedBy`: old rides of them still mark roads ridden and earn their first time round as before, and that
  counts as done for the new course too (`ExplorationView.done` lists both). Setups naming an old course get
  its replacement (`currentRouteId`).

## Model (`packages/core/src/world.ts`)

```ts
World   { id, name, nodes: Node[], roads: Road[], courses: Course[], tracks, retired?, startRoads, startCourse, appeal }
Node    { id, x, z, ele }                       // a junction or a road end; x east, z south (m)
Road    { id, name, from, to, pts: {x,z,ele}[] } // 10 m spacing, from → to; ridden either way
Course  { id, name, loop, legs: { road, reverse }[] }
```

- Elevations meet at nodes, so every road joins its neighbours smoothly.
- A course turns into an ordinary `Route` (evenly spaced points with distance and elevation) plus its ground
  geometry, so the ride engine, physics, FIT, ghosts, climbs and the profile view work on it unchanged.
  `Route` gains an optional `xz` (ground positions); `routePath` uses it when present.
- The valley is defined in code (hand-placed nodes; road shapes and profiles from a few parameters), and a
  test checks it: roads connect, grades stay within ±12 %, roads don't cross except at junctions, every
  course is a valid path.

### More than one world

Wattska Valley is the only world so far, but nothing outside `wattskaValley()` and the scenery assumes so (NEU-33).

- `allWorlds()` lists them, `homeWorld()` is where a new rider starts. Everything else finds its world from what it
  has: `worldById` (a route's, place's, shop's or snapshot's `world`), `worldOfRoute` or `worldOfRoad`.
- **Ids of roads and courses are never shared between worlds** (`addWorld` refuses a clash). So saved rides, setups
  and unlocked roads need no world beside them, and one exploration file covers every world.
- What differs between worlds is on the `World`: `startRoads`, `startCourse`, `appeal` (what a road is worth seeing)
  and its shops, from the lanes.
- There's one pocket of Gels, and each road bought makes the next dearer whichever world it's in. The exploration
  view covers all worlds; `riddenIn(world, ridden)` gives one world's share of it, as the map shows.
- The last free ride's place is the newest in any world. A free ride in another world starts at a bike shop.
- To add one: build a `World` and add it to `allWorlds()`. Scenery is written for the valley's places, so a world
  without a builder in `scenery.ts` gets plain ground, hedges and trees.
  The builder also says what kind of country each road runs through (`Scenery.areas`: farm, river, coast, beech, orchard, mountain); `chase/country.ts` gives each kind its trees and grass colour. A route without areas goes by height: broad trees low down, firs higher up.
- `packages/core/test/tinyWorld.ts` is a second world for tests: core, server and browser tests ride in it.

Still to do for regions (NEU-17): a ride that crosses from one world to another, and wording that says "valley".

### Hairpins

A road spec can have `zigzag: { from, to, turns, width }`: between those fractions of the way, the road
crosses the slope in `turns + 1` traverses `width` m wide, joined by hairpin bends of radius `HAIRPIN_R`
(26 m, so the 10 m road points still draw them round). The road records its bends (`hairpins`) so the 3D
view can model the ground finer there. New roads go at the end of the list: each road's shape comes from
a seed taken from its position, so adding one never changes the others.

### Changing the valley

Saved rides are matched to the valley by road id and distance along a road or course: bests and ghosts,
ridden stretches, first times round a course and unlocked roads. So a road that changes shape, or a course
whose line moves, quietly stops matching the rides saved on it.

`packages/core/test/valleyShape.test.ts` guards this. It compares every road (its ends, point count, length
and a hash of its points to the centimetre), every junction and every course's legs with
`packages/core/test/valley-shape.json`, and a failure lists exactly what moved. Roads, junctions or courses
added at the end show as "new": that's safe, so just regenerate the record. Anything "changed" or "gone"
needs a decision first:

- **A road reshaped by accident** (reordered specs, a change to how roads are built): undo it.
- **A course's line or legs changed on purpose:** give it a new id, as under [Old data](#old-data).
- **A road reshaped on purpose:** decide what its old rides should mean (they keep their distance, but not
  its shape) and note it in the changelog.

Then regenerate the record:

```bash
WATTSKA_UPDATE_VALLEY=1 npx vitest run packages/core/test/valleyShape.test.ts
```

## Old data

Everything that knows an old id or an old shape of saved data is in `packages/core/src/olddata.ts`. Nothing else
should test for one.

### A new id, or keep the old one?

Saved rides hold ids and distances, not shapes, and they're never rewritten. So an id must always mean the same
line on the ground.

**Give it a new id** when a distance saved against the old one would now point somewhere else:

- a course starts somewhere else, or takes different roads;
- a road is cut, joined, or changes length or shape by more than rounding.

**Keep the id** when every saved distance still points to the same spot: a new name, colour, scenery, price or
sign. The ring road was in between: courses kept their points and distances, so they kept their ids, but places
saved along a cut road needed `placeOnCutRoad`.

With a new course id, keep the old course in `World.retired` with `replacedBy`. Old rides then still mark roads
ridden and count as a first time round, setups move to the new course, and bests and ghosts start afresh. Add the
old id to `REMOVED_ROUTES` instead if nothing takes its place. Never use an old id again for something else.

If the shape of saved data changes rather than an id, give it a version (`v`), as saved places have.

### How long each is kept

- **What saved rides refer to: for good.** The rides are never rewritten, so the old ids stay in them.
- **What's rewritten as it's used** (setups, the saved place): at least two minor releases after the change, and
  then only once the server's own files no longer hold the old form.
- **Settings only on one device:** until the server holds what replaced them.

| What | Changed | Read by | Kept |
|---|---|---|---|
| Courses that started in the village centre | 17 Dec 2026 | `World.retired`, `coursesEver`, `replacementCourse` | For good |
| Rides saved without a route id | 0.1.1 | `fillRouteIds` | For good |
| Setups on a removed standalone loop | 15 Dec 2026 | `currentRouteId` | 0.4.0 at least |
| Places saved before the ring road (no `v`) | 15 Dec 2026 | `placeOnCutRoad` | 0.4.0 at least |
| Trainer feel, stand-up and last-ride choices kept per device, before setups | 4 Dec 2026 | Removed 23 Dec 2026 | – |

Two things look like old data but aren't. A ride without sections is also what a GPX route saves, so `riddenRoads`
and the ghosts handle it themselves. Power curves and career facts are worked out from the FIT file, so when the
sums change the server does them again (`CURVE_VERSION`, `FACTS_VERSION`).

## Timed climbs and sprints

`World.segments` lists them (NEU-81; `packages/core/src/segments.ts`): a stretch of one road, ridden one way, between
two lines. Climbs are whole roads less 150 m at each end, to keep clear of the junctions. Sprints are 400 m on the
flattest, straightest part of a road, both ways.

- **The clock** runs from line to line and keeps going if you stop. Both lines have to be crossed, so joining a road
  part way, or turning round, isn't timed.
- **Saved rides** are timed by the server from the FIT file and the courses the ride followed, and the times are kept
  with the ride (`segments`, `segmentsV`). A stretch ridden off every course isn't recorded in a ride's sections, so it
  isn't timed there. `GET /api/segments` gives the ten best of each.
- **During a ride** `LiveSegments` times them on the device by the same rules, against the best from before the ride
  and any earlier lap. Test rides race your times but aren't kept.
- **Changing one:** move a line or a road and old times no longer compare. Raise `SEGMENTS_V`, and every saved ride is
  timed afresh the next time the server starts. Ids are never used again for something else.

## Riding through junctions

- **The ride's road** is a `Route` that grows: the roads taken so far plus the planned way ahead (the
  course's next legs, or straight on when off course), always at least 2 km ahead. Distance keeps counting
  up; nothing jumps.
- **At a junction:** from 400 m out, a callout shows the ways on ("← Climb to the pass · ↑ Valley loop ·
  → River road") with your choice highlighted. Left/Right change the choice there instead of the lane,
  and the rider drifts to that side. The default is to stay on your course. The choice closes 10 m before the
  first of the corners begins (12 to 90 m before the node), because from there each way on puts the rider
  somewhere else. Passing the node commits it, and the way ahead is re-planned.
- **Round a corner:** the rounded corner is shorter than the road to the node and out again, which is what the
  ride counts: 7 m at most junctions, 130 m where two roads nearly double back. Distances stay as they are, so
  saved sections and ghosts still fit. The rider is drawn round the corner at close to their own speed, comes out
  ahead of their place on the road, and loses that over the road after it, at about nine tenths of their speed
  (`turnOnto` in `world.ts`). They're back in place by a shop's door and before the next corner. `elevationAt` is the
  road's own height at that distance, for the trainer and the profile; `groundAt` is the ground's where the rider is drawn, for 3D.
  Turning round has to wait a little longer after the sharpest corners. `corners.test.ts` tries every way through
  every junction.
- **On or off course:** you're on a course while the roads you take match its legs in order. Leaving it
  ends that section. Joining any course's legs in the same direction starts a section on that course,
  from that point of it. Off course, straight on is the default at each junction.
- **Ghosts** belong to the course you started on. They show while you're on a section of it. Rejoining it part
  way round, each ghost starts level with you, on its own time from that point. Only sections that start at a
  course's start line become ghosts, so a ghost always has the course from the start.

## Courses in reverse

Every course also exists the other way round, as a course of its own with the id `<course>-reverse`, so each
direction has its own sections, bests and ghosts. The start screen shows one entry per course and a
**Ride it in reverse** box (`courseDirection`, `isReversed`). A free ride can be turned round at its start
(`turnedRound`, `villageStart`).

## The village ring road

- `addRing` puts a ring road round a place: it cuts each road into it at a **gate**, on one of the road's own
  points, and joins the gates in a circle. It's written for any place, so other regions' hubs can use it.
- The outer piece of a cut road keeps its id and the inner piece is `<road>-end`. Course legs are expanded to
  both, so every course has the same points and distances as before the cut.
- A gate is an ordinary junction. Straight on is the default, so on the ring you go round again. `legToward`
  looks past a gate when naming where a road goes, and `coursesAlong` lists the courses that set off through it.
- A course joined at a gate starts 250 m into it, so it isn't a best or a ghost. For that, ride in to the village
  and out under the arch.
- Saved places have `v: 2`. One without it was saved along the whole road, and `placeOnCutRoad` finds
  the right piece.
- The ring always gives way. Kilometre posts only show up to 1.2 km ahead, less than a lap.

## Turning round

- When stopped, `WorldNav.turnRound(d)` ends the leg being ridden there (`toM`) and adds the same road back
  (`fromM`). Distance keeps counting up. Turning again before moving undoes it.
- Road points are 10 m apart and a turn is hardly ever on one, so the `Route` lists its `turns` exactly.
  `pathPose`, `elevationAt` and `gradeAt` never mix the two sides of a turn.
- Not within 85 m of a junction, where the road bends from one leg to the next, nor within 25 m of the start or
  the last turn. The snapshot's `turnRound` says whether it's possible, or why not.
- It ends the section on the course. The way back counts as a section of any course going that way, joined
  part way, so it never becomes a ghost.

## Free ride

- Filed under `free-neutron-valley`, with no course: `WorldNav.free(place)`. Straight on is the default at
  every junction, and no ghosts ride along.
- **The place** (`WorldPlace`: road, direction, metres along it, when, ride id) is where a free ride stopped.
  Ride distance 0 is that point (the first leg's `fromM`).
- It's part of the ride record (`place`), so a ride recovered after a crash still has it. It becomes the saved
  place only when the ride is saved: not for a discarded ride or a test ride. Course rides don't touch it.
- Kept on the device and on the server (`GET`/`PUT /api/world-state`, `world-state.json` in the data folder).
  The newest wins, so a ride saved offline is sent later, and an older one sent late changes nothing.
- The start/finish line is at the village, wherever a course's first road begins.
- Sections are filed as on any valley ride, so a whole course ridden from its start line during a free ride
  counts for that course's bests and ghosts.

## Records

- The ride index gains `sections: { courseId, fromM, toM, courseFromM }[]` (ride distance → course
  distance). A ride on a GPX route has one section, the same as today.
- `/api/ghosts?route=` builds a course's ghosts from the matching sections only, mapped to course distance.
  A best still needs most of the course, as now.
- Each ride also saves its trainer `difficulty` as steps along it (`difficulty.ts`). `fullRiding` lays the parts at 100%
  over the sections to find whole laps and big climbs (a road rising 200 m or more, foot to top) for the achievements.
  A climb on a road that's in no course isn't seen.
- FIT files are unchanged: one activity, continuous distance. Sections live in the index.

## Views

- **3D:** the scene is built from the whole world: ground shaped by every road, all roads with junction
  pads and signposts, and trees, hedges, animals and signposts kept off all of them (`Ground.paved` covers the filled corners, whose middle is far from any centre line). The rider is placed from the ride road's geometry.
  Built once per world, so switching courses doesn't rebuild anything.
- **2D profile:** shows the ride road ahead, so it follows your choices. The whole-route strip shows the
  current course, or the ride road when off course.
- **Watch screens:** the snapshot gains the world id and the legs ridden (`nav`), so a watcher rebuilds the
  same ride road.

## Map

- Drawn from `World` and `worldWater` (the water alone, without working out the rest of the scenery) in `apps/client/src/views/map/`. `drawMap` draws in metres under one transform and takes layers: ridden roads, a course, the way ahead, the rider, a start, place names. Locked roads, fog and bike shops would be further layers.
- `MiniMap` and `FullMap` are part of `RideScene`, so the ride and Watch screens both have them; `CourseMap` is on the start screen.
- Roads ridden come from saved rides: `riddenRoads` in core lays each ride's sections back onto the roads, and `GET /api/exploration` sends them. A ride saved without sections is taken to have kept to its course from the start.
- Sections only cover roads that are in a course. `World.tracks` lists ways round that aren't courses, so rides there are recorded too: the ring road, both ways. Free rides from before tracks existed have no ring road sections. A new road needs to be in a course or a track to count as ridden.

## Bike shops

- Each shop sits at the end of a **lane** of its own, 80 m long (`SHOP_LANE_M`), off the junction it's near: Village Cycles at the village, Harbour Wheels at the harbour, Summit Cycles at the pass. A lane is a road with `shop` set. It runs straight and flat into the widest gap between the junction's roads. `worldShops(world)` (core `shops.ts`) finds the shops from the lanes, each 14 m to one side, 20 m short of the lane's end. `worldScenery` gives each a `bike-shop` landmark, and the maps draw them.
- A lane is one of the ways at its junction (`JunctionOption.shop`), picked like any other with Left / Right or a tap. It's always open, costs nothing, and is never taken unless picked: straight on and the course both pass it by. It doesn't count towards exploring (`roadKey` is null; `riddenRoads` leaves it out of the total).
- Down the lane the bike brakes by itself (`WorldNav.doorAhead`, `RideEngine`) and is held at the door, which opens the shop screen. Moving time stops while it's held. **Back to the road** lets it go (`leaveShop`), already turned round to face back up the lane (`WorldNav.turnAtDoor`). At the junction the ways on are left and right as you see them coming out, and the one taken if you don't pick is the one you'd have taken without the stop (the course carries on).
- On a course the visit splits the lap into two sections, one carrying on where the other left off; a first time round still counts if the two join up (`roundOnce`). Ghosts hide down the lane and pick up again when you're back on the course. A lap with a shop stop is a slow lap, so it won't be a best.
- The nav snapshot's `shop` is the door coming up down the lane: `{id, name, inM, side}`. A free ride can start at a shop's door, facing back up its lane: `shopPlace(shop)`.
- What shops stock, and the level each thing needs, is the `LOOKS` list in core `looks.ts`. The rider's picks are `look` in their profile. `riderLook(profile)` turns them into the colours and shapes a view draws. Levels are only checked on the shop screen.

## Exploring: locked roads

Most roads start locked, and riding earns a currency that opens them (core `exploration.ts`). It's called Gels on screen, and `currency` everywhere in code and saved data; the name is only in `CURRENCY`.

**What's open**

- From the start: Beech hill's three roads and the ring road. A course opens once all its roads are unlocked.
- A road and its piece inside the ring road are one (`roadKey`).
- The rider's own GPX routes open with the second region (NEU-17, not built). Workouts can be ridden on any open route.
- **Settings → Exploring → Unlock everything** opens the lot, and switches back without losing anything.

**Earning and paying**

- The first time all the way round a course earns most (by length and climbing); its other direction earns half that. Every ride earns a little. `earnings()` works it out from the saved rides, so test rides and false starts never count.
- Only rides started after `since` count: when the server first ran with exploring.
- `roadPrice` goes by length, climbing and the world's hand-set `appeal`, and each road bought makes the next 15% dearer.
- The balance is earned less spent, never below nothing (a deleted ride can leave less earned than spent).
- **Personal bests** (`bests.ts`): beating a best 5 s, 1 min, 5 min or 20 min power pays 10, and a highest heart rate 5, at most once a day for each by the rider's own date. The first of a kind has nothing to beat and pays nothing. Rides from before exploring began set the marks but aren't paid. During a ride `LiveBests` credits them once the effort is over.
- **During a ride** (`RideEarner`): a first time round a course is credited the moment the lap is done, with a pop-up; the little every ride earns is credited at the end of each lap and each stretch of a course (leaving it at a junction, or turning round), and the count beside the map ticks up (on Watch screens too: the live frame carries `gels`, the balance and the last award). It's rounded down, so it never comes to more than the server pays for the saved ride. The server sends `done`, the courses already paid for, so the ride knows which would still pay. Gels earned on a ride can be spent on it (`RoadAccess.earn`). The server only counts them once the ride is saved, so a road bought with them waits on this device and is sent again after the ride is uploaded.

**On the road**

- `RoadAccess` goes into `WorldNav`. The plan never takes a locked road by itself. Left / Right (or tapping a way in the junction prompt) pass over a road that costs too much; picking one that doesn't shows its price, and it's bought as the rider enters it, so until then the choice can be changed.
- Where every way on is locked the plan turns round 45 m before the junction.
- A test ride can open any road, for that ride only, and pays nothing.
- Roads bought offline are kept on the device and sent later.
- Off the bike, the start screen sells them too (`buyRoads`, needs the server): a locked course's note has a button that buys every road it still needs, and tapping a 🔒 price on its map offers that one road.

**Seeing it**

- `ExploredGrid` is the world from above in 50 m squares, clear round ridden roads. The maps draw mist from it, and the 3D view looks each point up in it (`chase/mist.ts`, added to three.js's fog), with a mist bank on the horizon. The mist rolls back as you ride; a saved ride clears it for good, and further to each side. A course in `ExplorationView.done` clears everything inside its loop and 700 m (fading over 500 m more) round it; the 3D view does the same the moment a ride finishes a course for the first time (`clearCourse`).
- `chase/barriers.ts` puts a barrier across both ends of each locked road, at least 34 m out and 6 m past where the junction's rounded corners meet it (a shallow fork's corner can run 80 m out). One you've picked is taken away.

**Server:** `exploration.json` holds `{v, since, unlocked: [{road, cost, at}], openAll}`. `GET /api/exploration` adds what's earned, the balance and the roads ridden; `PUT` takes `{openAll}`; `POST /api/exploration/unlock` takes `{road}` and answers 409 if it costs too much. Uploading a ride answers with what it `earned`.

## Not done yet

- Junctions where your own GPX routes cross.
- The start/finish arch only stands at the ride's start, not at the village on later laps.
- Ghosts of other courses you join mid-ride (only the starting course's ghosts ride with you).

## Steps

1. World model, the Wattska Valley map, course → `Route`, tests.
2. 3D view builds the world; `routePath` takes route geometry.
3. Engine: the growing ride road, junction choices, snapshot `nav`; junction callout and controls.
4. Sections in ride records; ghosts and bests per course section.
5. Profile view, strip and Watch page on the ride road.
6. Docs, changelog, ride test.
