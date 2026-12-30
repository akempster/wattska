# Versions and releases

## Version numbers

Wattska uses [semantic versioning](https://semver.org). There is one version for the whole app, in the root `package.json`; the workspace packages carry the same number. Releases are git tags `vX.Y.Z`.

Every build works out its full version from git when it is built:

| Build | Version | Meaning |
|---|---|---|
| A tagged release | `0.2.0+3f9c2ab` | Exactly release 0.2.0, built from commit `3f9c2ab` |
| Later commits | `0.2.1-dev.4+9e1d0c7` | 4 commits after v0.2.0; sorts after 0.2.0 and before 0.2.1 |
| Uncommitted changes | `0.2.1-dev.4+9e1d0c7.dirty` | As above, plus local changes: not reproducible |
| No git available | `0.2.0+unknown` | Built without `npm run docker:build`; the commit isn't known |

The version and build time show in:
- the app: Settings → *About this version* (or tap the Wattska logo), with **Copy details for a bug report**;
- the server: `GET /api/health`, the `x-wattska-version` response header, and the first log line;
- every FIT file: the creator's product name (`Wattska 0.2.0+3f9c2ab`) and software version (`0.20`);
- traces (`app`) and the ride index (`clientVersion`, `serverVersion`).

When reporting a bug, include the copied details, or at least the app and server versions.

## Compatibility

The app and the server work together when they are on the same release line:
- in `0.x`, the same **minor** version (0.2.0 and 0.2.7 are compatible; 0.2.x and 0.3.x are not);
- from `1.0`, the same **major** version.

Pre-release and build metadata don't affect compatibility. When the lines differ, the app shows a banner. If the server is newer, it offers **Reload app** to fetch the new version; if the app is newer, the server needs updating. The app sends its version on every request (`x-wattska-client`) and the server logs incompatible clients.

So, when choosing the next version:
- **patch** (0.2.0 → 0.2.1): fixes and additions that keep the HTTP API, the `RideSnapshot` protocol and stored data compatible;
- **minor** (0.2.x → 0.3.0): anything that breaks one of those while in 0.x (also new features);
- **major**: the same after 1.0. 1.0 is the first release meant for other people to run.

## Branches

| Branch | Holds | Made from | Goes into |
|---|---|---|---|
| `main` | Released versions only, each one tagged | | |
| `develop` | Finished work, on its way to the next release | | |
| `feature/<name>` | One piece of work | `develop` | `develop` |
| `release/<version>` | A version being got ready: only fixes and notes | `develop` | `main`, then `develop` |
| `hotfix/<version>` | A fix that can't wait for the next release | `main` | `main`, then `develop` |

`main` is what most people should run. `develop` works, but it's newer and less proven.

**Every change is reviewed by the maintainer before it goes into `develop` or `main`**, small fixes included. Push it on a branch of its own, let the checks pass, and merge once it's approved. Anything added after the review is reviewed too.

Merge with `--no-ff`, so each piece of work stays visible as one. When several people or tools share one checkout, leave it on `develop` and give each feature a folder of its own:
```bash
git worktree add ../trainer-<name> -b feature/<name> develop
```

## Cutting a release

1. On an up-to-date `develop` with its checks green, make sure the changes are written under `## [Unreleased]` in `CHANGELOG.md`.
2. Start the release with one of:
   ```bash
   npm run release -- patch
   npm run release -- minor
   ```
   This makes the branch `release/X.Y.Z`, bumps every `package.json`, dates the changelog section and commits. It doesn't push.
3. Push the branch as it tells you to. Try it, and commit any last fixes there.
4. Once the checks pass and the maintainer has reviewed the branch:
   ```bash
   npm run release -- finish
   ```
   This merges the branch into `main`, tags that `vX.Y.Z`, and merges `main` back into `develop`, so that later builds count from the new version. It leaves you on `develop` and doesn't push: it prints the commands for that.
5. Deploy: on the server, `git pull` on `main`, `npm run docker:build`, `docker compose up -d`.

**A hotfix** goes the same way, from `main`: `git switch -c hotfix/X.Y.Z main`, fix it, write it in the changelog, then `npm run release -- patch` and carry on from step 3. Merging back into `develop` may need the changelog settled by hand.

## Checks on every push

`.github/workflows/check.yml` runs in GitHub Actions on every push to `main`, `develop`, `release/...` and `hotfix/...`, and on pull requests. It can also be started by hand from the Actions tab:

1. **check:** `npm ci`, typecheck, unit tests (`vitest run`) and the client build.
2. **e2e:** if that passes, the Playwright tests in Playwright's own Chromium (`PW_CHANNEL=chromium`), in four parts at once.
3. **passed:** green only if both are. This is the one for branch protection to require.

`.gitea/workflows/check.yml` does the first two on a Gitea server, in plain `node:24-bookworm` containers: it needs Docker, and a runner registered for the repo's owner with the `ubuntu-latest` label. Keep the two files in step. Before deploying, check the commit's status is green.

## Gitea and GitHub

[GitHub](https://github.com/akempster/wattska) is the public home of the code, for issues and pull requests. The maintainer works on a private Gitea server, and `.gitea/workflows/github.yml` sends `main`, `develop` and the `v…` tags on to GitHub after each push. **Any other branch stays on Gitea.**

It only ever goes that way, so **nothing is merged on GitHub itself**: that would leave GitHub ahead, and the next push from Gitea would be refused. To take in a pull request:

```bash
git fetch https://github.com/akempster/wattska.git pull/<number>/head:pr/<number>
git switch develop
git merge --no-ff pr/<number>    # once it's reviewed and its checks are green
git push origin develop
```

GitHub marks the pull request as merged when the commits arrive.

**Setting it up**, once:

1. Make a key pair for this and nothing else: `ssh-keygen -t ed25519 -N '' -C 'gitea to github' -f mirror-key`.
2. On GitHub, under the repository's Settings → Deploy keys, add `mirror-key.pub` with **Allow write access**. The key works for that one repository.
3. On Gitea, under the repository's Settings → Actions, add the secret `MIRROR_KEY` with the contents of `mirror-key`, and the variable `MIRROR_TO` with `git@github.com:akempster/wattska.git`.
4. Delete both key files.
5. If GitHub's branch rules protect `main` and `develop`, let deploy keys bypass them.
