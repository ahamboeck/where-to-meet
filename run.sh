#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "Starting Where-to-Meet (local MOTIS v2 + Austria OSM + Wiener Linien & ÖBB GTFS)..."
echo "  App URL:   http://localhost:3000"
echo "  API URL:   http://localhost:8000/docs"
echo "  MOTIS URL: http://localhost:8080"
echo ""
echo "Note: The very first run downloads Austria OSM (~800 MB) + Wiener Linien & ÖBB GTFS"
echo "      and builds the local routing graph (a few minutes). Subsequent runs start in seconds."
echo ""

exec docker compose up --build "$@"
