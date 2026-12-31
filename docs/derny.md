# Derny: high-quality 3D from another computer

A derny is the small motorbike that paces a rider on the track: it does the hard work up front, and the rider follows. Here it's a computer with a big graphics card: it follows your ride, draws the 3D view at **Grand Tour** quality, and sends the picture to the phone, tablet or TV you're looking at.

The phone still runs the ride. Power, buttons, junctions and the route strip are its own, so they respond as quickly as ever. If the picture stops, it goes back to drawing its own 3D within seconds.

## Set it up

You need Node 24 or later, a copy of this repository, and Chrome or Chromium on the computer that draws.

1. On that computer, with your Wattska server's address:

   ```bash
   npm run derny -- https://wattska.home.example.org
   ```

   It opens no window. It prints `Ready. Waiting for a ride.`
2. Start a ride and choose the 3D view. An **HD** button appears next to **2D**. The choice is remembered on that device. It's on the **Watch** page too.

The corner shows the size and frame rate, for example `HD 1920×1080 · 60 fps`. The computer draws nothing until a screen asks, so it can be left running. Several screens can watch at once; they share one picture, in the shape of the last one to ask.

## Options

| | |
|---|---|
| `--quality=ultra` (or `high`, `medium`, `low`) | For a computer that can't manage Grand Tour at 60 fps |
| `--window` | Show the window |
| `WATTSKA_URL` | The server's address, in place of the argument |
| `CHROME` | The browser to use |

**With [logins](logins.md) on**, it draws for the home rider unless it's signed in. To draw for someone else, or where signing in is required, run it once with `--window`, sign in, and close it. It keeps its own Chrome profile in `~/.cache/wattska-derny`.

**To start it with the computer** (Linux, systemd), save this as `~/.config/systemd/user/wattska-derny.service`, then run `systemctl --user enable --now wattska-derny`:

```ini
[Unit]
Description=Wattska derny
After=graphical-session.target

[Service]
WorkingDirectory=%h/wattska
Environment=WATTSKA_URL=https://wattska.home.example.org
ExecStart=/usr/bin/node scripts/derny.mjs
Restart=on-failure

[Install]
WantedBy=graphical-session.target
```

## If it doesn't work

- **No HD button:** the script isn't running, it's pointed at another server, or it's signed in as another rider. The button only shows in 3D.
- **HD is chosen but the device draws its own 3D:** the two can't reach each other. The video goes straight from one to the other over UDP, so they need to be on the same network, with nothing (a guest network, a firewall on the computer) between them.
- **"without the graphics card's encoder":** Chrome is making the video on the processor. On Linux that usually means the VA-API driver is missing (`vainfo` shows it).

## How it works

The `#derny` page follows the [live ride](protocol.md#live-relay) as the Watch page does, draws it on a canvas, and offers that to each screen over WebRTC. The server passes on the few messages that set it up ([protocol.md](protocol.md#derny)). The picture is never larger than 1920×1080's worth of pixels: above that, even a fast graphics card's encoder falls below 60 fps.

While you're in a bike shop it draws you on the turntable as well, and sends that to your screen in place of the road.

## If the picture breaks up

While you ride in HD, the bike's screen notes how the picture is arriving every 5 seconds, in the trace that's saved with the ride (under **Devices → Trace recorder**, on unless you turned it off). Look for the `hd` lines: frames received, decoded and shown, the longest wait for one, freezes, packets lost, and the time to the other computer and back.

| What the lines show | Where to look |
|---|---|
| Packets lost, or a long round trip | The network: use a cable for the computer, 5 GHz Wi-Fi for the screen, or move closer |
| Few frames received, none lost | The computer that draws: try `--quality=high` |
| Received but not decoded or shown | The screen: close other apps, or try another device |
