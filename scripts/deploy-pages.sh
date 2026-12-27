#!/usr/bin/env bash
# Build web/ and publish it to the gh-pages branch (GitHub Pages: https://mcontwitter-glitch.github.io/Omni-Stake/).
# Static demo/local mode: no API (VITE_API_BASE unset) -> seed demo pools + localStorage saves.
# Commits are authored as mcontwitter-glitch; never force-pushes.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
AUTHOR=(-c user.name="mcontwitter-glitch" -c user.email="mcontwitter-glitch@users.noreply.github.com")
GIT_CRED=(-c credential.helper= -c 'credential.helper=!gh auth git-credential')
SRC_SHA="$(git rev-parse --short HEAD)"

(cd web && npm ci --no-audit --no-fund && env -u VITE_API_BASE npm run build)
touch web/dist/.nojekyll

WT="$(mktemp -d)"
trap 'git worktree remove --force "$WT" >/dev/null 2>&1 || true; rm -rf "$WT"' EXIT
if git "${GIT_CRED[@]}" fetch -q origin gh-pages 2>/dev/null; then
  git worktree add -q -B gh-pages "$WT" FETCH_HEAD
else
  git worktree add -q --detach "$WT"
  (cd "$WT" && git checkout -q --orphan gh-pages && git rm -rqf . >/dev/null 2>&1 || true)
fi
find "$WT" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp -a web/dist/. "$WT"/
cd "$WT"
git add -A
if git diff --cached --quiet; then
  echo "gh-pages already up to date"
  exit 0
fi
git "${AUTHOR[@]}" commit -q -m "Deploy web build from main @ $SRC_SHA"
git "${GIT_CRED[@]}" push origin gh-pages
echo "Published gh-pages from main @ $SRC_SHA"
