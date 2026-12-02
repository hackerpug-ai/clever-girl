#!/usr/bin/env bash
# List the releases whose tag is exactly <tag>, drafts included, on every page.
#
#   scripts/find-release.sh <owner/repo> <tag>
#
# One line of JSON on standard output: the array of matching releases. It prints
# [] only when the whole listing succeeded and nothing matched. If any request
# fails it prints nothing on standard output, leaves GitHub's own error on
# standard error and exits non-zero, so a failed lookup never looks like "no
# release".
set -uo pipefail

if [ "$#" -ne 2 ] || [ -z "$1" ] || [ -z "$2" ]; then
  echo "usage: $(basename "$0") <owner/repo> <tag>" >&2
  exit 2
fi

repo="$1"
tag="$2"
body="$(mktemp)"
trap 'rm -f "$body"' EXIT

# --slurp groups the pages into one array and cannot be combined with --jq, so
# filter afterwards. Both an HTTP error's JSON body and a connection error's []
# arrive on standard output; they stay in $body so a failed lookup prints nothing.
if ! gh api --paginate --slurp "repos/${repo}/releases?per_page=100" >"$body"; then
  exit 1
fi

jq -c --arg tag "$tag" '[.[][] | select(.tag_name == $tag)]' "$body"
