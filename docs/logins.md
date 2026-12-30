# Logins

Each person can have an account with their own rides, career and settings. `WATTSKA_LOGINS` in `.env` says how it works:

| Setting | Who can use the server |
|---|---|
| `required` | Only people who sign in. `.env.example` starts with this |
| `1` | Riders who sign in have their own data. Anyone else who can reach the server uses the owner's |
| `0`, or nothing | There are no accounts: anyone who can reach the server can see and change everything |

The server won't start with anything else there, so a slip can't leave it open.

## Switching them on

1. Set `WATTSKA_LOGINS` in `.env` to `required`, or to `1`, and recreate the app.
2. Find the code for the first account in the log: `docker compose logs wattska`. There's a new one at each start until it's used.
   Or make one with `docker compose exec wattska node apps/server/src/accountCli.ts setup`.
3. Open the app and create the account with it (with `1`, under **Settings, Account**). This is the **owner**.
4. To add someone, open **Riders and invites** and make an invite code. They enter it under **I have an invite**. It works once, within 7 days.

Use HTTPS: over plain HTTP, passwords can be read on the network.

**Going from `1` to `required`:** make the owner's account first. Every device then has to sign in, including TVs on the Watch page
and the [computer that draws HD](derny.md). Rides already waiting on a device that isn't signed in stay there, and are sent when the
owner signs in on it.

## What it protects, and what it doesn't

With `required`, someone without an account gets only the app itself, the server's version, whether Home Assistant is connected, and
the sign-in page. Guessing is slowed down: after 5 wrong passwords, that name waits up to 15 minutes, and after 50 wrong tries in all, everyone does.
So someone on your network could keep you from signing in for a while, but devices already signed in carry on.

It's still meant for a home network or a VPN, not the open internet:

- **Invite people you trust.** A rider can fill the disk, and linking to OwnHub makes the server connect to an address they choose.
- **Plain HTTP** on port 8787 has no protection from others on the network. Keep it off the network with `WATTSKA_PORT=127.0.0.1:8787`.
- **The data folder isn't encrypted.** Anyone who can read it on the server has everything in it, apart from passwords.

Whatever the setting, changes sent from another website's page are refused.

## Whose data is whose

| Who | Data |
|---|---|
| Not signed in (with `1`) | the data folder itself, as before logins |
| The owner | the same: nothing is moved or copied, and rides count the same either way |
| Everyone else | their own folder, `riders/<id>/`, laid out the same way |

Rides, career, Gels, unlocked roads, settings, setups, imported routes and workouts, test rides, traces and the live ride are all
each rider's own. The device's Bluetooth sensors and 3D quality belong to the device.

**With `1`, the owner's data is open to anyone who can reach the server.** Other riders' data needs their sign-in. With `required`, all of
it does.

Only the home rider's live ride (the owner, or no one signed in) goes to Home Assistant: there is one set of sensors.

## How it works

- A signed-in app puts its rider in every address: `/api/r/<id>/rides` instead of `/api/rides`. The server answers only if the session
  cookie is that rider's, and otherwise refuses (401). It never falls back to another rider, so a sign-in that runs out can't put rides in
  someone else's data. A server without logins, or an older one, doesn't have these addresses at all.
- On the device, each rider's settings and waiting rides are stored apart (`rider.ts`). A ride that can't be sent waits for its own rider.
- `accounts.json` holds scrypt hashes of passwords, and SHA-256 hashes of session tokens and codes. A sign-in lasts 90 days from its last use.
- Changes from another site's page are refused, neighbouring subdomains included.

## Forgotten passwords

The owner can make a code for anyone else under **Riders and invites**. For the owner's own:

```bash
docker compose exec wattska node apps/server/src/accountCli.ts reset <username>
```

Enter the code under **Forgotten your password?**

## Switching them off

Set `WATTSKA_LOGINS=0` and recreate the app. The owner's data is untouched and other riders' folders stay where they are.
Devices still signed in keep their new rides until logins are back; to use one without, sign out under **Settings, Account**.
