# Logins

Optional, and off by default. Without them the server has one rider, and anyone who can reach it is that rider.
With them, each person can have their own account, and using Neutron without signing in still works exactly as before.

## Switching them on

1. Set `NEUTRON_LOGINS=1` in `.env` and recreate the app.
2. Find the code for the first account in the log: `docker compose logs neutron`. There's a new one at each start until it's used.
   Or make one with `docker compose exec neutron node apps/server/src/accountCli.ts setup`.
3. In the app, open **Settings, Account** and create the account with it. This is the **owner**.
4. To add someone, open **Riders and invites** and make an invite code. They enter it under **I have an invite**. It works once, within 7 days.

Use HTTPS: over plain HTTP, passwords can be read on the network.

## Whose data is whose

| Who | Data |
|---|---|
| Not signed in | the data folder itself, as before logins |
| The owner | the same: nothing is moved or copied, and rides count the same either way |
| Everyone else | their own folder, `riders/<id>/`, laid out the same way |

Rides, career, Gels, unlocked roads, settings, setups, imported routes and workouts, test rides, traces and the live ride are all
each rider's own. The device's Bluetooth sensors and 3D quality belong to the device.

**While signed-out use is allowed, the owner's data is open to anyone who can reach the server**, as it always was. Other riders'
data needs their sign-in. A way to require signing in comes later, once logins have been tried out.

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
docker compose exec neutron node apps/server/src/accountCli.ts reset <username>
```

Enter the code under **Forgotten your password?**

## Switching them off

Clear `NEUTRON_LOGINS` and recreate the app. The owner's data is untouched and other riders' folders stay where they are.
Devices still signed in keep their new rides until logins are back; to use one without, sign out under **Settings, Account**.
