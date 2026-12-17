#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseSpots, selectBenchmarkSpots } from "./forecast-benchmark.mjs";
import { distanceKm, mergeAemetHistory, normalizeAemetObservations } from "./aemet-observations.mjs";
import { fatalSamplerError, runSamplerWithRetries, samplerFailureMetadata, staleBackoff, throttledFetch } from "./sampler-retry.mjs";
import { observationArchiveFreshness } from "./observation-health.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const STATE_FILE = resolve(process.env.AEMET_STATE_FILE || resolve(ROOT, ".benchmark/aemet-observations.json"));
const ENDPOINT = "https://opendata.aemet.es/opendata/api/observacion/convencional/todas";

async function getJson(url, options = {}) {
  const response = await throttledFetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(45000) });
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
    if (status === 401 || status === 403 || status === 400)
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

async function readPreviousHistory() {
  try {
    return JSON.parse(await readFile(STATE_FILE, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}

async function writeHistory(history) {
  await mkdir(dirname(STATE_FILE), { recursive: true });
  await writeFile(STATE_FILE, `${JSON.stringify(history, null, 2)}\n`);
}

async function run() {
  const previous = await readPreviousHistory();
  try {
    const html = await readFile(resolve(ROOT, "docs/index.html"), "utf8");
    const updates = JSON.parse(await readFile(resolve(ROOT, "docs/spot-updates.json"), "utf8"));
    const spots = selectBenchmarkSpots(parseSpots(html), updates.changes)
      .filter(spot => spot.favoriteGroup === "favorites_cadiz");
    const data = await fetchAemetObservations(process.env.AEMET_API_KEY);
    reportCoverage(data, spots);
    const rows = normalizeAemetObservations(data, spots);
    if (!rows.length) throw new Error("AEMET returned no usable wind observations within 25 km of Cádiz favorites");

    const now = Date.now();
    const history = mergeAemetHistory(previous, rows, now);
    const freshness = observationArchiveFreshness({ observations: rows }, now, 8 * 60 * 60 * 1000);
    history.lastAttempt = {
      status: freshness.fresh ? "fresh" : "stale",
      checkedAt: history.updatedAt,
      responseRecords: data.length,
      usableObservations: rows.length,
      latestObservationAt: freshness.latestObservationAt,
      ageMinutes: freshness.ageMinutes,
      ...staleBackoff(freshness.fresh ? "fresh" : "stale", previous?.lastAttempt, now, 6 * 60 * 60 * 1000)
    };
    await writeHistory(history);

    for (const spot of spots) {
      const nearest = rows.map(row => ({ row, distance: distanceKm(spot, row) }))
        .sort((a, b) => a.distance - b.distance)[0];
      const coverage = nearest.distance <= 25 ? "within 25 km" : "no usable station within 25 km";
      console.log(`[AEMET] ${spot.key}: ${nearest.row.stationName} (${nearest.distance.toFixed(1)} km; ${coverage})`);
    }
    console.log(`[AEMET] ${rows.length} usable observations received; latest ${freshness.latestObservationAt}; ${history.observations.length} archived.`);
    if (!freshness.fresh)
      console.warn("[AEMET] Old but correctly timestamped observations were retained for verification against forecasts from the same UTC hour.");
  } catch (error) {
    const history = previous ?? { schemaVersion: 1, updatedAt: null, observations: [] };
    if (history.schemaVersion === 1 && Array.isArray(history.observations)) {
      history.lastAttempt = samplerFailureMetadata(error, Date.now(), history.lastAttempt);
      try {
        await writeHistory(history);
      } catch (persistError) {
        console.error(`[AEMET] Could not persist failed attempt metadata: ${persistError.message}`);
      }
    }
    throw error;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  runSamplerWithRetries(run).catch(error => {
    console.error(`[AEMET] ${error.message}`);
    process.exitCode = 1;
  });
}
