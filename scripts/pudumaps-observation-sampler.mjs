#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  mergePudumapsHistory,
  normalizePudumapsObservations,
  normalizePudumapsStations,
  pudumapsOhigginsSpots,
  summarizePudumapsAttempt
} from "./pudumaps-observations.mjs";
import { fatalSamplerError, runSamplerWithRetries } from "./sampler-retry.mjs";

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
    response = await fetch(url, {
      headers: { "X-API-Key": apiKey },
      signal: AbortSignal.timeout(20000)
    });
  } catch (error) {
    throw new Error(`Pudumaps request failed: ${error.cause?.code || error.message}`, { cause: error });
  }
  if (!response.ok) {
    const error = new Error(`Pudumaps returned HTTP ${response.status}`);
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

async function run() {
  const apiKey = process.env.PUDUMAPS_API_KEY;
  if (!apiKey) throw fatalSamplerError("PUDUMAPS_API_KEY is required");

  const stationsUrl = new URL(`${API_BASE}/estaciones`);
  stationsUrl.searchParams.set("region", "O'Higgins");
  stationsUrl.searchParams.set("limite", "1000");
  const observationsUrl = new URL(`${API_BASE}/observaciones`);
  observationsUrl.searchParams.set("region", String(OHIGGINS_REGION_NUMBER));
  observationsUrl.searchParams.set("limite", "1000");

  const stationResponse = await fetchPudumapsJson(stationsUrl, apiKey);
  const stations = normalizePudumapsStations(stationResponse);
  if (!stations.length) throw new Error("Pudumaps returned no O'Higgins stations");
  const observationResponse = await fetchPudumapsJson(observationsUrl, apiKey);
  const observations = normalizePudumapsObservations(observationResponse, stations);
  const now = Date.now();
  const history = mergePudumapsHistory(await readPreviousHistory(), stations, observations, now);
  history.lastAttempt = summarizePudumapsAttempt(observations, now, observationResponse);

  await mkdir(dirname(STATE_FILE), { recursive: true });
  await writeFile(STATE_FILE, `${JSON.stringify(history, null, 2)}\n`);
  logStationCoverage(stations);
  const attempt = history.lastAttempt;
  const freshness = attempt.ageMinutes === null
    ? "no usable measurement"
    : `${attempt.ageMinutes} minutes old`;
  if (attempt.status !== "fresh")
    console.warn(`[Pudumaps] API responded, but measurement is ${freshness} (${attempt.status}); saved diagnostic and any unique snapshots without retrying.`);
  console.log(`[Pudumaps] ${observations.length} usable wind snapshots (${freshness}); ${history.observations.length} retained over 90 days.`);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  runSamplerWithRetries(run).catch(error => {
    console.error(`[Pudumaps] ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
