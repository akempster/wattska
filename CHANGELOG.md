# Changelog

All notable changes are listed here. Versions follow [semantic versioning](https://semver.org); see [docs/releasing.md](docs/releasing.md).

## [Unreleased]

### Added
- **Ready-made Docker images (NEU-120):** setting up a server no longer needs Node or a build. `docker compose` downloads the app from GitHub, for ordinary PCs and 64-bit ARM such as a Raspberry Pi 4 or 5. `WATTSKA_IMAGE` in `.env` picks the version. **If you build the image yourself,** add `WATTSKA_IMAGE=wattska:local` to your `.env` before you update, or you'll get the published one.

### Fixed
- **Kilometre signs in order (NEU-133):** where you were due to turn round, the signs for the way back stood among those for the way out, so you could pass 22, 21 and 22 km in a row. The way back's signs now go up once you've turned. The same goes for climb flags and timed climb and sprint signs, and for your own out-and-back routes.
- **No more braking through junctions ([issue 7](https://github.com/akempster/wattska/issues/7)):** in the 3D view and on the map, the rider goes round every junction at close to the speed shown. Before, they slowed down in the corner, to a sixth of their speed at the sharpest one, then shot off. Your distances, times and ghosts are worked out as before. Your choice of road now closes just before the corner begins, at most 90 m before the junction, and after a few sharp corners you ride on a little further before you can turn round.
- **Gels at every junction (NEU-135):** the Gels a ride earns as you go are now paid at every junction you pass. Before, you only got them when you left a course, turned round or finished a lap, so a long stretch on one course paid nothing until the ride was saved. What a ride earns in all is the same.
- **A free ride starts from the bike shop you pick:** if you picked the shop that was already ticked before the app had found where you last stopped, the ride started from there instead.
- **A setup's name stays as you type it:** after **+ New (copy)**, the name went back to the old one if the new setup finished saving while you were still typing.

### Changed
- **A smaller Docker image:** it no longer holds the tests, developer scripts and libraries that the server doesn't use.
- **Better light in HD:** at Grand Tour quality the sun is stronger and shade is darker and cooler, so shadows stand out. Shadows of clouds drift over the fields, light streams past trees when you ride towards the sun, and the haze glows on that side. Clouds no longer jump when the wind changes. Cloudy skies and the other quality levels look as before.
- **Newer versions of six libraries:** Fastify, MQTT.js, Preact Signals, and three used only for development and tests.
- **The app is built with Vite 8:** its files are slightly smaller. Nothing you see changes.
- **The 3D view uses three.js 0.188** (it was 0.181), with our soft shadows carried over by hand. It looks the same and is as quick to draw.
- **The finer rider in the bike shops (NEU-134):** in HD, the shop's preview is drawn by the computer that draws the road, with the same rider and bike, and trying something on shows at once. The phone no longer draws anything itself while you're in there. Without HD, or if that computer goes away, you get the preview you had before.

## [0.6.1] - 2026-12-31

The Android app now has its own place on GitHub, and the instructions point to it. Nothing else has changed, so there's no need to update your server for this.

### Changed
- **The Android app has a home of its own (NEU-121):** its [code and downloads](https://github.com/akempster/wattska-android) are on GitHub. It asks for your server's address when you first open it. It also has a new id, so it installs beside the old Neutron or Wattska app instead of updating it. Before you remove the old app, open it once and check that your rides are on the **Rides** page. Then pair your trainer and sensors again in the new one.

## [0.6.0] - 2026-12-31

Something to race, and a finer, steadier HD picture. What's new, in short:
- **timed climbs and sprints** in the valley, with a live gap to your best and a top ten for each;
- a **finer rider and bike** in HD, at Grand Tour quality;
- **no more jumps** in HD and on the Watch page when an update arrives late;
- a **record of the HD picture** with each ride, to find out why it breaks up.

After updating the server, choose **Reload app** when the app offers it, and update the computer that runs the derny too. Nothing in your settings has to change. The server times your saved rides once, the first time they're needed.

### Added
- **Timed climbs and sprints (NEU-81):** 8 climbs and 4 sprints (each way) in the valley, marked with a faint blue line across the road (chalk, in HD) and a sign at each end. As you ride one you see your time and how far ahead of or behind your best you are, then how you did. The finish screen lists them, and the Career page has your ten best times on each. Rides you've already done count.
- **A record of the HD picture (NEU-129):** the trace saved with each ride now says, every 5 seconds, how the picture from the derny was arriving. If it breaks up, [docs/derny.md](docs/derny.md#if-the-picture-breaks-up) says how to find out why.

### Changed
- **A finer rider and bike in HD (NEU-87):** at Grand Tour quality the rider has a smooth body in a creased jersey with pockets and a zip, a vented helmet, glasses, gloves and proper shoes. Hips and shoulders move with each stroke. The bike has shaped tubes, drop bars with levers, disc brakes, gears, two bottles, thin spokes and a chain that runs. Everything from the bike shop shows on it. The other quality levels look as before.

### Fixed
- **Jumps in HD and on the Watch page (NEU-129):** when an update from the bike was held up on the way, the rider was pulled back for a moment, then shot forward. They now ride on steadily.

### Security
- **A library with a known fault:** updated ws, which the MQTT library uses for brokers reached over WebSockets. An ordinary `mqtt://` or `mqtts://` address never used it.

## [0.5.0] - 2026-12-30

Safer to run for others, and ready to be shared on GitHub. What's new, in short:
- a server can **require signing in**, and new ones do from the start;
- **other websites** can no longer change anything on your server;
- the app **links to its source code**, and there's a guide for anyone who wants to help.

After updating the server, choose **Reload app** when the app offers it. Nothing in your settings has to change, unless `WATTSKA_LOGINS` is something other than `0`, `1` or `required`.

### Added
- **Require signing in (NEU-123):** with `WATTSKA_LOGINS=required`, nobody can see or change anything on the server without an account. New set-ups start with it; yours stays as it is until you change it. See [docs/logins.md](docs/logins.md).
- **A link to the source code (NEU-115):** on Settings → *About this version* and the sign-in page. If you've changed the code and others use your server, set `WATTSKA_SOURCE_URL` to where yours is.
- **For contributors (NEU-117):** [how to contribute](CONTRIBUTING.md), a [contributor agreement](CLA.md), [how to report a security problem](SECURITY.md), issue forms, and checks on GitHub.

### Changed
- **The server won't start if it doesn't understand `WATTSKA_LOGINS`:** it must be `0`, `1` or `required`. Before, anything but `1` quietly meant off.

### Security
- **Other websites can't change anything:** a page on another site, open in the same browser, could send some changes to a server used without signing in, such as adding a route. They are now refused for everyone, as they already were for signed-in riders. Behind your own reverse proxy over plain HTTP, it must pass on the original `Host`.
- **Libraries with known faults (NEU-130):** updated minimatch, in the server, and some build tools. The minimatch one couldn't be reached from outside.

## [0.4.0] - 2026-12-30

New names and a licence, ready for sharing the app more widely. What's new, in short:
- **Neutron is now Wattska**, with everything you've done carried over;
- it's **free software**, under the GNU AGPL;
- the computer that draws HD is called the **derny**, and the health app you can link to is **OwnHub**.

After updating the server, choose **Reload app** when the app offers it, and see the notes on each new name below.

### Added
- **A licence (NEU-115):** the app is now under the [GNU Affero General Public License, version 3](LICENSE). The licences of the libraries it uses come with the app, at `/third-party-licences.txt`.

### Changed
- **Neutron is now Wattska (NEU-122):** the app has a new name, and Neutron Valley is now Wattska Valley. Rides, settings, unlocked roads and sign-ins all carry on, and rides you've already done keep the names they were saved with. If you run a server:
  - its settings now start with `WATTSKA_`. The server still understands the `NEUTRON_` ones, but `compose.yaml` doesn't, so before you update, stop the old app with `docker compose down` and rename them: `sed -i 's/^NEUTRON_/WATTSKA_/' .env`;
  - if you use Home Assistant, also add `WATTSKA_MQTT_TOPIC=neutron` to keep the sensors you have. Without it you get a new device with new sensors;
  - the Docker service and image are now called `wattska`. With your own compose file, change the image name;
  - Caddy's own root certificate is now served at `/wattska-ca.crt`. It's the same certificate, so there's nothing to install again.
- **Nucleus is now OwnHub (NEU-122):** the separate health and planning app has a new name, so its page is **Settings → OwnHub**. A link you already have carries on, and works whichever name the other app has.
- **The domestique is now the derny (NEU-122):** the computer that draws HD for other screens has a shorter name, after the motorbike that paces riders on the track. Other cycling apps are already called Domestique. If you use it:
  - start it with `npm run derny`, and change `scripts/domestique.mjs` to `scripts/derny.mjs` if it starts with the computer;
  - choose **HD** again on each screen;
  - if you signed in on it, sign in again with `--window`. The old browser profile, `~/.cache/neutron-domestique`, can be deleted.

## [0.3.0] - 2026-12-29

Riding feels closer to the road, and looks it. What's new, in short:
- a much richer **3D view**, and **HD**, where a computer with a big graphics card draws it for your phone, tablet or TV;
- **achievements, level-ups and personal bests** that pop up as you ride;
- **optional logins**, so each rider has their own rides, career and Gels;
- changing settings and devices **without ending the ride**, and joining two rides into one;
- an optional link to **Nucleus**, a separate health and fitness app;
- Neutron's **own FIT file code** in place of Garmin's kit;
- many fixes to power bests, saved rides and how the hills reach the trainer.

The app and the server need to be on the same version line: after updating the server, choose **Reload app** when the app offers it.

### Added
- **HD: a computer draws the 3D for your phone, tablet or TV:** run `npm run domestique` on a computer with a big graphics card and an **HD** button appears on the ride and Watch screens. The computer follows the ride, draws it and sends the picture over the home network; the numbers and buttons stay the screen's own. It only draws while a screen is asking. If it goes away, the screen goes back to drawing its own 3D within seconds. See [docs/derny.md](docs/derny.md).
- **Grand Tour 3D quality:** a level above Ultra, made for that computer: leafy trees and hedges, some turning to autumn, grass across the fields, dry-stone walls, windows, doors and roof tiles, clouds, wet roads in the rain, soft shade where things meet, and ghosts that glow. Auto never picks it, touch screens don't offer it, and its code is only downloaded when it's used. Low to Ultra look and run as before.
- **3D shadows (NEU-46):** the sun's shadows are crisp where they start and softer further out, as real ones are. At Ultra, trees, hedges, animals and buildings up the road cast shadows too, out to 250 m; before, there were none past about 45 m. It takes less work to draw than before.
- **3D water (NEU-48):** the sea, the river and the tarn reflect the sky, ripple with the wind and glint in the sun, and waves break along the beaches. The colours follow the time of day and the weather. At every quality level.
- **3D verges and road surface (NEU-49):** grass tufts, wildflowers and grit grow along the road near the camera and sway in the wind, with heather and rough grass up on the moor. The tarmac has a fine grain and the fields a soft mottle, so speed shows in the ground going by. At High and Ultra only, with more of it at Ultra.
- **Link to Nucleus (NEU-58):** optional, in **Settings → Nucleus**. Finished rides are sent to Nucleus, a separate health and fitness app you host yourself, and weight, FTP and max heart rate stay the same in both. If Nucleus is away, rides wait and go later. With logins on, each rider has their own link, and rides done signed out aren't sent. See [docs/ownhub.md](docs/ownhub.md).
- **Optional logins (NEU-20):** each rider can have an account with their own rides, career, Gels and settings. Off unless `NEUTRON_LOGINS=1`, and using Neutron without signing in works as before. The first account has the data already there; others join by invite. See [docs/logins.md](docs/logins.md).
- **Achievements for full trainer difficulty (NEU-54):** four, for riding the hills at their real steepness: climb the whole way to the pass, go all the way round a course, go round every course in Neutron Valley, and climb 1,000 m in total. They need 100% for the whole climb or lap, in Route mode with the trainer following the hills. A trainer that drops out for under 100 m doesn't spoil it. Rides from before difficulty was saved can't count.
- **3D ambient shading (NEU-47):** hedges, walls, trees, houses and animals get darker towards the ground, and the grass darkens softly under and around them, so they sit in the landscape instead of looking pasted on. It's worked out when the world is built rather than every frame, shows at every quality level, and works under cloud and beyond the reach of the sun's shadows.
- **Join two rides into one (NEU-53):** when a ride starts within 15 minutes of the last one ending, the finish screen and the ride's page offer to join them. They become one ride with one FIT file, with the gap as a pause, and XP, Gels, bests and achievements are worked out once for the whole ride. **Split** on the ride's page undoes it.
- **Personal bests during the ride (NEU-51):** beating your best 5 seconds, minute, 5 minutes or 20 minutes of power, or your highest heart rate, pops up once the effort is over and earns Gels: 10 for power, 5 for heart rate. Each kind pays once a day at most, and you can spend the Gels on the same ride. Rides since exploring began are paid for the bests they set.
- **Achievements you can earn again (NEU-55):** the badge counts them ("×3") and opens to show the dates. Repeats give a fifth of the XP. Your past rides count towards them.
  - **Every time you do it:** Century (now 100 miles), Metric century (100 km, which used to be called Century) and Vertical kilometre.
  - **Every month:** Big month (300 km) and Mountain month (3,000 m climbed).
  - **Every year:** Season opener (your first ride of the year), Full calendar (a ride in every month) and Biggest year yet.
- **Achievements and level-ups during the ride (NEU-50):** they pop up on the ride screen, and on a Watch screen, within a few seconds of being earned. They come one at a time, and wait while there's a junction to choose at. Ones for finishing a number of rides still wait for the finish screen. Test rides show them marked as not kept. The bike shops know about a new level straight away.
- **Change settings without ending the ride (NEU-52):** pause, then **Settings** or **Devices** on the ride screen. Trainer feel, tiles, view, weight, gears and which setup you use take effect at once, and devices can be paired or disconnected. The ride waits, held even if you pedal, with **Back to your ride** on every page. Keys and the Click leave the ride alone meanwhile, and the simulator can't be picked, as it would turn the ride into a test ride.
- **Difficulty is saved with each ride:** how steep the hills felt along it, for achievements later (NEU-54).
- **Your real gear on the ride screen:** with **Real gears** chosen in Settings → Rider, a Gear tile shows the gear you're in ("50×17"), worked out from cadence, the trainer's speed and your chainrings and cassette. It takes a few seconds to follow a shift, and shows just the ratio ("≈2.6 : 1") while it could be one of several gears.
- **See every Click press (NEU-23):** a press flashes the button and what it did ("Y  Difficulty 60%") on the ride screen, and the Devices page says which puck of a Click v2 is connected once you've pressed a button.
- **Ultra 3D quality:** two levels above High:
  - **More scenery:** half as many trees again, hedges, fields and animals drawn out to 1.3 km (was 900 m), and a 3.4 km view (was 2.6 km).
  - **Full resolution:** the same scenery at the screen's full resolution (up to 3×).

  On Auto, the 3D view climbs to Ultra when frames come fast enough and drops back if they slow down. It can also be fixed in Settings.
- **Draw time in the trace:** every 30 s the 3D log says how long a frame takes to draw and how much of the frame that is ("60 fps at High · draw 9.8 ms (59% of a frame)"). The frame rate alone stops at the screen's 60 fps, so it couldn't show how much room is left.

### Changed
- **For developers (NEU-116):** `main` now holds released versions only, and finished work comes together on `develop`. `npm run release` makes a release branch, and `npm run release -- finish` merges and tags it. See [docs/releasing.md](docs/releasing.md#branches).
- **Our own FIT file code (NEU-114):** rides are written and read without Garmin's kit, whose licence limits how the app could be shared. The files hold the same values as before, checked against Garmin's kit in the tests, and they open several times faster.
- **Heart rate tile:** the zone is now the main figure, followed by bpm ("Z2.4 124 bpm"). Without a max heart rate in Settings it shows just bpm (NEU-57).
- **3D quality minds the phone's heat:** on Auto it doesn't step up while Android says the phone is warm (thermal headroom 0.75 or more), and steps down a level when it's hot (0.9).
- **Room for more than one world (NEU-33):** groundwork for more regions. Rides, maps, the 3D view, shops, unlocked roads and places now go by the world they're in instead of assuming Neutron Valley. Nothing looks different yet.
- **Reading old data (NEU-34):** it's all in one module now, with a rule in `docs/world.md` on when a change needs a new id and how long old forms are read. Settings a device kept from before setups existed (4 December) are no longer carried over.

### Fixed
- **Average speed of laps in saved rides:** every lap after the first counted its distance from the start of the ride, so the FIT file gave it an average speed far too high. Rides already saved keep the old number.
- **Chart and label slips (NEU-78):** speed, cadence and elevation scales on a ride's page no longer start below 0, the last time under the charts isn't cut off, and the power curve's legend has its own row above the lines. In 2D, a climb's summit flag stands taller when a kilometre board or lap line is in the way, so its label can be read.
- **Courses look different from each other (NEU-77):** each part of Neutron Valley now has its own trees and grass, blending from one to the next: poplars by the river, pale turf and wind-shaped pines on the coast, copper beech woods, dry slopes round the orchard, dark firs up at the pass. Before, the same cone tree and bright green were nearly everywhere. Houses have windows and doors and trees no longer stand in front of them, the far mountains have lost their vertical streaks, and road lines dim at sunset and in shade. Trees hidden by the haze or behind the view are no longer drawn, so there's less to draw than before.
- **Roads unlocked on a ride stay unlocked:** a road paid for with Gels from the same ride could be locked again afterwards, with the Gels back. The server turns the road down until it has the ride, and the app gave up on it if it asked just as the ride ended, or after being reopened before the ride was sent. It now keeps the road until the ride is there.
- **HD after an update:** a computer drawing for others that was running while the server was updated could never start its 3D, and said nothing. It now loads all it needs when it starts, and if it can't draw it gets the new version and tries again. A screen with HD on says so while it's drawing its own 3D.
- **HD when the phone is turned:** the picture was lost on some phones when they were turned during a ride. The computer now starts the video afresh at the new size.
- **The way to a bike shop:** the message on the way there said which side of its lane the door is on, before you'd turned into the lane. It now says which way to turn at the junction, then the side once you're in the lane.
- **Far country no longer looks like snow (NEU-76):** the haze takes the colour of the sky just above the land. It showed most at Low quality, under a blue sky.
- **Price tags no longer cover place names on the map (NEU-75):** a tag moves along its road to a clear spot, and tapping it there still offers the road. A place with a bike shop shows one name instead of two on top of each other.
- **The rider stays in view on a sideways phone (NEU-74):** the ride's buttons sit at the two sides instead of across the bike and road, and the map moves up under the tiles. The difficulty has a background, and no button is less than 36 px high.
- **The whole menu shows on a phone (NEU-73):** Career and Settings ran off the right-hand edge. On a narrow screen the pages now have a row of their own.
- **The Rides page fits a phone (NEU-72):** each ride takes two lines, with Delete in reach and the normalized power and heart rate shown too. The page no longer scrolls sideways.
- **Smaller loose ends (NEU-71):**
  - One false second of very high power no longer counts as a best, or as the ride's highest power.
  - A very long ride's details are no longer refused by the server.
  - The app says that standard Bluetooth (FTMS) can't tell the trainer your weight, and Tacx FE-C can.
- **Chain loss is counted once (NEU-70):** the trainer measures power after the chain, and the speed model took off another 2.4 %. The same effort is now about 1 % faster on the flat and 2.4 % on steep climbs, so ghosts and best times from before are a little easier to beat.
- **Imported routes have an end (NEU-69):** at the end of a GPX route the speed carried on but the distance stopped. The ride screen now says the route is finished, and how long it took, and there is always road ahead: a route that comes back to its start goes round again, and any other turns back the way it came.
- **The hills come back after a workout (NEU-68):** the trainer stayed flat once a workout was over, while the road on screen climbed. It now goes back to the road's slope over half a minute. The −5% and +5% buttons go with the workout.
- **A heart-rate cap no longer spoils a ramp test unnoticed (NEU-67):** the cap lowered the test's targets, and the low result was offered as your FTP. The start screen now says so and lets you ride that one test without the cap, which is otherwise kept. If the cap did hold a test back, no FTP is offered.
- **Fastest 5, 10 and 40 km are the same on the ride and once it's saved (NEU-66):** the ride screen left pauses out and the saved ride counted them, so an achievement could appear on the ride and vanish afterwards. Both now go by the clock, pauses included, like power bests. Hard minutes no longer carry an effort across a pause; stored rides are worked out again once, each with the FTP it had.
- **Rides that couldn't be sent are sent as soon as they can be (NEU-65):** a failed upload was only tried again the next time the app started, and only if the server answered at that moment. The app now keeps trying: after 15 seconds, then less often up to every 5 minutes, and at once when the network returns or the app is reopened. It never does so during a ride.
- **Starting a new ride no longer overwrites an unfinished one (NEU-65):** a ride cut short by a crash is kept until you save or discard it, however many rides follow.
- **A finished ride can't fall between two copies (NEU-64):** ending a ride deleted its crash copy before the finished ride was stored, so a crash or full storage at that moment lost it. The finished ride now takes the crash copy's place in one step. If the device can't store it, the crash copy stays, the ride is still sent, and the summary says to download the file.
- **Rides sent at the same moment all stay in the list (NEU-63):** each upload read the ride list, added its own ride and wrote the list back, so of several at once only some stayed listed. Uploads, deletes, joins and splits now take turns, and so do changes to routes, workouts, test rides and unlocked roads.
- **A frozen app no longer invents power (NEU-62):** when the app stalled during a ride, say with the phone locked, every missed second was filled with the first reading afterwards, which could set a false best. More than 3 missed seconds are now left out like a pause: no power, distance or time. Shorter hiccups are ridden through second by second, and in the background the trainer's readings keep the ride going when the browser slows the app's own timer.
- **HD from a slow or busy computer:** the screen asked again every 6 seconds until a picture came, and each time the setting up started over, so a computer that needed longer never got there. It now lets an answer that's on its way finish, and waits longer after each try.
- **Rests count in power bests (NEU-61):** best 5, 10, 20 minutes and longer, the power curve and the FTP estimate used to join up the riding either side of a pause, so efforts with rests between them looked like one long one. A rest now counts as no power. Normalised power no longer carries the effort before a rest over to the riding after it. Stored curves are worked out again once, so a best set with a pause in it may go down.
- **Floating trees in 3D:** trees on ridges and hilltops hung in the air, some of them well above the ground. Every tree now stands on the ground as it's drawn.
- **3D bridge on Orchard road:** it was built level on a sloping road, so its deck stood over the road at the downhill end and the rider went through it. It now follows the road's slope. Its ends now meet the land too: the banks run right up to it and down to the ground, with stone walls holding them, where the road used to hang in the air.
- A setup changed while an earlier change was still being saved could go back to the earlier one.
- **Typing decimals in Settings (NEU-56):** weight, height, drag area and rolling resistance keep the point while you type (a comma works too), and weight is kept to 0.1 kg. An emptied weight box keeps the last weight; it used to be saved as the default. Chainrings and cassette can be typed normally too.
- **Hills reach the trainer when another device is switched off:** in the Android app, a remembered device that didn't answer (a Click left off) held up every Bluetooth command, so the trainer could go a whole ride without a gradient, and the pairing pop-up got stuck too. Each device now has its own queue, the trainer is sent only the newest command, and the log says so if it stops taking them.
- **Devices left out of the setup aren't looked for:** unticking one under **Also pair** stops the app trying to connect to it.
- **Leaving a bike shop:** you set off already facing the road, with no U-turn past the door, and left and right at the junction are as you see them. They were worked out from the way you'd come in, so a right turn could go left.

## [0.2.0] - 2026-12-18

The connected world arrives. **Neutron Valley** replaces the standalone routes: a valley of roads with junctions, a ring road, courses in both directions and free rides. Most of it starts locked under mist, and riding earns **Gels** to open it up, by picking a road at a junction or from the start screen's map. Also in this release:
- three **bike shops** where you can change your look;
- maps on the ride, Watch and start screens;
- a much richer 3D view (time of day and weather, animals, hedges and landmarks);
- heart-rate zones and drift;
- Home Assistant sensors over MQTT;
- test rides on the simulator;
- checks on every push.

### Added
- **Unlock roads from the start screen:** a locked course's note has an **Unlock** button that buys every road it still needs, and tapping a 🔒 price on the start screen's map offers that one road. Riding up to a road and picking it at the junction works as before.
- **Courses start and finish at the edge of the village (NEU-25):** each valley course now has its line under an arch at the gate it leaves by, where the village meets the countryside, instead of in the middle of the village. Courses still come back through the centre to the gate, so they're the same length, except The hairpins, which goes out and back by the same gate and is now 0.5 km shorter. Bests and ghosts start again on the new courses, but your old rides stay in your history. Courses you'd already been round still count as done, so their first-time Gels aren't paid twice, and their mist stays clear. Your balance doesn't change.
- **Gels as you ride (NEU-24):** a count of Gels to spend sits beside the round map, on the Watch screen too. A first time round a course pays out the moment you finish the lap, with a pop-up; the little every ride earns is added at the end of each lap and each stretch of a course, with a quick "+3". You can spend them straight away, on the same ride, and an unlock says what's left. The start page and the Career page show your balance too. Before, a ride's Gels only arrived once it was saved, so you set off with nothing to spend.
- **Tap a way at a junction** to pick it, as well as Left / Right. Without a working remote there was no way to choose a road.
- **Exploring (NEU-16):** most of Neutron Valley now starts locked and under mist. Beech hill and the ring road are open. Riding earns **Gels**: most for the first time round a course (and half that for the other direction), and a little for every ride. Only rides from now on count.
- **Unlocking roads (NEU-16):** closed roads have a barrier across them, set back past the junction's rounded corners (so at Willows the one on the Coast road no longer stands in the junction), and junctions show what each costs. Pick one you can afford with Left / Right and it unlocks as you ride in. A course opens once all its roads are unlocked. If every way on is closed, you turn round. The simulator can open any road, for that ride only.
- **Mist (NEU-16):** country you haven't ridden is misty in the 3D view and on the maps, and clears as you ride into it. Once you've been all the way round a course, the mist clears from everything inside its loop and further out round it, not just along its roads, straight away on the ride where you finish it.
- **Unlock everything (NEU-16):** a switch in Settings → Exploring. Your own GPX routes stay locked until the second region is built, unless you use it.
- **Bike shops (NEU-14):** three in Neutron Valley: Village Cycles, Harbour Wheels and Summit Cycles at the pass, each down a short lane off the junction there. Pick the lane at the junction like any other way (it's always open). The bike slows and stops at the door by itself and the shop opens; **Back to the road** takes you round and back to the junction, and on along your course (NEU-22). The maps show them. A free ride can start from any of them (instead of the village start line).
- **Change your look (NEU-14):** in a bike shop, pick a jersey style, shorts, helmet, shoes, frame, wheels and bar tape, with a turning preview. Things unlock with career level; a locked one can be tried on. Looks only, nothing changes your speed. The 3D view, the 2D view (jersey, helmet and frame) and Watch screens all show it, and a level-up says what it unlocked.
- **Map of the valley (NEU-19):** a small round map on the ride and Watch screens shows the roads around you, turned the way you're heading, with the way ahead in blue, including your choice at the next junction. Tap it (or press N, or give it to a remote button in Settings) for the whole valley: named places, the sea, river and tarn, your course and where you are. The start screen shows the chosen course, or where a free ride will start. Roads you've ridden on saved rides are picked out in white, with how much of the valley that makes.
- **Leaning into corners (NEU-21):** in the 3D view, you and your ghosts lean into bends, further the faster you go and the tighter the bend (up to about 34°). Changing lane tips you a little too.
- **Village ring road (NEU-15):** a 1.6 km road all the way round the village in Neutron Valley, so you can pick a route while riding. It crosses the four roads in at gates about 250 m out. Going round again is the default; Left or Right takes you out or into the village, and the prompt and signposts name the courses that set off each way. You can also ride back out the way you came without stopping. Courses keep exactly the same road and distance, so bests and ghosts carry on.
- **Turn round (NEU-18):** stop on a Neutron Valley road (or pause) and a **Turn round** button appears. You swing round in the road and ride back the way you came, with distance still counting up. Also on the U key, and can be given to a remote button in Settings. Not within 85 m of a junction. Press it again before moving off to turn back.
- **Valley courses in reverse (NEU-14):** tick **Ride it in reverse** under any Neutron Valley course. Each direction has its own bests and ghosts. A free ride can set off the other way too, from where you stopped or from the village.
- **Free ride in Neutron Valley (NEU-14):** a new choice in the route list with no set course. It carries on from where your last free ride stopped, on any device, or starts at the village. Straight on at each junction unless you choose with Left / Right. The place moves on when a free ride is saved, so a discarded ride or a simulator test ride leaves it alone. Stretches that follow a course still count towards that course's bests and ghosts when ridden from its start line.
- **Home Assistant sensors over MQTT (NEU-7):** ride on/off and state, power, heart rate and zone, cadence, speed, grade, distance and moving time, as a Neutron device that appears by itself through MQTT discovery. Off until a broker is set in `.env`. Simulator and replay rides are left out unless asked for. `/api/health` says whether the broker is connected. See [docs/home-assistant.md](docs/home-assistant.md).
- **The hairpins, a new Neutron Valley course (NEU-5):** 23 km from the village. Up High street to the orchard, then 6.9 km climbing to the new Lookout (610 m) by eight hairpin bends across the hillside, along Ridge road to the pass, and down East ramp. The hairpins and Ridge road are also open from the orchard and the pass on any ride. Existing courses and their roads are unchanged, so bests and ghosts carry on.
- **High ground looks different (NEU-5):** moorland of bracken, heather and rough grass above about 360 m, with trees thinning out to none by 520 m. There's a tarn in a hollow beside the Lookout, with boulders round its shore and a cairn at the top. Where roads wind close together, as on the hairpins, the ground between them now slopes smoothly from one to the other instead of stepping halfway, and it is modelled finer there.
- **3D movement on the skyline (NEU-11):**
  - Wind turbines: a farm or two on the highest open ground, well away from the roads, with their rotors turning into the wind (faster under cloud and in rain).
  - Birds: loose flocks crossing the sky ahead, flapping in bursts and gliding, and buzzards circling high up. They stay down in the rain.
  - A red flag at the top of any route that climbs 60 m or more (by the cairn on Over the pass), streaming and rippling downwind.
- **3D time of day and weather (NEU-13):** Settings → setup → **3D sky** picks Morning, Midday, Afternoon, Sunset, Overcast or Light rain, or Auto, which varies so riding at the same time each day doesn't always look the same: the time of day shown drifts from day to day (a 7 pm ride might be early afternoon one day and sunset the next; dusk at the latest, never dark), and the weather comes and goes, about two rides in three clear, the rest cloudy or in light rain, with clouds rolling in or clearing over several minutes during a ride. The same moment looks the same on every device. Each look sets the sun's height, bearing and colour, shadow strength, sky and haze colours, view distance, and the far hills' shading; under cloud the sun disc goes and shadows soften, and light rain adds falling streaks with a shorter view. Kept per device, like 3D quality; a change applies within seconds during a ride.
- **3D lighting (NEU-10):**
  - Neutral tone mapping, so bright greens and sunlit walls roll off gently instead of looking flat.
  - A lower afternoon sun about 35° up, with its disc and glow in the sky, and longer shadows.
  - Shadows are crisper near the road: the shadow box is smaller and sits ahead of the rider, moving in whole texels so the edges don't shimmer, with a 4096 map at the top quality level.
- **3D grazing animals (NEU-9):** sheep and cows lower their heads to the grass and chew, each on its own rhythm, and about one in five near the camera now and then lifts its head and ambles somewhere else in its field.
- **3D crop fields (NEU-9):** striped fields of ripe wheat, young barley, flowering rapeseed and fresh ploughing in the lowlands, with the hay bales now lying on stubble. They are drawn near the camera only, out to twice the animals' distance, and herds and flocks stay out of them.
- **3D rider, more alive (NEU-12):** the feet tilt through the pedal stroke (heel down over the top, toes down at the back) in white socks, the shoulders and head move a little with each stroke, and on a fast descent, freewheeling, the rider tucks low with hands in the drops. The bike has a chainring, chain and cog, pedals, a seatpost, and a bottle in its cage.
- **Laps at the start/finish line** on loops and world courses: a lap each time you cross the line (in the FIT as position laps). From 1 km out a callout counts down ("Start/finish in 400 m · end of lap 1"), then shows the lap just done with its time. On a world course the chequered arch now stands at the line on every lap, not just the first, and the 2D view marks it too (it used to show a FINISH banner at the end of the planned road).
- **On-screen gear buttons with a remote connected**, as an option per setup (Settings → Controls & remotes). A fallback for when the Zwift Click plays up.
- **Bluetooth trace recorded by default:** from start-up, sent to the server with each ride (Devices → Trace recorder to turn it off on this device). Small: a few entries a second. So the next time a device drops out, the trace shows what happened.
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
- Android app support: inside the new Android app (`neutron/android`, a separate repo), Bluetooth goes through Android's own API instead of Chromium's Web Bluetooth, which since an Android 17 update can't turn on the Tacx Neo's FE-C notifications. The device code is unchanged; a small adapter (`packages/devices/src/bluetooth.ts`) stands in for Web Bluetooth and rediscovers services when Android 17 returns an empty list after connecting. The plugin's code loads only inside the app. See `docs/deploy.md` → Android app.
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
- **Zwift Click v2 right puck rides on its own (NEU-23):** by default Y shifts up, B shifts down, Z turns left and A turns right, laid out as on the puck. The Click v2's left puck stops sending presses about a minute after connecting unless Zwift has unlocked it, and the right puck doesn't. A, B, Y and Z used to pause, lap, skip the stand-up prompt and skip a workout step; those stay on the keyboard (Space, L, X, S) and can be given to any button in Settings.
- **On-screen gear buttons are on by default**, also with a remote connected and in setups you already have. A Zwift Click v2 can stop sending presses while it still counts as connected, which left no way to shift. Turn them off per setup in Settings → Controls & remotes.
- **Racing line at speed:** it now takes bends the way a fast rider does, from the outside edge, in to the apex, and back out to the outside edge. The faster you go, the more it swings: at climbing speed it's still the shortest way round, and from about 43 km/h it uses the whole road. The bike also points where it's going when it crosses the road.
- **Junctions in the 3D view look like real ones:** the corner between neighbouring roads is filled to a rounded kerb with its own edge line, edge lines stop where the kerb starts instead of running into the junction, side roads end in give-way lines, the outside of a junction has a round kerb, and plain bends are marked through.
- **The rider turns smoothly through bends and junctions:** position and heading follow a smooth curve through the road's points instead of turning in a step every 10 m.
- **Junctions in the 3D view are rounded** like real road junctions: turning from one road onto another follows a curve (about 18 m radius), drawn as asphalt at every junction, instead of snapping round a point. Distances, course sections and records are unchanged. In lane mode the rider swings out wide on the way in, takes the inside at the apex and runs out wide again; the racing line does the same on its own.
- **Gear shown once:** with a Zwift Click connected, the gear is in the HUD at the top; without one, shift buttons at the bottom show it and the HUD tile is hidden.
- **Workout panel out of the way:** in the 3D view it's a slim panel (target, time left, step name, intensity) without the workout chart, so the road ahead stays visible. A countdown bar for the step runs down the right edge in portrait (bottom edge in landscape) with marks at 15, 10, 5 and 1 minutes left, and "10 minutes left" style call-outs as each passes. The 2D view keeps the chart.
- Virtual shifting goes higher: the top gear is now about 7.5 (was 5.5), so descents no longer run out of gears at 40–55 km/h, and the pedals keep some resistance there. Gears are about 10 % apart instead of 9 %; your old top gear is now about gear 21, and rides start in gear 12, which feels like the old gear 14.
- Default controls: Up/Down shift (harder/easier); Left/Right on the Click, arrow keys and d-pad no longer shift, and are kept for turning at junctions later.
- Trainer difficulty now scales climbs only. Descents are sent in full, so the trainer's motor can keep the flywheel turning when you coast.
- Trainer feel and stand-up prompt settings are now part of the active setup (carried over from earlier per-device settings).
- Bluetooth connects now time out after 20 s with a hint (the device is usually held by another app) instead of hanging; they run one at a time, and each step (link up, services, ready) is logged to the trace.
- Bluetooth devices get a 1 s pause after the link comes up before any requests. This made a Garmin HRM 200 work on Android Chrome; without it, heart-rate notifications never started. HR and cadence sensors also stay connected if Chrome doesn't confirm notifications, and log whether data arrives.
- A trainer used for two roles (e.g. also as the cadence sensor, or FTMS then FE-C) shares one link; disconnecting one role no longer drops the other.
- `npm run dev` stops with a clear message if its ports are taken or either process dies, and prints the server's version when it is up.
- **For developers:** every push to `main` runs the typecheck, unit tests, build and browser tests in Gitea Actions (`.gitea/workflows/check.yml`). A test records the valley's shape, so a change to a road that would reset bests and ghosts is caught. The client store, the 3D scene, the ride screen and the server's routes are split into smaller files, with no change in behaviour.

### Fixed
- Trees standing on the asphalt in the wide corners of junctions (two at Willows), and signposts standing in the road at the ring road's gates.
- **Trees in the orchard and its junction:** woodland trees no longer grow among the orchard's rows of fruit trees, and no fruit tree (or other landmark) stands in the rounded corners of a junction.
- **A 13 m jump in recorded distance** (19.2 km into the 14 Dec ride): the ride clock followed the device's clock. When the phone corrected its time backwards by about 2 s, the once-a-second samples paused while the ride carried on, and the next sample showed 13 m from nowhere. The ride clock now moves on by a monotonic clock, so it never steps back or jumps. Timestamps are still real times.
- **3D bike geometry:** the front wheel sat too far back, under a fork steeper than the head tube, and clipped the down tube. The frame now follows a real 56 cm race bike: 73.5° head tube, fork blades raked forward to an axle 40 mm ahead of the steering axis, 580 mm front-centre, 404 mm chainstays, and the bottom bracket 72 mm below the axles. Both tyres clear the frame, and they sit on the road instead of 1 cm into it.
- **The 3D rider pedalled backwards** (it always had). The cranks now turn forwards, for ghosts too, and the standing rock is timed to the push, with the bike leaning away from the leg whose pedal is forward.
- **The bike's shadow stopped short of the wheels:** the shadow bias pushed every shadow about 0.3 m away from what cast it. The depth range is now tighter, with a small normal bias, so shadows meet the tyres and feet without speckling the ground.
- **Short downhill sprints count towards power bests:** a burst of 10 s or less above 140 rpm, out of and back into coasting, was briefly treated as a false reading and left out of power curves and bests. Real sprints look the same, so all recorded power counts. Stored curves are worked out again once.
- **False starts in the totals:** rides under 2 minutes stay in the ride list (marked "False start") but no longer count in bests, career, totals or the ride count.
- **The rider jumping along the road in the world:** each time the road ahead was extended, the rounded corner at the end of the last leg re-stretched the whole leg, so the rider moved up to about 30 m at the same distance (13 m on Orchard circuit, 28 m on River and coast). Corners now only bend the road near them.
- **Heart-rate zone easy to miss:** it's now a coloured badge next to the bpm ("Z3.7") instead of in the tile's label, which was cut off on a phone.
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

### Removed
- **The eight standalone routes** (Flat loop, Rolling hills, The Climb, Valley loop, Coast road, Two climbs, Hill repeats, Endurance ramble). Rides already done on them are kept, with their stats and bests. A setup that used one now starts on River and coast.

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
