#!/usr/bin/env bash
# Copies docs/wiki/*.md to the repository's GitHub wiki, so the wiki is
# written and reviewed like any other file in the repo.
#
# Pages link to each other as `Page.md`, which works when browsing
# docs/wiki on GitHub. The wiki wants `Page`, so the `.md` is taken off
# links to other pages on the way over.
#
# The wiki replaces whatever is there: a page deleted from docs/wiki is
# deleted from the wiki too, and edits made on the wiki are overwritten.
#
# Needs GH_TOKEN (a token that can push to the repository) and REPO
# (owner/name). WIKI_URL overrides where the wiki is cloned from, for testing.
set -euo pipefail

source_dir="${SOURCE_DIR:-docs/wiki}"
repo="${REPO:?REPO must be owner/name}"
wiki_url="${WIKI_URL:-https://github.com/${repo}.wiki.git}"
commit="${SHA:-$(git rev-parse HEAD)}"

if ! compgen -G "$source_dir/*.md" > /dev/null; then
  echo "::error::No pages in $source_dir"
  exit 1
fi

auth=()
if [[ -n "${GH_TOKEN:-}" ]]; then
  basic="$(printf 'x-access-token:%s' "$GH_TOKEN" | base64 -w0)"
  auth=(-c "http.extraheader=AUTHORIZATION: basic $basic")
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if ! git "${auth[@]}" clone --quiet --depth 1 "$wiki_url" "$work/wiki"; then
  echo "::error::Couldn't clone the wiki. GitHub only creates it once it has a page: open the repository's Wiki tab, save any first page, then run this again."
  exit 1
fi

# Start from an empty wiki so deleted pages go too.
find "$work/wiki" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +

for page in "$source_dir"/*.md; do
  # ](Page.md) and ](Page.md#heading) become ](Page) and ](Page#heading).
  # Only bare page names: full URLs and paths are left as they are.
  sed -E 's/\]\(([A-Za-z0-9_-]+)\.md(#[^)]*)?\)/](\1\2)/g' "$page" \
    > "$work/wiki/$(basename "$page")"
done

cd "$work/wiki"
git add --all
if git diff --cached --quiet; then
  echo "The wiki is already up to date."
  exit 0
fi

git -c user.name="github-actions[bot]" \
  -c user.email="41898282+github-actions[bot]@users.noreply.github.com" \
  commit --quiet -m "Sync from ${commit:0:7}"
git "${auth[@]}" push --quiet origin HEAD
echo "Wiki updated from ${commit:0:7}:"
git show --stat --format= HEAD
