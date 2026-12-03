#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseSpots, selectBenchmarkSpots } from "./forecast-benchmark.mjs";
import { distanceKm, mergeAemetHistory, normalizeAemetObservations } from "./aemet-observations.mjs";
import { fatalSamplerError, runSamplerWithRetries } from "./sampler-retry.mjs";
import { requireFreshObservations } from "./forecast-watchdog.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const STATE_FILE = resolve(process.env.AEMET_STATE_FILE || resolve(ROOT, ".benchmark/aemet-observations.json"));
const ENDPOINT = "https://opendata.aemet.es/opendata/api/observacion/convencional/todas";

async function getJson(url, options = {}) {
  const response = await fetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(45000) });
  if (!response.ok) {
    const error = new Error(`AEMET request failed: HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

export async function fetchAemetObservations(apiKey, request = getJson) {
  if (!apiKey) throw fatalSamplerError("AEMET_API_KEY is required");
  const envelope = await request(ENDPOINT, { headers: { api_key: apiKey } });
  if (envelope?.estado !== 200 || typeof envelope.datos !== "string") {
    const status = Number.isInteger(envelope?.estado) ? envelope.estado : null;
    const message = `AEMET response does not contain a data URL (status ${envelope?.estado ?? "missing"})`;
    if (status === 401 || status === 403 || status === 404 || status === 400)
      throw fatalSamplerError(message, status);
    const error = new Error(message);
    if (status !== null) error.status = status;
    throw error;
  }
  const url = new URL(envelope.datos);
  if (url.protocol !== "https:" || url.hostname !== "opendata.aemet.es" ||
      url.port || url.username || url.password)
    throw fatalSamplerError("Unexpected AEMET data URL");
  return request(url.href);
}

function reportCoverage(data, spots) {
  if (!Array.isArray(data)) throw new Error("Unexpected AEMET observation response");
  const first = data[0];
  console.log(`[AEMET] ${data.length} records; first coordinate types: ${typeof first?.lat}/${typeof first?.lon}; ` +
    `first observation time: ${String(first?.fint ?? "none")}`);
  for (const spot of spots) {
    const candidates = data.flatMap(row => {
      if (typeof row?.lat !== "number" || typeof row?.lon !== "number" ||
          !Number.isFinite(row.lat) || !Number.isFinite(row.lon)) return [];
      return [{ row, distance: distanceKm(spot, row) }];
    }).sort((a, b) => a.distance - b.distance);
    const nearest = candidates[0];
    if (!nearest) {
      console.warn(`[AEMET] ${spot.key}: no station coordinates in response`);
      continue;
    }
    const nearby = candidates.filter(candidate => candidate.distance <= 25);
    const withWind = nearby.filter(candidate => Number.isFinite(candidate.row.vv) && candidate.row.vv >= 0);
    console.log(`[AEMET] ${spot.key}: nearest station ${nearest.row.idema} at ${nearest.distance.toFixed(1)} km; ` +
      `${nearby.length} nearby records, ${withWind.length} with wind; ` +
      `example time ${String(withWind[0]?.row.fint ?? "none")}`);
  }
}

async function run() {
  const html = await readFile(resolve(ROOT, "docs/index.html"), "utf8");
  const updates = JSON.parse(await readFile(resolve(ROOT, "docs/spot-updates.json"), "utf8"));
  const spots = selectBenchmarkSpots(parseSpots(html), updates.changes)
    .filter(spot => spot.favoriteGroup === "favorites_cadiz");
  const data = await fetchAemetObservations(process.env.AEMET_API_KEY);
  reportCoverage(data, spots);
  const rows = normalizeAemetObservations(data, spots);
  if (!rows.length) throw new Error("AEMET returned no usable wind observations within 25 km of Cádiz favorites");
  requireFreshObservations("aemet", rows);
  let previous = null;
  try {
    previous = JSON.parse(await readFile(STATE_FILE, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const history = mergeAemetHistory(previous, rows);
  await mkdir(dirname(STATE_FILE), { recursive: true });
  await writeFile(STATE_FILE, `${JSON.stringify(history, null, 2)}\n`);
  for (const spot of spots) {
    const nearest = rows.map(row => ({ row, distance: distanceKm(spot, row) }))
      .sort((a, b) => a.distance - b.distance)[0];
    const coverage = nearest.distance <= 25 ? "within 25 km" : "no usable station within 25 km";
    console.log(`[AEMET] ${spot.key}: ${nearest.row.stationName} (${nearest.distance.toFixed(1)} km; ${coverage})`);
  }
  const latest = rows.reduce((value, row) => row.timestamp > value ? row.timestamp : value, "");
  console.log(`[AEMET] ${rows.length} usable observations received; latest ${latest}; ${history.observations.length} archived.`);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  runSamplerWithRetries(run).catch(error => {
    console.error(`[AEMET] ${error.message}`);
    process.exitCode = 1;
  });
}
