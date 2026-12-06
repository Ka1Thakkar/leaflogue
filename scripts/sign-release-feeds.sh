#!/usr/bin/env bash
# Sign one channel's update feeds for the draft release named by $TAG, from
# the exact files already uploaded to it. LEAFLOGUE_UPDATE_SIGNING_KEY holds
# that channel's private key; update-manifest.mjs refuses a key the app's
# update-keys.ts doesn't list for the channel.
set -euo pipefail
channel="$1"
[[ "$channel" == beta || "$channel" == stable ]]
: "${TAG:?TAG names the release}"
version="${TAG#v}"
released_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
directory="$(mktemp -d)"
gh release download "$TAG" --dir "$directory" \
  --pattern '*.AppImage' --pattern '*-mac-*.zip' --pattern '*-windows-*.exe'
sign() {
  node apps/desktop/scripts/update-manifest.mjs --channel "$channel" --version "$version" --released-at "$released_at" \
    --platform "$1" --architecture "$2" --directory "$directory"
}
for architecture in x64 arm64; do
  sign linux "$architecture"
  sign mac "$architecture"
done
sign windows x64
(cd "$directory" && sha256sum leaflogue-update-"$channel"-*.json leaflogue-update-"$channel"-*.json.sig > "SHA256SUMS-updates-$channel.txt")
gh release upload "$TAG" "$directory"/leaflogue-update-"$channel"-*.json "$directory"/leaflogue-update-"$channel"-*.json.sig "$directory/SHA256SUMS-updates-$channel.txt"
