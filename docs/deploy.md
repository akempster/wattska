# Deploying with Docker

One image serves the web app and the API. It runs on any Linux host with Docker, on an ordinary PC (amd64) or 64-bit ARM (arm64). Phones and laptops reach it over HTTPS on your LAN, because browsers allow Web Bluetooth only in a secure context.

Contents: [What runs where](#what-runs-where) · [First deploy](#first-deploy) · [HTTPS](#https) · [Check the version](#check-the-version) · [Which image](#which-image) · [Updates](#updates) · [Data and backups](#data-and-backups) · [Rollback](#rollback) · [Behind an existing reverse proxy](#behind-an-existing-reverse-proxy) · [Home Assistant](#home-assistant) · [Troubleshooting](#troubleshooting)

## What runs where

| Piece | What it is | Where its state lives |
|---|---|---|
| `wattska` | The app and API, port 8787 (plain HTTP) | `WATTSKA_DATA` on the host, mounted at `/data` |
| `caddy` (profile `tls`) | HTTPS on port 443, forwarding to `wattska` | `CADDY_DATA`: certificates, and the CA key for option (b) |
| `.env` | Settings for both, git-ignored | Copy of [`.env.example`](../.env.example) |

The hostname, the certificate method and any API token are settings in `.env`. Nothing site-specific is in the repository.

## First deploy

You need Docker with Compose v2 on the server, and this repository's `compose.yaml`, `.env.example` and `docker/` folder. Cloning it with git is the easiest way to get them and keep them up to date.

1. **Choose a hostname** such as `wattska.home.example.org` and make it resolve to the server **on your LAN**. For example, add a host override or alias in your router's DNS (dnsmasq, Unbound, Pi-hole). It needs no public DNS record.
2. **Choose the certificate method**, (a) or (b) below, and **a data folder** that is in your backups, e.g. `/srv/wattska/data`. Create it, owned by the user the app runs as (`WATTSKA_UID`, default 1000):
   ```bash
   mkdir -p /srv/wattska/data
   ```
3. **Settings:**
   ```bash
   cp .env.example .env
   chmod 600 .env
   ```
   Set at least `WATTSKA_DATA`, `WATTSKA_HOST` and `WATTSKA_TLS`. For option (a), also set `CADDY_DNS_PROVIDER` and `CADDY_DNS_TOKEN`. To keep plain HTTP off the LAN, set `WATTSKA_PORT=127.0.0.1:8787`.
4. **Start it:**
   ```bash
   docker compose --profile tls up -d --build
   ```
   This downloads the app. `--build` makes the Caddy image: stock Caddy, with your DNS provider's module built in for option (a).
5. **Check it:** follow the Caddy log until the certificate is issued, then [check the version](#check-the-version):
   ```bash
   docker compose logs -f caddy
   ```
6. On each phone or laptop, open `https://<WATTSKA_HOST>`. For option (b), first [install the root certificate](#b-caddys-internal-ca). In Chrome, use ⋮ → *Add to home screen* to install the app.
7. If you used a Chrome flag or `adb reverse` while testing (see [hardware-checklist.md](hardware-checklist.md)), you can now turn it off: open `chrome://flags/#unsafely-treat-insecure-origin-as-secure`, set it to *Disabled* and relaunch Chrome.

## HTTPS

Set `WATTSKA_TLS` to `dns` for option (a) or `internal` for option (b). Both use the same `docker/Caddyfile`.

### (a) ACME DNS-01: a publicly trusted certificate

Caddy gets a Let's Encrypt certificate by creating a temporary TXT record through your DNS provider's API. Clients need no setup, Android apps trust it too, and the server needs no open ports or public A record.

1. Find your DNS host's module at [github.com/caddy-dns](https://github.com/caddy-dns) (for example `cloudflare` or `ionos`) and create an API token that can edit TXT records. If the provider can scope a token to one zone, do so. Some (IONOS, for one) can't, so the token can change every zone on the account: keep `.env` at mode 600, and use a token you can revoke on its own.
2. In `.env`:
   ```bash
   WATTSKA_TLS=dns
   CADDY_DNS_PROVIDER=cloudflare
   CADDY_DNS_TOKEN=<token>
   # First run only, to stay clear of Let's Encrypt's rate limits:
   ACME_CA=https://acme-staging-v02.api.letsencrypt.org/directory
   ```
3. Run `docker compose --profile tls up -d --build` and wait for `certificate obtained successfully` in the Caddy log. A staging certificate isn't trusted by browsers. That's expected: it only proves the token and DNS work.
4. Remove the `ACME_CA` line, then run `docker compose --profile tls up -d --force-recreate caddy`. Caddy gets the real certificate and renews it by itself.

The token is passed to the container as an environment variable and read at runtime (`{env.CADDY_DNS_TOKEN}`). It isn't baked into the image or saved in Caddy's config. Most modules take the token as their one argument. If yours wants named fields, edit the `(tls_dns)` snippet in `docker/Caddyfile`.

Certificate names appear in public Certificate Transparency logs. If you'd rather not list each service, a reverse proxy with a wildcard certificate (`*.home.example.org`) avoids that; see [below](#behind-an-existing-reverse-proxy).

### (b) Caddy's internal CA

Caddy acts as its own certificate authority. No DNS provider or internet access is needed, but **you install its root certificate once on each client**. The root is valid for 10 years. Caddy renews the server certificate by itself.

Keep `CADDY_DATA` (or the `caddy_data` volume) in your backups. If the CA key is lost, Caddy makes a new root and every client has to install it again.

**Get the root certificate.** Either download `https://<WATTSKA_HOST>/wattska-ca.crt`, accepting the browser warning this once, or copy it out on the server:
```bash
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt ./wattska-ca.crt
openssl x509 -in wattska-ca.crt -noout -subject -fingerprint -sha256
```
Check that the fingerprint matches what the client shows before you trust it.

**Android (Pixel, Android 14 or later):**
1. Get `wattska-ca.crt` onto the phone: download it as above, or send it to yourself.
2. Settings → Security & privacy → More security & privacy → Encryption & credentials → Install a certificate → **CA certificate** → Install anyway → pick the file. On older versions: Settings → Security → Encryption & credentials.
3. Check it's under Trusted credentials → User. Chrome trusts it after a restart. Android then shows "network may be monitored"; that's normal for user CAs. Most other Android apps ignore user CAs, which is fine for Chrome.

**Linux laptop.** Chrome and Chromium use their own NSS store:
```bash
sudo apt install libnss3-tools    # for certutil
certutil -d sql:$HOME/.pki/nssdb -A -t "C,," -n "Wattska Caddy CA" -i wattska-ca.crt
```
Restart Chrome. For curl and other system tools, also run:
```bash
sudo cp wattska-ca.crt /usr/local/share/ca-certificates/wattska-ca.crt && sudo update-ca-certificates
```
Firefox has its own store: Settings → Privacy & Security → Certificates → View Certificates → Authorities → Import.

**Windows:** double-click the file → Install Certificate → Local Machine → *Place all certificates in the following store* → Trusted Root Certification Authorities.

To remove it later: on Android, Trusted credentials → User → the certificate → Remove. On Linux, `certutil -d sql:$HOME/.pki/nssdb -D -n "Wattska Caddy CA"`.

## Check the version

```bash
curl -s https://<WATTSKA_HOST>/api/health
```
This returns `{"ok":true,"version":"0.2.0+3f9c2ab",...}`. For option (b), add `--cacert wattska-ca.crt` if the root isn't in the system store. The version is also:
- in the server's first log line (`docker compose logs wattska | head`);
- in the image label: `docker image inspect ghcr.io/akempster/wattska --format '{{ index .Config.Labels "org.opencontainers.image.version" }}'`;
- in the app: Settings → *About this version*.

The app shows a banner if it and the server are on incompatible versions.

## If you change the code

The licence (AGPL) says that when other people use your changed version over a network, you must offer them its source code. Put the code somewhere they can get it, and set `WATTSKA_SOURCE_URL` in `.env` to its address. The **Source code** links in the app then go there: on Settings → *About this version*, and on the sign-in page.

## Which image

`WATTSKA_IMAGE` in `.env` says what to run:

| Image | What you get |
|---|---|
| `ghcr.io/akempster/wattska:latest` | The newest release. This is the one you get if you don't choose |
| `ghcr.io/akempster/wattska:0.7` | The newest 0.7, with its fixes but nothing bigger |
| `ghcr.io/akempster/wattska:0.7.0` | Exactly that release |
| `ghcr.io/akempster/wattska:edge` | The newest work on `develop`. It has passed the tests, but it's less proven |
| `wattska:local` | One you built yourself |

**To build it yourself,** for example with your own changes, you need Node 24 and git:
```bash
npm ci
npm run docker:build
npm run docker:try      # starts it with an empty data folder, and checks it works
```
Then set `WATTSKA_IMAGE=wattska:local`. The build is also tagged with its version, e.g. `wattska:0.2.0-3f9c2ab`. It needs git because it reads the version and commit before the build (`.git` isn't sent to Docker); see [releasing.md](releasing.md). To build on another machine, copy the image across:
```bash
docker save wattska:local wattska:0.2.0-3f9c2ab | ssh server docker load
```

## Updates

```bash
git pull                     # on main: the newest setup files
cp -a "$WATTSKA_DATA" "$WATTSKA_DATA.pre-update-$(date +%F)"   # quick safety copy (optional)
docker compose pull wattska  # or, for your own build: npm ci && npm run docker:build
docker compose --profile tls up -d
```
Compose recreates only the containers whose image or settings changed. Your data, settings and certificates are kept. Then [check the version](#check-the-version). Open apps offer **Reload app** when the server is newer.

Read the entries for the versions you are skipping in [CHANGELOG.md](../CHANGELOG.md).

## Data and backups

Everything the app stores is in `WATTSKA_DATA` on the host: `profile.json`, `setups.json`, `world-state.json` (where your free ride stopped), `exploration.json` (which roads you've unlocked), `rides.json` with the FIT files under `fit/`, `routes/`, `workouts/`, `traces/` and a `trash/` folder for deleted items. The container holds no state: you can delete and recreate it at any time.

Back up:
- `WATTSKA_DATA`: rides, routes, setups, profile.
- `CADDY_DATA`: needed for option (b), so clients don't have to reinstall the root. Optional for (a).
- `.env`: settings. It may hold an API token, so treat the backup as secret.

The app writes each file atomically, so copying the folder while it runs is fine. To restore: stop the app (`docker compose stop wattska`), put the folder back with the same owner (`WATTSKA_UID`), and start it again.

## Rollback

Name the version you want in `.env`, for example `WATTSKA_IMAGE=ghcr.io/akempster/wattska:0.7.0`, then:
```bash
docker compose up -d wattska
```
Your own builds keep their version tags too: `docker images wattska` lists them, and `WATTSKA_IMAGE=wattska:<tag>` runs one.

Within one release line (e.g. 0.2.x) the stored data stays compatible both ways. Going back across a minor version (0.3 → 0.2) may not read data that the newer version wrote. Restore the `pre-update` copy of `WATTSKA_DATA` in that case.

## Behind an existing reverse proxy

If the server already runs a reverse proxy (Caddy, Traefik, nginx) with its own certificates, skip the `tls` profile:
1. Run only the app: `docker compose up -d`.
2. Point the proxy at `http://<server>:8787`. If the proxy runs in Docker, use the app's container on a shared network, or `host.docker.internal:8787` with `extra_hosts: ["host.docker.internal:host-gateway"]`.
3. The proxy must accept request bodies up to 64 MB, because traces are uploaded in one request. Caddy and Traefik have no limit by default; nginx needs `client_max_body_size 64m;`.

## Android app

Since an Android 17 update (December 2026), Chrome and Brave on Android can't run the Tacx Neo's FE-C connection.
The Android app gets around that: it opens this server's client in a WebView and does Bluetooth through Android's own
API. It has [its own repository](https://github.com/akempster/wattska-android), and its README has the details.

- **Nothing to deploy for it.** The app loads the client from this server, so client changes reach it with a normal
  [update](#updates). Only native changes need a new APK.
- **Install:** download the APK on the phone from the [latest release](https://github.com/akempster/wattska-android/releases/latest) and open it. When the app
  starts, enter this server's address (`https://<WATTSKA_HOST>`). Allow *Nearby devices* when it asks.
- **Or build it yourself:** see [its README](https://github.com/akempster/wattska-android#build).
- **Change the server:** long-press the app icon → *Change server*. The same dialog appears with *Retry* if the server
  can't be reached.
- Both certificate options work. For (b), install the root certificate on the phone first, as for Chrome.

## Home Assistant

Optional: accounts for more than one rider. See [logins.md](logins.md).

Optional: share rides, weight and FTP with OwnHub. See [ownhub.md](ownhub.md).

Optional: the live ride as Home Assistant sensors over MQTT. See [home-assistant.md](home-assistant.md).

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| The hostname doesn't resolve on the phone | Android *Private DNS* or Chrome *Secure DNS* set to a named provider bypasses your LAN DNS. Set it to *Automatic* or *Off*. |
| Certificate warning with option (a) | Still on the staging CA: remove `ACME_CA` and recreate `caddy`. |
| Certificate warning with option (b) | Root not installed, or `CADDY_DATA` was lost and Caddy made a new root. |
| Caddy log: `no such host` or timeouts during DNS-01 | The token can't edit the zone, or the provider is slow: check the token, then restart `caddy`. |
| Bluetooth pairing isn't available in the app | The page isn't a secure context: use the `https://` address, not `http://…:8787`. |
| On Android, the trainer connects but never sends data (Chrome or Brave) | Chromium's Bluetooth on Android 17 can't enable the Neo's FE-C notifications. Use the [Android app](#android-app). |
| `permission denied` writing to `/data` | `WATTSKA_DATA` isn't owned by `WATTSKA_UID`/`WATTSKA_GID`. |
