#!/usr/bin/env bash
# Install and test the actual tarball in a separate React project.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
review="$(mktemp -d)"
trap 'rm -rf "$review"' EXIT
cd "$root"
playwright_version="$(node -p 'require("playwright/package.json").version')"
npm pack --pack-destination "$review"
cp -R tests/packed-app "$review/app"
cd "$review/app"
npm install --no-audit --no-fund "$review"/savytskyi-charts-*.tgz "playwright@$playwright_version"
npm run build
node smoke.mjs
if [[ -f "$root/dist-gallery/index.html" ]]; then
  node smoke.mjs "$root"
fi
