#!/usr/bin/env bash
# Copyright (c) 2026 Kyrylo Savytskyi
# SPDX-License-Identifier: MIT

# Install and test the actual tarball in a separate React project, together with every playground example.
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
mkdir "$review/app/gallery"
cp src/gallery/*.example.tsx src/gallery/depth-fixture.ts src/gallery/research-data.ts "$review/app/gallery/"
cd "$review/app"
npm install --no-audit --no-fund "$tarball" "playwright@$playwright_version"
npm run build

# Each check has its own server and browser, so they can run together. Wait for all of them and report every failure.
checks=("node smoke.mjs" "node examples.mjs")
if [[ -f "$root/dist-gallery/index.html" ]]; then
  checks+=("node smoke.mjs $root" "node playground.mjs $root")
fi
pids=()
for i in "${!checks[@]}"; do
  ${checks[$i]} > "$review/$i.log" 2>&1 &
  pids+=("$!")
done
status=0
for i in "${!checks[@]}"; do
  result=passed
  wait "${pids[$i]}" || { result=FAILED; status=1; }
  echo "== ${checks[$i]}: $result"
  cat "$review/$i.log"
done
exit "$status"
