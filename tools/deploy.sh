#!/bin/sh
# Deploy work/pickle-office to GitHub Pages.
# Usage: sh tools/deploy.sh
set -e
cd "$(dirname "$0")/.."

OWNER=cngiddksla3-beep
REPO=pickle-office
BRANCH=main

git init -b "$BRANCH" 2>/dev/null || git checkout -B "$BRANCH"
git remote remove origin 2>/dev/null || true
git remote add origin "https://github.com/$OWNER/$REPO.git"

git add -A
if git diff --cached --quiet; then
  echo "nothing to commit"
else
  git -c user.name="$OWNER" -c user.email="$OWNER@users.noreply.github.com" \
      commit -m "office: 3D 오션뷰 픽클 오피스 첫 공개"
fi

git -c credential.helper= push -u origin "$BRANCH"
echo "pushed to https://github.com/$OWNER/$REPO"
