#!/usr/bin/env bash
# Copyright (c) 2026 Kyrylo Savytskyi
# SPDX-License-Identifier: MIT

# Install and test the actual tarball in a separate React project.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
tarball="${1:-}"
if [[ -n "$tarball" ]]; then
  tarball="$(cd "$(dirname "$tarball")" && pwd -P)/$(basename "$tarball")"
fi
review="$(mktemp -d)"
trap 'rm -rf "$review"' EXIT
cd "$root"
playwright_version="$(node -p 'require("playwright/package.json").version')"
if [[ -z "$tarball" ]]; then
  npm pack --pack-destination "$review"
  tarball="$review/savytskyi-charts-$(node -p 'require("./package.json").version').tgz"
fi
cp -R tests/packed-app "$review/app"
cd "$review/app"
npm install --no-audit --no-fund "$tarball" "playwright@$playwright_version"
npm run build
node smoke.mjs
if [[ -f "$root/dist-gallery/index.html" ]]; then
  node smoke.mjs "$root"
fi
