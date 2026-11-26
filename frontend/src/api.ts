import {
  standaloneFetchRouteDetails,
  standaloneFindMeetingPoints,
  standaloneGeocode,
  standaloneReverseGeocode,
} from "./localEngine";
import type {
  GeocodeResult,
  HealthResponse,
  MeetResponse,
  Participant,
  RouteDetailsResponse,
} from "./types";

export type EngineMode = "standalone" | "server";

const STORAGE_KEY_API_URL = "where_to_meet_api_url";
const STORAGE_KEY_ENGINE = "where_to_meet_engine_mode";

export function isDefaultStandalone(): boolean {
  return String(import.meta.env.VITE_STANDALONE_PHONE || "").toLowerCase() === "true";
}

export function getEngineMode(): EngineMode {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY_ENGINE);
    if (saved === "standalone" || saved === "server") return saved;
  } catch {
    // ignore storage errors
  }
  return isDefaultStandalone() ? "standalone" : "server";
}

export function setEngineMode(mode: EngineMode): EngineMode {
  try {
    window.localStorage.setItem(STORAGE_KEY_ENGINE, mode);
  } catch {
    // ignore storage errors
  }
  return mode;
}

export function getDefaultApiBaseUrl(): string {
  const envUrl = (import.meta.env.VITE_DEFAULT_API_URL as string | undefined) || "";
  return envUrl.trim().replace(/\/+$/, "");
}

export function getApiBaseUrl(): string {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY_API_URL);
    if (saved !== null) {
      return saved.trim().replace(/\/+$/, "");
    }
  } catch {
    // ignore storage errors
  }
  return getDefaultApiBaseUrl();
}

export function setApiBaseUrl(url: string): string {
  const cleaned = url.trim().replace(/\/+$/, "");
  try {
    if (!cleaned) {
      window.localStorage.removeItem(STORAGE_KEY_API_URL);
    } else {
      window.localStorage.setItem(STORAGE_KEY_API_URL, cleaned);
    }
  } catch {
    // ignore storage errors
  }
  return cleaned;
}

function apiUrl(path: string): string {
  const base = getApiBaseUrl();
  return `${base}${path}`;
}

async function handleJson<T>(resp: Response): Promise<T> {
  if (!resp.ok) {
    let detail = `HTTP ${resp.status}`;
    try {
      const body = await resp.json();
      if (body?.detail) detail = String(body.detail);
    } catch {
      // ignore non-json error body
    }
    throw new Error(detail);
  }
  return (await resp.json()) as T;
}

export async function fetchHealth(): Promise<HealthResponse> {
  if (getEngineMode() === "standalone") {
    return {
      status: "ok",
      motis_ready: true,
      motis_detail: "On-phone engine (Transitous MOTIS v2)",
      motis_url: "https://api.transitous.org",
    };
  }
  const resp = await fetch(apiUrl("/api/health"));
  return handleJson<HealthResponse>(resp);
}

export async function geocodeSearch(query: string): Promise<GeocodeResult[]> {
  if (getEngineMode() === "standalone") {
    return standaloneGeocode(query);
  }
  const params = new URLSearchParams({ q: query, limit: "7" });
  const resp = await fetch(apiUrl(`/api/geocode?${params.toString()}`));
  return handleJson<GeocodeResult[]>(resp);
}

export async function reverseGeocode(lat: number, lon: number): Promise<string> {
  if (getEngineMode() === "standalone") {
    return standaloneReverseGeocode(lat, lon);
  }
  const params = new URLSearchParams({ lat: String(lat), lon: String(lon) });
  const resp = await fetch(apiUrl(`/api/reverse-geocode?${params.toString()}`));
  const data = await handleJson<{ label: string }>(resp);
  return data.label;
}

export async function findMeetingPoints(
  participants: Participant[],
  departureTimeIso?: string,
): Promise<MeetResponse> {
  if (getEngineMode() === "standalone") {
    return standaloneFindMeetingPoints(participants, departureTimeIso);
  }
  const resp = await fetch(apiUrl("/api/meet"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      participants,
      departure_time: departureTimeIso || null,
      max_travel_minutes: 90,
      top_k: 5,
    }),
  });
  return handleJson<MeetResponse>(resp);
}

export async function fetchRouteDetails(
  participants: Participant[],
  destinationLat: number,
  destinationLon: number,
  destinationName: string,
  departureTimeIso?: string,
): Promise<RouteDetailsResponse> {
  if (getEngineMode() === "standalone") {
    return standaloneFetchRouteDetails(
      participants,
      destinationLat,
      destinationLon,
      destinationName,
      departureTimeIso,
    );
  }
  const resp = await fetch(apiUrl("/api/route-details"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      participants,
      destination_lat: destinationLat,
      destination_lon: destinationLon,
      destination_name: destinationName,
      departure_time: departureTimeIso || null,
    }),
  });
  return handleJson<RouteDetailsResponse>(resp);
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || Number.isNaN(seconds)) return "—";
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function formatDistance(meters: number | null | undefined): string {
  if (meters == null || Number.isNaN(meters)) return "";
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatClockTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
