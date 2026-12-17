# Versions and releases

## Version numbers

Neutron uses [semantic versioning](https://semver.org). There is one version for the whole app, in the root `package.json`; the workspace packages carry the same number. Releases are git tags `vX.Y.Z`.

Every build works out its full version from git when it is built:

| Build | Version | Meaning |
|---|---|---|
| A tagged release | `0.2.0+3f9c2ab` | Exactly release 0.2.0, built from commit `3f9c2ab` |
| Later commits | `0.2.1-dev.4+9e1d0c7` | 4 commits after v0.2.0; sorts after 0.2.0 and before 0.2.1 |
| Uncommitted changes | `0.2.1-dev.4+9e1d0c7.dirty` | As above, plus local changes: not reproducible |
| No git available | `0.2.0+unknown` | Built without `npm run docker:build`; the commit isn't known |

The version and build time show in:
- the app: Settings → *About this version* (or tap the Neutron logo), with **Copy details for a bug report**;
- the server: `GET /api/health`, the `x-neutron-version` response header, and the first log line;
- every FIT file: the creator's product name (`Neutron 0.2.0+3f9c2ab`) and software version (`0.20`);
- traces (`app`) and the ride index (`clientVersion`, `serverVersion`).

When reporting a bug, include the copied details, or at least the app and server versions.

## Compatibility

The app and the server work together when they are on the same release line:
- in `0.x`, the same **minor** version (0.2.0 and 0.2.7 are compatible; 0.2.x and 0.3.x are not);
- from `1.0`, the same **major** version.

Pre-release and build metadata don't affect compatibility. When the lines differ, the app shows a banner. If the server is newer, it offers **Reload app** to fetch the new version; if the app is newer, the server needs updating. The app sends its version on every request (`x-neutron-client`) and the server logs incompatible clients.

So, when choosing the next version:
- **patch** (0.2.0 → 0.2.1): fixes and additions that keep the HTTP API, the `RideSnapshot` protocol and stored data compatible;
- **minor** (0.2.x → 0.3.0): anything that breaks one of those while in 0.x (also new features);
- **major**: the same after 1.0. 1.0 is the first release meant for other people to run.

## Cutting a release

1. Make sure `main` is clean and the tests pass: `npm test && npm run typecheck && npm run e2e`.
2. Write the changes under `## [Unreleased]` in `CHANGELOG.md` and commit.
3. Run one of:
   ```bash
   npm run release -- patch
   npm run release -- minor
   ```
   This bumps every `package.json`, dates the changelog section, commits `Release vX.Y.Z` and creates an annotated tag. It doesn't push.
4. Push the commit and the tag:
   ```bash
   git push origin main --follow-tags
   ```
5. Deploy: on the server, `git pull`, `npm run docker:build`, `docker compose up -d`.

## Checks on every push

`.gitea/workflows/check.yml` runs in Gitea Actions on every push to `main` (and on pull requests, or by hand from the Actions tab):

1. **check:** `npm ci`, typecheck, unit tests (`vitest run`) and the client build.
2. **e2e:** if that passes, the Playwright tests in Playwright's own Chromium (`PW_CHANNEL=chromium`), about a minute.

Both jobs run in plain `node:24-bookworm` containers, so the runner only needs Docker and a runner registered for the repo's owner with the `ubuntu-latest` label. Before deploying, check the commit's status is green.
