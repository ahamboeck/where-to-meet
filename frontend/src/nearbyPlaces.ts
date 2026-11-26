export interface NearbyPlace {
  id: string;
  name: string;
  category: string;
  lat: number;
  lon: number;
  distanceMeters: number;
}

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

function prettyCategory(raw: string | undefined): string {
  switch ((raw || "").toLowerCase()) {
    case "cafe":
      return "Café";
    case "bar":
      return "Bar";
    case "pub":
      return "Pub";
    case "restaurant":
      return "Restaurant";
    case "biergarten":
      return "Biergarten";
    case "ice_cream":
      return "Ice Cream";
    case "park":
      return "Park";
    default:
      return "Spot";
  }
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_id?: number;
    name?: string;
    osm_value?: string;
  };
}

export async function fetchNearbyPlaces(
  lat: number,
  lon: number,
  limit = 5,
): Promise<NearbyPlace[]> {
  const tags = [
    "amenity:cafe",
    "amenity:bar",
    "amenity:pub",
    "amenity:restaurant",
    "amenity:biergarten",
    "amenity:ice_cream",
    "leisure:park",
  ];
  const params = new URLSearchParams({
    lat: lat.toFixed(6),
    lon: lon.toFixed(6),
    radius: "0.6",
    limit: "25",
  });
  for (const tag of tags) {
    params.append("osm_tag", tag);
  }

  try {
    const resp = await fetch(`https://photon.komoot.io/reverse?${params.toString()}`);
    if (!resp.ok) return [];
    const data = (await resp.json()) as { features?: PhotonFeature[] };
    const seenNames = new Set<string>();
    const results: NearbyPlace[] = [];

    for (const f of data.features || []) {
      const name = f.properties?.name?.trim();
      const coords = f.geometry?.coordinates;
      if (!name || !coords || coords.length < 2) continue;
      const key = name.toLowerCase();
      if (seenNames.has(key)) continue;
      seenNames.add(key);

      const [plon, plat] = coords;
      results.push({
        id: `poi-${f.properties?.osm_id ?? results.length}-${key}`,
        name,
        category: prettyCategory(f.properties?.osm_value),
        lat: plat,
        lon: plon,
        distanceMeters: Math.round(haversineMeters(lat, lon, plat, plon)),
      });
    }

    results.sort((a, b) => a.distanceMeters - b.distanceMeters);
    return results.slice(0, limit);
  } catch {
    return [];
  }
}
