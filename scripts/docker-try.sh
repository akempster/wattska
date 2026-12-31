#!/usr/bin/env bash
# Start an image as compose.yaml would and check it works: npm run docker:try [-- image]
set -euo pipefail
image=${1:-wattska:local}
data=$(mktemp -d)
box=$(docker run --detach --user "$(id -u):$(id -g)" --env WATTSKA_LOGINS=required --volume "$data:/data" --publish 127.0.0.1::8787 "$image")
trap 'docker rm --force "$box" >/dev/null; rm -rf "$data"' EXIT
fail() { echo "docker-try: $1" >&2; docker logs "$box" >&2; exit 1; }
at=http://$(docker port "$box" 8787/tcp | head -1)

for _ in $(seq 60); do
  health=$(curl --silent --fail "$at/api/health") && break
  sleep 0.5
done
[ -n "${health:-}" ] || fail "it didn't start"
want=$(docker image inspect "$image" --format '{{ index .Config.Labels "org.opencontainers.image.version" }}')
case $health in *"\"version\":\"$want\""*) ;; *) fail "it says $health, not version $want" ;; esac

# The app itself, and a file it asks for.
page=$(curl --silent --fail "$at/") || fail 'no page'
script=$(grep -oE '/assets/[^"]+\.js' <<<"$page" | head -1)
[ -n "$script" ] || fail 'the page has no script'
curl --silent --fail --output /dev/null "$at$script" || fail "no $script"
# Signing in is required, the account tool runs, and the data folder can be written to.
code=$(curl --silent --output /dev/null --write-out '%{http_code}' "$at/api/rides")
[ "$code" = 401 ] || fail "rides answered $code to someone who isn't signed in"
docker exec "$box" node apps/server/src/accountCli.ts setup >/dev/null || fail 'the account tool failed'
[ -n "$(ls -A "$data")" ] || fail 'nothing was written to the data folder'
echo "$image works: $want"
