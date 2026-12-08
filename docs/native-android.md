# Native Android shell (plan)

Status: proposed, 2026-12-08. Not started.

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
environment variable, `NEUTRON_SHELL_URL`. The keystore and its passwords live outside the repo. `allowNavigation` is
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

1. **Spike (half a day).** Make a bare Capacitor app with only the plugin and a button that connects to the Neo,
   subscribes to `6e40fec2` and logs packets. This proves native Bluetooth works on Android 17 from our own APK before
   any further work.
2. **Shim (1 day).**
   - `bluetooth.ts` adapter, with unit tests against a fake `BleClient` (the same fake-timer style as
     `ble.test.ts`).
   - Switch the three `requestDevice` calls over.
   - Trace header records `shell: native | browser` and the plugin version.
3. **Shell app (half a day).**
   - `apps/android` workspace: `capacitor.config.ts` reads `NEUTRON_SHELL_URL` and sets `allowNavigation`.
   - Icon and name from the PWA manifest.
   - `npm run android:apk` builds a signed release APK with a key kept outside the repo.
4. **Hardware run (half a day).** Work through `docs/hardware-checklist.md` in the shell: Neo FE-C, HRM 200, Click
   (including disconnect and reconnect, which also failed in Brave), virtual shifting, coasting and the FIT upload.
5. **Docs.**
   - `docs/deploy.md`: how to install the APK (sideload with adb, or open the file on the phone).
   - `docs/PLAN.md`: architecture note and risks.
   - `CHANGELOG`.

About 2.5 to 3 days in all. Step 1 decides whether to carry on.

## Needs on the dev PC

JDK 21, Android SDK command-line tools (Android Studio optional), and `adb` for installing and reading logs (`adb
logcat` shows the plugin's Bluetooth calls, which is better than anything Chrome gave us).

## Risks

- **`server.url` is meant for live reload.** Capacitor documents it as not for production. For a sideloaded personal
  app it works, but if it gets in the way, fall back to the bundled option above.
- **Android 17 could break native Bluetooth too.** Unlikely, because nRF and MyWhoosh work, and the spike proves it
  first.
- **Plugin quirks with several devices connected at once (trainer, HR and Click).** The plugin serialises operations
  per device. Our queue already serialises too, so there's no conflict.
- **Open source later.** Nothing private goes in the shell config: the URL, keystore and signing passwords stay out of
  git, the same as `.env`.
