#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseSpots, selectBenchmarkSpots } from "./forecast-benchmark.mjs";
import {
  runSamplerWithRetries,
  samplerFailureMetadata
} from "./sampler-retry.mjs";

export const RUC_MODEL_ID = "dwd_icon_d2_ruc_native";
export const RUC_METADATA_URL =
  "https://api.open-meteo.com/data/dwd_icon_d2_ruc_native/static/meta.json";
export const RUC_FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
export const RUC_AVAILABILITY_BUFFER_MS = 10 * 60 * 1000;
export const RUC_ARCHIVE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const RUC_REQUEST_INTERVAL_MS = 60 * 1000;
export const RUC_FORECAST_HOURS = 27;
export const RUC_MAX_GRID_DISTANCE_KM = 25;

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SPOTS_FILE = resolve(ROOT, "docs/index.html");
const SPOT_UPDATES_FILE = resolve(ROOT, "docs/spot-updates.json");
const STATE_FILE = resolve(process.env.RUC_STATE_FILE ||
  resolve(ROOT, ".benchmark/ruc-forecast-archive.json"));
const EXCLUDED_FAVORITES = new Set([
  "favorites_hanstholm",
  "favorites_ohiggins",
  "favorites_cadiz"
]);
const REQUEST_TIMEOUT_MS = 45000;

const sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms));
let lastRemoteRequestAt = 0;

function finiteNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function unixMilliseconds(value, field) {
  const seconds = finiteNumber(value);
  if (seconds === null || seconds <= 0)
    throw new Error("RUC metadata has invalid " + field);
  return seconds * 1000;
}

function isoFromUnix(value, field) {
  return new Date(unixMilliseconds(value, field)).toISOString();
}

function distanceKm(lat1, lon1, lat2, lon2) {
  const radians = value => value * Math.PI / 180;
  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function retryAfterMilliseconds(value) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null;
}

export function normalizeRucMetadata(raw) {
  if (!raw || typeof raw !== "object")
    throw new Error("RUC metadata response is not an object");
  const metadata = {
    issuedAt: isoFromUnix(raw.last_run_initialisation_time, "initialisation time"),
    availableAt: isoFromUnix(raw.last_run_availability_time, "availability time"),
    modifiedAt: isoFromUnix(raw.last_run_modification_time, "modification time"),
    dataEndAt: new Date(unixMilliseconds(raw.last_run_initialisation_time, "initialisation time") + RUC_FORECAST_HOURS * 3600000).toISOString(),
    temporalResolutionSeconds: finiteNumber(raw.temporal_resolution_seconds),
    updateIntervalSeconds: finiteNumber(raw.update_interval_seconds)
  };
  if (!metadata.temporalResolutionSeconds || metadata.temporalResolutionSeconds <= 0 ||
      !metadata.updateIntervalSeconds || metadata.updateIntervalSeconds <= 0)
    throw new Error("RUC metadata has invalid temporal or update resolution");
  if (Date.parse(metadata.availableAt) < Date.parse(metadata.issuedAt))
    throw new Error("RUC metadata availability precedes model initialisation");
  return metadata;
}

export function rucMetadataReady(metadata, nowMs = Date.now()) {
  const availableAt = Date.parse(metadata?.availableAt);
  return Number.isFinite(availableAt) &&
    availableAt + RUC_AVAILABILITY_BUFFER_MS <= nowMs;
}

export function selectRucSpots(spots) {
  return spots
    .filter(spot => !EXCLUDED_FAVORITES.has(spot.favoriteGroup))
    .filter(spot =>
      Number.isFinite(spot.lat) && Number.isFinite(spot.lon) &&
      spot.lat >= 47 && spot.lat <= 55.2 &&
      spot.lon >= 5.5 && spot.lon <= 15.5
    )
    .sort((a, b) =>
      a.region.localeCompare(b.region) || a.lat - b.lat || a.lon - b.lon
    );
}

export function normalizeRucForecastResponse(response, spots, metadata) {
  const locations = Array.isArray(response) ? response : [response];
  if (locations.length !== spots.length)
    throw new Error(
      "RUC expected " + spots.length + " locations, received " + locations.length
    );

  const issuedAtMs = Date.parse(metadata.issuedAt);
  const dataEndMs = Date.parse(metadata.dataEndAt);
  const firstTimes = locations[0]?.hourly?.time;
  if (!Array.isArray(firstTimes) || !firstTimes.length)
    throw new Error("RUC response has no hourly time axis");

  const times = [];
  let previousTime = null;
  for (const rawTime of firstTimes) {
    const timeMs = Date.parse(String(rawTime));
    if (!Number.isFinite(timeMs) || timeMs <= issuedAtMs || timeMs >= dataEndMs)
      continue;
    if (previousTime !== null && timeMs <= previousTime)
      throw new Error("RUC hourly times are not strictly increasing");
    previousTime = timeMs;
    times.push(new Date(timeMs).toISOString());
  }
  if (!times.length)
    throw new Error("RUC response has no forecast hours inside the model run");

  const timeIndexes = times.map(time => firstTimes.findIndex(raw => {
    const timeMs = Date.parse(String(raw));
    return Number.isFinite(timeMs) && new Date(timeMs).toISOString() === time;
  }));

  const normalizedLocations = [];
  for (let index = 0; index < locations.length; index++) {
    const location = locations[index];
    const hourly = location?.hourly;
    if (!Array.isArray(hourly?.time) ||
        !Array.isArray(hourly?.wind_speed_10m) ||
        hourly.time.length !== hourly.wind_speed_10m.length)
      throw new Error("RUC location has malformed hourly time or wind speed data at index " + index);
    if (hourly.time.length !== firstTimes.length ||
        hourly.time.some((time, timeIndex) =>
          new Date(Date.parse(String(time))).getTime() !==
          new Date(Date.parse(String(firstTimes[timeIndex]))).getTime()
        ))
      throw new Error("RUC locations do not share the same forecast time axis");

    const spot = spots[index];
    const gridLatitude = finiteNumber(location.latitude);
    const gridLongitude = finiteNumber(location.longitude);
    if (gridLatitude === null || gridLongitude === null)
      throw new Error("RUC response has no snapped grid coordinates for " + spot.key);
    const gridDistanceKm = distanceKm(spot.lat, spot.lon, gridLatitude, gridLongitude);
    if (gridDistanceKm > RUC_MAX_GRID_DISTANCE_KM) continue;

    const windSpeedKnots = timeIndexes.map(timeIndex => {
      const value = finiteNumber(hourly.wind_speed_10m[timeIndex]);
      return value !== null && value >= 0 ? value : null;
    });
    const windDirectionDeg = timeIndexes.map(timeIndex => {
      const value = finiteNumber(hourly.wind_direction_10m?.[timeIndex]);
      return value !== null && value >= 0 && value <= 360
        ? (value === 360 ? 0 : value)
        : null;
    });
    if (!windSpeedKnots.some(value => value !== null))
      throw new Error("RUC response has no usable wind values for in-domain spot " + spot.key);
    normalizedLocations.push({
      key: spot.key,
      region: spot.region,
      favoriteGroup: spot.favoriteGroup || null,
      latitude: spot.lat,
      longitude: spot.lon,
      gridLatitude,
      gridLongitude,
      gridDistanceKm,
      windSpeedKnots,
      windDirectionDeg
    });
  }

  if (!normalizedLocations.length)
    throw new Error("RUC response contains no usable wind forecasts for selected spots");

  return {
    status: normalizedLocations.length === spots.length ? "complete" : "partial",
    cellSelection: "nearest",
    requestedLocations: spots.length,
    storedLocations: normalizedLocations.length,
    times,
    locations: normalizedLocations
  };
}

export function mergeRucArchive(previous, run, nowMs = Date.now()) {
  const archive = previous && previous.schemaVersion === 1 && Array.isArray(previous.runs)
    ? { ...previous, runs: [...previous.runs] }
    : { schemaVersion: 1, updatedAt: null, lastAttempt: null, runs: [] };
  const existingIndex = archive.runs.findIndex(item => item.issuedAt === run.issuedAt);
  if (existingIndex < 0) archive.runs.push(run);
  else archive.runs[existingIndex] = { ...archive.runs[existingIndex], ...run };

  const cutoff = nowMs - RUC_ARCHIVE_MAX_AGE_MS;
  archive.runs = archive.runs
    .filter(item => {
      const issuedAt = Date.parse(item.issuedAt);
      return Number.isFinite(issuedAt) && issuedAt >= cutoff && issuedAt <= nowMs;
    })
    .sort((a, b) => a.issuedAt.localeCompare(b.issuedAt))
    .slice(-180);
  archive.updatedAt = new Date(nowMs).toISOString();
  return archive;
}

export function hasRucRun(archive, issuedAt) {
  return Array.isArray(archive?.runs) &&
    archive.runs.some(run => run.issuedAt === issuedAt);
}

function blankArchive() {
  return { schemaVersion: 1, updatedAt: null, lastAttempt: null, runs: [] };
}

async function readArchive() {
  try {
    const archive = JSON.parse(await readFile(STATE_FILE, "utf8"));
    if (archive.schemaVersion !== 1 || !Array.isArray(archive.runs))
      throw new Error("Invalid RUC forecast archive schema");
    return archive;
  } catch (error) {
    if (error.code === "ENOENT") return blankArchive();
    throw error;
  }
}

async function writeArchive(archive) {
  await mkdir(dirname(STATE_FILE), { recursive: true });
  await writeFile(STATE_FILE, JSON.stringify(archive, null, 2) + "\n");
}

async function waitForRequestSlot() {
  const wait = RUC_REQUEST_INTERVAL_MS - (Date.now() - lastRemoteRequestAt);
  if (lastRemoteRequestAt && wait > 0) await sleep(wait);
  lastRemoteRequestAt = Date.now();
}

async function fetchOpenMeteoJson(url) {
  await waitForRequestSlot();
  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    const detail = error.cause?.code || error.cause?.message || error.message;
    throw new Error("Open-Meteo request failed: " + detail, { cause: error });
  }
  if (!response.ok) {
    const error = new Error(
      "HTTP " + response.status + " for " + new URL(url).hostname
    );
    error.status = response.status;
    error.retryAfterMs = retryAfterMilliseconds(response.headers.get("Retry-After"));
    throw error;
  }
  return response.json();
}

async function fetchWithRetries(url) {
  return runSamplerWithRetries(() => fetchOpenMeteoJson(url));
}

function metadataUrl() {
  const url = new URL(RUC_METADATA_URL);
  url.searchParams.set("cache_buster", String(Date.now()));
  return url;
}

function forecastUrl(spots) {
  const url = new URL(RUC_FORECAST_URL);
  url.searchParams.set("latitude", spots.map(spot => spot.lat).join(","));
  url.searchParams.set("longitude", spots.map(spot => spot.lon).join(","));
  url.searchParams.set("hourly", "wind_speed_10m,wind_direction_10m");
  url.searchParams.set("models", RUC_MODEL_ID);
  url.searchParams.set("wind_speed_unit", "kn");
  url.searchParams.set("timezone", "UTC");
  url.searchParams.set("forecast_hours", String(RUC_FORECAST_HOURS));
  url.searchParams.set("cell_selection", "nearest");
  return url;
}

async function run() {
  const archive = await readArchive();
  const nextAttemptAt = Date.parse(archive.lastAttempt?.nextAttemptAt);
  if (Number.isFinite(nextAttemptAt) && nextAttemptAt > Date.now()) {
    console.log("[RUC] Cooldown active until " + new Date(nextAttemptAt).toISOString());
    return;
  }

  try {
    const html = await readFile(SPOTS_FILE, "utf8");
    const updates = JSON.parse(await readFile(SPOT_UPDATES_FILE, "utf8"));
    const allSpots = selectBenchmarkSpots(parseSpots(html), updates.changes);
    const spots = selectRucSpots(allSpots);
    if (!spots.length) throw new Error("RUC sampler has no supported German spot locations");

    const metadata = normalizeRucMetadata(await fetchWithRetries(metadataUrl()));
    const now = Date.now();
    if (!rucMetadataReady(metadata, now)) {
      console.log(
        "[RUC] Latest run " + metadata.issuedAt + " is not available on all API servers yet; " +
        "availability " + metadata.availableAt + ", ten minute buffer required."
      );
      return;
    }
    if (hasRucRun(archive, metadata.issuedAt)) {
      console.log("[RUC] Model run " + metadata.issuedAt + " is already archived.");
      return;
    }

    console.log(
      "[RUC] Fetching model run " + metadata.issuedAt + " for " + spots.length +
      " German benchmark locations."
    );
    const response = await fetchWithRetries(forecastUrl(spots));
    const result = normalizeRucForecastResponse(response, spots, metadata);
    const checkedAt = new Date().toISOString();
    const run = {
      issuedAt: metadata.issuedAt,
      availableAt: metadata.availableAt,
      modifiedAt: metadata.modifiedAt,
      dataEndAt: metadata.dataEndAt,
      temporalResolutionSeconds: metadata.temporalResolutionSeconds,
      updateIntervalSeconds: metadata.updateIntervalSeconds,
      fetchedAt: checkedAt,
      status: result.status,
      cellSelection: result.cellSelection,
      requestedLocations: result.requestedLocations,
      storedLocations: result.storedLocations,
      times: result.times,
      locations: result.locations
    };
    const updated = mergeRucArchive(archive, run, Date.now());
    updated.lastAttempt = {
      status: result.status,
      checkedAt,
      issuedAt: metadata.issuedAt,
      availableAt: metadata.availableAt,
      updateIntervalSeconds: metadata.updateIntervalSeconds,
      temporalResolutionSeconds: metadata.temporalResolutionSeconds,
      requestedLocations: result.requestedLocations,
      storedLocations: result.storedLocations,
      archivedRuns: updated.runs.length
    };
    await writeArchive(updated);
    console.log(
      "[RUC] Archived " + result.status + " model run " + metadata.issuedAt +
      ": " + result.storedLocations + "/" + result.requestedLocations +
      " locations, " + result.times.length + " forecast hours."
    );
  } catch (error) {
    archive.lastAttempt = samplerFailureMetadata(error);
    try {
      await writeArchive(archive);
      console.error(
        "[RUC] Failure persisted. Next attempt is not before " +
        archive.lastAttempt.nextAttemptAt
      );
    } catch (persistError) {
      console.error("[RUC] Could not persist failed attempt: " + persistError.message);
    }
    throw error;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  run().catch(error => {
    console.error("[RUC] " + (error.stack || error.message));
    process.exitCode = 1;
  });
}
