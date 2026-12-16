#!/usr/bin/env bash
set -euo pipefail
: "${CI_RELEASE_GITHUB_TOKEN:?Missing CI_RELEASE_GITHUB_TOKEN in aasoft-delivery}"
export GH_TOKEN="$CI_RELEASE_GITHUB_TOKEN"
repo="${CIRCLE_PROJECT_USERNAME:?}/${CIRCLE_PROJECT_REPONAME:?}"
version=$(python3 -c 'import json; print(json.load(open("package.json"))["version"])')
tag="v${version}-circleci-${CIRCLE_BUILD_NUM:?}-${CIRCLE_SHA1:0:12}"
# Install gh only for delivery; this must not affect the build result.
if ! command -v gh >/dev/null; then sudo apt-get install -y gh; fi
# Unique build tag; never overwrite a different run or an official release.
if ! gh release view "$tag" --repo "$repo" >/dev/null 2>&1; then
  gh release create "$tag" --repo "$repo" --target "$CIRCLE_SHA1" --draft --prerelease --title "KeyFlow $version · CircleCI $CIRCLE_BUILD_NUM" --notes "Verified AppImage build of $CIRCLE_SHA1. Run: ${CIRCLE_BUILD_URL:-}. SHA-256 included."
fi
# Only the draft made for this specific build may be updated.
[[ $(gh release view "$tag" --repo "$repo" --json isDraft --jq .isDraft) == true ]] || { echo 'Release already published; refusing to overwrite'; exit 1; }
gh release upload "$tag" "$@" --repo "$repo" --clobber
# Confirm all assets are present with the expected byte sizes before making the prerelease visible.
assets=$(gh release view "$tag" --repo "$repo" --json assets --jq .assets)
for f in "$@"; do jq -e --arg name "$(basename "$f")" --argjson size "$(stat -c %s "$f")" 'any(.[]; .name==$name and .size==$size)' <<< "$assets" >/dev/null; done
gh release edit "$tag" --repo "$repo" --draft=false --prerelease
printf 'GitHub prerelease uploaded: %s\n' "$tag"
