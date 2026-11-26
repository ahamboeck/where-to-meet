import React from "react";
import { Bike, Footprints, TrainFront } from "lucide-react";
import { formatClockTime, formatDistance, formatDuration } from "../api";
import type { ParticipantRoute, RouteLeg } from "../types";

interface Props {
  routes: ParticipantRoute[];
  loading: boolean;
}

function legModeLabel(leg: RouteLeg): string {
  if (leg.is_transit) {
    return leg.line_name || leg.mode;
  }
  if (leg.mode === "BIKE") return "Bike";
  return "Walk";
}

function defaultLineColor(leg: RouteLeg): string {
  if (leg.route_color) return leg.route_color;
  const line = (leg.line_name || "").toUpperCase();
  if (line === "U1") return "#e20613";
  if (line === "U2") return "#a862a4";
  if (line === "U3") return "#ef7c00";
  if (line === "U4") return "#00963f";
  if (line === "U6") return "#9d6830";
  if (line.startsWith("S")) return "#0082c9";
  if (line.startsWith("RJ") || line.startsWith("REX") || line.startsWith("R")) return "#c62828";
  if (leg.mode === "TRAM") return "#dc2626";
  if (leg.mode === "BUS") return "#1d4ed8";
  return "#1e293b";
}

export const ItineraryList: React.FC<Props> = ({ routes, loading }) => {
  if (loading) {
    return <div className="banner info">Loading detailed routes & Öffi connections...</div>;
  }

  if (routes.length === 0) {
    return null;
  }

  return (
    <div className="itinerary-list">
      {routes.map((route) => (
        <div key={route.participant_id} className="itinerary-card">
          <div className="itinerary-header">
            <div className="itinerary-who">
              <span className="color-dot" style={{ background: route.color }} />
              <span>{route.participant_name}</span>
              <span style={{ color: "#64748b", display: "inline-flex" }}>
                {route.requested_mode === "transit" && <TrainFront size={13} />}
                {route.requested_mode === "bike" && <Bike size={13} />}
                {route.requested_mode === "walk" && <Footprints size={13} />}
              </span>
            </div>
            <div className="itinerary-duration">
              {route.reachable ? formatDuration(route.duration_seconds) : "Unreachable"}
            </div>
          </div>

          {!route.reachable && (
            <div className="leg-sub" style={{ color: "#b91c1c" }}>
              {route.error || "Could not find a route"}
            </div>
          )}

          {route.reachable && route.requested_mode === "transit" && (
            <div className="line-badges">
              {route.transit_lines.length > 0 ? (
                route.legs
                  .filter((l) => l.is_transit)
                  .map((leg, idx) => (
                    <span
                      key={`${leg.line_name}-${idx}`}
                      className="line-badge"
                      style={{
                        background: defaultLineColor(leg),
                        color: leg.route_text_color || "#ffffff",
                      }}
                    >
                      {leg.line_name || leg.mode}
                    </span>
                  ))
              ) : (
                <span className="leg-sub">
                  {route.duration_seconds === 0
                    ? "Already at meeting point"
                    : "Walking directly is fastest"}
                </span>
              )}
              {route.transfers > 0 && (
                <span className="leg-sub">
                  · {route.transfers} {route.transfers === 1 ? "transfer" : "transfers"}
                </span>
              )}
            </div>
          )}

          {route.reachable && route.requested_mode !== "transit" && route.distance_meters != null && (
            <div className="leg-sub">
              {route.requested_mode === "bike" ? "Bike" : "Walk"} ·{" "}
              {formatDistance(route.distance_meters)}
            </div>
          )}

          {route.reachable && route.legs.length > 0 && route.duration_seconds !== 0 && (
            <div className="legs-list">
              {route.legs.map((leg, i) => (
                <div key={i} className="leg-row">
                  <div className="leg-main">
                    <div>
                      <strong>{legModeLabel(leg)}</strong>
                      {leg.headsign ? ` → ${leg.headsign}` : ""}
                    </div>
                    <div className="leg-sub">
                      {leg.from_name} → {leg.to_name}
                      {leg.start_time && leg.end_time
                        ? ` (${formatClockTime(leg.start_time)}–${formatClockTime(leg.end_time)})`
                        : ""}
                    </div>
                  </div>
                  <div className="leg-sub" style={{ whiteSpace: "nowrap" }}>
                    {formatDuration(leg.duration_seconds)}
                    {!leg.is_transit && leg.distance_meters
                      ? ` · ${formatDistance(leg.distance_meters)}`
                      : ""}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
};
