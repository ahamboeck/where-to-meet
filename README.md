# Where to Meet

Find a meeting spot for a group using public transit, bike, or walking. Supports two modes: least total travel time (Fastest) and balanced travel time (Fair Middle).

## Links

- Web / iPhone PWA: https://ahamboeck.github.io/where-to-meet/ (Safari -> Share -> Add to Home Screen)
- Android APK & iOS IPA: https://github.com/ahamboeck/where-to-meet/releases/latest
  - `where-to-meet.apk` (Android)
  - `where-to-meet.ipa` (iOS sideload via SideStore, AltStore, or Sideloadly)

## Local Setup

```bash
./run.sh
```

Runs at http://localhost:3000 with a local MOTIS v2 server (Austria OSM, Wiener Linien, ÖBB).

## Build APK Locally

```bash
./build-apk.sh
```

## Tests

```bash
cd backend && python3 -m pytest
```
