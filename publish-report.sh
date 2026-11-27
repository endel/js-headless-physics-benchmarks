#!/bin/sh
# Rebuilds the results page and replaces the gh-pages branch with it.
set -e
cd "$(dirname "$0")"

node build-report.mjs results/latest.json site/index.html
cp results/latest.json site/results.json
touch site/.nojekyll

remote=$(git remote get-url origin)
tmp=$(mktemp -d)
cp -R site/. "$tmp"
git -C "$tmp" init --quiet --initial-branch=gh-pages
git -C "$tmp" add --all
git -C "$tmp" commit --quiet --message "Results of $(node -p 'JSON.parse(require("fs").readFileSync("results/latest.json")).date')"
git -C "$tmp" push --quiet --force "$remote" gh-pages
rm -rf "$tmp"
echo "published to gh-pages"
