from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, Field

TravelMode = Literal["transit", "bike", "walk"]
OptimizationMode = Literal["min_sum", "fair_middle"]


class ParticipantInput(BaseModel):
    id: str
    name: str
    lat: float
    lon: float
    address: str | None = None
    mode: TravelMode = "transit"
    color: str = "#2563eb"


class MeetRequest(BaseModel):
    participants: list[ParticipantInput] = Field(min_length=2, max_length=25)
    departure_time: str | None = None  # ISO-8601 UTC/offset string; defaults to now
    max_travel_minutes: int = Field(default=90, ge=10, le=180)
    top_k: int = Field(default=5, ge=1, le=15)


class RouteDetailsRequest(BaseModel):
    participants: list[ParticipantInput] = Field(min_length=1, max_length=25)
    destination_lat: float
    destination_lon: float
    destination_name: str | None = None
    departure_time: str | None = None


class RouteLeg(BaseModel):
    mode: str  # WALK, BIKE, SUBWAY, TRAM, BUS, SUBURBAN, REGIONAL_RAIL, RAIL, etc.
    is_transit: bool
    line_name: str | None = None
    headsign: str | None = None
    agency_name: str | None = None
    route_color: str | None = None
    route_text_color: str | None = None
    from_name: str
    to_name: str
    start_time: str | None = None
    end_time: str | None = None
    duration_seconds: int
    distance_meters: float | None = None
    coordinates: list[list[float]] = Field(default_factory=list)  # [[lon, lat], ...]


class ParticipantRoute(BaseModel):
    participant_id: str
    participant_name: str
    color: str
    requested_mode: TravelMode
    duration_seconds: int | None = None
    distance_meters: float | None = None
    transfers: int = 0
    transit_lines: list[str] = Field(default_factory=list)
    legs: list[RouteLeg] = Field(default_factory=list)
    reachable: bool = True
    error: str | None = None


class CandidateLocation(BaseModel):
    id: str
    name: str
    lat: float
    lon: float
    kind: Literal["participant", "stop", "grid"]
    stop_id: str | None = None


class RankedCandidate(BaseModel):
    candidate: CandidateLocation
    score: float
    total_seconds: int
    max_seconds: int
    min_seconds: int
    avg_seconds: float
    spread_seconds: int
    std_seconds: float
    per_participant_seconds: dict[str, int]


class MeetResponse(BaseModel):
    departure_time: str
    candidates_evaluated: int
    rankings: dict[OptimizationMode, list[RankedCandidate]]
    routes: dict[OptimizationMode, list[ParticipantRoute]]


class RouteDetailsResponse(BaseModel):
    destination_lat: float
    destination_lon: float
    destination_name: str
    routes: list[ParticipantRoute]


class GeocodeResult(BaseModel):
    id: str
    name: str
    label: str
    lat: float
    lon: float
    type: str
