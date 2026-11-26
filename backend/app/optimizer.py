from __future__ import annotations

import asyncio
import math
from datetime import datetime, timezone
from typing import Any

from .models import (
    CandidateLocation,
    MeetRequest,
    MeetResponse,
    OptimizationMode,
    ParticipantInput,
    ParticipantRoute,
    RankedCandidate,
)
from .motis_client import MotisClient, haversine_meters

FAIRNESS_STD_WEIGHT = 0.35


def compute_bounding_box(
    participants: list[ParticipantInput],
    padding_fraction: float = 0.15,
    min_pad_deg: float = 0.008,
) -> tuple[float, float, float, float]:
    lats = [p.lat for p in participants]
    lons = [p.lon for p in participants]
    south, north = min(lats), max(lats)
    west, east = min(lons), max(lons)

    lat_pad = max((north - south) * padding_fraction, min_pad_deg)
    lon_pad = max((east - west) * padding_fraction, min_pad_deg * 1.4)
    return (south - lat_pad, west - lon_pad, north + lat_pad, east + lon_pad)


def build_candidates(
    participants: list[ParticipantInput],
    raw_stops: list[dict[str, Any]],
    max_candidates: int = 160,
    min_stop_spacing_m: float = 320.0,
) -> list[CandidateLocation]:
    """Build a diverse, spatially thinned candidate set:
    1. Every participant's exact start location (guarantees Mode 1 picks a dense cluster).
    2. Transit stops/hubs inside the bounding box (spatially thinned).
    3. A coarse regular grid inside the bounding box for bike/walk coverage.
    """
    candidates: list[CandidateLocation] = []

    # 1. Participant start locations (deduplicate people in the exact same building)
    seen_starts: list[tuple[float, float]] = []
    for p in participants:
        if any(haversine_meters(p.lat, p.lon, slat, slon) < 40.0 for slat, slon in seen_starts):
            continue
        seen_starts.append((p.lat, p.lon))
        label = p.address or f"Near {p.name}"
        candidates.append(
            CandidateLocation(
                id=f"start-{p.id}",
                name=label,
                lat=p.lat,
                lon=p.lon,
                kind="participant",
            )
        )

    # 2. Transit stops inside bounding box (prefer stops near center & well spaced)
    center_lat = sum(p.lat for p in participants) / len(participants)
    center_lon = sum(p.lon for p in participants) / len(participants)

    valid_stops = [
        s
        for s in raw_stops
        if s.get("lat") is not None and s.get("lon") is not None and s.get("name")
    ]
    # Sort stops by proximity to centroid so central hubs are kept first
    valid_stops.sort(
        key=lambda s: haversine_meters(center_lat, center_lon, float(s["lat"]), float(s["lon"]))
    )

    stop_budget = max(0, max_candidates - len(candidates) - 36)
    added_stops = 0
    for s in valid_stops:
        if added_stops >= stop_budget:
            break
        slat = float(s["lat"])
        slon = float(s["lon"])
        if any(
            haversine_meters(slat, slon, c.lat, c.lon) < min_stop_spacing_m for c in candidates
        ):
            continue
        stop_id = str(s.get("stopId") or f"stop-{added_stops}")
        candidates.append(
            CandidateLocation(
                id=f"stop-{stop_id}",
                name=str(s["name"]),
                lat=slat,
                lon=slon,
                kind="stop",
                stop_id=stop_id,
            )
        )
        added_stops += 1

    # 3. Spatial grid across the bounding box (ensures bike/walk-only areas are well covered)
    remaining = max(0, max_candidates - len(candidates))
    if remaining >= 4:
        south, west, north, east = compute_bounding_box(participants, padding_fraction=0.05)
        grid_side = max(3, min(8, int(math.sqrt(remaining))))
        lat_step = (north - south) / (grid_side + 1)
        lon_step = (east - west) / (grid_side + 1)
        grid_idx = 0
        for r in range(1, grid_side + 1):
            for col in range(1, grid_side + 1):
                if len(candidates) >= max_candidates:
                    break
                glat = south + r * lat_step
                glon = west + col * lon_step
                if any(
                    haversine_meters(glat, glon, c.lat, c.lon) < 220.0 for c in candidates
                ):
                    continue
                candidates.append(
                    CandidateLocation(
                        id=f"grid-{grid_idx}",
                        name=f"Meeting Area ({glat:.4f}, {glon:.4f})",
                        lat=round(glat, 6),
                        lon=round(glon, 6),
                        kind="grid",
                    )
                )
                grid_idx += 1

    return candidates


def rank_candidates(
    candidates: list[CandidateLocation],
    participants: list[ParticipantInput],
    duration_matrix: dict[str, list[int | None]],
    mode: OptimizationMode,
    top_k: int = 5,
    fairness_std_weight: float = FAIRNESS_STD_WEIGHT,
) -> list[RankedCandidate]:
    """Score and rank candidates where all participants can reach the destination.

    - min_sum: minimize sum(t_i), tie-break on max(t_i).
    - fair_middle: minimize max(t_i) + fairness_std_weight * std(t_i).
    """
    scored: list[RankedCandidate] = []
    n = len(participants)
    if n == 0:
        return []

    for idx, candidate in enumerate(candidates):
        per_p: dict[str, int] = {}
        times: list[int] = []
        reachable_all = True

        for p in participants:
            d = duration_matrix.get(p.id, [])[idx] if idx < len(duration_matrix.get(p.id, [])) else None
            if d is None:
                reachable_all = False
                break
            per_p[p.id] = d
            times.append(d)

        if not reachable_all:
            continue

        total = sum(times)
        max_t = max(times)
        min_t = min(times)
        avg_t = total / n
        spread = max_t - min_t
        variance = sum((t - avg_t) ** 2 for t in times) / n
        std_t = math.sqrt(variance)

        if mode == "min_sum":
            # Primary: total travel time; small tie-break on max_t
            score = float(total) + 0.001 * float(max_t)
        else:
            # Primary: minimax (shortest worst-case trip) + fairness penalty on spread
            score = float(max_t) + fairness_std_weight * std_t

        scored.append(
            RankedCandidate(
                candidate=candidate,
                score=round(score, 2),
                total_seconds=total,
                max_seconds=max_t,
                min_seconds=min_t,
                avg_seconds=round(avg_t, 1),
                spread_seconds=spread,
                std_seconds=round(std_t, 1),
                per_participant_seconds=per_p,
            )
        )

    scored.sort(key=lambda r: (r.score, r.total_seconds, r.max_seconds))

    # Spatially diversify top_k slightly so users don't get 5 pins on the same street corner
    diversified: list[RankedCandidate] = []
    for item in scored:
        if len(diversified) >= top_k:
            break
        if any(
            haversine_meters(
                item.candidate.lat,
                item.candidate.lon,
                kept.candidate.lat,
                kept.candidate.lon,
            )
            < 180.0
            for kept in diversified
        ):
            continue
        diversified.append(item)

    return diversified


async def compute_meeting_points(
    motis: MotisClient,
    req: MeetRequest,
) -> MeetResponse:
    departure_time = req.departure_time or datetime.now(timezone.utc).isoformat().replace(
        "+00:00", "Z"
    )
    south, west, north, east = compute_bounding_box(req.participants)
    raw_stops = await motis.get_stops_in_bbox(south, west, north, east)
    candidates = build_candidates(req.participants, raw_stops)

    max_seconds = req.max_travel_minutes * 60

    async def _fetch_participant_durations(p: ParticipantInput) -> tuple[str, list[int | None]]:
        if p.mode == "transit":
            durs = await motis.one_to_many_transit(
                p.lat, p.lon, candidates, departure_time, req.max_travel_minutes
            )
        elif p.mode == "bike":
            durs = await motis.one_to_many_street(
                p.lat, p.lon, candidates, mode="BIKE", max_seconds=max_seconds
            )
        else:
            durs = await motis.one_to_many_street(
                p.lat, p.lon, candidates, mode="WALK", max_seconds=max_seconds
            )
        return p.id, durs

    matrix_pairs = await asyncio.gather(
        *[_fetch_participant_durations(p) for p in req.participants]
    )
    duration_matrix = dict(matrix_pairs)

    rankings: dict[OptimizationMode, list[RankedCandidate]] = {
        "min_sum": rank_candidates(
            candidates, req.participants, duration_matrix, mode="min_sum", top_k=req.top_k
        ),
        "fair_middle": rank_candidates(
            candidates, req.participants, duration_matrix, mode="fair_middle", top_k=req.top_k
        ),
    }

    # Resolve friendly names for grid-point winners via reverse geocoding
    grid_winners: dict[str, CandidateLocation] = {}
    for mode_list in rankings.values():
        for rc in mode_list[:3]:
            if rc.candidate.kind == "grid":
                grid_winners[rc.candidate.id] = rc.candidate

    if grid_winners:
        resolved_names = await asyncio.gather(
            *[motis.reverse_geocode(c.lat, c.lon) for c in grid_winners.values()]
        )
        for cand, label in zip(grid_winners.values(), resolved_names):
            cand.name = label

    # Fetch full detailed routes (with Öffi line lists + polylines) for the #1 winner of each mode
    routes_by_mode: dict[OptimizationMode, list[ParticipantRoute]] = {
        "min_sum": [],
        "fair_middle": [],
    }
    winner_cache: dict[str, list[ParticipantRoute]] = {}

    for mode_key in ("min_sum", "fair_middle"):
        mode_rankings = rankings[mode_key]
        if not mode_rankings:
            continue
        winner = mode_rankings[0].candidate
        if winner.id in winner_cache:
            routes_by_mode[mode_key] = winner_cache[winner.id]
            continue

        winner_routes = await asyncio.gather(
            *[
                motis.plan_route(p, winner.lat, winner.lon, winner.name, departure_time)
                for p in req.participants
            ]
        )
        winner_cache[winner.id] = list(winner_routes)
        routes_by_mode[mode_key] = winner_cache[winner.id]

    return MeetResponse(
        departure_time=departure_time,
        candidates_evaluated=len(candidates),
        rankings=rankings,
        routes=routes_by_mode,
    )
