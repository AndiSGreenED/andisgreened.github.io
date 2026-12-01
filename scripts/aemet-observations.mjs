import { createHash } from "node:crypto";

const ARCHIVE_AGE_MS = 90 * 86400000;
const KNOTS_PER_MPS = 3600 / 1852;

function number(value) {
  if (value === null || value === undefined || value === "") return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

export function distanceKm(a, b) {
  const radians = degrees => degrees * Math.PI / 180;
  const dLat = radians(b.lat - a.lat);
  const dLon = radians(b.lon - a.lon);
  const haversine = Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, haversine)));
}

export function normalizeAemetObservations(data, spots) {
  if (!Array.isArray(data)) throw new Error("Unexpected AEMET observation response");
  const rows = new Map();
  for (const row of data) {
    const lat = number(row?.lat);
    const lon = number(row?.lon);
    const speed = number(row?.vv);
    const code = typeof row?.idema === "string" ? row.idema.trim() : "";
    const rawTime = typeof row?.fint === "string" ? row.fint : "";
    const timestamp = Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/.test(rawTime) ? rawTime : `${rawTime}Z`);
    if (!code || lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180 ||
        speed === null || speed < 0 || !Number.isFinite(timestamp) ||
        timestamp % 3600000 !== 0 ||
        !spots.some(spot => distanceKm(spot, { lat, lon }) <= 25)) continue;
    const direction = number(row.dv);
    const observation = {
      stationCode: code,
      stationName: typeof row.ubi === "string" ? row.ubi : code,
      lat, lon,
      timestamp: new Date(timestamp).toISOString(),
      windKnots: speed * KNOTS_PER_MPS,
      direction: direction !== null && direction >= 0 && direction <= 360 ? direction % 360 : null
    };
    rows.set(`${code}|${observation.timestamp}`, observation);
  }
  return [...rows.values()];
}

export function mergeAemetHistory(previous, observations, nowMs = Date.now()) {
  if (previous !== null && (previous?.schemaVersion !== 1 || !Array.isArray(previous.observations)))
    throw new Error("Invalid AEMET observation archive");
  const merged = new Map();
  for (const row of [...(previous?.observations ?? []), ...observations]) {
    const time = Date.parse(row?.timestamp);
    if (!Number.isFinite(time) || time < nowMs - ARCHIVE_AGE_MS || time > nowMs + 3600000 ||
        typeof row.stationCode !== "string" || !row.stationCode ||
        !Number.isFinite(row.lat) || !Number.isFinite(row.lon) ||
        !Number.isFinite(row.windKnots) || row.windKnots < 0 ||
        (row.direction !== null && (!Number.isFinite(row.direction) || row.direction < 0 || row.direction >= 360)))
      continue;
    merged.set(`${row.stationCode}|${row.timestamp}`, row);
  }
  return {
    schemaVersion: 1,
    updatedAt: new Date(nowMs).toISOString(),
    observations: [...merged.values()].sort((a, b) =>
      a.timestamp.localeCompare(b.timestamp) || a.stationCode.localeCompare(b.stationCode))
  };
}

export function mapAemetHistoryToSpots(history, spots, date, maxDistanceKm = 25) {
  if (history === null) return new Map();
  if (history?.schemaVersion !== 1 || !Array.isArray(history.observations))
    throw new Error("Invalid AEMET observation archive");
  const stations = new Map();
  for (const row of history.observations) {
    if (typeof row.timestamp !== "string" || !row.timestamp.startsWith(`${date}T`)) continue;
    if (!stations.has(row.stationCode))
      stations.set(row.stationCode, { code: row.stationCode, lat: row.lat, lon: row.lon, hourly: new Map() });
    stations.get(row.stationCode).hourly.set(row.timestamp, {
      meanWindKnots: row.windKnots,
      meanDirectionDeg: row.windKnots >= 2 ? row.direction : null
    });
  }
  return new Map(spots.flatMap(spot => {
    const nearest = [...stations.values()]
      .map(station => ({ station, distanceKm: distanceKm(spot, station) }))
      .filter(candidate => candidate.distanceKm <= maxDistanceKm)
      .sort((a, b) => a.distanceKm - b.distanceKm || a.station.code.localeCompare(b.station.code))[0];
    return nearest ? [[spot.key, {
      distanceKm: nearest.distanceKm,
      stationCode: nearest.station.code,
      hourly: nearest.station.hourly
    }]] : [];
  }));
}

export function aemetStationFingerprint(cohort, stationData) {
  const assignments = cohort.map(spot => [spot.key, stationData.get(spot.key)?.stationCode]);
  if (assignments.some(([, code]) => !code)) return null;
  assignments.sort((a, b) => a[0].localeCompare(b[0]));
  return createHash("sha256").update(JSON.stringify(assignments)).digest("hex");
}
