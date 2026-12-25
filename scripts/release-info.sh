#!/bin/sh
# release-info.sh version | notes
# Fails when CHANGELOG.md has no entry for the current version.
set -eu
cd "$(dirname "$0")/.."
version=$(node -p 'require("./package.json").version')
echo "$version" | grep -Eqx '[0-9]+\.[0-9]+\.[0-9]+' || { echo "bad version: $version" >&2; exit 1; }
notes=$(awk -v v="$version" '/^## /{ on = ($2 == v); next } on' CHANGELOG.md)
[ -n "$(printf '%s' "$notes" | tr -d '[:space:]')" ] || { echo "CHANGELOG.md has no entry for $version" >&2; exit 1; }
case "${1:-version}" in
    version) echo "$version" ;;
    notes) printf '%s\n' "$notes" ;;
    *) echo "usage: release-info.sh version|notes" >&2; exit 2 ;;
esac
