from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from .models import (
    GeocodeResult,
    MeetRequest,
    MeetResponse,
    RouteDetailsRequest,
    RouteDetailsResponse,
)
from .motis_client import MotisClient
from .optimizer import compute_meeting_points

motis_client = MotisClient()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    yield
    await motis_client.close()


app = FastAPI(
    title="Where-to-Meet Vienna/Austria API",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
async def health():
    motis_ok, detail = await motis_client.health()
    return {
        "status": "ok" if motis_ok else "starting",
        "motis_ready": motis_ok,
        "motis_detail": detail,
        "motis_url": motis_client.base_url,
    }


@app.get("/api/geocode", response_model=list[GeocodeResult])
async def geocode(
    q: str = Query(min_length=2, max_length=120),
    lat: float = Query(default=48.2082),
    lon: float = Query(default=16.3738),
    limit: int = Query(default=8, ge=1, le=20),
):
    try:
        return await motis_client.geocode(q, bias_lat=lat, bias_lon=lon, limit=limit)
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Geocoding unavailable: {exc}") from exc


@app.get("/api/reverse-geocode")
async def reverse_geocode(lat: float, lon: float):
    label = await motis_client.reverse_geocode(lat, lon)
    return {"lat": lat, "lon": lon, "label": label}


@app.post("/api/meet", response_model=MeetResponse)
async def meet(req: MeetRequest):
    motis_ok, detail = await motis_client.health()
    if not motis_ok:
        raise HTTPException(
            status_code=503,
            detail=f"Local MOTIS routing engine is not ready yet ({detail}). If this is the first run, wait for the Austria OSM + GTFS import to finish.",
        )
    try:
        return await compute_meeting_points(motis_client, req)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Meeting optimization failed: {exc}") from exc


@app.post("/api/route-details", response_model=RouteDetailsResponse)
async def route_details(req: RouteDetailsRequest):
    dest_name = req.destination_name
    if not dest_name:
        dest_name = await motis_client.reverse_geocode(req.destination_lat, req.destination_lon)

    routes = await asyncio.gather(
        *[
            motis_client.plan_route(
                p,
                req.destination_lat,
                req.destination_lon,
                dest_name,
                req.departure_time,
            )
            for p in req.participants
        ]
    )
    return RouteDetailsResponse(
        destination_lat=req.destination_lat,
        destination_lon=req.destination_lon,
        destination_name=dest_name,
        routes=list(routes),
    )
