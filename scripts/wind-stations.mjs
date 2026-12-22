#!/usr/bin/env node
// Anforderung A4: feste DWD-Messstation je Spot, nur Stationen mit nachgewiesenen Windwerten.
// Bright Sky ergänzt bei Abfragen nach Koordinaten fehlenden Wind still aus weiter entfernten Stationen
// (22.12.2026: Kägsdorf "1,3 km", tatsächlich Warnemünde, 27 km) und wählt je nach Zeitraum andere.
// Diese Datei erzeugt docs/data/wind-stations.json; die Zuordnung ist dann die nächste Station daraus.
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { throttledFetch } from "./sampler-retry.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const WIND_STATIONS_FILE = resolve(ROOT, "docs/data/wind-stations.json");
export const STATION_RULE = "S1";
export const MAX_KM = 25;
const API = "https://api.brightsky.dev";

export function distanceKm(aLat, aLon, bLat, bLon) {
  const r = Math.PI / 180;
  const h = Math.sin((bLat - aLat) * r / 2) ** 2 +
    Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin((bLon - aLon) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

export function nearestStation(spot, stations, maxKm = MAX_KM) {
  let best = null;
  for (const station of stations) {
    const km = distanceKm(spot.lat, spot.lon, station.lat, station.lon);
    if (km <= maxKm && (!best || km < best.distanceKm)) best = { ...station, distanceKm: Number(km.toFixed(2)) };
  }
  return best;
}

export async function loadWindStations(path = WIND_STATIONS_FILE) {
  const data = JSON.parse(await readFile(path, "utf8"));
  if (data.stationRule !== STATION_RULE || !Array.isArray(data.stations) || !data.stations.length)
    throw new Error("Invalid wind station list");
  return data.stations;
}

async function getJson(path) {
  const response = await throttledFetch(`${API}${path}`, { signal: AbortSignal.timeout(45000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Bright Sky HTTP ${response.status}: ${path}`);
  return response.json();
}

async function main() {
  const { parseSpots, selectBenchmarkSpots } = await import("./forecast-benchmark.mjs");
  const { loadSpotCells } = await import("./spot-cells.mjs");
  const html = await readFile(resolve(ROOT, "docs/index.html"), "utf8");
  const updates = JSON.parse(await readFile(resolve(ROOT, "docs/spot-updates.json"), "utf8")).changes || {};
  const foreign = new Set(["favorites_hanstholm", "favorites_ohiggins", "favorites_cadiz"]);
  const spots = selectBenchmarkSpots(parseSpots(html), updates, await loadSpotCells()).filter(s => !foreign.has(s.favoriteGroup));
  const day = offset => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
  const from = day(-10), to = day(-3), recent = day(-14);
  const candidates = new Map();
  for (const spot of spots) {
    const data = await getJson(`/sources?lat=${spot.lat}&lon=${spot.lon}&max_dist=${MAX_KM * 1000}`);
    for (const s of data?.sources ?? []) {
      if (!s.dwd_station_id || !["historical", "current"].includes(s.observation_type) || s.last_record < recent) continue;
      const known = candidates.get(s.dwd_station_id);
      if (!known || s.last_record > known.last) candidates.set(s.dwd_station_id,
        { id: s.dwd_station_id, name: s.station_name, lat: s.lat, lon: s.lon, last: s.last_record });
    }
  }
  const stations = [];
  for (const c of [...candidates.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    const data = await getJson(`/weather?dwd_station_id=${c.id}&date=${from}&last_date=${to}&units=dwd&tz=UTC`);
    const rows = (data?.weather ?? []).filter(row => row.timestamp.slice(0, 10) < to);
    const coverage = rows.filter(row => Number.isFinite(row.wind_speed)).length / (7 * 24);
    if (coverage >= 0.9) stations.push({ id: c.id, name: c.name, lat: c.lat, lon: c.lon });
  }
  const missing = spots.filter(spot => !nearestStation(spot, stations)).map(spot => spot.key);
  await writeFile(WIND_STATIONS_FILE, JSON.stringify({ schemaVersion: 1, stationRule: STATION_RULE,
    createdAt: new Date().toISOString(), source: "DWD via Bright Sky", checkedPeriod: `${from}/${to}`, stations }, null, 1) + "\n");
  console.log(`[Stations] ${stations.length} of ${candidates.size} candidates report wind; ${missing.length} of ${spots.length} spots without station`, missing);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
  main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
