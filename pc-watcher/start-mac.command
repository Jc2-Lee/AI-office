#!/bin/sh
cd "$(dirname "$0")"
[ -d node_modules/firebase ] || npm ci --omit=dev --ignore-scripts || exit 1
node watch.mjs
