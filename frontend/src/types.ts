export type TravelMode = "transit" | "bike" | "walk";
export type OptimizationMode = "min_sum" | "fair_middle";

export interface Participant {
  id: string;
  name: string;
  lat: number;
  lon: number;
  address: string;
  mode: TravelMode;
  color: string;
}

export interface GeocodeResult {
  id: string;
  name: string;
  label: string;
  lat: number;
  lon: number;
  type: string;
}

export interface RouteLeg {
  mode: string;
  is_transit: boolean;
  line_name: string | null;
  headsign: string | null;
  agency_name: string | null;
  route_color: string | null;
  route_text_color: string | null;
  from_name: string;
  to_name: string;
  start_time: string | null;
  end_time: string | null;
  duration_seconds: number;
  distance_meters: number | null;
  coordinates: [number, number][];
}

export interface ParticipantRoute {
  participant_id: string;
  participant_name: string;
  color: string;
  requested_mode: TravelMode;
  duration_seconds: number | null;
  distance_meters: number | null;
  transfers: number;
  transit_lines: string[];
  legs: RouteLeg[];
  reachable: boolean;
  error: string | null;
}

export interface CandidateLocation {
  id: string;
  name: string;
  lat: number;
  lon: number;
  kind: "participant" | "stop" | "grid";
  stop_id: string | null;
}

export interface RankedCandidate {
  candidate: CandidateLocation;
  score: number;
  total_seconds: number;
  max_seconds: number;
  min_seconds: number;
  avg_seconds: number;
  spread_seconds: number;
  std_seconds: number;
  per_participant_seconds: Record<string, number>;
}

export interface MeetResponse {
  departure_time: string;
  candidates_evaluated: number;
  rankings: Record<OptimizationMode, RankedCandidate[]>;
  routes: Record<OptimizationMode, ParticipantRoute[]>;
}

export interface RouteDetailsResponse {
  destination_lat: number;
  destination_lon: number;
  destination_name: string;
  routes: ParticipantRoute[];
}

export interface HealthResponse {
  status: "ok" | "starting";
  motis_ready: boolean;
  motis_detail: string;
  motis_url: string;
}
