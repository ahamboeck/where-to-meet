import type {
  CandidateLocation,
  GeocodeResult,
  MeetResponse,
  OptimizationMode,
  Participant,
  ParticipantRoute,
  RankedCandidate,
  RouteDetailsResponse,
  RouteLeg,
} from "./types";

const TRANSITOUS_URL = "https://api.transitous.org";
const FAIRNESS_STD_WEIGHT = 0.35;
const NON_TRANSIT_MODES = new Set([
  "WALK",
  "BIKE",
  "CAR",
  "FOOT",
  "RENTAL",
  "ODM",
  "FLEX",
]);

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const p1 = toRad(lat1);
  const p2 = toRad(lat2);
  const dp = toRad(lat2 - lat1);
  const dl = toRad(lon2 - lon1);
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function decodePolyline(encoded: string, precision = 6): [number, number][] {
  if (!encoded) return [];
  const factor = 10 ** precision;
  const coords: [number, number][] = [];
  let index = 0;
  const len = encoded.length;
  let lat = 0;
  let lon = 0;

  while (index < len) {
    let shift = 0;
    let result = 0;
    while (index < len) {
      const b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
      if (b < 0x20) break;
    }
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    shift = 0;
    result = 0;
    while (index < len) {
      const b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
      if (b < 0x20) break;
    }
    lon += result & 1 ? ~(result >> 1) : result >> 1;

    coords.push([Number((lon / factor).toFixed(6)), Number((lat / factor).toFixed(6))]);
  }
  return coords;
}

interface RawGeocodeItem {
  id?: string;
  name?: string;
  street?: string;
  houseNumber?: string;
  zip?: string;
  lat: number;
  lon: number;
  type?: string;
  areas?: { name?: string; adminLevel?: number }[];
}

function formatGeocodeLabel(item: RawGeocodeItem): string {
  const name = item.name || "";
  const parts: string[] = [];
  if (item.street) {
    const addr = item.houseNumber ? `${item.street} ${item.houseNumber}`.trim() : item.street;
    if (addr.toLowerCase() !== name.toLowerCase()) parts.push(addr);
  }
  const areas = item.areas || [];
  let city: string | undefined;
  for (const area of areas) {
    if (area.adminLevel && [8, 7, 6, 4].includes(Math.round(area.adminLevel))) {
      city = area.name;
      break;
    }
  }
  if (!city && areas.length > 0) city = areas[0].name;
  const locPart = [item.zip, city].filter(Boolean).join(" ");
  if (locPart && locPart.toLowerCase() !== name.toLowerCase()) parts.push(locPart);
  return parts.length > 0 ? `${name}, ${parts.join(", ")}` : name;
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, init);
  if (!resp.ok) {
    throw new Error(`Routing API HTTP ${resp.status}`);
  }
  return (await resp.json()) as T;
}

export async function standaloneGeocode(query: string): Promise<GeocodeResult[]> {
  const params = new URLSearchParams({
    text: query,
    place: "48.2082,16.3738",
    placeBias: "2",
    numResults: "7",
    language: "de,en",
  });
  const items = await fetchJson<RawGeocodeItem[]>(
    `${TRANSITOUS_URL}/api/v1/geocode?${params.toString()}`,
  );
  return items.map((item) => ({
    id: String(item.id || ""),
    name: String(item.name || ""),
    label: formatGeocodeLabel(item),
    lat: Number(item.lat),
    lon: Number(item.lon),
    type: String(item.type || "PLACE"),
  }));
}

export async function standaloneReverseGeocode(lat: number, lon: number): Promise<string> {
  try {
    const params = new URLSearchParams({
      place: `${lat.toFixed(6)},${lon.toFixed(6)}`,
      numResults: "1",
    });
    const items = await fetchJson<RawGeocodeItem[]>(
      `${TRANSITOUS_URL}/api/v1/reverse-geocode?${params.toString()}`,
    );
    if (items.length > 0) return formatGeocodeLabel(items[0]);
  } catch {
    // fallback to coordinates
  }
  return `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
}

function computeBoundingBox(
  participants: Participant[],
  paddingFraction = 0.15,
  minPadDeg = 0.008,
): [number, number, number, number] {
  const lats = participants.map((p) => p.lat);
  const lons = participants.map((p) => p.lon);
  const south = Math.min(...lats);
  const north = Math.max(...lats);
  const west = Math.min(...lons);
  const east = Math.max(...lons);
  const latPad = Math.max((north - south) * paddingFraction, minPadDeg);
  const lonPad = Math.max((east - west) * paddingFraction, minPadDeg * 1.4);
  return [south - latPad, west - lonPad, north + latPad, east + lonPad];
}

interface RawStop {
  stopId?: string;
  name?: string;
  lat?: number;
  lon?: number;
}

function buildCandidates(
  participants: Participant[],
  rawStops: RawStop[],
  maxCandidates = 96,
): CandidateLocation[] {
  const candidates: CandidateLocation[] = [];

  // 1. Participant start locations (deduplicated within 40m)
  const seenStarts: [number, number][] = [];
  for (const p of participants) {
    if (seenStarts.some(([slat, slon]) => haversineMeters(p.lat, p.lon, slat, slon) < 40)) {
      continue;
    }
    seenStarts.push([p.lat, p.lon]);
    candidates.push({
      id: `start-${p.id}`,
      name: p.address || `Near ${p.name}`,
      lat: p.lat,
      lon: p.lon,
      kind: "participant",
      stop_id: null,
    });
  }

  // 2. Transit stops inside bounding box (prefer central stops, spatially thinned)
  const centerLat = participants.reduce((acc, p) => acc + p.lat, 0) / participants.length;
  const centerLon = participants.reduce((acc, p) => acc + p.lon, 0) / participants.length;

  const validStops = rawStops
    .filter((s) => s.lat != null && s.lon != null && s.name)
    .sort(
      (a, b) =>
        haversineMeters(centerLat, centerLon, Number(a.lat), Number(a.lon)) -
        haversineMeters(centerLat, centerLon, Number(b.lat), Number(b.lon)),
    );

  const stopBudget = Math.max(0, maxCandidates - candidates.length - 25);
  let addedStops = 0;
  for (const s of validStops) {
    if (addedStops >= stopBudget) break;
    const slat = Number(s.lat);
    const slon = Number(s.lon);
    if (candidates.some((c) => haversineMeters(slat, slon, c.lat, c.lon) < 350)) continue;
    const sid = String(s.stopId || `stop-${addedStops}`);
    candidates.push({
      id: `stop-${sid}`,
      name: String(s.name),
      lat: slat,
      lon: slon,
      kind: "stop",
      stop_id: sid,
    });
    addedStops++;
  }

  // 3. Regular spatial grid for walk/bike coverage
  const remaining = Math.max(0, maxCandidates - candidates.length);
  if (remaining >= 4) {
    const [south, west, north, east] = computeBoundingBox(participants, 0.05);
    const side = Math.max(3, Math.min(6, Math.floor(Math.sqrt(remaining))));
    const latStep = (north - south) / (side + 1);
    const lonStep = (east - west) / (side + 1);
    let gridIdx = 0;
    for (let r = 1; r <= side; r++) {
      for (let col = 1; col <= side; col++) {
        if (candidates.length >= maxCandidates) break;
        const glat = south + r * latStep;
        const glon = west + col * lonStep;
        if (candidates.some((c) => haversineMeters(glat, glon, c.lat, c.lon) < 220)) continue;
        candidates.push({
          id: `grid-${gridIdx++}`,
          name: `Meeting Area (${glat.toFixed(4)}, ${glon.toFixed(4)})`,
          lat: Number(glat.toFixed(6)),
          lon: Number(glon.toFixed(6)),
          kind: "grid",
          stop_id: null,
        });
      }
    }
  }

  return candidates;
}

async function oneToManyStreet(
  originLat: number,
  originLon: number,
  candidates: CandidateLocation[],
  mode: "BIKE" | "WALK",
  maxSeconds: number,
): Promise<(number | null)[]> {
  const payload = {
    one: `${originLat.toFixed(6)};${originLon.toFixed(6)}`,
    many: candidates.map((c) => `${c.lat.toFixed(6)};${c.lon.toFixed(6)}`),
    mode,
    max: maxSeconds,
    maxMatchingDistance: 250,
    arriveBy: false,
  };
  const raw = await fetchJson<{ duration?: number }[]>(`${TRANSITOUS_URL}/api/v1/one-to-many`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return candidates.map((c, idx) => {
    if (haversineMeters(originLat, originLon, c.lat, c.lon) < 35) return 0;
    const entry = raw[idx];
    return entry && entry.duration != null ? Math.round(Number(entry.duration)) : null;
  });
}

async function oneToManyTransit(
  originLat: number,
  originLon: number,
  candidates: CandidateLocation[],
  departureTime: string,
  maxTravelMinutes: number,
): Promise<(number | null)[]> {
  const payload = {
    one: `${originLat.toFixed(6)},${originLon.toFixed(6)}`,
    many: candidates.map((c) => `${c.lat.toFixed(6)},${c.lon.toFixed(6)}`),
    time: departureTime,
    maxTravelTime: maxTravelMinutes,
    maxMatchingDistance: 250,
    arriveBy: false,
  };
  const data = await fetchJson<{
    street_durations?: { duration?: number }[];
    transit_durations?: { duration?: number; transfers?: number }[][];
  }>(`${TRANSITOUS_URL}/api/experimental/one-to-many-intermodal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const streetList = data.street_durations || [];
  const transitList = data.transit_durations || [];

  return candidates.map((c, idx) => {
    if (haversineMeters(originLat, originLon, c.lat, c.lon) < 35) return 0;
    let best: number | null = null;
    const s = streetList[idx];
    if (s && s.duration != null) best = Math.round(Number(s.duration));
    const pareto = transitList[idx] || [];
    for (const p of pareto) {
      if (p && p.duration != null) {
        const d = Math.round(Number(p.duration));
        if (best === null || d < best) best = d;
      }
    }
    return best;
  });
}

function rankCandidates(
  candidates: CandidateLocation[],
  participants: Participant[],
  durationMatrix: Record<string, (number | null)[]>,
  mode: OptimizationMode,
  topK = 5,
): RankedCandidate[] {
  const scored: RankedCandidate[] = [];
  const n = participants.length;
  if (n === 0) return [];

  for (let idx = 0; idx < candidates.length; idx++) {
    const candidate = candidates[idx];
    const perP: Record<string, number> = {};
    const times: number[] = [];
    let ok = true;

    for (const p of participants) {
      const d = durationMatrix[p.id]?.[idx];
      if (d == null) {
        ok = false;
        break;
      }
      perP[p.id] = d;
      times.push(d);
    }
    if (!ok) continue;

    const total = times.reduce((a, b) => a + b, 0);
    const maxT = Math.max(...times);
    const minT = Math.min(...times);
    const avgT = total / n;
    const spread = maxT - minT;
    const variance = times.reduce((acc, t) => acc + (t - avgT) ** 2, 0) / n;
    const stdT = Math.sqrt(variance);

    const score =
      mode === "min_sum" ? total + 0.001 * maxT : maxT + FAIRNESS_STD_WEIGHT * stdT;

    scored.push({
      candidate,
      score: Number(score.toFixed(2)),
      total_seconds: total,
      max_seconds: maxT,
      min_seconds: minT,
      avg_seconds: Number(avgT.toFixed(1)),
      spread_seconds: spread,
      std_seconds: Number(stdT.toFixed(1)),
      per_participant_seconds: perP,
    });
  }

  scored.sort(
    (a, b) =>
      a.score - b.score || a.total_seconds - b.total_seconds || a.max_seconds - b.max_seconds,
  );

  const diversified: RankedCandidate[] = [];
  for (const item of scored) {
    if (diversified.length >= topK) break;
    if (
      diversified.some(
        (kept) =>
          haversineMeters(
            item.candidate.lat,
            item.candidate.lon,
            kept.candidate.lat,
            kept.candidate.lon,
          ) < 180,
      )
    ) {
      continue;
    }
    diversified.push(item);
  }
  return diversified;
}

interface RawLeg {
  mode?: string;
  displayName?: string;
  routeShortName?: string;
  tripShortName?: string;
  headsign?: string;
  agencyName?: string;
  routeColor?: string;
  routeTextColor?: string;
  duration?: number;
  distance?: number;
  startTime?: string;
  endTime?: string;
  from?: { name?: string; lat?: number; lon?: number };
  to?: { name?: string; lat?: number; lon?: number };
  legGeometry?: { points?: string; precision?: number };
}

interface RawItinerary {
  duration?: number;
  transfers?: number;
  legs?: RawLeg[];
}

function parseItinerary(
  participant: Participant,
  itinerary: RawItinerary,
  destName: string,
): ParticipantRoute {
  const legs: RouteLeg[] = [];
  const transitLines: string[] = [];
  let totalDistance = 0;
  let hasDistance = false;

  for (const raw of itinerary.legs || []) {
    const mode = String(raw.mode || "WALK").toUpperCase();
    const isTransit = !NON_TRANSIT_MODES.has(mode);
    const lineName = raw.displayName || raw.routeShortName || raw.tripShortName || null;

    if (isTransit && lineName) {
      if (transitLines[transitLines.length - 1] !== lineName) {
        transitLines.push(String(lineName));
      }
    }

    const points = raw.legGeometry?.points || "";
    const precision = Number(raw.legGeometry?.precision || 6);
    let coords = points ? decodePolyline(points, precision) : [];
    if (
      coords.length === 0 &&
      raw.from?.lon != null &&
      raw.from?.lat != null &&
      raw.to?.lon != null &&
      raw.to?.lat != null
    ) {
      coords = [
        [Number(raw.from.lon), Number(raw.from.lat)],
        [Number(raw.to.lon), Number(raw.to.lat)],
      ];
    }

    if (raw.distance != null) {
      totalDistance += Number(raw.distance);
      hasDistance = true;
    }

    const routeColor = raw.routeColor
      ? raw.routeColor.startsWith("#")
        ? raw.routeColor
        : `#${raw.routeColor}`
      : null;
    const routeTextColor = raw.routeTextColor
      ? raw.routeTextColor.startsWith("#")
        ? raw.routeTextColor
        : `#${raw.routeTextColor}`
      : null;

    legs.push({
      mode,
      is_transit: isTransit,
      line_name: lineName ? String(lineName) : null,
      headsign: raw.headsign || null,
      agency_name: raw.agencyName || null,
      route_color: routeColor,
      route_text_color: routeTextColor,
      from_name: String(raw.from?.name || participant.name),
      to_name: String(raw.to?.name || destName),
      start_time: raw.startTime || null,
      end_time: raw.endTime || null,
      duration_seconds: Math.round(Number(raw.duration || 0)),
      distance_meters: raw.distance != null ? Number(raw.distance) : null,
      coordinates: coords,
    });
  }

  return {
    participant_id: participant.id,
    participant_name: participant.name,
    color: participant.color,
    requested_mode: participant.mode,
    duration_seconds: Math.round(Number(itinerary.duration || 0)),
    distance_meters: hasDistance ? Number(totalDistance.toFixed(1)) : null,
    transfers: Math.round(Number(itinerary.transfers || 0)),
    transit_lines: transitLines,
    legs,
    reachable: true,
    error: null,
  };
}

async function planRoute(
  participant: Participant,
  destLat: number,
  destLon: number,
  destName: string,
  departureTime: string,
): Promise<ParticipantRoute> {
  if (haversineMeters(participant.lat, participant.lon, destLat, destLon) < 35) {
    return {
      participant_id: participant.id,
      participant_name: participant.name,
      color: participant.color,
      requested_mode: participant.mode,
      duration_seconds: 0,
      distance_meters: 0,
      transfers: 0,
      transit_lines: [],
      legs: [
        {
          mode: "WALK",
          is_transit: false,
          line_name: null,
          headsign: null,
          agency_name: null,
          route_color: null,
          route_text_color: null,
          from_name: participant.name,
          to_name: destName,
          start_time: null,
          end_time: null,
          duration_seconds: 0,
          distance_meters: 0,
          coordinates: [[participant.lon, participant.lat]],
        },
      ],
      reachable: true,
      error: null,
    };
  }

  const params = new URLSearchParams({
    fromPlace: `${participant.lat.toFixed(6)},${participant.lon.toFixed(6)}`,
    toPlace: `${destLat.toFixed(6)},${destLon.toFixed(6)}`,
    time: departureTime,
    detailedLegs: "true",
    detailedTransfers: "true",
    maxMatchingDistance: "250",
  });

  if (participant.mode === "transit") {
    params.set("transitModes", "TRANSIT");
    params.set("directModes", "WALK");
    params.set("preTransitModes", "WALK");
    params.set("postTransitModes", "WALK");
    params.set("timetableView", "false");
    params.set("numItineraries", "3");
    params.set("maxDirectTime", "3600");
  } else if (participant.mode === "bike") {
    params.set("transitModes", "");
    params.set("directModes", "BIKE");
    params.set("maxDirectTime", "10800");
  } else {
    params.set("transitModes", "");
    params.set("directModes", "WALK");
    params.set("maxDirectTime", "10800");
  }

  try {
    const data = await fetchJson<{
      itineraries?: RawItinerary[];
      direct?: RawItinerary[];
    }>(`${TRANSITOUS_URL}/api/v5/plan?${params.toString()}`);

    const options: RawItinerary[] =
      participant.mode === "transit"
        ? [...(data.itineraries || []), ...(data.direct || [])]
        : [...(data.direct || [])];

    if (options.length === 0) {
      return {
        participant_id: participant.id,
        participant_name: participant.name,
        color: participant.color,
        requested_mode: participant.mode,
        duration_seconds: null,
        distance_meters: null,
        transfers: 0,
        transit_lines: [],
        legs: [],
        reachable: false,
        error: "No route found",
      };
    }

    const best = options.reduce((a, b) =>
      (a.duration ?? 1e9) <= (b.duration ?? 1e9) ? a : b,
    );
    return parseItinerary(participant, best, destName);
  } catch (err) {
    return {
      participant_id: participant.id,
      participant_name: participant.name,
      color: participant.color,
      requested_mode: participant.mode,
      duration_seconds: null,
      distance_meters: null,
      transfers: 0,
      transit_lines: [],
      legs: [],
      reachable: false,
      error: err instanceof Error ? err.message : "Routing failed",
    };
  }
}

export async function standaloneFindMeetingPoints(
  participants: Participant[],
  departureTimeIso?: string,
): Promise<MeetResponse> {
  const departureTime = departureTimeIso || new Date().toISOString();
  const [south, west, north, east] = computeBoundingBox(participants);

  let rawStops: RawStop[] = [];
  try {
    const stopParams = new URLSearchParams({
      min: `${south.toFixed(6)},${east.toFixed(6)}`,
      max: `${north.toFixed(6)},${west.toFixed(6)}`,
      grouped: "true",
    });
    rawStops = await fetchJson<RawStop[]>(
      `${TRANSITOUS_URL}/api/v6/map/stops?${stopParams.toString()}`,
    );
  } catch {
    rawStops = [];
  }

  const candidates = buildCandidates(participants, rawStops, 96);
  const maxTravelMinutes = 90;
  const maxSeconds = maxTravelMinutes * 60;

  const matrixEntries = await Promise.all(
    participants.map(async (p): Promise<[string, (number | null)[]]> => {
      if (p.mode === "transit") {
        const d = await oneToManyTransit(
          p.lat,
          p.lon,
          candidates,
          departureTime,
          maxTravelMinutes,
        );
        return [p.id, d];
      }
      const d = await oneToManyStreet(
        p.lat,
        p.lon,
        candidates,
        p.mode === "bike" ? "BIKE" : "WALK",
        maxSeconds,
      );
      return [p.id, d];
    }),
  );

  const durationMatrix = Object.fromEntries(matrixEntries);
  const rankings: Record<OptimizationMode, RankedCandidate[]> = {
    min_sum: rankCandidates(candidates, participants, durationMatrix, "min_sum", 5),
    fair_middle: rankCandidates(candidates, participants, durationMatrix, "fair_middle", 5),
  };

  // Reverse-geocode top grid winners for readable names
  const gridWinners = new Map<string, CandidateLocation>();
  for (const list of Object.values(rankings)) {
    for (const rc of list.slice(0, 3)) {
      if (rc.candidate.kind === "grid") gridWinners.set(rc.candidate.id, rc.candidate);
    }
  }
  await Promise.all(
    Array.from(gridWinners.values()).map(async (c) => {
      c.name = await standaloneReverseGeocode(c.lat, c.lon);
    }),
  );

  const routes: Record<OptimizationMode, ParticipantRoute[]> = {
    min_sum: [],
    fair_middle: [],
  };
  const routeCache = new Map<string, ParticipantRoute[]>();

  for (const modeKey of ["min_sum", "fair_middle"] as OptimizationMode[]) {
    const top = rankings[modeKey][0];
    if (!top) continue;
    const cached = routeCache.get(top.candidate.id);
    if (cached) {
      routes[modeKey] = cached;
      continue;
    }
    const detailed = await Promise.all(
      participants.map((p) =>
        planRoute(p, top.candidate.lat, top.candidate.lon, top.candidate.name, departureTime),
      ),
    );
    routeCache.set(top.candidate.id, detailed);
    routes[modeKey] = detailed;
  }

  return {
    departure_time: departureTime,
    candidates_evaluated: candidates.length,
    rankings,
    routes,
  };
}

export async function standaloneFetchRouteDetails(
  participants: Participant[],
  destLat: number,
  destLon: number,
  destName: string,
  departureTimeIso?: string,
): Promise<RouteDetailsResponse> {
  const departureTime = departureTimeIso || new Date().toISOString();
  const resolvedName = destName || (await standaloneReverseGeocode(destLat, destLon));
  const routes = await Promise.all(
    participants.map((p) => planRoute(p, destLat, destLon, resolvedName, departureTime)),
  );
  return {
    destination_lat: destLat,
    destination_lon: destLon,
    destination_name: resolvedName,
    routes,
  };
}
