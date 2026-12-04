# Deploying with Docker

The same image runs on any Linux host with Docker.

## Run it

```bash
cp .env.example .env        # edit values; .env is git-ignored
docker compose up -d --build
```

The app is now on `http://<host>:8787`. All data (rides, routes, traces, profile) lives in `NEUTRON_DATA` (default `./data`), which is bind-mounted to `/data` in the container. Include that folder in your backups.

## HTTPS (needed for Bluetooth from other devices)

Browsers allow Web Bluetooth only in a secure context: HTTPS, or `localhost`. For phones and laptops reaching the server over the LAN, turn on the Caddy profile:

1. Pick a hostname, for example `neutron.example.lan`, and point it at the host in your LAN DNS.
2. Set `NEUTRON_HOST` in `.env`.
3. Start the stack with the TLS profile:
   ```bash
   docker compose --profile tls up -d --build
   ```
4. Caddy issues a certificate from its own internal CA. **Install Caddy's root certificate on each client once.**
   - Export it from the container:
     ```bash
     docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt ./caddy-root.crt
     ```
   - Android: Settings → Security → Encryption & credentials → Install a certificate → CA certificate.
   - Windows: double-click the file → Install Certificate → Local Machine → "Trusted Root Certification Authorities".

If your DNS provider has an API, you can swap `tls internal` in `docker/Caddyfile` for an ACME DNS-01 configuration and get a publicly trusted certificate. Then the clients don't need any setup.

## Quick dev alternative (no proxy)

See `docs/hardware-checklist.md`: Chrome's insecure-origin flag, or `adb reverse` over USB.
