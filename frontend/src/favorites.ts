export interface FavoriteAddress {
  id: string;
  label: string;
  lat: number;
  lon: number;
  savedAt: number;
}

const STORAGE_KEY = "where_to_meet_favorites_v1";

export function loadFavorites(): FavoriteAddress[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item) =>
        item &&
        typeof item.label === "string" &&
        typeof item.lat === "number" &&
        typeof item.lon === "number",
    );
  } catch {
    return [];
  }
}

function persist(list: FavoriteAddress[]): FavoriteAddress[] {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore quota errors
  }
  return list;
}

export function isSamePlace(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): boolean {
  return Math.abs(a.lat - b.lat) < 0.00025 && Math.abs(a.lon - b.lon) < 0.00025;
}

export function toggleFavorite(
  current: FavoriteAddress[],
  place: { label: string; lat: number; lon: number },
): FavoriteAddress[] {
  const label = place.label.trim();
  if (!label) return current;
  const existing = current.find(
    (f) => f.label.toLowerCase() === label.toLowerCase() || isSamePlace(f, place),
  );
  if (existing) {
    return persist(current.filter((f) => f.id !== existing.id));
  }
  const next: FavoriteAddress = {
    id: `fav-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label,
    lat: place.lat,
    lon: place.lon,
    savedAt: Date.now(),
  };
  return persist([next, ...current]);
}

export function removeFavoriteById(current: FavoriteAddress[], id: string): FavoriteAddress[] {
  return persist(current.filter((f) => f.id !== id));
}

export function isFavorited(
  favorites: FavoriteAddress[],
  place: { label: string; lat: number; lon: number },
): boolean {
  const label = place.label.trim().toLowerCase();
  if (!label) return false;
  return favorites.some((f) => f.label.toLowerCase() === label || isSamePlace(f, place));
}

export function filterFavorites(favorites: FavoriteAddress[], query: string): FavoriteAddress[] {
  const q = query.trim().toLowerCase();
  if (!q) return favorites;
  return favorites.filter((f) => f.label.toLowerCase().includes(q));
}
