from __future__ import annotations

import pytest

from app.models import CandidateLocation, ParticipantInput
from app.motis_client import parse_itinerary
from app.optimizer import build_candidates, rank_candidates
from app.polyline import decode_polyline


def _make_participants_cluster_plus_outlier() -> list[ParticipantInput]:
    """5 people in the same building (TU Wien) + 1 person across Vienna (Praterstern)."""
    building = [
        ParticipantInput(
            id=f"p{i}",
            name=f"Building Person {i}",
            lat=48.1987,
            lon=16.3699,
            address="Karlsplatz / TU Wien",
            mode="transit",
        )
        for i in range(1, 6)
    ]
    outlier = ParticipantInput(
        id="p6",
        name="Outside Person",
        lat=48.2186,
        lon=16.3923,
        address="Praterstern",
        mode="transit",
    )
    return [*building, outlier]


def test_five_in_building_plus_one_outside_modes_differ():
    participants = _make_participants_cluster_plus_outlier()
    candidates = [
        CandidateLocation(
            id="building",
            name="Karlsplatz / TU Wien",
            lat=48.1987,
            lon=16.3699,
            kind="participant",
        ),
        CandidateLocation(
            id="middle",
            name="Stephansplatz",
            lat=48.2082,
            lon=16.3738,
            kind="stop",
        ),
        CandidateLocation(
            id="far-equal",
            name="Far Away Town",
            lat=48.3500,
            lon=16.6000,
            kind="grid",
        ),
    ]

    # Travel times in seconds:
    # - Building: 5 people take 0s, outlier takes 900s (15 min)
    # - Middle (Stephansplatz): 5 people take 420s (7 min), outlier takes 480s (8 min)
    # - Far Away Town: everyone takes 3600s (60 min) -> zero spread, but terrible max time!
    duration_matrix = {
        "p1": [0, 420, 3600],
        "p2": [0, 420, 3600],
        "p3": [0, 420, 3600],
        "p4": [0, 420, 3600],
        "p5": [0, 420, 3600],
        "p6": [900, 480, 3600],
    }

    min_sum = rank_candidates(candidates, participants, duration_matrix, mode="min_sum")
    fair = rank_candidates(candidates, participants, duration_matrix, mode="fair_middle")

    assert min_sum[0].candidate.id == "building"
    assert min_sum[0].total_seconds == 900

    assert fair[0].candidate.id == "middle"
    assert fair[0].max_seconds == 480
    assert fair[0].spread_seconds == 60
    # Ensure the zero-spread far-away trap is ranked dead last
    assert fair[-1].candidate.id == "far-equal"


def test_unreachable_candidate_is_skipped():
    participants = [
        ParticipantInput(id="a", name="A", lat=48.20, lon=16.37, mode="walk"),
        ParticipantInput(id="b", name="B", lat=48.21, lon=16.38, mode="bike"),
    ]
    candidates = [
        CandidateLocation(id="unreachable", name="Island", lat=48.22, lon=16.40, kind="grid"),
        CandidateLocation(id="ok", name="Reachable", lat=48.205, lon=16.375, kind="stop"),
    ]
    matrix = {
        "a": [None, 600],
        "b": [300, 480],
    }

    ranked = rank_candidates(candidates, participants, matrix, mode="min_sum")
    assert len(ranked) == 1
    assert ranked[0].candidate.id == "ok"


def test_build_candidates_deduplicates_same_building_and_includes_stops():
    participants = _make_participants_cluster_plus_outlier()
    raw_stops = [
        {"stopId": "wl_1", "name": "Stephansplatz", "lat": 48.2082, "lon": 16.3738},
        {"stopId": "wl_2", "name": "Stephansplatz U1", "lat": 48.2083, "lon": 16.3739},
        {"stopId": "wl_3", "name": "Schwedenplatz", "lat": 48.2116, "lon": 16.3782},
    ]
    cands = build_candidates(participants, raw_stops, max_candidates=40)

    participant_cands = [c for c in cands if c.kind == "participant"]
    stop_cands = [c for c in cands if c.kind == "stop"]
    grid_cands = [c for c in cands if c.kind == "grid"]

    # 5 people at TU Wien collapse to 1 start candidate + 1 Praterstern = 2
    assert len(participant_cands) == 2
    # Two Stephansplatz stops within 20m collapse to 1, plus Schwedenplatz = 2
    assert len(stop_cands) == 2
    assert len(grid_cands) > 0


def test_decode_polyline_precision_6():
    # Encode Vienna Stephansplatz (48.208200, 16.373800) -> Karlsplatz (48.200300, 16.369000)
    def encode(points: list[tuple[float, float]], precision: int = 6) -> str:
        factor = 10**precision
        out: list[str] = []
        prev_lat = 0
        prev_lon = 0
        for lat, lon in points:
            ilat = round(lat * factor)
            ilon = round(lon * factor)
            for val in (ilat - prev_lat, ilon - prev_lon):
                v = ~(val << 1) if val < 0 else (val << 1)
                while v >= 0x20:
                    out.append(chr((0x20 | (v & 0x1F)) + 63))
                    v >>= 5
                out.append(chr(v + 63))
            prev_lat, prev_lon = ilat, ilon
        return "".join(out)

    encoded = encode([(48.2082, 16.3738), (48.2003, 16.3690)], precision=6)
    decoded = decode_polyline(encoded, precision=6)
    assert len(decoded) == 2
    assert decoded[0] == pytest.approx([16.3738, 48.2082], abs=1e-5)
    assert decoded[1] == pytest.approx([16.3690, 48.2003], abs=1e-5)


def test_parse_itinerary_extracts_transit_lines_and_colors():
    participant = ParticipantInput(
        id="p1",
        name="Anna",
        lat=48.1987,
        lon=16.3699,
        mode="transit",
        color="#2563eb",
    )
    sample_itinerary = {
        "duration": 780,
        "transfers": 1,
        "legs": [
            {
                "mode": "WALK",
                "duration": 180,
                "distance": 210.0,
                "from": {"name": "Start", "lat": 48.1987, "lon": 16.3699},
                "to": {"name": "Karlsplatz", "lat": 48.2003, "lon": 16.3690},
                "legGeometry": {"points": "", "precision": 6},
            },
            {
                "mode": "SUBWAY",
                "displayName": "U1",
                "routeShortName": "U1",
                "headsign": "Leopoldau",
                "agencyName": "Wiener Linien",
                "routeColor": "E20613",
                "routeTextColor": "FFFFFF",
                "duration": 300,
                "from": {"name": "Karlsplatz", "lat": 48.2003, "lon": 16.3690},
                "to": {"name": "Praterstern", "lat": 48.2186, "lon": 16.3923},
                "legGeometry": {"points": "", "precision": 6},
            },
            {
                "mode": "SUBURBAN",
                "displayName": "S7",
                "headsign": "Flughafen Wien",
                "agencyName": "ÖBB",
                "duration": 300,
                "from": {"name": "Praterstern", "lat": 48.2186, "lon": 16.3923},
                "to": {"name": "Wien Mitte", "lat": 48.2064, "lon": 16.3849},
                "legGeometry": {"points": "", "precision": 6},
            },
        ],
    }

    route = parse_itinerary(participant, sample_itinerary, "Wien Mitte")
    assert route.reachable is True
    assert route.duration_seconds == 780
    assert route.transfers == 1
    assert route.transit_lines == ["U1", "S7"]
    assert route.legs[1].route_color == "#E20613"
    assert route.legs[1].is_transit is True
    assert route.legs[0].is_transit is False
