from __future__ import annotations

import math
import os
from datetime import datetime, timezone
from typing import Any

import httpx

from .models import (
    CandidateLocation,
    GeocodeResult,
    ParticipantInput,
    ParticipantRoute,
    RouteLeg,
)
from .polyline import decode_polyline

NON_TRANSIT_MODES = {"WALK", "BIKE", "CAR", "FOOT", "RENTAL", "ODM", "FLEX"}


def haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6_371_000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _format_geocode_label(item: dict[str, Any]) -> str:
    name = item.get("name", "")
    street = item.get("street")
    house = item.get("houseNumber")
    zip_code = item.get("zip")
    areas = item.get("areas") or []

    parts: list[str] = []
    if street:
        addr = f"{street} {house}".strip() if house else street
        if addr.lower() != name.lower():
            parts.append(addr)

    city = None
    for area in areas:
        if area.get("adminLevel") in (8, 7, 6, 4):
            city = area.get("name")
            break
    if not city and areas:
        city = areas[0].get("name")

    loc_part = " ".join(p for p in [zip_code, city] if p)
    if loc_part and loc_part.lower() != name.lower():
        parts.append(loc_part)

    if parts:
        return f"{name}, {', '.join(parts)}"
    return name


def parse_itinerary(
    participant: ParticipantInput,
    itinerary: dict[str, Any],
    destination_name: str,
) -> ParticipantRoute:
    legs: list[RouteLeg] = []
    transit_lines: list[str] = []
    total_distance = 0.0
    has_distance = False

    for raw_leg in itinerary.get("legs") or []:
        mode = str(raw_leg.get("mode", "WALK")).upper()
        is_transit = mode not in NON_TRANSIT_MODES

        line_name = (
            raw_leg.get("displayName")
            or raw_leg.get("routeShortName")
            or raw_leg.get("tripShortName")
        )
        if is_transit and line_name:
            if not transit_lines or transit_lines[-1] != line_name:
                transit_lines.append(str(line_name))

        geom = raw_leg.get("legGeometry") or {}
        points = geom.get("points") or ""
        precision = int(geom.get("precision") or 6)
        coords = decode_polyline(points, precision=precision) if points else []

        from_place = raw_leg.get("from") or {}
        to_place = raw_leg.get("to") or {}

        if not coords and "lon" in from_place and "lon" in to_place:
            coords = [
                [float(from_place["lon"]), float(from_place["lat"])],
                [float(to_place["lon"]), float(to_place["lat"])],
            ]

        dist = raw_leg.get("distance")
        if dist is not None:
            total_distance += float(dist)
            has_distance = True

        route_color = raw_leg.get("routeColor")
        if route_color and not str(route_color).startswith("#"):
            route_color = f"#{route_color}"
        route_text_color = raw_leg.get("routeTextColor")
        if route_text_color and not str(route_text_color).startswith("#"):
            route_text_color = f"#{route_text_color}"

        legs.append(
            RouteLeg(
                mode=mode,
                is_transit=is_transit,
                line_name=str(line_name) if line_name else None,
                headsign=raw_leg.get("headsign"),
                agency_name=raw_leg.get("agencyName"),
                route_color=route_color,
                route_text_color=route_text_color,
                from_name=str(from_place.get("name") or participant.name),
                to_name=str(to_place.get("name") or destination_name),
                start_time=raw_leg.get("startTime"),
                end_time=raw_leg.get("endTime"),
                duration_seconds=int(raw_leg.get("duration") or 0),
                distance_meters=float(dist) if dist is not None else None,
                coordinates=coords,
            )
        )

    return ParticipantRoute(
        participant_id=participant.id,
        participant_name=participant.name,
        color=participant.color,
        requested_mode=participant.mode,
        duration_seconds=int(itinerary.get("duration") or 0),
        distance_meters=round(total_distance, 1) if has_distance else None,
        transfers=int(itinerary.get("transfers") or 0),
        transit_lines=transit_lines,
        legs=legs,
        reachable=True,
    )


class MotisClient:
    def __init__(self, base_url: str | None = None, timeout: float = 45.0) -> None:
        self.base_url = (base_url or os.getenv("MOTIS_URL", "http://localhost:8080")).rstrip("/")
        self._client = httpx.AsyncClient(base_url=self.base_url, timeout=timeout)

    async def close(self) -> None:
        await self._client.aclose()

    async def health(self) -> tuple[bool, str]:
        try:
            resp = await self._client.get("/api/v1/health", timeout=5.0)
            if resp.status_code == 200:
                return True, "ok"
            return False, f"MOTIS returned HTTP {resp.status_code}"
        except Exception as exc:
            return False, str(exc)

    async def geocode(
        self,
        text: str,
        bias_lat: float = 48.2082,
        bias_lon: float = 16.3738,
        limit: int = 8,
    ) -> list[GeocodeResult]:
        params = {
            "text": text,
            "place": f"{bias_lat},{bias_lon}",
            "placeBias": "2",
            "numResults": str(limit),
            "language": "de,en",
        }
        resp = await self._client.get("/api/v1/geocode", params=params)
        resp.raise_for_status()
        items = resp.json()
        results: list[GeocodeResult] = []
        for item in items:
            results.append(
                GeocodeResult(
                    id=str(item.get("id", "")),
                    name=str(item.get("name", "")),
                    label=_format_geocode_label(item),
                    lat=float(item["lat"]),
                    lon=float(item["lon"]),
                    type=str(item.get("type", "PLACE")),
                )
            )
        return results

    async def reverse_geocode(self, lat: float, lon: float) -> str:
        try:
            resp = await self._client.get(
                "/api/v1/reverse-geocode",
                params={"place": f"{lat:.6f},{lon:.6f}", "numResults": "1"},
                timeout=8.0,
            )
            if resp.status_code == 200:
                items = resp.json()
                if items:
                    return _format_geocode_label(items[0])
        except Exception:
            pass
        return f"{lat:.4f}, {lon:.4f}"

    async def get_stops_in_bbox(
        self,
        south: float,
        west: float,
        north: float,
        east: float,
    ) -> list[dict[str, Any]]:
        params = {
            "min": f"{south:.6f},{east:.6f}",
            "max": f"{north:.6f},{west:.6f}",
            "grouped": "true",
        }
        for endpoint in ("/api/v6/map/stops", "/api/v5/map/stops", "/api/v1/map/stops"):
            resp = await self._client.get(endpoint, params=params)
            if resp.status_code == 200:
                return resp.json()
        return []

    async def one_to_many_street(
        self,
        origin_lat: float,
        origin_lon: float,
        candidates: list[CandidateLocation],
        mode: str,  # WALK or BIKE
        max_seconds: int,
    ) -> list[int | None]:
        payload = {
            "one": f"{origin_lat:.6f};{origin_lon:.6f}",
            "many": [f"{c.lat:.6f};{c.lon:.6f}" for c in candidates],
            "mode": mode,
            "max": max_seconds,
            "maxMatchingDistance": 400,
            "arriveBy": False,
        }
        resp = await self._client.post("/api/v1/one-to-many", json=payload)
        resp.raise_for_status()
        raw = resp.json()
        durations: list[int | None] = []
        for idx, entry in enumerate(raw):
            c = candidates[idx]
            if haversine_meters(origin_lat, origin_lon, c.lat, c.lon) < 35.0:
                durations.append(0)
            elif isinstance(entry, dict) and entry.get("duration") is not None:
                durations.append(int(round(float(entry["duration"]))))
            else:
                durations.append(None)
        return durations

    async def one_to_many_transit(
        self,
        origin_lat: float,
        origin_lon: float,
        candidates: list[CandidateLocation],
        departure_time: str,
        max_travel_minutes: int,
    ) -> list[int | None]:
        payload = {
            "one": f"{origin_lat:.6f},{origin_lon:.6f}",
            "many": [f"{c.lat:.6f},{c.lon:.6f}" for c in candidates],
            "time": departure_time,
            "maxTravelTime": max_travel_minutes,
            "maxMatchingDistance": 400,
            "arriveBy": False,
        }
        resp = await self._client.post("/api/experimental/one-to-many-intermodal", json=payload)
        if resp.status_code == 200:
            data = resp.json()
            street_list = data.get("street_durations") or []
            transit_list = data.get("transit_durations") or []
            durations: list[int | None] = []
            for idx, c in enumerate(candidates):
                if haversine_meters(origin_lat, origin_lon, c.lat, c.lon) < 35.0:
                    durations.append(0)
                    continue

                best: int | None = None
                if idx < len(street_list):
                    s_entry = street_list[idx]
                    if isinstance(s_entry, dict) and s_entry.get("duration") is not None:
                        best = int(round(float(s_entry["duration"])))

                if idx < len(transit_list):
                    pareto = transit_list[idx] or []
                    for p in pareto:
                        if isinstance(p, dict) and p.get("duration") is not None:
                            d = int(round(float(p["duration"])))
                            if best is None or d < best:
                                best = d

                durations.append(best)
            return durations

        # Graceful fallback: use /api/v6/one-to-all (reachable stops) + walk approximation
        return await self._fallback_one_to_all_transit(
            origin_lat, origin_lon, candidates, departure_time, max_travel_minutes
        )

    async def _fallback_one_to_all_transit(
        self,
        origin_lat: float,
        origin_lon: float,
        candidates: list[CandidateLocation],
        departure_time: str,
        max_travel_minutes: int,
    ) -> list[int | None]:
        walk_durations = await self.one_to_many_street(
            origin_lat,
            origin_lon,
            candidates,
            mode="WALK",
            max_seconds=min(max_travel_minutes * 60, 5400),
        )
        resp = await self._client.get(
            "/api/v6/one-to-all",
            params={
                "one": f"{origin_lat:.6f},{origin_lon:.6f}",
                "time": departure_time,
                "maxTravelTime": str(max_travel_minutes),
                "arriveBy": "false",
                "maxMatchingDistance": "400",
            },
        )
        if resp.status_code != 200:
            return walk_durations

        reachable = (resp.json() or {}).get("all") or []
        stop_by_id: dict[str, int] = {}
        stop_coords: list[tuple[float, float, int]] = []
        for entry in reachable:
            place = entry.get("place") or {}
            dur = entry.get("duration")
            if dur is None:
                continue
            dur_sec = int(dur)
            if place.get("stopId"):
                sid = str(place["stopId"])
                if sid not in stop_by_id or dur_sec < stop_by_id[sid]:
                    stop_by_id[sid] = dur_sec
            if "lat" in place and "lon" in place:
                stop_coords.append((float(place["lat"]), float(place["lon"]), dur_sec))

        durations: list[int | None] = []
        for idx, c in enumerate(candidates):
            best = walk_durations[idx]
            if c.stop_id and c.stop_id in stop_by_id:
                d = stop_by_id[c.stop_id]
                if best is None or d < best:
                    best = d
            else:
                for slat, slon, sdur in stop_coords:
                    dist = haversine_meters(c.lat, c.lon, slat, slon)
                    if dist <= 750.0:
                        est = sdur + int(round(dist / 1.25))
                        if best is None or est < best:
                            best = est
            durations.append(best)
        return durations

    async def plan_route(
        self,
        participant: ParticipantInput,
        dest_lat: float,
        dest_lon: float,
        dest_name: str,
        departure_time: str | None = None,
    ) -> ParticipantRoute:
        if haversine_meters(participant.lat, participant.lon, dest_lat, dest_lon) < 35.0:
            return ParticipantRoute(
                participant_id=participant.id,
                participant_name=participant.name,
                color=participant.color,
                requested_mode=participant.mode,
                duration_seconds=0,
                distance_meters=0.0,
                transfers=0,
                transit_lines=[],
                legs=[
                    RouteLeg(
                        mode="WALK",
                        is_transit=False,
                        from_name=participant.name,
                        to_name=dest_name,
                        duration_seconds=0,
                        distance_meters=0.0,
                        coordinates=[[participant.lon, participant.lat]],
                    )
                ],
                reachable=True,
            )

        time_iso = departure_time or datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        params: dict[str, str] = {
            "fromPlace": f"{participant.lat:.6f},{participant.lon:.6f}",
            "toPlace": f"{dest_lat:.6f},{dest_lon:.6f}",
            "time": time_iso,
            "detailedLegs": "true",
            "detailedTransfers": "true",
            "maxMatchingDistance": "400",
        }

        if participant.mode == "transit":
            params.update(
                {
                    "transitModes": "TRANSIT",
                    "directModes": "WALK",
                    "preTransitModes": "WALK",
                    "postTransitModes": "WALK",
                    "timetableView": "false",
                    "numItineraries": "3",
                    "maxDirectTime": "3600",
                }
            )
        elif participant.mode == "bike":
            params.update(
                {
                    "transitModes": "",
                    "directModes": "BIKE",
                    "maxDirectTime": "14400",
                }
            )
        else:
            params.update(
                {
                    "transitModes": "",
                    "directModes": "WALK",
                    "maxDirectTime": "14400",
                }
            )

        try:
            resp = await self._client.get("/api/v6/plan", params=params)
            if resp.status_code == 404:
                resp = await self._client.get("/api/v5/plan", params=params)
            resp.raise_for_status()
            data = resp.json()
        except Exception as exc:
            return ParticipantRoute(
                participant_id=participant.id,
                participant_name=participant.name,
                color=participant.color,
                requested_mode=participant.mode,
                reachable=False,
                error=str(exc),
            )

        options: list[dict[str, Any]] = []
        if participant.mode == "transit":
            options.extend(data.get("itineraries") or [])
            options.extend(data.get("direct") or [])
        else:
            options.extend(data.get("direct") or [])

        if not options:
            return ParticipantRoute(
                participant_id=participant.id,
                participant_name=participant.name,
                color=participant.color,
                requested_mode=participant.mode,
                reachable=False,
                error="No route found",
            )

        best_itinerary = min(options, key=lambda it: int(it.get("duration") or 10**9))
        return parse_itinerary(participant, best_itinerary, dest_name)
