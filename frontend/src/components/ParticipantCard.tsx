import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Bike,
  Footprints,
  LocateFixed,
  MapPin,
  Star,
  TrainFront,
  Trash2,
  X,
} from "lucide-react";
import { geocodeSearch, reverseGeocode } from "../api";
import {
  type FavoriteAddress,
  filterFavorites,
  isFavorited,
  isSamePlace,
} from "../favorites";
import { getCurrentGpsPosition } from "../location";
import type { GeocodeResult, Participant, TravelMode } from "../types";

interface Props {
  participant: Participant;
  canRemove: boolean;
  isPickingOnMap: boolean;
  favorites: FavoriteAddress[];
  onUpdate: (patch: Partial<Participant>) => void;
  onRemove: () => void;
  onStartPickOnMap: () => void;
  onToggleFavorite: (place: { label: string; lat: number; lon: number }) => void;
  onDeleteFavorite: (id: string) => void;
  onGpsError: (msg: string) => void;
}

const MODES: { id: TravelMode; label: string; icon: React.ReactNode }[] = [
  { id: "transit", label: "Öffis", icon: <TrainFront size={13} /> },
  { id: "bike", label: "Bike", icon: <Bike size={13} /> },
  { id: "walk", label: "Walk", icon: <Footprints size={13} /> },
];

export const ParticipantCard: React.FC<Props> = ({
  participant,
  canRemove,
  isPickingOnMap,
  favorites,
  onUpdate,
  onRemove,
  onStartPickOnMap,
  onToggleFavorite,
  onDeleteFavorite,
  onGpsError,
}) => {
  const [query, setQuery] = useState(participant.address);
  const [suggestions, setSuggestions] = useState<GeocodeResult[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [locating, setLocating] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setQuery(participant.address);
  }, [participant.address]);

  const matchingFavorites = useMemo(
    () => filterFavorites(favorites, query),
    [favorites, query],
  );

  const dedupedSuggestions = useMemo(
    () =>
      suggestions.filter(
        (s) =>
          !matchingFavorites.some(
            (f) => f.label.toLowerCase() === s.label.toLowerCase() || isSamePlace(f, s),
          ),
      ),
    [suggestions, matchingFavorites],
  );

  const hasLocation = participant.address.trim().length > 0;
  const favorited = useMemo(
    () =>
      hasLocation &&
      isFavorited(favorites, {
        label: participant.address,
        lat: participant.lat,
        lon: participant.lon,
      }),
    [favorites, hasLocation, participant.address, participant.lat, participant.lon],
  );

  const handleQueryChange = (value: string) => {
    setQuery(value);
    setShowDropdown(true);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    if (value.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    timerRef.current = window.setTimeout(async () => {
      try {
        const res = await geocodeSearch(value.trim());
        setSuggestions(res);
      } catch {
        setSuggestions([]);
      }
    }, 240);
  };

  const selectPlace = (label: string, lat: number, lon: number) => {
    setQuery(label);
    setShowDropdown(false);
    setSuggestions([]);
    onUpdate({ address: label, lat, lon });
  };

  const handleGps = async () => {
    setLocating(true);
    try {
      const pos = await getCurrentGpsPosition();
      const coordLabel = `${pos.lat.toFixed(4)}, ${pos.lon.toFixed(4)}`;
      onUpdate({ lat: pos.lat, lon: pos.lon, address: coordLabel });
      try {
        const label = await reverseGeocode(pos.lat, pos.lon);
        onUpdate({ address: label });
      } catch {
        // keep coordinates if offline
      }
    } catch (err) {
      onGpsError(err instanceof Error ? err.message : "Could not get GPS position");
    } finally {
      setLocating(false);
    }
  };

  const hasDropdownItems = matchingFavorites.length > 0 || dedupedSuggestions.length > 0;

  return (
    <div className="participant-card">
      <div className="participant-top">
        <span className="color-dot" style={{ background: participant.color }} />
        <input
          className="input name-input"
          value={participant.name}
          onChange={(e) => onUpdate({ name: e.target.value })}
          placeholder="Name"
        />
        {canRemove && (
          <button
            type="button"
            className="btn btn-icon"
            onClick={onRemove}
            title="Remove"
          >
            <Trash2 size={14} />
          </button>
        )}
      </div>

      <div className="address-wrap">
        <input
          className="input"
          value={query}
          onChange={(e) => handleQueryChange(e.target.value)}
          onFocus={() => setShowDropdown(true)}
          onBlur={() => window.setTimeout(() => setShowDropdown(false), 180)}
          placeholder="Address or station..."
        />
        <button
          type="button"
          className={`btn btn-icon ${locating ? "btn-active" : ""}`}
          onClick={handleGps}
          disabled={locating}
          title="Use current GPS position"
        >
          <LocateFixed size={15} />
        </button>
        <button
          type="button"
          className={`btn btn-icon ${favorited ? "btn-fav-active" : ""}`}
          disabled={!hasLocation}
          onClick={() =>
            hasLocation &&
            onToggleFavorite({
              label: participant.address,
              lat: participant.lat,
              lon: participant.lon,
            })
          }
          title={favorited ? "Remove from favorites" : "Save to favorites (offline)"}
        >
          <Star size={15} fill={favorited ? "currentColor" : "none"} />
        </button>
        <button
          type="button"
          className={`btn btn-icon ${isPickingOnMap ? "btn-active" : ""}`}
          onClick={onStartPickOnMap}
          title="Pick on map"
        >
          <MapPin size={15} />
        </button>

        {showDropdown && hasDropdownItems && (
          <div className="suggestions">
            {matchingFavorites.map((fav) => (
              <div key={fav.id} className="suggestion-fav-row">
                <button
                  type="button"
                  className="suggestion-item"
                  onMouseDown={() => selectPlace(fav.label, fav.lat, fav.lon)}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                    <Star size={11} color="#facc15" fill="#facc15" />
                    {fav.label}
                  </span>
                  <span className="suggestion-type">Favorite</span>
                </button>
                <button
                  type="button"
                  className="fav-delete-btn"
                  title="Delete favorite"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onDeleteFavorite(fav.id);
                  }}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
            {dedupedSuggestions.map((item) => (
              <button
                key={`${item.id}-${item.lat}-${item.lon}`}
                type="button"
                className="suggestion-item"
                onMouseDown={() => selectPlace(item.label, item.lat, item.lon)}
              >
                <span>{item.label}</span>
                <span className="suggestion-type">{item.type}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="mode-pills">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`mode-pill ${participant.mode === m.id ? "active" : ""}`}
            onClick={() => onUpdate({ mode: m.id })}
          >
            {m.icon}
            {m.label}
          </button>
        ))}
      </div>
    </div>
  );
};
