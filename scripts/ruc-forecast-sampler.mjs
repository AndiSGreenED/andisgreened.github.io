#!/usr/bin/env node
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { parseSpots, selectBenchmarkSpots } from "./forecast-benchmark.mjs";
import { CELL_RULE, cellPlan, loadSpotCells } from "./spot-cells.mjs";
import {
  runSamplerWithRetries,
  samplerFailureMetadata,
  throttledFetch
} from "./sampler-retry.mjs";

export const RUC_MODEL_ID = "dwd_icon_d2_ruc_native";
export const RUC_METADATA_URL =
  "https://api.open-meteo.com/data/dwd_icon_d2_ruc_native/static/meta.json";
export const RUC_FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
export const RUC_AVAILABILITY_BUFFER_MS = 10 * 60 * 1000;
export const RUC_REQUEST_INTERVAL_MS = 60 * 1000;
export const RUC_FORECAST_HOURS = 27;
export const RUC_MAX_GRID_DISTANCE_KM = 25;

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SPOTS_FILE = resolve(ROOT, "docs/index.html");
const SPOT_UPDATES_FILE = resolve(ROOT, "docs/spot-updates.json");
const BENCHMARK_DIR = resolve(ROOT, ".benchmark");
const LEGACY_STATE_FILE = resolve(BENCHMARK_DIR, "ruc-forecast-archive.json");
const CONTROL_FILE = resolve(BENCHMARK_DIR, "ruc-sampler-state.json");
const UPDATED_FILES_LIST = resolve(BENCHMARK_DIR, "ruc-updated-files.txt");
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

// Anforderung A10: Favoriten zuerst und in einer eigenen Abfrage, damit sie auch dann archiviert werden,
// wenn die übrigen Spots wegen eines Limits oder Fehlers ausfallen.
// A2: innerhalb jeder Gruppe nach Zellwahl (sea/land) trennen; ohne Zuordnung bleibt "nearest".
export function splitBySelection(group, cells) {
  const out = new Map();
  for (const spot of group) {
    const selection = cells ? (cellPlan(cells.spots[spot.key], RUC_MODEL_ID)?.selection ?? "nearest") : "nearest";
    if (!out.has(selection)) out.set(selection, []);
    out.get(selection).push(spot);
  }
  return [...out.entries()];
}

export function splitFavoritesFirst(spots) {
  const favorites = spots.filter(spot => spot.favoriteGroup);
  const rest = spots.filter(spot => !spot.favoriteGroup);
  return [favorites, rest].filter(group => group.length);
}

// Anforderung A10: übrige Spots höchstens alle 3 h (gemessen am letzten Lauf, der sie enthielt).
export const RUC_REST_INTERVAL_MS = 3 * 60 * 60 * 1000;
export function includeRemainingSpots(control, issuedAt) {
  const last = Date.parse(control?.lastFullRunIssuedAt);
  const now = Date.parse(issuedAt);
  return !Number.isFinite(last) || !Number.isFinite(now) || now - last >= RUC_REST_INTERVAL_MS;
}

export function combineRucResults(results, requestedLocations) {
  const usable = results.filter(Boolean);
  if (!usable.length) throw new Error("RUC: no usable result in any spot group");
  const base = usable[0];
  const same = usable.filter(r => JSON.stringify(r.times) === JSON.stringify(base.times));
  const locations = same.flatMap(r => r.locations);
  return {
    status: locations.length === requestedLocations ? "complete" : "partial",
    cellSelection: base.cellSelection,
    requestedLocations,
    storedLocations: locations.length,
    times: base.times,
    locations
  };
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

export function rucArchiveFilename(issuedAt) {
  const timestamp = Date.parse(issuedAt);
  if (!Number.isFinite(timestamp)) throw new Error("Invalid RUC model initialization time");
  return "ruc-forecast-" + new Date(timestamp).toISOString().slice(0, 10) + ".json";
}

export function mergeRucArchive(previous, run, nowMs = Date.now()) {
  const archive = previous && previous.schemaVersion === 1 && Array.isArray(previous.runs)
    ? { ...previous, runs: [...previous.runs] }
    : { schemaVersion: 1, updatedAt: null, runs: [] };
  const existingIndex = archive.runs.findIndex(item => item.issuedAt === run.issuedAt);
  if (existingIndex < 0) archive.runs.push(run);
  else archive.runs[existingIndex] = { ...archive.runs[existingIndex], ...run };
  archive.runs.sort((a, b) => a.issuedAt.localeCompare(b.issuedAt));
  archive.updatedAt = new Date(nowMs).toISOString();
  return archive;
}

export function hasRucRun(archive, issuedAt) {
  return Array.isArray(archive?.runs) &&
    archive.runs.some(run => run.issuedAt === issuedAt);
}

function blankArchive() {
  return { schemaVersion: 1, updatedAt: null, runs: [] };
}

function blankControl() {
  return { schemaVersion: 1, updatedAt: null, lastAttempt: null, archivedRuns: 0 };
}

async function readJsonFile(path, fallback) {
  try { return JSON.parse(await readFile(path, "utf8")); }
  catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}

async function readControl() {
  const control = await readJsonFile(CONTROL_FILE, blankControl());
  if (control.schemaVersion !== 1) throw new Error("Invalid RUC sampler control schema");
  return { ...blankControl(), ...control };
}

async function readArchive(filename) {
  const path = resolve(BENCHMARK_DIR, filename);
  let archive;
  try {
    archive = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    try {
      const restored = execFileSync("git", ["show", "FETCH_HEAD:state/" + filename], { encoding: "utf8" });
      archive = JSON.parse(restored);
      await mkdir(BENCHMARK_DIR, { recursive: true });
      await writeFile(path, restored);
    } catch (restoreError) {
      if (restoreError.status === 128 || restoreError.code === "ENOENT") archive = blankArchive();
      else throw restoreError;
    }
  }
  if (archive.schemaVersion !== 1 || !Array.isArray(archive.runs))
    throw new Error("Invalid RUC forecast archive schema in " + filename);
  return archive;
}

async function writeArchive(filename, archive) {
  await mkdir(BENCHMARK_DIR, { recursive: true });
  await writeFile(resolve(BENCHMARK_DIR, filename), JSON.stringify(archive, null, 2) + "\n");
}

async function writeControl(control) {
  await mkdir(BENCHMARK_DIR, { recursive: true });
  await writeFile(CONTROL_FILE, JSON.stringify(control, null, 2) + "\n");
}

async function migrateLegacyArchive(changedFiles, control) {
  if (control.legacyArchiveMigrated) return;
  const legacy = await readJsonFile(LEGACY_STATE_FILE, null);
  if (!legacy) {
    control.legacyArchiveMigrated = true;
    return;
  }
  if (legacy.schemaVersion !== 1 || !Array.isArray(legacy.runs))
    throw new Error("Invalid legacy RUC archive schema");
  let migrated = 0;
  for (const run of legacy.runs) {
    const filename = rucArchiveFilename(run.issuedAt);
    const archive = await readArchive(filename);
    if (hasRucRun(archive, run.issuedAt)) continue;
    const updated = mergeRucArchive(archive, run);
    await writeArchive(filename, updated);
    changedFiles.add(filename);
    migrated++;
  }
  control.archivedRuns = Math.max(control.archivedRuns || 0, legacy.runs.length);
  const latest = [...legacy.runs].sort((a, b) => a.issuedAt.localeCompare(b.issuedAt)).at(-1);
  if (latest) {
    control.latestModelRunInitializedAt ||= latest.issuedAt;
    control.latestModelRunAvailableAt ||= latest.availableAt || null;
    control.updateIntervalSeconds ??= latest.updateIntervalSeconds ?? null;
    control.temporalResolutionSeconds ??= latest.temporalResolutionSeconds ?? null;
    control.latestRunStatus ||= latest.status || null;
    control.requestedLocations ??= latest.requestedLocations ?? 0;
    control.storedLocations ??= latest.storedLocations ?? 0;
    control.updatedAt ||= legacy.updatedAt || latest.fetchedAt || null;
  }
  if (!control.lastAttempt && legacy.lastAttempt) control.lastAttempt = legacy.lastAttempt;
  control.legacyArchiveMigrated = true;
  if (migrated)
    console.log("[RUC] Migrated " + migrated + " legacy runs into permanent daily archives.");
}

async function writeUpdatedFileList(changedFiles) {
  await mkdir(BENCHMARK_DIR, { recursive: true });
  await writeFile(UPDATED_FILES_LIST, [...changedFiles].sort().join("\n") + (changedFiles.size ? "\n" : ""));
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
    response = await throttledFetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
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

function forecastUrl(spots, selection = "nearest") {
  const url = new URL(RUC_FORECAST_URL);
  url.searchParams.set("latitude", spots.map(spot => spot.lat).join(","));
  url.searchParams.set("longitude", spots.map(spot => spot.lon).join(","));
  url.searchParams.set("hourly", "wind_speed_10m,wind_direction_10m");
  url.searchParams.set("models", RUC_MODEL_ID);
  url.searchParams.set("wind_speed_unit", "kn");
  url.searchParams.set("timezone", "UTC");
  url.searchParams.set("forecast_hours", String(RUC_FORECAST_HOURS));
  url.searchParams.set("cell_selection", selection);
  return url;
}

async function run() {
  const control = await readControl();
  const nextAttemptAt = Date.parse(control.lastAttempt?.nextAttemptAt);
  if (Number.isFinite(nextAttemptAt) && nextAttemptAt > Date.now()) {
    console.log("[RUC] Cooldown active until " + new Date(nextAttemptAt).toISOString());
    return;
  }

  const changedFiles = new Set();
  try {
    await migrateLegacyArchive(changedFiles, control);
    await writeControl(control);
    const html = await readFile(SPOTS_FILE, "utf8");
    const updates = JSON.parse(await readFile(SPOT_UPDATES_FILE, "utf8"));
    const cells = await loadSpotCells();
    if (!cells) console.warn("[RUC] docs/data/spot-cells.json missing; using nearest grid cells");
    const allSpots = selectBenchmarkSpots(parseSpots(html), updates.changes, cells);
    const spots = selectRucSpots(allSpots);
    if (!spots.length) throw new Error("RUC sampler has no supported German spot locations");

    const metadata = normalizeRucMetadata(await fetchWithRetries(metadataUrl()));
    const now = Date.now();
    if (!rucMetadataReady(metadata, now)) {
      console.log(
        "[RUC] Latest run " + metadata.issuedAt + " is not available on all API servers yet; " +
        "availability " + metadata.availableAt + ", ten minute buffer required."
      );
      await writeUpdatedFileList(changedFiles);
      return;
    }

    const filename = rucArchiveFilename(metadata.issuedAt);
    const archive = await readArchive(filename);
    if (hasRucRun(archive, metadata.issuedAt)) {
      console.log("[RUC] Model run " + metadata.issuedAt + " is already archived.");
      await writeUpdatedFileList(changedFiles);
      return;
    }

    console.log(
      "[RUC] Fetching model run " + metadata.issuedAt + " for " + spots.length +
      " German benchmark locations."
    );
    const groupResults = [];
    const groups = splitFavoritesFirst(spots);
    const withRest = groups.length > 1 && includeRemainingSpots(control, metadata.issuedAt);
    const selectedGroups = withRest || groups.length === 1 ? groups : groups.slice(0, 1);
    const selectedCount = selectedGroups.reduce((sum, group) => sum + group.length, 0);
    console.log("[RUC] " + (withRest ? "Favorites and remaining spots" : "Favorites only") + ": " + selectedCount + " of " + spots.length + " locations.");
    for (const [index, group] of selectedGroups.entries()) {
      try {
        const parts = [];
        for (const [selection, part] of splitBySelection(group, cells)) {
          const response = await fetchWithRetries(forecastUrl(part, selection));
          const normalized = normalizeRucForecastResponse(response, part, metadata);
          for (const location of normalized.locations) {
            location.cellSelection = selection;
            if (cells) location.cellQuality = cellPlan(cells.spots[location.key], RUC_MODEL_ID)?.quality ?? null;
          }
          parts.push(normalized);
        }
        groupResults.push(combineRucResults(parts, group.length));
      } catch (error) {
        // Scheitern die Favoriten, gilt der Lauf als fehlgeschlagen; scheitert nur der Rest, bleiben die Favoriten.
        if (index === 0) throw error;
        console.warn("[RUC] Remaining spots failed after favorites were fetched: " + error.message);
      }
    }
    const result = combineRucResults(groupResults, selectedCount);
    result.scope = withRest || groups.length === 1 ? "all" : "favorites";
    if (cells) result.cellSelection = CELL_RULE;
    if (result.scope === "all" && groupResults.length === selectedGroups.length)
      control.lastFullRunIssuedAt = metadata.issuedAt;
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
      scope: result.scope,
      cellSelection: result.cellSelection,
      ...(cells ? { cellRule: CELL_RULE } : {}),
      requestedLocations: result.requestedLocations,
      storedLocations: result.storedLocations,
      times: result.times,
      locations: result.locations
    };
    const updated = mergeRucArchive(archive, run, Date.now());
    await writeArchive(filename, updated);
    changedFiles.add(filename);
    control.updatedAt = checkedAt;
    control.lastAttempt = {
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
    control.latestModelRunInitializedAt = metadata.issuedAt;
    control.latestModelRunAvailableAt = metadata.availableAt;
    control.updateIntervalSeconds = metadata.updateIntervalSeconds;
    control.temporalResolutionSeconds = metadata.temporalResolutionSeconds;
    control.latestRunStatus = result.status;
    control.requestedLocations = result.requestedLocations;
    control.storedLocations = result.storedLocations;
    control.archivedRuns = Math.max(0, control.archivedRuns || 0) + 1;
    await writeUpdatedFileList(changedFiles);
    await writeControl(control);
    console.log(
      "[RUC] Permanently archived " + result.status + " model run " + metadata.issuedAt +
      ": " + result.storedLocations + "/" + result.requestedLocations +
      " locations, " + result.times.length + " forecast hours. Lifetime archive: " +
      control.archivedRuns + " runs."
    );
  } catch (error) {
    control.lastAttempt = samplerFailureMetadata(error, Date.now(), control.lastAttempt);
    control.updatedAt = new Date().toISOString();
    try {
      await writeUpdatedFileList(changedFiles);
      await writeControl(control);
      console.error(
        "[RUC] Failure persisted. Next attempt is not before " +
        control.lastAttempt.nextAttemptAt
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
