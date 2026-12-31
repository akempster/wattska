# Native Android shell

Status: built 2026-12-08; first hardware check passed the same day (see step 4). The shell app is its own repo,
[wattska-android](https://github.com/akempster/wattska-android) (build, install and server settings are in its README).
The adapter is `packages/devices/src/bluetooth.ts` here.

## As built (2026-12-08)

- **Adapter.** `bluetooth()` returns `navigator.bluetooth`, or in the app an adapter over `BleClient`. The device
  classes call `requestDevice(options, nativeFilter)` from the same file, so each one says what the native picker
  looks for: Tacx `namePrefix: 'Tacx'`, Zwift service `0xFC82`, HR and cadence their standard services. Without a
  hint the adapter uses the filters' services, or else the first name prefix.
- **Rediscovery.** After `connect`, an empty `getServices` list means wait 500 ms × the try number, then
  `discoverServices`, up to 5 times.
- **Same object per device.** The adapter keeps one device object per MAC address, as Chrome does, so roles sharing a
  link see the same `connected` state. Service and characteristic objects are made fresh on each connect, so
  listeners from the previous link don't pile up.
- **Cancelled picker** comes back as `NotFoundError`, as in Web Bluetooth. `gattserverdisconnected` fires on a dropped
  link and on our own `disconnect()`. A connect that finishes after being cancelled is dropped (`AbortError`).
- **Lazy plugin.** The plugin's JavaScript is a separate chunk, loaded only inside the app.
- **Traces and bug reports** say which path was used: trace header `shell: native | browser`, and a *Bluetooth* line
  in Settings → About.
- **Shell.** Capacitor 8.6, app id `app.wattska` (`uk.neutron.trainer` until 31 Dec 2026). The app asks for the server URL
  when it's first opened (https only), unless one was built in with `WATTSKA_SHELL_URL`. It can be changed in the app:
  long-press the icon → *Change server*. The same dialog offers *Retry* when the server can't be reached. `allowNavigation` and the bridge
  are limited to that host. The app also trusts user-installed CAs, so the internal-CA deploy option works.
- **Not done yet:** the plugin version in the trace header, and the rest of the hardware run (step 4).

## Spike result (2026-12-08)

A bare Capacitor 8 app with `@capacitor-community/bluetooth-le` 8.4.0 ran on the Pixel 6a (Android 17, WebView Chrome
158). Its code is the first commits of the wattska-android repo.

- **Neo:** FE-C notifications on in 41 ms, and data arrived continuously: pages 0x19, 0x10 and 0x47, about 4 a second.
- **Click:** connected, both channels on, the "RideOn" handshake worked and button data came in. It also worked after
  disconnecting and reconnecting, which failed in Brave.
- **Android 17 quirk.** Straight after `connect()`, or a quick reconnect, `getServices()` can return **no services**.
  It happened every time on the Neo, whose link was already up (MTU 107 from another client). Calling
  `discoverServices()` again fixed it: about 1.35 s, after a 500 ms wait. The adapter must do this: when the list is
  empty, wait and rediscover, up to 5 times.
- **Device picker.** The plugin's picker only lists devices that are advertising. The first try at picking the Neo was
  cancelled, probably because it hadn't shown up in the list yet. Leave the picker a few seconds.

## Why

Between 6 and 8 Dec 2026 the Pixel 6a took an Android 17 update. Since then, Chromium browsers on it (Chrome 158 and Brave) can't
turn on notifications for the Tacx Neo's FE-C characteristic:

- `startNotifications()` on `6e40fec2-…` never resolves.
- Every GATT write queued after it hangs too.
- Google's own Web Bluetooth notifications sample stalls the same way.

The phone itself is fine: on the same phone nRF Connect, MyWhoosh, the Tacx app and a Garmin 1040 all work, nRF with no
bond. So Android's native Bluetooth works and only Chromium's layer over it is broken. A web page can't get around
that.

A thin Android app that hosts the existing web client and does Bluetooth through Android's own API removes the
dependency on Chromium's Bluetooth layer. The browser PWA stays as it is for desktops and for when Chromium is fixed.

## Shape

**Shell.** Capacitor 8 (`@capacitor/core`, `@capacitor/android`) plus `@capacitor-community/bluetooth-le` 8.x (8.4.0
today; peer `@capacitor/core >= 8`). Capacitor 9 is out, but the plugin's 9 line isn't confirmed yet, so start on 8.

**Content: load the deployed site rather than a bundle.**
- The shell's WebView opens the server URL (Capacitor `server.url`).
- It has the same origin as the PWA, so `/api`, IndexedDB, the service worker and the update flow all work unchanged.
- Updates keep shipping by deploying the server. The APK only changes when native code or plugins change.

The alternative is to bundle the web assets in the APK. That needs CORS on the server, an API base URL, and an APK
rebuild for every client change. Keep it in reserve for offline use.

**Keep private values out of the repo.** The server URL is read at `cap sync` time from a git-ignored file or an
environment variable, `WATTSKA_SHELL_URL`. The keystore and its passwords live outside the repo. `allowNavigation` is
limited to that one host, so the native bridge is only exposed to our own pages.

**Bluetooth: a shim, not a rewrite.**
- Add `packages/devices/src/bluetooth.ts` with `bluetooth(): Bluetooth`.
- It returns `navigator.bluetooth` in a browser, or a small adapter over the plugin's `BleClient` when
  `window.Capacitor?.isNativePlatform()` is true.
- The adapter implements only the part of Web Bluetooth we use:

  | Web Bluetooth (what the device code calls) | `BleClient` |
  |---|---|
  | `bluetooth.requestDevice({filters, optionalServices})` | `requestDevice({services, namePrefix, optionalServices})`, native picker |
  | `device.id / name`, `'gattserverdisconnected'` event | `BleDevice.deviceId / name`, `connect(id, onDisconnect)` callback |
  | `gatt.connect() / disconnect() / connected` | `connect` / `disconnect`, plus a local flag |
  | `gatt.getPrimaryServices() / getPrimaryService(uuid)` | `getServices(id)`, filtered locally |
  | `service.getCharacteristic(uuid)`, `.properties` | from the `getServices` result |
  | `ch.startNotifications()` + `'characteristicvaluechanged'`, `ch.value` | `startNotifications(id, svc, ch, cb)`: set `value`, dispatch the event |
  | `ch.readValue()` | `read` |
  | `ch.writeValueWithResponse / WithoutResponse` | `write` / `writeWithoutResponse` |

- In the device classes, only the three `navigator.bluetooth.requestDevice` calls change (in `ble.ts`, `tacx.ts` and
  `zwift.ts`). Everything else keeps working as it is: the GATT queue, step timeouts, stall recovery, traces, link
  sharing and tests.
- A helper turns 16-bit UUIDs into canonical strings, because `BluetoothUUID` doesn't exist without Web Bluetooth.

**Filters.** Web Bluetooth accepts several filters, which are ORed. The plugin takes one set. For each device:
- Tacx: `namePrefix: 'Tacx'` covers "Tacx Neo 2T …". If other models need more, use `requestLEScan` with our own
  picker.
- Zwift: service `0xFC82`.
- HR and cadence: their standard services.

**Remembered devices.** On Android the plugin's device id is the MAC address. It's stable and the same across origins,
which is an improvement on Web Bluetooth's ids, which change per origin. Saved setups keep both kinds of id.

**Permissions.** `BLUETOOTH_SCAN` (with `neverForLocation`) and `BLUETOOTH_CONNECT`, requested by
`BleClient.initialize()`.

## Steps

1. **Spike: done.** See above.
2. **Shim: done** (2026-12-08).
   - `bluetooth.ts` adapter, with unit tests against a fake `BleClient` (the same fake-timer style as
     `ble.test.ts`).
   - Switch the three `requestDevice` calls over.
   - Trace header records `shell: native | browser` and the plugin version.
3. **Shell app: done** (2026-12-08), in its own repo rather than an `apps/android` workspace.
   - `capacitor.config.ts` reads `WATTSKA_SHELL_URL` and sets `allowNavigation`; the URL can also be changed in the app.
   - Icon and name from the PWA manifest.
   - `npm run apk` builds a debug APK; `npm run apk:release` signs with a key kept outside the repo.
4. **Hardware run: started.** 2026-12-08 on the Pixel 6a (Android 17), in the app: the Neo over FE-C moved the bike
   when the pedals were turned by hand, and virtual shifting with the Click worked. Still to check: HRM 200, Click
   disconnect and reconnect, coasting, a real ride and the FIT upload.
   Plan: Work through `docs/hardware-checklist.md` in the shell: Neo FE-C, HRM 200, Click
   (including disconnect and reconnect, which also failed in Brave), virtual shifting, coasting and the FIT upload.
5. **Docs: done.** `docs/deploy.md` (Android app section), `docs/architecture.md`, `CHANGELOG`.

About 2.5 to 3 days in all. Step 1 decides whether to carry on.

## Needs on the dev PC

Installed on 2026-12-08: OpenJDK 21 (apt) and the Android SDK in `~/Android/Sdk`: command-line tools, platform 36,
build-tools 35 and 36, and platform-tools. `sdkmanager` is now replaced by `android sdk install …`; use `--no-metrics`.
Android Studio is optional. Also needed: `adb` for installing and reading logs (`adb
logcat` shows the plugin's Bluetooth calls, which is better than anything Chrome gave us).

## Risks

- **`server.url` is meant for live reload.** Capacitor documents it as not for production. For a sideloaded personal
  app it works, but if it gets in the way, fall back to the bundled option above.
- **Plugin quirks with several devices connected at once (trainer, HR and Click).** The plugin's JS side
  has one queue for *all* devices, and a connect holds it until it's answered or times out. On 20 Dec 2026 a Click
  that was switched off was tried every 15 s for 25 s at a time, so the queue only grew and the trainer got no
  gradients all ride. The adapter (`bluetooth.ts`) now turns that queue off and keeps one per device.
- **Open source later.** Nothing private goes in the shell config: the URL, keystore and signing passwords stay out of
  git, the same as `.env`.
