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

**Every change is reviewed by the maintainer before it goes into `develop` or `main`**, small fixes included. Each has a branch and a [pull request](#from-an-idea-to-develop) of its own, and is merged once its checks pass and it's approved. Anything added after the review is reviewed too.

Merge with a merge commit, so each piece of work stays visible as one. When several people or tools share one checkout, leave it on `develop` and give each feature a folder of its own:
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
3. Push the branch as it tells you to, and open a pull request from it into `main`. Try it, and commit any last fixes there.
4. Once the checks pass and the maintainer has reviewed it, merge it on GitHub with **Create a merge commit**. Then, still on the release branch:
   ```bash
   npm run release -- finish
   ```
   This tags the merge on `main` as `vX.Y.Z`, with the changelog's words. It doesn't push: it prints the command for that.
5. Open a pull request from `main` into `develop` and merge it the same way, so that later builds count from the new version.
6. Pushing the tag publishes the Docker image (see [below](#docker-images)). Once that has finished, [update the server](deploy.md#updates).

**A hotfix** goes the same way, from `main`: `git switch -c hotfix/X.Y.Z main`, fix it, write it in the changelog, then `npm run release -- patch` and carry on from step 3. Merging back into `develop` may need the changelog settled by hand.

## Checks on every push

`.github/workflows/check.yml` runs in GitHub Actions on every push to `main`, `develop`, `release/...` and `hotfix/...`, and on pull requests. It can also be started by hand from the Actions tab:

1. **check:** `npm ci`, typecheck, unit tests (`vitest run`) and the client build.
2. **e2e:** if that passes, the Playwright tests in Playwright's own Chromium (`PW_CHANNEL=chromium`), in four parts at once.
3. **image:** the Docker image builds, starts and serves the app (`npm run docker:build`, `npm run docker:try`).
4. **passed:** green only if all of them are. This is the one for branch protection to require.

Before deploying, check the commit's status is green.

`.gitea/workflows/check.yml` runs the first two on a private Gitea server, for the `integration` branch only (see below). It needs Docker, and a runner registered for the repo's owner with the `ubuntu-latest` label. Keep the two files in step.

## Docker images

`.github/workflows/images.yml` publishes to [GitHub's registry](https://github.com/akempster/wattska/pkgs/container/wattska), for amd64 and arm64:

- **Pushing a release's tag** makes `0.7.0`, `0.7` and `latest`. The tag has to be on `main` and match `package.json`. A fix to an older line leaves `latest` alone.
- **Each merge into `develop`** makes `edge`, once its checks pass.

It uses the repository's own token, so there's no password to keep. The amd64 image is started and tried before anything is published; the arm64 one is made from the same files, but isn't run.

## From an idea to `develop`

[GitHub](https://github.com/akempster/wattska) is the main home of the code. Every feature or fix, the maintainer's included, goes into `develop` through a pull request there, with **Create a merge commit**. `main` only changes with a release.

Rules on the repository enforce this for `main` and `develop`: changes come through a pull request, the **passed** check must be green, and nobody can force-push or delete the branch.

**Branches that aren't ready to be seen** can live on a private server. Make that the default for `git push`, so that forgetting to say where keeps a branch private:

```bash
git remote add private <address of the private repository>
git config remote.pushDefault private
git push                                # goes to the private server
git push origin feature/<name>          # goes to GitHub, for everyone to see
```

**To try several branches together first,** put them on a branch called `integration`, made afresh from `develop` each time:

```bash
git fetch origin
git switch -C integration origin/develop
git merge --no-ff feature/<one>
git merge --no-ff feature/<another>
git push --force private integration    # its checks run there
```

1. Build and run it on your own server, and ride with it. Its version ends in the commit it was built from.
2. If something needs fixing, fix it on the feature branch it belongs to, then make `integration` again.
3. When a feature has proved itself, push its own branch to GitHub and open a pull request into `develop`. Look through it for anything personal first: once pushed, it's public.

`integration` is thrown away each time. Never build on it, and never open a pull request from it. If two features only work together, make them one branch.
