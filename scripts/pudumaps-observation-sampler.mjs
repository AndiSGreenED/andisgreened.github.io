#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  mergePudumapsHistory,
  normalizePudumapsObservations,
  normalizePudumapsStations,
  pudumapsOhigginsSpots,
  PUDUMAPS_PICHILEMU_STATION_CODE,
  summarizePudumapsAttempt
} from "./pudumaps-observations.mjs";
import { fatalSamplerError, runSamplerWithRetries, samplerFailureMetadata, staleBackoff, throttledFetch } from "./sampler-retry.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const STATE_FILE = resolve(process.env.PUDUMAPS_STATE_FILE ||
  resolve(ROOT, ".benchmark/pudumaps-observations.json"));
const API_BASE = "https://pudumaps.cl/api/v1/meteorologia";
const OHIGGINS_REGION_NUMBER = 6;

function haversineKm(a, b) {
  const radians = degrees => degrees * Math.PI / 180;
  const dLat = radians(b.lat - a.lat);
  const dLon = radians(b.lon - a.lon);
  const lat1 = radians(a.lat);
  const lat2 = radians(b.lat);
  const haversine = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

async function fetchPudumapsJson(url, apiKey) {
  let response;
  try {
    response = await throttledFetch(url, {
      headers: { "X-API-Key": apiKey },
      signal: AbortSignal.timeout(20000)
    });
  } catch (error) {
    throw new Error(`Pudumaps request failed: ${error.cause?.code || error.message}`, { cause: error });
  }
  if (!response.ok) {
    const message = `Pudumaps returned HTTP ${response.status}`;
    if ([400, 401, 403].includes(response.status))
      throw fatalSamplerError(message, response.status);
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  try {
    return await response.json();
  } catch (error) {
    throw new Error("Pudumaps returned invalid JSON", { cause: error });
  }
}

async function readPreviousHistory() {
  try {
    return JSON.parse(await readFile(STATE_FILE, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function logStationCoverage(stations) {
  for (const spot of pudumapsOhigginsSpots()) {
    const nearest = stations
      .map(station => ({ station, distance: haversineKm(spot, station) }))
      .sort((a, b) => a.distance - b.distance)[0];
    if (nearest)
      console.log(`[Pudumaps] Nearest DMC station to ${spot.name}: ${nearest.station.name} (${nearest.distance.toFixed(1)} km)`);
  }
}

async function writeHistory(history) {
  await mkdir(dirname(STATE_FILE), { recursive: true });
  await writeFile(STATE_FILE, `${JSON.stringify(history, null, 2)}\n`);
}

async function run() {
  const previous = await readPreviousHistory();
  try {
    const apiKey = process.env.PUDUMAPS_API_KEY;
    if (!apiKey) throw fatalSamplerError("PUDUMAPS_API_KEY is required");

    const stationsUrl = new URL(`${API_BASE}/estaciones`);
    stationsUrl.searchParams.set("region", "O'Higgins");
    stationsUrl.searchParams.set("limite", "1000");
    const observationsUrl = new URL(`${API_BASE}/observaciones`);
    observationsUrl.searchParams.set("region", String(OHIGGINS_REGION_NUMBER));
    observationsUrl.searchParams.set("limite", "1000");

    const stationResponse = await fetchPudumapsJson(stationsUrl, apiKey);
    const stations = normalizePudumapsStations(
      stationResponse, new Set([PUDUMAPS_PICHILEMU_STATION_CODE])
    );
    if (!stations.length)
      throw new Error(`Pudumaps station catalog does not contain target station ${PUDUMAPS_PICHILEMU_STATION_CODE}`);

    const observationResponse = await fetchPudumapsJson(observationsUrl, apiKey);
    const observations = normalizePudumapsObservations(observationResponse, stations);
    const now = Date.now();
    const history = mergePudumapsHistory(previous, stations, observations, now);
    const previousAttempt = previous?.lastAttempt;
    history.lastAttempt = summarizePudumapsAttempt(observations, now, observationResponse);
    Object.assign(history.lastAttempt, staleBackoff(history.lastAttempt.status, previousAttempt, now, 60 * 60 * 1000));

    await writeHistory(history);
    logStationCoverage(stations);
    const attempt = history.lastAttempt;
    const freshness = attempt.ageMinutes === null
      ? "no usable measurement"
      : `${attempt.ageMinutes} minutes old`;
    if (attempt.status !== "fresh")
      console.warn(`[Pudumaps] Pichilemu response archived, but the latest measurement is ${freshness} (${attempt.status}); historical UTC timestamps remain available for forecast verification.`);
    console.log(`[Pudumaps] Target station ${PUDUMAPS_PICHILEMU_STATION_CODE}: ${observations.length} usable snapshots (${freshness}); ${history.observations.length} retained over 90 days.`);
  } catch (error) {
    const history = previous ?? { schemaVersion: 1, updatedAt: null, stations: [], observations: [] };
    if (history.schemaVersion === 1 && Array.isArray(history.stations) && Array.isArray(history.observations)) {
      history.lastAttempt = samplerFailureMetadata(error, Date.now(), history.lastAttempt);
      try {
        await writeHistory(history);
      } catch (persistError) {
        console.error(`[Pudumaps] Could not persist failed attempt metadata: ${persistError.message}`);
      }
    }
    throw error;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  runSamplerWithRetries(run).catch(error => {
    console.error(`[Pudumaps] ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
