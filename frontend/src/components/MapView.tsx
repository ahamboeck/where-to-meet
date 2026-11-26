import React, { useEffect, useRef } from "react";
import { ExternalLink } from "lucide-react";
import maplibregl from "maplibre-gl";
import type { NearbyPlace } from "../nearbyPlaces";
import type { Participant, ParticipantRoute, RankedCandidate } from "../types";

interface Props {
  participants: Participant[];
  candidates: RankedCandidate[];
  selectedCandidate: RankedCandidate | null;
  activeDestination: { name: string; lat: number; lon: number } | null;
  nearbyPlaces: NearbyPlace[];
  routes: ParticipantRoute[];
  pickingForName: string | null;
  onMapClick: (lat: number, lon: number) => void;
  onCancelPick: () => void;
  onSelectCandidate: (candidate: RankedCandidate) => void;
  onSelectNearbyPlace: (place: NearbyPlace) => void;
}

const VIENNA_CENTER: [number, number] = [16.3738, 48.2082];
const MAP_STYLE = "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";

export const MapView: React.FC<Props> = ({
  participants,
  candidates,
  selectedCandidate,
  activeDestination,
  nearbyPlaces,
  routes,
  pickingForName,
  onMapClick,
  onCancelPick,
  onSelectCandidate,
  onSelectNearbyPlace,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const mapLoadedRef = useRef(false);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const onMapClickRef = useRef(onMapClick);
  const pickingRef = useRef(Boolean(pickingForName));

  useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);

  useEffect(() => {
    pickingRef.current = Boolean(pickingForName);
    if (mapRef.current) {
      mapRef.current.getCanvas().style.cursor = pickingForName ? "crosshair" : "";
    }
  }, [pickingForName]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: MAP_STYLE,
      center: VIENNA_CENTER,
      zoom: 12.5,
    });
    map.addControl(new maplibregl.NavigationControl(), "top-right");

    map.on("load", () => {
      mapLoadedRef.current = true;
      map.addSource("routes-solid", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addSource("routes-walk", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });

      map.addLayer({
        id: "routes-walk-layer",
        type: "line",
        source: "routes-walk",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": ["get", "color"],
          "line-width": 4,
          "line-dasharray": [2, 2],
          "line-opacity": 0.9,
        },
      });

      map.addLayer({
        id: "routes-solid-layer",
        type: "line",
        source: "routes-solid",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": ["get", "color"],
          "line-width": 5,
          "line-opacity": 0.95,
        },
      });
    });

    map.on("click", (e) => {
      if (pickingRef.current) {
        onMapClickRef.current(e.lngLat.lat, e.lngLat.lng);
      }
    });

    mapRef.current = map;
    return () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
      mapLoadedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    participants.forEach((p, idx) => {
      const el = document.createElement("div");
      el.className = "map-marker-person";
      el.style.background = p.color;
      el.textContent = String(idx + 1);
      el.title = `${p.name} (${p.mode})`;

      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([p.lon, p.lat])
        .setPopup(new maplibregl.Popup({ offset: 16 }).setText(`${p.name}: ${p.address}`))
        .addTo(map);
      markersRef.current.push(marker);
    });

    nearbyPlaces.forEach((place) => {
      const el = document.createElement("div");
      el.className = "map-marker-poi";
      el.title = `${place.name} (${place.category})`;
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        onSelectNearbyPlace(place);
      });

      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([place.lon, place.lat])
        .setPopup(new maplibregl.Popup({ offset: 12 }).setText(`${place.name} · ${place.category}`))
        .addTo(map);
      markersRef.current.push(marker);
    });

    candidates.forEach((rc, idx) => {
      const isSelected = rc.candidate.id === selectedCandidate?.candidate.id;
      const el = document.createElement("div");
      el.className = isSelected ? "map-marker-dest" : "map-marker-alt";
      el.textContent = isSelected ? "★" : `#${idx + 1}`;
      el.title = rc.candidate.name;
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        onSelectCandidate(rc);
      });

      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([rc.candidate.lon, rc.candidate.lat])
        .addTo(map);
      markersRef.current.push(marker);
    });
  }, [
    participants,
    candidates,
    selectedCandidate,
    nearbyPlaces,
    onSelectCandidate,
    onSelectNearbyPlace,
  ]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoadedRef.current) return;

    const solidFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = [];
    const walkFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = [];
    const bounds = new maplibregl.LngLatBounds();
    let hasBounds = false;

    participants.forEach((p) => {
      bounds.extend([p.lon, p.lat]);
      hasBounds = true;
    });

    routes.forEach((route) => {
      route.legs.forEach((leg) => {
        if (!leg.coordinates || leg.coordinates.length < 2) return;
        leg.coordinates.forEach(([lon, lat]) => {
          bounds.extend([lon, lat]);
          hasBounds = true;
        });
        const feature: GeoJSON.Feature<GeoJSON.LineString> = {
          type: "Feature",
          properties: {
            color: route.color,
            mode: leg.mode,
            participant: route.participant_name,
          },
          geometry: {
            type: "LineString",
            coordinates: leg.coordinates,
          },
        };
        if (leg.mode === "WALK") {
          walkFeatures.push(feature);
        } else {
          solidFeatures.push(feature);
        }
      });
    });

    const solidSrc = map.getSource("routes-solid") as maplibregl.GeoJSONSource | undefined;
    const walkSrc = map.getSource("routes-walk") as maplibregl.GeoJSONSource | undefined;
    solidSrc?.setData({ type: "FeatureCollection", features: solidFeatures });
    walkSrc?.setData({ type: "FeatureCollection", features: walkFeatures });

    if (hasBounds && routes.length > 0) {
      map.fitBounds(bounds, { padding: 60, maxZoom: 15.5, duration: 500 });
    }
  }, [routes, participants]);

  const gmapsUrl = activeDestination
    ? `https://www.google.com/maps/search/?api=1&query=${activeDestination.lat},${activeDestination.lon}`
    : null;
  const amapsUrl = activeDestination
    ? `https://maps.apple.com/?ll=${activeDestination.lat},${activeDestination.lon}&q=${encodeURIComponent(activeDestination.name)}`
    : null;

  return (
    <div className="map-container">
      <div ref={containerRef} className="map-canvas" />
      {pickingForName && (
        <div className="map-hint">
          <span>Tap map for {pickingForName}</span>
          <button type="button" className="btn btn-sm" onClick={onCancelPick}>
            Cancel
          </button>
        </div>
      )}
      {activeDestination && gmapsUrl && amapsUrl && (
        <div className="map-nav-bar">
          <a className="btn btn-sm" href={gmapsUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={12} /> Google Maps
          </a>
          <a className="btn btn-sm" href={amapsUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={12} /> Apple Maps
          </a>
        </div>
      )}
    </div>
  );
};
