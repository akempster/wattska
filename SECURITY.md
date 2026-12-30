# Security

## Reporting a problem

**Please don't open a public issue.** Use [**Report a vulnerability**](https://github.com/akempster/wattska/security/advisories/new) instead, which only the maintainer can see. You need a GitHub account.

Say what someone could do with it, how to reproduce it, and which version you found it in (**Settings → About this version**). Leave out real rides, passwords and host names.

Wattska is looked after by one person in their spare time. You can expect a first answer within about a week. Once there's a fix, the problem is published with credit to you, unless you'd rather not be named.

## Which versions get fixes

The latest release. There are no fixes for older ones: update instead.

## What to expect of it

Wattska is made for a home network or a VPN, **not the open internet**. [docs/logins.md](docs/logins.md#what-it-protects-and-what-it-doesnt) says what signing in protects and what it doesn't.

**Worth reporting:** getting at a rider's data without signing in when `WATTSKA_LOGINS=required`; one rider reaching another's data; another website changing something on the server; reading or writing files outside the data folder; making a trainer do something dangerous.

**Known, and written down:** with `WATTSKA_LOGINS` off or `1`, anyone who can reach the server can use the owner's data; invited riders can fill the disk; guessing passwords can hold up new sign-ins for a while.
