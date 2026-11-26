# Where to Meet

Find the optimal meeting spot for a group across **public transit (Öffis / Wiener Linien / ÖBB / VOR)**, **bike**, and **walking** — either minimizing total travel time (**Fastest**) or balancing travel time fairly (**Fair Middle**), with offline favorites, GPS, detailed dark maps, 5 nearby cafés/bars/parks, and Google/Apple Maps handoff.

## Downloads & Web App (Automatic on Every Push)

- **Web / iPhone PWA (GitHub Pages):** `https://ahamboeck.github.io/where-to-meet/`  
  *(On iPhone Safari: Share → **Add to Home Screen** — runs full-screen, never expires. Enable once in Repo Settings → Pages → Source: **GitHub Actions**.)*
- **Android APK & iOS Sideload IPA:** Automatically built on every push to `main` via GitHub Actions and published to the **`latest` Release**:
  - `where-to-meet.apk` — standalone Android app (sideload directly).
  - `where-to-meet.ipa` — unsigned standalone iOS app (sideload with SideStore, AltStore, or Sideloadly).

## Local Self-Hosted Stack (Optional, 1 Command)

Run with your own local MOTIS v2 instance (Austria OSM + Wiener Linien & ÖBB GTFS):

```bash
./run.sh
```

Then open **http://localhost:3000**.

## Build Android APK Locally (1 Command)

```bash
./build-apk.sh
```

Outputs `dist-apk/where-to-meet.apk`.

## Running Backend Unit Tests

```bash
cd backend
python3 -m pytest
```
