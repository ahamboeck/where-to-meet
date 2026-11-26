import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Compass, ExternalLink, MapPinned, Plus, RefreshCw, Sparkles } from "lucide-react";
import {
  fetchHealth,
  fetchRouteDetails,
  findMeetingPoints,
  formatDuration,
  reverseGeocode,
} from "./api";
import { ItineraryList } from "./components/ItineraryList";
import { MapView } from "./components/MapView";
import { ParticipantCard } from "./components/ParticipantCard";
import {
  type FavoriteAddress,
  loadFavorites,
  removeFavoriteById,
  toggleFavorite,
} from "./favorites";
import { fetchNearbyPlaces, type NearbyPlace } from "./nearbyPlaces";
import type {
  HealthResponse,
  MeetResponse,
  OptimizationMode,
  Participant,
  ParticipantRoute,
  RankedCandidate,
} from "./types";

const PALETTE = [
  "#3b82f6",
  "#f97316",
  "#a855f7",
  "#06b6d4",
  "#ec4899",
  "#eab308",
  "#10b981",
  "#6366f1",
];

const INITIAL_PARTICIPANTS: Participant[] = [
  {
    id: "p1",
    name: "Person 1",
    lat: 48.2082,
    lon: 16.3738,
    address: "",
    mode: "transit",
    color: PALETTE[0],
  },
  {
    id: "p2",
    name: "Person 2",
    lat: 48.2082,
    lon: 16.3738,
    address: "",
    mode: "transit",
    color: PALETTE[1],
  },
];

function toLocalDatetimeValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

export default function App() {
  const [participants, setParticipants] = useState<Participant[]>(INITIAL_PARTICIPANTS);
  const [favorites, setFavorites] = useState<FavoriteAddress[]>(() => loadFavorites());
  const [optMode, setOptMode] = useState<OptimizationMode>("fair_middle");
  const [departureLocal, setDepartureLocal] = useState<string>(() =>
    toLocalDatetimeValue(new Date()),
  );
  const [pickingParticipantId, setPickingParticipantId] = useState<string | null>(null);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [searching, setSearching] = useState(false);
  const [loadingRoutes, setLoadingRoutes] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [meetResult, setMeetResult] = useState<MeetResponse | null>(null);
  const [selectedCandidate, setSelectedCandidate] = useState<RankedCandidate | null>(null);
  const [activeDestination, setActiveDestination] = useState<{
    name: string;
    lat: number;
    lon: number;
  } | null>(null);
  const [activeRoutes, setActiveRoutes] = useState<ParticipantRoute[]>([]);
  const [nearbyPlaces, setNearbyPlaces] = useState<NearbyPlace[]>([]);
  const [loadingNearby, setLoadingNearby] = useState(false);

  useEffect(() => {
    let active = true;
    const check = async () => {
      try {
        const h = await fetchHealth();
        if (active) setHealth(h);
      } catch {
        if (active) {
          setHealth({
            status: "starting",
            motis_ready: false,
            motis_detail: "Starting...",
            motis_url: "",
          });
        }
      }
    };
    check();
    const timer = window.setInterval(check, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const currentRankings = useMemo(() => {
    if (!meetResult) return [];
    return meetResult.rankings[optMode] || [];
  }, [meetResult, optMode]);

  useEffect(() => {
    if (!meetResult) return;
    const list = meetResult.rankings[optMode] || [];
    const top = list[0] || null;
    setSelectedCandidate(top);
    setActiveDestination(
      top ? { name: top.candidate.name, lat: top.candidate.lat, lon: top.candidate.lon } : null,
    );
    setActiveRoutes(meetResult.routes[optMode] || []);
  }, [meetResult, optMode]);

  // Fetch 5 nearby cool places whenever the starred candidate changes
  useEffect(() => {
    if (!selectedCandidate) {
      setNearbyPlaces([]);
      return;
    }
    let cancelled = false;
    setLoadingNearby(true);
    fetchNearbyPlaces(selectedCandidate.candidate.lat, selectedCandidate.candidate.lon, 5)
      .then((places) => {
        if (!cancelled) setNearbyPlaces(places);
      })
      .finally(() => {
        if (!cancelled) setLoadingNearby(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedCandidate]);

  const updateParticipant = (id: string, patch: Partial<Participant>) => {
    setParticipants((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const addParticipant = () => {
    const idx = participants.length;
    const id = `p-${Date.now()}`;
    setParticipants((prev) => [
      ...prev,
      {
        id,
        name: `Person ${idx + 1}`,
        lat: 48.2082,
        lon: 16.3738,
        address: "",
        mode: "transit",
        color: PALETTE[idx % PALETTE.length],
      },
    ]);
  };

  const removeParticipant = (id: string) => {
    setParticipants((prev) => prev.filter((p) => p.id !== id));
    if (pickingParticipantId === id) setPickingParticipantId(null);
  };

  const handleMapClick = useCallback(
    async (lat: number, lon: number) => {
      if (!pickingParticipantId) return;
      const targetId = pickingParticipantId;
      setPickingParticipantId(null);
      updateParticipant(targetId, {
        lat: Number(lat.toFixed(6)),
        lon: Number(lon.toFixed(6)),
        address: `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
      });
      try {
        const label = await reverseGeocode(lat, lon);
        updateParticipant(targetId, { address: label });
      } catch {
        // keep coordinate label
      }
    },
    [pickingParticipantId],
  );

  const allHaveLocations = useMemo(
    () => participants.length >= 2 && participants.every((p) => p.address.trim().length > 0),
    [participants],
  );

  const handleFindMeeting = async () => {
    if (!allHaveLocations) {
      setError("Pick a starting location for every person.");
      return;
    }
    setError(null);
    setSearching(true);
    try {
      const depIso = departureLocal ? new Date(departureLocal).toISOString() : undefined;
      const res = await findMeetingPoints(participants, depIso);
      setMeetResult(res);
      const list = res.rankings[optMode] || [];
      const top = list[0] || null;
      setSelectedCandidate(top);
      setActiveDestination(
        top ? { name: top.candidate.name, lat: top.candidate.lat, lon: top.candidate.lon } : null,
      );
      setActiveRoutes(res.routes[optMode] || []);
      if (list.length === 0) {
        setError("No mutually reachable meeting point found.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to find meeting points.");
    } finally {
      setSearching(false);
    }
  };

  const handleSelectCandidate = useCallback(
    async (rc: RankedCandidate) => {
      setSelectedCandidate(rc);
      setActiveDestination({
        name: rc.candidate.name,
        lat: rc.candidate.lat,
        lon: rc.candidate.lon,
      });
      if (
        meetResult &&
        meetResult.rankings[optMode]?.[0]?.candidate.id === rc.candidate.id &&
        meetResult.routes[optMode]?.length
      ) {
        setActiveRoutes(meetResult.routes[optMode]);
        return;
      }
      setLoadingRoutes(true);
      try {
        const depIso = departureLocal ? new Date(departureLocal).toISOString() : undefined;
        const details = await fetchRouteDetails(
          participants,
          rc.candidate.lat,
          rc.candidate.lon,
          rc.candidate.name,
          depIso,
        );
        setActiveRoutes(details.routes);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load routes.");
      } finally {
        setLoadingRoutes(false);
      }
    },
    [meetResult, optMode, participants, departureLocal],
  );

  const handleSelectNearbyPlace = useCallback(
    async (place: NearbyPlace) => {
      setActiveDestination({ name: place.name, lat: place.lat, lon: place.lon });
      setLoadingRoutes(true);
      try {
        const depIso = departureLocal ? new Date(departureLocal).toISOString() : undefined;
        const details = await fetchRouteDetails(
          participants,
          place.lat,
          place.lon,
          place.name,
          depIso,
        );
        setActiveRoutes(details.routes);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load routes.");
      } finally {
        setLoadingRoutes(false);
      }
    },
    [participants, departureLocal],
  );

  const pickingParticipant = participants.find((p) => p.id === pickingParticipantId) || null;
  const locatedParticipants = useMemo(
    () => participants.filter((p) => p.address.trim().length > 0),
    [participants],
  );

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="header">
          <h1>
            <Compass size={22} color="#60a5fa" />
            Where to Meet
          </h1>
        </div>

        {health && !health.motis_ready && (
          <div className="banner warn">Routing engine starting...</div>
        )}

        {error && <div className="banner error">{error}</div>}

        <div className="section-header">
          <span className="section-title">People ({participants.length})</span>
          <button type="button" className="btn btn-sm" onClick={addParticipant}>
            <Plus size={14} /> Add
          </button>
        </div>

        <div className="participants-list">
          {participants.map((p) => (
            <ParticipantCard
              key={p.id}
              participant={p}
              canRemove={participants.length > 2}
              isPickingOnMap={pickingParticipantId === p.id}
              favorites={favorites}
              onUpdate={(patch) => updateParticipant(p.id, patch)}
              onRemove={() => removeParticipant(p.id)}
              onStartPickOnMap={() =>
                setPickingParticipantId((curr) => (curr === p.id ? null : p.id))
              }
              onToggleFavorite={(place) => setFavorites((curr) => toggleFavorite(curr, place))}
              onDeleteFavorite={(id) => setFavorites((curr) => removeFavoriteById(curr, id))}
              onGpsError={(msg) => setError(msg)}
            />
          ))}
        </div>

        <input
          type="datetime-local"
          className="input"
          aria-label="Departure time"
          value={departureLocal}
          onChange={(e) => setDepartureLocal(e.target.value)}
        />

        <div className="opt-toggle">
          <button
            type="button"
            className={`opt-btn ${optMode === "min_sum" ? "active" : ""}`}
            onClick={() => setOptMode("min_sum")}
          >
            <strong>Fastest</strong>
            <span>Least total time</span>
          </button>
          <button
            type="button"
            className={`opt-btn ${optMode === "fair_middle" ? "active" : ""}`}
            onClick={() => setOptMode("fair_middle")}
          >
            <strong>Fair Middle</strong>
            <span>Equal travel time</span>
          </button>
        </div>

        <button
          type="button"
          className="btn btn-primary"
          disabled={
            searching ||
            !allHaveLocations ||
            (health != null && !health.motis_ready)
          }
          onClick={handleFindMeeting}
        >
          {searching ? <RefreshCw size={16} /> : <Sparkles size={16} />}
          {searching ? "Searching..." : "Find Meeting Spot"}
        </button>

        {currentRankings.length > 0 && (
          <>
            <span className="section-title">Top Spots</span>
            <div className="candidates-list">
              {currentRankings.map((rc, idx) => {
                const isSelected = selectedCandidate?.candidate.id === rc.candidate.id;
                return (
                  <button
                    key={rc.candidate.id}
                    type="button"
                    className={`candidate-row ${isSelected ? "selected" : ""}`}
                    onClick={() => handleSelectCandidate(rc)}
                  >
                    <div className="candidate-top">
                      <div>
                        <span className="candidate-rank">#{idx + 1}</span>
                        <span className="candidate-name">{rc.candidate.name}</span>
                      </div>
                      <strong style={{ fontSize: 12.5 }}>
                        max {formatDuration(rc.max_seconds)}
                      </strong>
                    </div>
                    <div className="candidate-stats">
                      <span>Total {formatDuration(rc.total_seconds)}</span>
                      <span>Avg {formatDuration(rc.avg_seconds)}</span>
                      <span>Spread {formatDuration(rc.spread_seconds)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {activeDestination && (
          <div className="external-links">
            <a
              className="btn btn-sm"
              href={`https://www.google.com/maps/search/?api=1&query=${activeDestination.lat},${activeDestination.lon}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLink size={13} /> Google Maps
            </a>
            <a
              className="btn btn-sm"
              href={`https://maps.apple.com/?ll=${activeDestination.lat},${activeDestination.lon}&q=${encodeURIComponent(activeDestination.name)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLink size={13} /> Apple Maps
            </a>
          </div>
        )}

        {(loadingNearby || nearbyPlaces.length > 0) && (
          <>
            <span className="section-title">Nearby Places</span>
            {loadingNearby ? (
              <div className="leg-sub">Loading nearby spots...</div>
            ) : (
              <div className="nearby-list">
                {nearbyPlaces.map((place) => {
                  const isActive =
                    activeDestination?.name === place.name &&
                    Math.abs(activeDestination.lat - place.lat) < 0.0001;
                  return (
                    <div
                      key={place.id}
                      className={`nearby-row ${isActive ? "selected" : ""}`}
                    >
                      <button
                        type="button"
                        className="nearby-main"
                        onClick={() => handleSelectNearbyPlace(place)}
                      >
                        <div className="nearby-title">
                          <MapPinned size={13} color="#fbbf24" />
                          <span>{place.name}</span>
                        </div>
                        <span className="leg-sub">
                          {place.category} · {place.distanceMeters} m
                        </span>
                      </button>
                      <a
                        className="btn btn-icon"
                        href={`https://www.google.com/maps/search/?api=1&query=${place.lat},${place.lon}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Open in Google Maps"
                      >
                        <ExternalLink size={13} />
                      </a>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {(activeRoutes.length > 0 || loadingRoutes) && (
          <>
            <span className="section-title">Routes</span>
            <ItineraryList routes={activeRoutes} loading={loadingRoutes} />
          </>
        )}
      </aside>

      <MapView
        participants={locatedParticipants}
        candidates={currentRankings}
        selectedCandidate={selectedCandidate}
        activeDestination={activeDestination}
        nearbyPlaces={nearbyPlaces}
        routes={activeRoutes}
        pickingForName={pickingParticipant?.name || null}
        onMapClick={handleMapClick}
        onCancelPick={() => setPickingParticipantId(null)}
        onSelectCandidate={handleSelectCandidate}
        onSelectNearbyPlace={handleSelectNearbyPlace}
      />
    </div>
  );
}
