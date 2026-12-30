# Hardware checklist: first trainer session

The aim is to get the most information out of each session on the real trainer. Every step is recorded in a **trace**, so problems can be reproduced afterwards without the hardware.

## Before you start (one-off)

1. **Update the trainer firmware** with the manufacturer's app, once. Then leave it alone while tuning.
2. **Close other apps that might grab the trainer**: the manufacturer's app, Zwift, and the Garmin Edge if it's paired as a controller. Bluetooth FTMS allows only **one controlling app** at a time. Sensors such as HR can usually serve several apps.
3. **Make the phone talk to the dev server over a secure context.** Pick one option:

   **Option A — Chrome flag (Wi-Fi).**
   1. On the phone's Chrome, open `chrome://flags/#unsafely-treat-insecure-origin-as-secure`.
   2. Add `http://<desktop-LAN-IP>:5173`, then set the flag to Enabled and relaunch Chrome.
   3. Open `http://<desktop-LAN-IP>:5173`.

   **Option B — USB.**
   1. Enable USB debugging on the phone and connect it to the desktop.
   2. On the desktop, run `adb reverse tcp:5173 tcp:5173`.
   3. On the phone, open `http://localhost:5173`. This counts as secure without any flag.

4. **Start the dev server** on the desktop with `npm run dev`. It serves the app on port 5173 and the API on 8787 (proxied through 5173).
5. **On the phone:** allow Chrome to use Bluetooth and Nearby devices. Android may also want Location turned on to scan.
6. **Free the devices on the phone itself.** A Bluetooth device that another app on the same phone holds shows up in Chrome's chooser but never answers a connect (the first session hung for minutes this way):
   - Force-stop Zwift Companion, Tacx Training, Zwift and Garmin Connect (Settings → Apps → … → Force stop).
   - In Android Settings → Connected devices, *Forget* the trainer and the HR strap if they appear there.
   - Turn the phone's Bluetooth off and on.
   - Wake the devices: pedal the trainer, wet and wear the strap.

   If a connect still fails, the app now says so after 20 s and the log shows how far it got (`connecting to …`, `link up`, `services: …`, `ready`).
7. **Pair one device at a time** and wait for *connected* (or the error) before starting the next.

## Session script (~15 minutes)

On the phone, go to the **Devices** tab and work through these steps in order.

| # | Step | What to look for / note down |
|---|---|---|
| 1 | Tap **Start trace** | The entry counter starts counting |
| 2 | **Pair (Bluetooth)** for the trainer and pick it from the chooser | State goes to *connected*; the log shows `capabilities {...}` |
| 3 | Pair the HR strap, then the cadence sensor | Both show *connected*; live HR and cadence appear |
| 4 | Pedal easily for 30 s | Live power, cadence and trainer speed look sane |
| 5 | **Set ERG** 150 W, ride 1 min; then 250 W, 1 min; then 400 W, 30 s | The trainer holds the power at different cadences. How fast does it settle? |
| 6 | **Set grade** 0 %, 5 %, 10 %, −5 %, about 45 s each, in different gears | Does the resistance feel right? On −5 %, does the trainer push you along (motor-assisted descent)? |
| 7 | **Set resistance** 20 %, then 50 % | Note how heavy each feels |
| 8 | Switch the HR strap off for 20 s, then back on | It reconnects by itself (log shows `reconnect attempt`) |
| 9 | Sprint for 10 s | Peak power and cadence readings |
| 10 | Tap **Stop & send to server** | The log shows `trace uploaded as …` |

If the trainer pairs but **ERG or grade changes do nothing** (or the log shows control-point errors), tap **Disconnect**, then **Pair (Tacx FE-C)** and repeat steps 5–7. That path drives the Neo over Tacx's own FE-C-over-Bluetooth channel instead of FTMS. Note which of the two worked better.

Then try a real ride:
1. Go to **Ride**, pick **Wattska Valley: River and coast**, mode **Route**, and tap **Go to start line**, then **Start**.
2. Ride for 10–20 minutes.
3. Tap **End**, then **Save & end**, then **Download FIT**.
4. Optionally upload the FIT file to Strava by hand to check it's accepted.
5. If there's time: mode **Workout**, pick **Recovery spin** and ride 5 minutes. Check that the trainer follows the targets, and that **Skip**, **+5% / −5%** (or a Bluetooth remote's volume or page keys) work. Settings → *Controls & remotes* shows which key a remote sends.

### Zwift Click (about 5 minutes)

The Click support is written from the community's notes on the protocol and has not met a real Click yet, so this checks it.

1. On **Devices**, with a trace running, tap **Pair (Bluetooth)** on the **Zwift Click / Play** row and pick the Click. Press a button first if it's asleep.
2. The log should show `handshake ok`. If it says *no "RideOn" reply… the firmware may be old*, update the Click in the Zwift Companion app and try again.
3. Press **+** and **−** a few times. The line under the row shows the button name, what it does (Up/Down), and the raw bytes.
4. If a press shows nothing, or the wrong button, note the raw bytes from the log (`unknown … message`) and keep the trace: that is enough to fix the button table.
5. In a ride on ERG mode, + and − should change the target by 10 W.

**A Click v2's two pucks connect separately.** Press a button after pairing: the Devices page then says which puck it is. To change puck, tap **Disconnect** first (the Android app otherwise reconnects the one it remembers), then pair the other. On the ride screen every press flashes the button and what it did.

**A Click v2 that goes quiet about a minute after connecting** (battery messages still arrive, presses don't; seen 16 Dec 2026, firmware 1.2.0) is locked. Zwift's app unlocks it for about a day: open Zwift (not Companion; no subscription needed), connect the trainer and the Click on the pairing screen, wait about 30 seconds, close Zwift fully, then connect it here. See BikeControl's troubleshooting guide and its issue 68.

## What to report back

- Anything odd in the log (copy the text, or screenshot the log card).
- How the ERG and grade changes felt: lag, harshness, too easy or too hard.
- Whether the trace and the ride both appear on the server. Traces are stored in `data/traces/`; rides in `data/fit/`, and they show on the **Rides** tab.

Traces can include device names, so they stay in `data/`, which is never committed.
