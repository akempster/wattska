# How Neutron fits together

```
 Ride device (phone, tablet or laptop, by the bike)
   trainer and sensors → ride engine → views (2D, 3D, numbers)
        │ HTTP: rides, settings, and the live ride about four times a second
 Server (Docker)
   the app's files · the API · rides and settings as plain files in /data
        │ live ride (Server-Sent Events)              │ MQTT, optional
 Other screens: Watch page, domestique          Home Assistant
```

## The rules it's built on

1. **The ride device is in charge.** It holds the Bluetooth connections and runs the ride, and it carries on if the server or the Wi-Fi goes away. The ride is saved on the device as it goes, and sent when the server is back.
2. **Views only see `RideSnapshot`.** It's a small, versioned message with everything a view may show ([protocol.md](protocol.md)). So a view can run in the same page, on a TV, or on another computer.
3. **Hardware sits behind interfaces.** The engine can't tell a real trainer from the simulator or a replayed trace.
4. **The ride itself is plain TypeScript** in `packages/core`, with no browser and no clock of its own, so tests can ride for hours in milliseconds.
5. **Capture everything from real hardware.** Traces record the raw Bluetooth traffic, and can be replayed without the trainer. They are never committed.

## Speed and resistance

Speed comes from power through a road model: rolling resistance, gradient, air and inertia, for the weight of rider and bike. The trainer is sent the gradient, scaled by **Difficulty**. So Difficulty changes what your legs feel, and never how fast you go for the watts.

## FIT files

`packages/core/src/fitFile.ts` reads and writes the format; `fit.ts` turns a ride into messages and back. It covers what a ride needs, not the whole format. `fitFile.test.ts` checks it against Garmin's official kit, which is used only by that test and isn't part of the app or the Docker image.

## Storage

Everything is in one data folder: JSON for settings and lists, and the FIT files. Each file is written whole and then swapped in, so a crash or a backup never finds half a file.

## Android

Chrome on Android 17 can't turn on the Tacx Neo's own protocol, so there's a small Android app that opens the same pages and does the Bluetooth natively ([native-android.md](native-android.md)). `packages/devices/src/bluetooth.ts` hides the difference.
