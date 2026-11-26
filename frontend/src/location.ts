import { Capacitor } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";

export interface GpsPosition {
  lat: number;
  lon: number;
}

export async function getCurrentGpsPosition(): Promise<GpsPosition> {
  if (Capacitor.isNativePlatform()) {
    const perm = await Geolocation.checkPermissions();
    if (perm.location !== "granted" && perm.coarseLocation !== "granted") {
      const req = await Geolocation.requestPermissions();
      if (req.location !== "granted" && req.coarseLocation !== "granted") {
        throw new Error("Location permission denied");
      }
    }
    const pos = await Geolocation.getCurrentPosition({
      enableHighAccuracy: true,
      timeout: 15000,
    });
    return {
      lat: Number(pos.coords.latitude.toFixed(6)),
      lon: Number(pos.coords.longitude.toFixed(6)),
    };
  }

  if (!("geolocation" in navigator)) {
    throw new Error("GPS not supported on this device");
  }

  return new Promise<GpsPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lon: Number(pos.coords.longitude.toFixed(6)),
        }),
      (err) => reject(new Error(err.message || "Could not get GPS location")),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
    );
  });
}
