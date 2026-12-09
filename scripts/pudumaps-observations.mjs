import { observationArchiveFreshness } from "./observation-health.mjs";

export const PUDUMAPS_PICHILEMU_STATION_CODE = "340115";

const OHIGGINS_REGION = "ohiggins";
const MAX_ARCHIVE_AGE_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_OBSERVATION_AGE_MS = 4 * 60 * 60 * 1000;

const OHIGGINS_SPOTS = [
  { name: "Pichilemu", lat: -34.39, lon: -72.01 }
];

function finiteNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function stationCode(value) {
  const number = finiteNumber(value);
  return number !== null && Number.isInteger(number) && number > 0
    ? String(number)
    : null;
}

function parseUtcTime(value) {
  const text = String(value ?? "");
  const utcText = /(?:Z|[+-]\d\d:\d\d)$/.test(text) ? text : `${text}Z`;
  const timestamp = new Date(utcText).getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
}

function normalizeText(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
}

export function normalizePudumapsStations(response, stationCodes = null) {
  if (!Array.isArray(response?.data))
    throw new Error("Unexpected Pudumaps station catalog response");

  const stations = new Map();
  const allowedCodes = stationCodes === null
    ? null
    : new Set([...stationCodes].map(value => stationCode(value)).filter(Boolean));
  for (const row of response.data) {
    const code = stationCode(row?.codigo_nacional);
    const lat = finiteNumber(row?.lat);
    const lon = finiteNumber(row?.lon);
    if (!code || (allowedCodes && !allowedCodes.has(code)) ||
        lat === null || lon === null ||
        !normalizeText(row?.region).includes(OHIGGINS_REGION)) continue;
    stations.set(code, {
      code,
      name: String(row?.nombre ?? code),
      region: String(row.region),
      lat,
      lon
    });
  }
  return [...stations.values()];
}

export function normalizePudumapsObservations(response, stations) {
  if (!Array.isArray(response?.data))
    throw new Error("Unexpected Pudumaps observation response");

  const knownStations = new Set(stations.map(station => station.code));
  const observations = new Map();
  for (const row of response.data) {
    const code = stationCode(row?.codigo_nacional);
    const timestamp = parseUtcTime(row?.snapshot_at);
    const windKnots = finiteNumber(row?.viento_kt);
    if (!code || !knownStations.has(code) || timestamp === null ||
        windKnots === null || windKnots < 0) continue;
    const rawDirection = finiteNumber(row?.viento_dir_deg);
    const windDirectionDeg = rawDirection !== null && rawDirection >= 0 && rawDirection <= 360
      ? rawDirection % 360
      : null;
    const key = `${code}|${new Date(timestamp).toISOString()}`;
    observations.set(key, {
      stationCode: code,
      timestamp: new Date(timestamp).toISOString(),
      windKnots,
      windDirectionDeg
    });
  }
  return [...observations.values()];
}

function validateHistory(history) {
  if (!history || history.schemaVersion !== 1 ||
      !Array.isArray(history.stations) || !Array.isArray(history.observations))
    throw new Error("Invalid Pudumaps observation archive");
  return history;
}

export function mergePudumapsHistory(previous, stations, observations, nowMs = Date.now()) {
  const history = previous === null ? { stations: [], observations: [] } : validateHistory(previous);
  const mergedStations = new Map(history.stations.map(station => [station.code, station]));
  for (const station of stations) mergedStations.set(station.code, station);

  const cutoff = nowMs - MAX_ARCHIVE_AGE_MS;
  const mergedObservations = new Map();
  for (const observation of [...history.observations, ...observations]) {
    const timestamp = parseUtcTime(observation?.timestamp);
    const code = stationCode(observation?.stationCode);
    const windKnots = finiteNumber(observation?.windKnots);
    if (!code || timestamp === null || timestamp < cutoff || timestamp > nowMs + 60 * 60 * 1000 ||
        windKnots === null || windKnots < 0) continue;
    const rawDirection = finiteNumber(observation?.windDirectionDeg);
    const windDirectionDeg = rawDirection !== null && rawDirection >= 0 && rawDirection <= 360
      ? rawDirection % 360
      : null;
    const key = `${code}|${new Date(timestamp).toISOString()}`;
    mergedObservations.set(key, {
      stationCode: code,
      timestamp: new Date(timestamp).toISOString(),
      windKnots,
      windDirectionDeg
    });
  }

  return {
    schemaVersion: 1,
    updatedAt: new Date(nowMs).toISOString(),
    stations: [...mergedStations.values()].sort((a, b) => a.code.localeCompare(b.code)),
    observations: [...mergedObservations.values()].sort((a, b) =>
      a.timestamp.localeCompare(b.timestamp) || a.stationCode.localeCompare(b.stationCode))
  };
}

export function summarizePudumapsAttempt(observations, nowMs = Date.now(), response = null) {
  const freshness = observationArchiveFreshness({ observations }, nowMs, MAX_OBSERVATION_AGE_MS);
  const status = freshness.latestObservationAt === null
    ? "empty"
    : freshness.ageMinutes < 0 ? "future"
      : freshness.fresh ? "fresh" : "stale";
  return {
    status,
    checkedAt: new Date(nowMs).toISOString(),
    responseRecords: Array.isArray(response?.data) ? response.data.length : null,
    usableObservations: observations.length,
    latestObservationAt: freshness.latestObservationAt,
    ageMinutes: freshness.ageMinutes,
    ...(typeof response?.updated_at === "string" ? { sourceUpdatedAt: response.updated_at } : {})
  };
}

function distanceKm(a, b) {
  const radians = degrees => degrees * Math.PI / 180;
  const dLat = radians(b.lat - a.lat);
  const dLon = radians(b.lon - a.lon);
  const lat1 = radians(a.lat);
  const lat2 = radians(b.lat);
  const haversine = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

function meanDirection(directions) {
  if (!directions.length) return null;
  const x = directions.reduce((sum, direction) => sum + Math.cos(direction * Math.PI / 180), 0);
  const y = directions.reduce((sum, direction) => sum + Math.sin(direction * Math.PI / 180), 0);
  if (Math.hypot(x, y) < 1e-8) return null;
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

function hourlyReadings(rows) {
  const byHour = new Map();
  for (const row of rows) {
    const hour = new Date(parseUtcTime(row.timestamp));
    hour.setUTCMinutes(0, 0, 0);
    const key = hour.toISOString();
    if (!byHour.has(key)) byHour.set(key, []);
    byHour.get(key).push(row);
  }
  return new Map([...byHour.entries()].map(([hour, values]) => {
    const speeds = values.map(value => value.windKnots);
    const directions = values
      .filter(value => value.windKnots >= 2 && Number.isFinite(value.windDirectionDeg))
      .map(value => value.windDirectionDeg);
    const timestamps = values.map(value => parseUtcTime(value.timestamp));
    return [hour, {
      meanWindKnots: speeds.reduce((sum, speed) => sum + speed, 0) / speeds.length,
      meanDirectionDeg: meanDirection(directions),
      observationStartAt: new Date(Math.min(...timestamps)).toISOString(),
      observationEndAt: new Date(Math.max(...timestamps)).toISOString()
    }];
  }));
}

export function mapPudumapsHistoryToSpots(history, spots, date, maxDistanceKm = 25) {
  if (history === null) {
    return new Map(spots.map(spot => [spot.key, { distanceKm: null, stationCode: null, hourly: new Map() }]));
  }
  validateHistory(history);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
    throw new Error(`Invalid observation date: ${date}`);

  const dailyRows = new Map();
  for (const row of history.observations) {
    if (row.timestamp.slice(0, 10) !== date) continue;
    if (!dailyRows.has(row.stationCode)) dailyRows.set(row.stationCode, []);
    dailyRows.get(row.stationCode).push(row);
  }
  const stations = history.stations.filter(station =>
    Number.isFinite(station.lat) && Number.isFinite(station.lon)
  );

  return new Map(spots.map(spot => {
    const candidates = stations
      .filter(station => dailyRows.has(station.code))
      .map(station => ({ station, distanceKm: distanceKm(spot, station) }))
      .filter(candidate => candidate.distanceKm <= maxDistanceKm)
      .sort((a, b) => a.distanceKm - b.distanceKm);
    const nearest = candidates[0];
    if (!nearest) return [spot.key, { distanceKm: null, stationCode: null, hourly: new Map() }];
    return [spot.key, {
      distanceKm: nearest.distanceKm,
      stationCode: nearest.station.code,
      hourly: hourlyReadings(dailyRows.get(nearest.station.code))
    }];
  }));
}

export function pudumapsOhigginsSpots() {
  return OHIGGINS_SPOTS.map(spot => ({ ...spot }));
}
