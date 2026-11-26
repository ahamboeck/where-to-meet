#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "Building standalone Android APK (runs optimizer directly on the phone, no PC needed)..."
echo ""

mkdir -p dist-apk

docker build \
  -f frontend/Dockerfile.android \
  --build-arg "VITE_STANDALONE_PHONE=true" \
  -t where-to-meet-apk-builder \
  ./frontend

CONTAINER_ID="$(docker create where-to-meet-apk-builder)"
trap 'docker rm -f "${CONTAINER_ID}" >/dev/null 2>&1 || true' EXIT

docker cp "${CONTAINER_ID}:/out/where-to-meet.apk" ./dist-apk/where-to-meet.apk

echo ""
echo "Standalone APK built successfully:"
ls -lh ./dist-apk/where-to-meet.apk
echo ""
echo "Copy tools/where-to-meet/dist-apk/where-to-meet.apk to your Android phone and install it."
echo "No PC backend needed — it runs standalone on your phone (or tap 'On-Phone' to switch to a PC server)."
