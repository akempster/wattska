# Linking to OwnHub

OwnHub is a separate self-hosted app for goals, health and planning, with weight, training load and more over time. It used to be called Nucleus. Linking is optional. Wattska works fully on its own, and nothing is sent anywhere until you link.

## Link

1. In OwnHub, switch on **Weight** and **Cycling** on the home page.
2. In OwnHub, go to **Account → Connected apps**, connect `wattska` and copy the token.
3. In Wattska, go to **Settings → OwnHub**, enter the address and the token, and press **Link**.

Rides you already have are sent straight away.

## What is shared

| What | Direction | Notes |
|---|---|---|
| Finished rides (FIT files and names) | Wattska → OwnHub | Test rides and false starts stay here |
| Weight, FTP, max heart rate | both ways | Each has the time it was set, and the newest wins |

Everything else stays in Wattska: bike and trainer setup, looks, exploring, Gels and achievements.

- **When linking**, values in Wattska have no dates yet, so where both have a value the one in OwnHub is used. What OwnHub lacks, it gets from Wattska.
- **When values are fetched:** when the app opens, at the start line, and every 5 minutes.
- **If OwnHub is away**, rides and changes wait and are sent later. Riding never waits for it.
- **Joining or splitting rides** carries over to OwnHub.
- **Deleting a ride** in one leaves it in the other.
- **Unlinking** leaves both with what they have. To stop access from the other side, disconnect Wattska in OwnHub.

## With logins on

- Each rider links their own account to their own OwnHub account.
- Once there is an owner, only the owner, signed in, can see or change the owner's link.
- Rides done **signed out** still count as the owner's in Wattska, but aren't sent to OwnHub, as they may be someone else's, even if they reach the server after the owner signs in. A weight or FTP changed while signed out isn't sent either. Rides from before the first account was made are sent.

## Security

- Only the server talks to OwnHub. It keeps the token in `ownhub.json` in the data folder, readable only by the server's user, and never shows it again.
- The address must be `https://`, unless it is on the same machine or Docker network (`http://ownhub:8790`). Redirects aren't followed.
- With logins off, anyone who can open Wattska can link or unlink it, as with the rest of its settings. They can't read the token or send it to another address.

## Troubleshooting

| Message | What to check |
|---|---|
| OwnHub can't be reached | The address must resolve and be reachable from inside the Wattska container, with a certificate it trusts |
| OwnHub doesn't accept the token | It was disconnected in OwnHub. Unlink, make a new token and link again |
| … is switched off in OwnHub | Switch the module on in OwnHub; what was waiting is then sent |
