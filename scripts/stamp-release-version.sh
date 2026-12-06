#!/usr/bin/env bash
# Stamp a release version (e.g. 1.0.0 or 1.0.0-beta.3) into the desktop
# package and lockfile, then check the result. Used by the release build actions.
set -euo pipefail

version="${1:?usage: stamp-release-version.sh <version>}"
npm version "$version" --workspace @leaflogue/desktop --no-git-tag-version --allow-same-version --ignore-scripts
node scripts/verify-release-version.mjs "v$version"
