#!/usr/bin/env bash
# The "latest" release, made new for every build (decision 642). One release used to be updated in place: GitHub went on
# showing the day it was first published, and its source code downloads stayed those of that day.
#
# The app's updater asks for the tag "latest" and the link in the README names it, so the tag stays. Order matters:
# the new release is complete, as a draft nobody sees, before the old one goes.
#
# usage: scripts/publish-release.sh <apk>
# needs: GH_TOKEN (contents: write), REPO (owner/name), SHA (the commit built), NOTES (the text of the release)
set -euo pipefail
apk=$1
: "${GH_TOKEN:?}" "${REPO:?}" "${SHA:?}" "${NOTES:?}"
api="repos/$REPO"
draft_tag=next-build
[ -s "$apk" ] || { echo "no APK at $apk" >&2; exit 1; }

try() { # up to 5 times, for a GitHub that does not answer
  local n
  for n in 1 2 3 4 5; do
    "$@" && return 0
    [ "$n" = 5 ] || sleep $((n * ${WAIT:-4}))
  done
  return 1
}

# drafts an earlier run left behind (it was cancelled or failed)
for id in $(gh api "$api/releases?per_page=100" --jq ".[] | select(.draft and .tag_name == \"$draft_tag\") | .id"); do
  gh api -X DELETE "$api/releases/$id" || true
done

# 1. the new release as a draft, with its APK
id=$(jq -n --arg tag "$draft_tag" --arg sha "$SHA" --arg body "$NOTES" \
  '{tag_name: $tag, target_commitish: $sha, name: "Chronicle (latest build)", body: $body, draft: true}' |
  gh api "$api/releases" --input - --jq .id)
[[ $id =~ ^[0-9]+$ ]] || { echo "GitHub gave no id for the draft" >&2; exit 1; }
curl -fsS --retry 3 -o /dev/null -X POST -H "Authorization: Bearer $GH_TOKEN" \
  -H 'Content-Type: application/vnd.android.package-archive' --data-binary "@$apk" \
  "https://uploads.github.com/$api/releases/$id/assets?name=chronicle.apk"
size=$(gh api "$api/releases/$id" --jq '.assets[] | select(.name == "chronicle.apk" and .state == "uploaded") | .size')
[ "$size" = "$(wc -c < "$apk" | tr -d ' ')" ] || { echo "the APK did not arrive whole (${size:-nothing})" >&2; exit 1; }

# 2. the tag to this commit (the source code downloads follow it)
try gh api -X PATCH "$api/git/refs/tags/latest" -f sha="$SHA" -F force=true --silent ||
  gh api "$api/git/refs" -f ref=refs/tags/latest -f sha="$SHA" --silent

# 3. the old one out, the new one in
old=$(gh api "$api/releases?per_page=100" --jq '.[] | select(.tag_name == "latest" and (.draft | not)) | .id')
for o in $old; do try gh api -X DELETE "$api/releases/$o"; done
try gh api -X PATCH "$api/releases/$id" -f tag_name=latest -F draft=false -f make_latest=true --silent
gh api "$api/releases/tags/latest" --jq '"published: \(.html_url) \(.published_at)"'
