from __future__ import annotations


def decode_polyline(encoded: str, precision: int = 6) -> list[list[float]]:
    """Decode an encoded Google polyline into GeoJSON [[lon, lat], ...] coordinates.

    MOTIS v2+ returns precision=6 polylines by default.
    """
    if not encoded:
        return []

    factor = 10**precision
    coords: list[list[float]] = []
    index = 0
    length = len(encoded)
    lat = 0
    lon = 0

    while index < length:
        shift = 0
        result = 0
        while index < length:
            b = ord(encoded[index]) - 63
            index += 1
            result |= (b & 0x1F) << shift
            shift += 5
            if b < 0x20:
                break
        dlat = ~(result >> 1) if (result & 1) else (result >> 1)
        lat += dlat

        shift = 0
        result = 0
        while index < length:
            b = ord(encoded[index]) - 63
            index += 1
            result |= (b & 0x1F) << shift
            shift += 5
            if b < 0x20:
                break
        dlon = ~(result >> 1) if (result & 1) else (result >> 1)
        lon += dlon

        coords.append([round(lon / factor, 6), round(lat / factor, 6)])

    return coords
