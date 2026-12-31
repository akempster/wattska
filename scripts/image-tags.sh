#!/usr/bin/env bash
# Which tags the image being published gets, as TAGS="..." for .github/workflows/images.yml.
# A release's tag must be a merge on main and match package.json. Nothing for a develop that has moved on.
set -euo pipefail
version=$(node -p "require('./package.json').version")
if [ "$REF_TYPE" = tag ]; then
  [ "$REF_NAME" = "v$version" ] || { echo "$REF_NAME doesn't match package.json's $version" >&2; exit 1; }
  git merge-base --is-ancestor HEAD origin/main || { echo "$REF_NAME isn't on main" >&2; exit 1; }
  case $version in
    *-*) tags=$version ;; # a try-out version: only itself
    *)
      tags=$version
      # The newest of its line (0.7), and the newest of all (latest): going back to an older one moves neither.
      newest() { git tag --list "$1" | grep -v -- - | sort -V | tail -1; }
      if [ "$(newest "v${version%.*}.*")" = "$REF_NAME" ]; then tags="$tags ${version%.*}"; fi
      if [ "$(newest 'v[0-9]*')" = "$REF_NAME" ]; then tags="$tags latest"; fi
      ;;
  esac
else
  tags=edge
  now=$(git ls-remote origin refs/heads/develop | cut -f1)
  if [ "$now" != "$(git rev-parse HEAD)" ]; then
    echo "develop has moved on: the newer commit makes edge" >&2
    tags=
  fi
fi
echo "TAGS=$tags"
