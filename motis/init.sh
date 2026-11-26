#!/bin/sh
set -eu

DATA_DIR="/data"
INPUT_DIR="${DATA_DIR}/input"
BUILT_DIR="${DATA_DIR}/data"
MARKER_FILE="${DATA_DIR}/.import-complete-v1"

mkdir -p "${INPUT_DIR}"

cp /config/config.yml "${DATA_DIR}/config.yml"

if [ -f "${MARKER_FILE}" ] && [ -d "${BUILT_DIR}" ] && [ "${FORCE_REIMPORT:-0}" != "1" ]; then
  echo "[motis-init] Existing MOTIS data found at ${BUILT_DIR}; skipping download & import."
  echo "[motis-init] Set FORCE_REIMPORT=1 to rebuild timetables and OSM graph."
  exit 0
fi

download_if_missing() {
  url="$1"
  dest="$2"
  label="$3"
  if [ -f "${dest}" ] && [ "${FORCE_REDOWNLOAD:-0}" != "1" ]; then
    echo "[motis-init] ${label} already downloaded (${dest})."
    return 0
  fi
  echo "[motis-init] Downloading ${label}..."
  tmp="${dest}.part"
  wget -O "${tmp}" "${url}"
  mv "${tmp}" "${dest}"
}

download_if_missing \
  "https://download.geofabrik.de/europe/austria-latest.osm.pbf" \
  "${INPUT_DIR}/austria-latest.osm.pbf" \
  "Austria OpenStreetMap (~800 MB)"

download_if_missing \
  "https://www.wienerlinien.at/ogd_realtime/doku/ogd/gtfs/gtfs.zip" \
  "${INPUT_DIR}/wiener-linien.gtfs.zip" \
  "Wiener Linien GTFS"

download_if_missing \
  "https://static.web.oebb.at/open-data/soll-fahrplan-gtfs/GTFS_Fahrplan_2026.zip" \
  "${INPUT_DIR}/oebb.gtfs.zip" \
  "ÖBB GTFS (~170 MB)"

unpack_gtfs() {
  zip_file="$1"
  out_dir="$2"
  label="$3"
  if [ -f "${out_dir}/stops.txt" ] && [ "${FORCE_REDOWNLOAD:-0}" != "1" ]; then
    echo "[motis-init] ${label} already unpacked (${out_dir})."
    return 0
  fi
  echo "[motis-init] Unpacking ${label} to ${out_dir}..."
  rm -rf "${out_dir}"
  mkdir -p "${out_dir}"
  unzip -q -o "${zip_file}" -d "${out_dir}"
  # Flatten nested folder if GTFS files were wrapped in a subdirectory (e.g. ÖBB GTFS_Fahrplan_2026/)
  if [ ! -f "${out_dir}/stops.txt" ]; then
    nested_stops="$(find "${out_dir}" -maxdepth 3 -name 'stops.txt' | head -n 1)"
    if [ -n "${nested_stops}" ]; then
      nested_dir="$(dirname "${nested_stops}")"
      mv "${nested_dir}"/* "${out_dir}/"
      rmdir "${nested_dir}" 2>/dev/null || true
    fi
  fi
}

unpack_gtfs "${INPUT_DIR}/wiener-linien.gtfs.zip" "${INPUT_DIR}/wiener-linien" "Wiener Linien GTFS"
unpack_gtfs "${INPUT_DIR}/oebb.gtfs.zip" "${INPUT_DIR}/oebb" "ÖBB GTFS"

echo "[motis-init] Running MOTIS import (first run takes a few minutes)..."
cd "${DATA_DIR}"
/motis import -c "${DATA_DIR}/config.yml" -d "${BUILT_DIR}"

# Ensure the non-root motis user owns everything in /data
chown -R motis:motis "${DATA_DIR}"
touch "${MARKER_FILE}"
echo "[motis-init] Import complete!"
