#!/usr/bin/env node
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
import { mapPudumapsHistoryToSpots } from "./pudumaps-observations.mjs";
import { aemetStationFingerprint, mapAemetHistoryToSpots } from "./aemet-observations.mjs";
import { observationArchiveFreshness, reportObservationFreshness } from "./observation-health.mjs";
import { samplerFailureMetadata, throttledFetch } from "./sampler-retry.mjs";
import { CELL_RULE, cellPlan, effectiveRegion, loadSpotCells, worstQuality } from "./spot-cells.mjs";
import { loadWindStations, nearestStation, STATION_RULE } from "./wind-stations.mjs";
import { addLeadMetric, HOURLY_MAX_LEAD_HOURS, hourlyIssues, issueKind, leadReport, readLeadMetrics, reissue, SERIES_MAX_LEAD_HOURS, SHORT_ISSUE_MAX_LEAD_HOURS, slotOf } from "./lead-benchmark.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SPOTS_FILE = resolve(ROOT, "docs/index.html");
const SPOT_UPDATES_FILE = resolve(ROOT, "docs/spot-updates.json");
const STATE_FILE = resolve(process.env.BENCHMARK_STATE_FILE || resolve(ROOT, ".benchmark/forecast-benchmark-pending.json"));
const METRICS_FILE = resolve(ROOT, "docs/data/forecast-benchmark.json");
const LEAD_FILE = resolve(ROOT, "docs/data/lead-benchmark.json");
const DIAGNOSTICS_FILE = resolve(process.env.BENCHMARK_DIAGNOSTICS_FILE ||
  resolve(ROOT, ".benchmark/forecast-benchmark-debug.json"));
const PUDUMAPS_HISTORY_FILE = resolve(process.env.PUDUMAPS_HISTORY_FILE ||
  resolve(ROOT, ".benchmark/pudumaps-observations.json"));
const AEMET_HISTORY_FILE = resolve(process.env.AEMET_HISTORY_FILE ||
  resolve(ROOT, ".benchmark/aemet-observations.json"));
const RUC_ARCHIVE_DIR = resolve(ROOT, ".benchmark");
export const RUC_MODEL_ID = "dwd_icon_d2_ruc_native";
const MAX_RUC_LEAD_HOURS = 27;
const MAX_RUC_BACKFILL_DATES_PER_RUN = 4;
const BRIGHTSKY_URL = "https://api.brightsky.dev/weather";
const OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast";
const DMI_URL = "https://opendataapi.dmi.dk/v2/metObs/collections/observation/items";
const DMI_STATION = "06021";
const BASE_MODEL_IDS = [
  "icon_seamless",
  "gfs_seamless",
  "ecmwf_ifs025",
  "icon_d2",
  "dmi_harmonie_arome_europe"
];
const MODEL_IDS = BASE_MODEL_IDS;

const FAVORITE_GROUPS = {
  favorites_baltic: {
    names: ["Altenteil", "Heiligenhafen", "Dazendorf", "Kägsdorf", "Kühlungsborn",
      "Kellenhusen Südstrand", "Kellenhusen Nordstrand", "Dahmeshöved"],
    minSpots: 3
  },
  favorites_hanstholm: {
    names: ["Hanstholm Middles", "Hanstholm Fischfabrik"],
    minSpots: 2,
    models: BASE_MODEL_IDS
  },
  favorites_ohiggins: {
    names: ["Punta Topocalma", "Matanzas", "Pichilemu"],
    minSpots: 1,
    models: ["icon_seamless", "gfs_seamless", "ecmwf_ifs025"]
  },
  favorites_cadiz: {
    names: ["Conil de la Frontera", "Bolonia"],
    minSpots: 2,
    models: ["icon_seamless", "gfs_seamless", "ecmwf_ifs025"]
  }
};

export function modelsForRegion(region) {
  return FAVORITE_GROUPS[region]?.models ?? MODEL_IDS;
}

const MAX_STATION_DISTANCE_KM = 25;
const STATION_TIERS = { near: 10, extended: MAX_STATION_DISTANCE_KM };
const MAX_SPOTS = 60;
const MAX_PENDING_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_VERIFIED_PAIR_AGE_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_LEAD_HOURS = 7 * 24;
const MIN_REGION_SPOTS = 3;
const MIN_OBSERVATION_COVERAGE = 0.8;
const REQUEST_INTERVAL_MS = 3000; // Anforderung A9: höchstens ein Abruf je 3 s
const FORECAST_REQUEST_TIMEOUT_MS = 45000;
const FORECAST_RETRY_DELAYS_MS = [60 * 1000, 60 * 1000];
const TRANSIENT_NETWORK_ERROR_CODES = new Set([
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_SOCKET",
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EAI_AGAIN"
]);

let lastRequestAt = 0;

const sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms));

export function parseSpots(html) {
  const marker = "const SPOTS_RAW = ";
  const declarationStart = html.indexOf(marker);
  if (declarationStart < 0) throw new Error("SPOTS_RAW not found in docs/index.html");
  const arrayStart = declarationStart + marker.length;
  const arrayEnd = html.indexOf("\n];", arrayStart);
  if (arrayEnd < 0) throw new Error("SPOTS_RAW array terminator not found");

  const literal = html.slice(arrayStart, arrayEnd + 2);
  const spots = runInNewContext(`(${literal})`, Object.create(null), {
    timeout: 500,
    contextCodeGeneration: { strings: false, wasm: false }
  });
  if (!Array.isArray(spots)) throw new Error("SPOTS_RAW is not an array");
  return spots;
}

function normalizeText(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/ß/g, "ss")
    .toLowerCase();
}

export function regionForSpot(spot) {
  const label = normalizeText(`${spot.name ?? ""} ${spot.area ?? ""}`);
  if (/nordsee|nordfries|ostfries|dithmarschen|eiderstedt|helgoland|sylt|buesum|busum/.test(label))
    return "north_sea";
  if (/ostsee|baltic|fehmarn|kiel|lubeck|mecklenburg|rugen|darss|schlei|eckernford|hohwacht|holstein|flensburg/.test(label))
    return "baltic";
  return "inland";
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function spotKey(spot) {
  return `${Number(spot.lat).toFixed(5)},${Number(spot.lon).toFixed(5)}`;
}

function sampleEvenly(items, count) {
  if (count >= items.length) return items;
  return Array.from({ length: count }, (_, index) =>
    items[Math.floor((index + 0.5) * items.length / count)]
  );
}

export function selectCandidateSpots(rawSpots, limit = MAX_SPOTS, cells = null) {
  const unique = new Map();
  for (const spot of rawSpots) {
    const lat = Number(spot?.lat), lon = Number(spot?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) ||
        lat < 47 || lat > 55.2 || lon < 5.5 || lon > 15.5) continue;
    const key = spotKey({ lat, lon });
    if (!unique.has(key)) unique.set(key, { key, lat, lon, region: effectiveRegion(regionForSpot(spot), cells?.spots?.[key], lat, lon) });
  }

  const groups = new Map();
  for (const spot of unique.values()) {
    if (!groups.has(spot.region)) groups.set(spot.region, []);
    groups.get(spot.region).push(spot);
  }
  for (const spots of groups.values())
    spots.sort((a, b) => a.lat - b.lat || a.lon - b.lon);

  const total = [...groups.values()].reduce((sum, group) => sum + group.length, 0);
  const target = Math.min(Math.max(0, Math.floor(limit)), total);
  if (!target) return [];

  const quotas = [...groups.entries()].map(([region, spots]) => {
    const ideal = target * spots.length / total;
    return { region, spots, quota: Math.floor(ideal), remainder: ideal % 1 };
  });
  let remaining = target - quotas.reduce((sum, item) => sum + item.quota, 0);
  quotas.sort((a, b) => b.remainder - a.remainder || a.region.localeCompare(b.region));
  for (let index = 0; remaining > 0; index = (index + 1) % quotas.length) {
    if (quotas[index].quota < quotas[index].spots.length) {
      quotas[index].quota++;
      remaining--;
    }
  }

  return quotas
    .flatMap(item => sampleEvenly(item.spots, item.quota))
    .sort((a, b) => a.region.localeCompare(b.region) || a.lat - b.lat || a.lon - b.lon);
}

export function selectBenchmarkSpots(rawSpots, updates = {}, cells = null) {
  const selected = selectCandidateSpots(rawSpots, MAX_SPOTS, cells);
  const byKey = new Map(selected.map(spot => [spot.key, spot]));
  for (const [group, config] of Object.entries(FAVORITE_GROUPS)) {
    for (const name of config.names) {
      const matches = rawSpots.filter(spot => spot.name === name);
      if (matches.length !== 1)
        throw new Error(`Favorite spot "${name}" must exist exactly once`);
      const raw = matches[0];
      const update = updates[name];
      const hasUpdatedPosition = Number.isFinite(update?.lat) && Number.isFinite(update?.lon);
      const lat = Number(hasUpdatedPosition ? update.lat : raw.lat);
      const lon = Number(hasUpdatedPosition ? update.lon : raw.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon))
        throw new Error(`Favorite spot "${name}" has invalid coordinates`);
      const key = spotKey({ lat, lon });
      let spot = byKey.get(key);
      if (!spot) {
        spot = { key, lat, lon, region: effectiveRegion(regionForSpot(raw), cells?.spots?.[key], lat, lon), favoriteOnly: true };
        byKey.set(key, spot);
      }
      if (spot.favoriteGroup && spot.favoriteGroup !== group)
        throw new Error(`Favorite coordinate belongs to multiple groups: ${name}`);
      spot.favoriteGroup = group;
    }
  }
  return [...byKey.values()];
}

export function cohortFingerprint(cohort) {
  return createHash("sha256").update(cohort.map(spot => spot.key).sort().join("|")).digest("hex");
}

export function matchesPendingCohort(row, cohort, stationData) {
  if (!cohort || cohort.length !== row.expectedCount) return false;
  if (FAVORITE_GROUPS[row.region] && row.cohortFingerprint !== cohortFingerprint(cohort)) return false;
  if (row.region === "favorites_cadiz")
    return Boolean(row.stationFingerprint) &&
      row.stationFingerprint === aemetStationFingerprint(cohort, stationData);
  return true;
}

function parseUtcTime(value) {
  const text = String(value);
  const utcText = /(?:Z|[+-]\d\d:\d\d)$/.test(text) ? text : `${text}Z`;
  const time = new Date(utcText).getTime();
  return Number.isFinite(time) ? time : null;
}

function meanDirection(directions) {
  const valid = directions.filter(Number.isFinite);
  if (!valid.length) return null;
  const x = valid.reduce((sum, direction) => sum + Math.cos(direction * Math.PI / 180), 0);
  const y = valid.reduce((sum, direction) => sum + Math.sin(direction * Math.PI / 180), 0);
  if (Math.hypot(x, y) < 1e-8) return null;
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

function meanWind(values) {
  const readings = values.map(value => ({
    speed: Number.isFinite(value.speed) ? value.speed : value.meanWindKnots,
    direction: Number.isFinite(value.direction) ? value.direction : value.meanDirectionDeg
  }));
  const speeds = readings.map(value => value.speed).filter(Number.isFinite);
  if (!speeds.length) return null;
  const directions = readings
    .filter(value => Number.isFinite(value.speed) && value.speed >= 2 && Number.isFinite(value.direction))
    .map(value => value.direction);
  return {
    meanWindKnots: speeds.reduce((sum, speed) => sum + speed, 0) / speeds.length,
    meanDirectionDeg: meanDirection(directions)
  };
}

export function aggregateObservationRows(rows) {
  const byHour = new Map();
  for (const row of rows ?? []) {
    const timestamp = parseUtcTime(row?.timestamp);
    const speedKmh = finiteNumber(row?.wind_speed);
    if (timestamp === null || speedKmh === null || speedKmh < 0) continue;
    const hour = new Date(timestamp);
    hour.setUTCMinutes(0, 0, 0);
    const key = hour.toISOString();
    if (!byHour.has(key)) byHour.set(key, []);
    byHour.get(key).push({
      timestamp: new Date(timestamp).toISOString(),
      speed: speedKmh / 1.852,
      direction: finiteNumber(row?.wind_direction)
    });
  }
  return new Map([...byHour.entries()].flatMap(([hour, values]) => {
    const average = meanWind(values);
    if (!average) return [];
    const timestamps = values.map(value => Date.parse(value.timestamp));
    return [[hour, {
      ...average,
      observationStartAt: new Date(Math.min(...timestamps)).toISOString(),
      observationEndAt: new Date(Math.max(...timestamps)).toISOString()
    }]];
  }));
}

export function buildCohorts(spots, stationData) {
  const cohorts = new Map();
  const groups = [
    ...["north_sea", "baltic", "inland"].map(region => ({
      name: region, minSpots: MIN_REGION_SPOTS,
      includes: spot => spot.region === region && !spot.favoriteOnly
    })),
    ...Object.entries(FAVORITE_GROUPS).map(([name, config]) => ({
      name, minSpots: config.minSpots, includes: spot => spot.favoriteGroup === name
    }))
  ];
  for (const group of groups) {
    for (const tier of Object.keys(STATION_TIERS)) {
      const members = spots.filter(spot =>
        group.includes(spot) &&
        Number.isFinite(stationData.get(spot.key)?.distanceKm) &&
        stationData.get(spot.key).distanceKm <= STATION_TIERS[tier]
      );
      if (members.length >= group.minSpots)
        cohorts.set(`${group.name}|${tier}`, members);
    }
  }
  return cohorts;
}

export function aggregateCohort(cohort, valuesBySpot, timeKey, minSpots = MIN_REGION_SPOTS) {
  const values = cohort.flatMap(spot => {
    const value = valuesBySpot.get(spot.key)?.get(timeKey);
    return value ? [value] : [];
  });
  const coverage = cohort.length ? values.length / cohort.length : 0;
  if (values.length < minSpots || coverage < MIN_OBSERVATION_COVERAGE) return null;
  const average = meanWind(values);
  const observationTimes = values.flatMap(value =>
    [value.observationStartAt, value.observationEndAt]
      .filter(time => typeof time === "string")
      .map(Date.parse)
      .filter(Number.isFinite));
  return average ? {
    ...average,
    sampleCount: values.length,
    expectedCount: cohort.length,
    coverage,
    ...(observationTimes.length ? {
      observationStartAt: new Date(Math.min(...observationTimes)).toISOString(),
      observationEndAt: new Date(Math.max(...observationTimes)).toISOString()
    } : {})
  } : null;
}

export function pendingStatus(row, nowMs) {
  const issuedAt = Date.parse(row.issuedAt);
  const targetTime = Date.parse(row.targetTime);
  if (!Number.isFinite(issuedAt) || !Number.isFinite(targetTime) ||
      nowMs - issuedAt > MAX_PENDING_AGE_MS) return "expired";
  return targetTime >= nowMs ? "future" : "ready";
}

async function fetchJson(url) {
  const wait = REQUEST_INTERVAL_MS - (Date.now() - lastRequestAt);
  if (lastRequestAt && wait > 0) await sleep(wait);
  lastRequestAt = Date.now();

  let response;
  try {
    response = await throttledFetch(url, { signal: AbortSignal.timeout(FORECAST_REQUEST_TIMEOUT_MS) });
  } catch (error) {
    const detail = error.cause?.code || error.cause?.message || error.message;
    throw new Error(`Network request failed for ${new URL(url).hostname}: ${detail}`, { cause: error });
  }
  if (!response.ok) {
    const retryAfter = response.headers.get("Retry-After");
    const error = new Error(`HTTP ${response.status} for ${new URL(url).hostname}${retryAfter ? ` (Retry-After: ${retryAfter})` : ""}`);
    error.status = response.status;
    if (retryAfter) {
      const seconds = Number(retryAfter);
      const retryAt = Date.parse(retryAfter);
      if (Number.isFinite(seconds)) error.retryAfterMs = Math.max(0, seconds * 1000);
      else if (Number.isFinite(retryAt)) error.retryAfterMs = Math.max(0, retryAt - Date.now());
    }
    throw error;
  }
  return response.json();
}

function errorCauseChain(error) {
  const chain = [];
  const seen = new Set();
  let current = error;
  while (current && typeof current === "object" && !seen.has(current) && chain.length < 6) {
    seen.add(current);
    chain.push(current);
    current = current.cause;
  }
  return chain;
}

function isTransientForecastError(error) {
  const chain = errorCauseChain(error);
  if (chain.some(item => item.name === "TypeError" || item.name === "TimeoutError"))
    return true;
  if (chain.some(item => TRANSIENT_NETWORK_ERROR_CODES.has(item.code)))
    return true;
  return chain.some(item => Number.isInteger(item.status) &&
    ([408, 425, 429].includes(item.status) || (item.status >= 500 && item.status <= 599)));
}

export function serializeForecastError(error) {
  const causes = errorCauseChain(error).map(item => ({
    name: String(item.name || "Error"),
    message: String(item.message || item),
    ...(typeof item.code === "string" ? { code: item.code } : {}),
    ...(Number.isInteger(item.status) ? { status: item.status } : {})
  }));
  return {
    name: String(error?.name || "Error"),
    message: String(error?.message || error),
    stack: typeof error?.stack === "string" ? error.stack : null,
    causes
  };
}

export async function retryForecastRequest(request, wait = sleep) {
  for (let attempt = 1; attempt <= FORECAST_RETRY_DELAYS_MS.length + 1; attempt++) {
    try {
      return await request();
    } catch (error) {
      if (!isTransientForecastError(error) || attempt > FORECAST_RETRY_DELAYS_MS.length)
        throw error;
      const delay = Math.max(
        FORECAST_RETRY_DELAYS_MS[attempt - 1],
        Number.isFinite(error?.retryAfterMs) ? error.retryAfterMs : 0
      );
      console.warn(
        `[Open-Meteo] ${error.message}; retry ${attempt}/${FORECAST_RETRY_DELAYS_MS.length} in ${Math.ceil(delay / 1000)}s`
      );
      await wait(delay);
    }
  }
  throw new Error("Forecast retry loop exited unexpectedly");
}

function urlForStation(stationId, date, lastDate) {
  const url = new URL(BRIGHTSKY_URL);
  url.searchParams.set("dwd_station_id", stationId);
  url.searchParams.set("date", date);
  url.searchParams.set("last_date", lastDate);
  url.searchParams.set("tz", "UTC");
  url.searchParams.set("units", "dwd");
  return url;
}

// A10: zusammenhängende Tage in einer Abfrage je Station statt einer Abfrage je Spot und Tag.
export function dateChunks(dates, maxSpanDays = 10) {
  const sorted = [...new Set(dates)].sort();
  const chunks = [];
  for (const date of sorted) {
    const last = chunks.at(-1);
    if (last && (Date.parse(date) - Date.parse(last[0])) / 864e5 < maxSpanDays) last.push(date);
    else chunks.push([date]);
  }
  return chunks;
}

const nextDate = date => new Date(Date.parse(date) + 864e5).toISOString().slice(0, 10);

// A4: feste Station je Spot mit nachgewiesenem Wind (docs/data/wind-stations.json), kein stilles Ausweichen.
export function assignStations(spots, stations) {
  return new Map(spots.flatMap(spot => {
    const station = nearestStation(spot, stations, MAX_STATION_DISTANCE_KM);
    return station ? [[spot.key, station]] : [];
  }));
}

async function loadObservationRange(spots, dates) {
  const assigned = assignStations(spots, await loadWindStations());
  const stationIds = [...new Set([...assigned.values()].map(station => station.id))].sort();
  const byDate = new Map(dates.map(date => [date, new Map()]));
  for (const chunk of dateChunks(dates)) {
    const first = chunk[0], last = nextDate(chunk.at(-1));
    const label = chunk.length > 1 ? `${first}..${chunk.at(-1)}` : first;
    const hourlyByStation = new Map(), silent = [];
    for (const id of stationIds) {
      try {
        const response = await fetchJson(urlForStation(id, first, last));
        hourlyByStation.set(id, aggregateObservationRows(response?.weather));
      } catch (error) {
        if (error.status !== 404) throw error;
        hourlyByStation.set(id, new Map());
      }
      if (!hourlyByStation.get(id).size) silent.push(id);
    }
    console.log(`[DWD] ${label}: ${stationIds.length} stations for ${assigned.size}/${spots.length} spots`);
    if (silent.length) console.warn(`[DWD] ${label}: no wind from stations ${silent.join(", ")}`);
    for (const date of chunk) {
      for (const [key, station] of assigned) {
        byDate.get(date).set(key, { distanceKm: station.distanceKm, stationCode: station.id,
          hourly: new Map([...hourlyByStation.get(station.id)].filter(([time]) => time.startsWith(date))) });
      }
    }
  }
  return byDate;
}

export function normalizeDmiObservations(response) {
  if (!Array.isArray(response?.features))
    throw new Error("Unexpected DMI observation response");
  if (response.features.length >= 10000)
    throw new Error("DMI observation response exceeds the page limit");
  const observations = new Map();
  let coordinates = null;
  for (const feature of response.features) {
    const properties = feature?.properties;
    if (properties?.stationId !== DMI_STATION ||
        !["wind_speed", "wind_dir"].includes(properties.parameterId)) continue;
    const timestamp = parseUtcTime(properties.observed);
    const value = finiteNumber(properties.value);
    const point = feature.geometry?.coordinates;
    if (timestamp === null || value === null || !Array.isArray(point) ||
        !Number.isFinite(point[0]) || !Number.isFinite(point[1])) continue;
    if (!coordinates) coordinates = point;
    const key = new Date(timestamp).toISOString();
    if (!observations.has(key)) observations.set(key, {});
    observations.get(key)[properties.parameterId] = value;
  }
  const rows = [...observations.entries()].flatMap(([timestamp, data]) =>
    Number.isFinite(data.wind_speed) && data.wind_speed >= 0
      ? [{ timestamp, wind_speed: data.wind_speed * 3.6,
        wind_direction: data.wind_dir > 0 && data.wind_dir <= 360 ? data.wind_dir : null }]
      : []
  );
  return { coordinates, hourly: aggregateObservationRows(rows) };
}

function distanceKm(lat1, lon1, lat2, lon2) {
  const radians = degrees => degrees * Math.PI / 180;
  const dLat = radians(lat2 - lat1), dLon = radians(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function loadDmiObservationDay(spots, date) {
  const url = new URL(DMI_URL);
  const nextDate = utcDate(Date.parse(`${date}T00:00:00Z`) + 24 * 60 * 60 * 1000);
  url.searchParams.set("stationId", DMI_STATION);
  url.searchParams.set("datetime", `${date}T00:00:00Z/${nextDate}T00:00:00Z`);
  url.searchParams.set("limit", "10000");
  const data = normalizeDmiObservations(await fetchJson(url));
  if (!data.coordinates || !data.hourly.size)
    throw new Error(`[DMI] ${date}: no usable Hanstholm wind observations`);
  const [lon, lat] = data.coordinates;
  return new Map(spots.map(spot => [spot.key, {
    distanceKm: distanceKm(spot.lat, spot.lon, lat, lon),
    hourly: data.hourly
  }]));
}

function utcDate(timestamp) {
  return new Date(timestamp).toISOString().slice(0, 10);
}

export function leadBandForHours(hours) {
  if (!Number.isFinite(hours) || hours <= 0 || hours > MAX_LEAD_HOURS)
    throw new Error(`Invalid forecast lead time: ${hours}`);
  if (hours <= 30) return "0-30h";
  if (hours <= 48) return "30-48h";
  if (hours <= 72) return "48-72h";
  return "72h+";
}

function metricKey(metric) {
  return [
    metric.month,
    metric.model,
    metric.region,
    metric.stationTier,
    metric.leadBand ?? `legacy-day-${metric.leadDay}`,
    // A2: neue Messreihe mit einheitlicher Zellregel, getrennt nach Qualitätsstufe
    ...(metric.cellRule ? [metric.cellRule, metric.cellQuality ?? "?"] : []),
    ...(metric.stationRule ? [metric.stationRule] : [])
  ].join("|");
}

export function addMetric(metrics, pending, actual, verifiedAt) {
  const month = pending.targetTime.slice(0, 7);
  const leadHours = pending.leadHours ?? Math.ceil(
    (Date.parse(pending.targetTime) - Date.parse(pending.issuedAt)) / 3600000
  );
  const leadBand = leadBandForHours(leadHours);
  const key = metricKey({ ...pending, month, leadBand });
  let metric = metrics.get(key);
  if (!metric) {
    metric = {
      month,
      model: pending.model,
      ...(pending.dataSource ? { dataSource: pending.dataSource } : {}),
      ...(pending.cellRule ? { cellRule: pending.cellRule, cellQuality: pending.cellQuality ?? null } : {}),
      ...(pending.stationRule ? { stationRule: pending.stationRule } : {}),
      region: pending.region,
      stationTier: pending.stationTier,
      leadBand,
      leadDay: leadBand === "72h+" ? null : pending.leadDay,
      samples: 0,
      verifiedDates: [],
      stationSamples: 0,
      expectedStationSamples: 0,
      sumCoverage: 0,
      sumAbsErrorKnots: 0,
      sumSquaredErrorKnots: 0,
      sumBiasKnots: 0,
      directionSamples: 0,
      sumAbsDirectionErrorDeg: 0,
      lastVerifiedAt: verifiedAt
    };
    metrics.set(key, metric);
  }

  const error = pending.meanWindKnots - actual.meanWindKnots;
  metric.samples++;
  const targetDate = utcDate(Date.parse(pending.targetTime));
  if (!metric.verifiedDates.includes(targetDate)) metric.verifiedDates.push(targetDate);
  metric.verifiedDates.sort();
  metric.stationSamples += actual.sampleCount;
  metric.expectedStationSamples += actual.expectedCount;
  metric.sumCoverage += actual.coverage;
  metric.sumAbsErrorKnots += Math.abs(error);
  metric.sumSquaredErrorKnots += error * error;
  metric.sumBiasKnots += error;
  metric.lastVerifiedAt = verifiedAt;

  if (Number.isFinite(pending.meanDirectionDeg) && Number.isFinite(actual.meanDirectionDeg)) {
    const difference = Math.abs(((pending.meanDirectionDeg - actual.meanDirectionDeg + 540) % 360) - 180);
    metric.directionSamples++;
    metric.sumAbsDirectionErrorDeg += difference;
  }
}

export function makeVerifiedPair(pending, actual, verifiedAt) {
  if (pending.region !== "favorites_ohiggins") return null;
  const issuedAtMs = Date.parse(pending.issuedAt);
  const targetMs = Date.parse(pending.targetTime);
  const verifiedAtMs = Date.parse(verifiedAt);
  const observationStartMs = Date.parse(actual.observationStartAt);
  const observationEndMs = Date.parse(actual.observationEndAt);
  if (!Number.isFinite(issuedAtMs) || !Number.isFinite(targetMs) ||
      !Number.isFinite(verifiedAtMs) || !Number.isFinite(observationStartMs) ||
      !Number.isFinite(observationEndMs) || issuedAtMs >= targetMs ||
      observationStartMs < targetMs || observationEndMs >= targetMs + 3600000 ||
      observationStartMs > observationEndMs || observationEndMs > verifiedAtMs)
    throw new Error("Invalid timestamps for verified forecast pair");

  const leadHours = pending.leadHours ?? Math.ceil((targetMs - issuedAtMs) / 3600000);
  return {
    issuedAt: new Date(issuedAtMs).toISOString(),
    targetTime: new Date(targetMs).toISOString(),
    observationHour: new Date(targetMs).toISOString(),
    observationStartAt: new Date(observationStartMs).toISOString(),
    observationEndAt: new Date(observationEndMs).toISOString(),
    observationAgeMinutes: Math.floor((verifiedAtMs - observationEndMs) / 60000),
    model: pending.model,
    region: pending.region,
    observationSource: "Pudumaps/DMC",
    stationTier: pending.stationTier,
    leadHours,
    forecastWindKnots: pending.meanWindKnots,
    forecastDirectionDeg: pending.meanDirectionDeg,
    observedWindKnots: actual.meanWindKnots,
    observedDirectionDeg: actual.meanDirectionDeg,
    sampleCount: actual.sampleCount,
    expectedCount: actual.expectedCount,
    coverage: actual.coverage,
    verifiedAt: new Date(verifiedAtMs).toISOString()
  };
}

export function retainVerifiedPairs(pairs, nowMs) {
  const cutoff = nowMs - MAX_VERIFIED_PAIR_AGE_MS;
  const unique = new Map();
  for (const pair of pairs) {
    const targetMs = Date.parse(pair.observationHour);
    if (!Number.isFinite(targetMs) || targetMs < cutoff || targetMs > nowMs) continue;
    unique.set(pendingKey(pair), pair);
  }
  return [...unique.values()].sort((a, b) =>
    a.observationHour.localeCompare(b.observationHour) ||
    a.issuedAt.localeCompare(b.issuedAt) ||
    a.model.localeCompare(b.model) ||
    a.stationTier.localeCompare(b.stationTier));
}

function readState(raw) {
  if (!raw) return { schemaVersion: 1, updatedAt: null, pending: [] };
  const state = JSON.parse(raw);
  if (state.schemaVersion !== 1 || !Array.isArray(state.pending))
    throw new Error("Unexpected forecast benchmark state schema");
  return state;
}

const GERMAN_REGIONS = new Set(["north_sea", "baltic", "inland", "favorites_baltic"]);
const RUC_REGION_CODES = { north_sea: "n", baltic: "b", inland: "i", favorites_baltic: "f" };
const RUC_TIER_CODES = { near: "n", extended: "e" };

export function rucVerificationKey(issuedAt, targetTime, region, stationTier) {
  const issuedHour = Date.parse(issuedAt) / 3600000;
  const targetHour = Date.parse(targetTime) / 3600000;
  const regionCode = RUC_REGION_CODES[region];
  const tierCode = RUC_TIER_CODES[stationTier];
  if (!Number.isInteger(issuedHour) || !Number.isInteger(targetHour) || !regionCode || !tierCode)
    throw new Error("Invalid RUC verification key fields");
  return issuedHour.toString(36) + "." + targetHour.toString(36) + "." + regionCode + tierCode;
}

export function evaluateRucForecastRun(run, spots, stationData, metrics, verifiedKeys, verifiedAt) {
  if (!run || typeof run.issuedAt !== "string" ||
      !Array.isArray(run.times) || !Array.isArray(run.locations))
    throw new Error("Invalid archived RUC forecast run");

  const issuedAtMs = Date.parse(run.issuedAt);
  const verifiedAtMs = Date.parse(verifiedAt);
  if (!Number.isFinite(issuedAtMs) || !Number.isFinite(verifiedAtMs))
    throw new Error("Invalid RUC model run timestamps");

  const forecastsBySpot = new Map();
  const qualityBySpot = new Map(run.locations.map(location => [location?.key, location?.cellQuality]));
  for (const location of run.locations) {
    if (!location || typeof location.key !== "string" ||
        !Number.isFinite(location.gridDistanceKm) || location.gridDistanceKm > MAX_STATION_DISTANCE_KM ||
        !Array.isArray(location.windSpeedKnots) ||
        location.windSpeedKnots.length !== run.times.length)
      continue;
    const values = new Map();
    for (let index = 0; index < run.times.length; index++) {
      const speed = finiteNumber(location.windSpeedKnots[index]);
      if (speed === null || speed < 0) continue;
      values.set(run.times[index], {
        speed,
        direction: finiteNumber(location.windDirectionDeg?.[index])
      });
    }
    forecastsBySpot.set(location.key, values);
  }

  const cohorts = buildCohorts(spots, stationData);
  const actualBySpot = new Map(
    [...stationData.entries()].map(([key, data]) => [key, data.hourly])
  );
  const regions = ["north_sea", "baltic", "inland", "favorites_baltic"];
  let verifiedCount = 0;

  for (const targetTime of run.times) {
    const targetMs = Date.parse(targetTime);
    if (!Number.isFinite(targetMs) || targetMs >= verifiedAtMs) continue;
    const leadHours = Math.ceil((targetMs - issuedAtMs) / 3600000);
    if (leadHours <= 0 || leadHours > MAX_RUC_LEAD_HOURS) continue;

    for (const region of regions) {
      const minSpots = FAVORITE_GROUPS[region]?.minSpots ?? MIN_REGION_SPOTS;
      for (const stationTier of Object.keys(STATION_TIERS)) {
        const cohort = cohorts.get(`${region}|${stationTier}`);
        if (!cohort?.length) continue;
        const key = rucVerificationKey(run.issuedAt, targetTime, region, stationTier);
        if (verifiedKeys.has(key)) continue;

        const matchingSpots = cohort.filter(spot =>
          forecastsBySpot.get(spot.key)?.has(targetTime) &&
          actualBySpot.get(spot.key)?.has(targetTime)
        );
        const coverage = matchingSpots.length / cohort.length;
        if (matchingSpots.length < minSpots || coverage < MIN_OBSERVATION_COVERAGE)
          continue;

        const forecast = aggregateCohort(matchingSpots, forecastsBySpot, targetTime, minSpots);
        const actual = aggregateCohort(matchingSpots, actualBySpot, targetTime, minSpots);
        if (!forecast || !actual) continue;

        forecast.expectedCount = cohort.length;
        forecast.coverage = coverage;
        actual.expectedCount = cohort.length;
        actual.coverage = coverage;
        const pending = {
          issuedAt: run.issuedAt,
          targetTime,
          model: RUC_MODEL_ID,
          dataSource: "hourly_archive",
          region,
          stationTier,
          leadHours,
          leadDay: Math.ceil(leadHours / 24),
          meanWindKnots: forecast.meanWindKnots,
          meanDirectionDeg: forecast.meanDirectionDeg,
          expectedCount: cohort.length,
          stationRule: STATION_RULE,
          ...(run.cellRule ? { cellRule: run.cellRule, cellQuality: worstQuality(matchingSpots.map(spot => qualityBySpot.get(spot.key) ?? "L")) } : {})
        };
        addMetric(metrics, pending, actual, verifiedAt);
        verifiedKeys.add(key);
        verifiedCount++;
      }
    }
  }
  return verifiedCount;
}

export function retainRucVerificationKeys(keys) {
  const unique = new Set();
  for (const key of keys ?? []) {
    if (typeof key !== "string") continue;
    if (/^[0-9a-z]+\.[0-9a-z]+\.[nbif][ne]$/.test(key)) {
      unique.add(key);
      continue;
    }
    const legacy = key.split("|");
    if (legacy.length !== 4) continue;
    try { unique.add(rucVerificationKey(legacy[0], legacy[1], legacy[2], legacy[3])); }
    catch { /* Invalid legacy keys are discarded. */ }
  }
  return [...unique].sort();
}

function readMetrics(raw) {
  if (!raw) return { schemaVersion: 1, updatedAt: null, metrics: [] };
  const data = JSON.parse(raw);
  if (data.schemaVersion !== 1 || !Array.isArray(data.metrics) ||
      (data.verifiedPairs !== undefined && !Array.isArray(data.verifiedPairs)) ||
      (data.verifiedRucKeys !== undefined && !Array.isArray(data.verifiedRucKeys)))
    throw new Error("Unexpected forecast benchmark metrics schema");
  return data;
}

function pendingKey(row) {
  return [row.issuedAt, row.targetTime, row.model, row.region, row.stationTier].join("|");
}

function forecastUrl(group, model, selection) {
  const url = new URL(OPEN_METEO_URL);
  url.searchParams.set("latitude", group.map(spot => spot.lat).join(","));
  url.searchParams.set("longitude", group.map(spot => spot.lon).join(","));
  url.searchParams.set("hourly", "wind_speed_10m,wind_direction_10m");
  url.searchParams.set("models", model);
  url.searchParams.set("wind_speed_unit", "kn");
  url.searchParams.set("timezone", "UTC");
  url.searchParams.set("forecast_days", "8");
  url.searchParams.set("cell_selection", selection);
  return url;
}

// A2: Zelle je Spot nach der gemeinsamen Regel; ohne Zuordnungsdatei gilt die alte Regionsregel.
export function groupBySelection(region, cohort, model, cells) {
  const groups = new Map();
  for (const spot of cohort) {
    const plan = cellPlan(cells?.spots?.[spot.key], model);
    const selection = plan ? plan.selection : region === "inland" ? "land" : "sea";
    if (!groups.has(selection)) groups.set(selection, []);
    groups.get(selection).push(spot);
  }
  return groups;
}

async function fetchModelForecasts(region, cohort, model, cells = null) {
  const result = new Map();
  for (const [selection, group] of groupBySelection(region, cohort, model, cells)) {
    const data = await retryForecastRequest(() => fetchJson(forecastUrl(group, model, selection)));
    const locations = Array.isArray(data) ? data : [data];
    if (locations.length !== group.length)
      throw new Error(`${model}/${region}: expected ${group.length} locations, received ${locations.length}`);
    locations.forEach((location, index) => {
      const hourly = location?.hourly;
      const byTime = new Map();
      if (Array.isArray(hourly?.time) && Array.isArray(hourly?.wind_speed_10m)) {
        hourly.time.forEach((time, hourIndex) => {
          const timestamp = parseUtcTime(time);
          const speed = finiteNumber(hourly.wind_speed_10m[hourIndex]);
          if (timestamp === null || speed === null || speed < 0) return;
          byTime.set(new Date(timestamp).toISOString(), {
            speed,
            direction: finiteNumber(hourly.wind_direction_10m?.[hourIndex])
          });
        });
      }
      result.set(group[index].key, byTime);
    });
  }
  return result;
}

// Wie META_IDS in docs/index.html: aus welchen Modellläufen sich eine Vorhersage zusammensetzt.
export const MODEL_META = {
  icon_seamless: ["dwd_icon_d2", "dwd_icon_eu", "dwd_icon"], gfs_seamless: ["ncep_gfs013"],
  ecmwf_ifs025: ["ecmwf_ifs025"], icon_d2: ["dwd_icon_d2"], dmi_harmonie_arome_europe: ["dmi_harmonie_arome_europe"]
};

// A10: Schlüssel des aktuellen Laufs je Modell. Unbekannt (null) heißt: vorsichtshalber laden.
async function currentModelRuns() {
  const runs = new Map();
  for (const id of new Set(Object.values(MODEL_META).flat())) {
    try {
      const meta = await fetchJson(new URL(`https://api.open-meteo.com/data/${id}/static/meta.json`));
      runs.set(id, Number.isFinite(meta?.last_run_initialisation_time) ? meta.last_run_initialisation_time : null);
    } catch (error) {
      console.warn(`[Open-Meteo] ${id}: run metadata unavailable (${error.message}); the model will be fetched`);
      runs.set(id, null);
    }
  }
  return Object.fromEntries(Object.entries(MODEL_META).map(([model, ids]) =>
    [model, ids.some(id => runs.get(id) === null) ? null : ids.map(id => runs.get(id)).join("|")]));
}

export function modelsToFetch(kind, current, previous, series) {
  return new Set(MODEL_IDS.filter(model => kind === "full" || !current[model] ||
    current[model] !== previous?.[model] || !series?.[model]?.length));
}

// RUC im gleichen Vergleich: je Region der neueste Lauf, der beim Abruf verfügbar war und alle Spots enthält.
export function buildRucPending(runs, spots, stationData, issuedAtMs) {
  const cohorts = buildCohorts(spots, stationData);
  const available = runs.filter(run => {
    const fetched = Date.parse(run?.fetchedAt ?? run?.availableAt);
    return Number.isFinite(fetched) && fetched <= issuedAtMs && issuedAtMs - fetched <= 6 * 60 * 60 * 1000 &&
      run.cellRule === CELL_RULE && Array.isArray(run.times) && Array.isArray(run.locations);
  }).sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
  const pending = [];
  for (const region of ["north_sea", "baltic", "inland", "favorites_baltic"]) {
    const minSpots = FAVORITE_GROUPS[region]?.minSpots ?? MIN_REGION_SPOTS;
    for (const stationTier of Object.keys(STATION_TIERS)) {
      const cohort = cohorts.get(`${region}|${stationTier}`);
      if (!cohort?.length) continue;
      const run = available.find(candidate => {
        const keys = new Set(candidate.locations.map(location => location.key));
        return cohort.every(spot => keys.has(spot.key));
      });
      if (!run) continue;
      const byKey = new Map(run.locations.map(location => [location.key, location]));
      const forecasts = new Map(cohort.map(spot => {
        const location = byKey.get(spot.key);
        const hours = new Map();
        run.times.forEach((time, index) => {
          const speed = finiteNumber(location.windSpeedKnots?.[index]);
          if (speed !== null && speed >= 0)
            hours.set(time, { speed, direction: finiteNumber(location.windDirectionDeg?.[index]) });
        });
        return [spot.key, hours];
      }));
      for (const targetTime of run.times) {
        const leadHours = Math.ceil((Date.parse(targetTime) - issuedAtMs) / 3600000);
        if (!(leadHours > 0)) continue;
        const aggregate = aggregateCohort(cohort, forecasts, targetTime, minSpots);
        if (!aggregate || aggregate.sampleCount !== aggregate.expectedCount) continue;
        pending.push({
          issuedAt: new Date(issuedAtMs).toISOString(), modelRunAt: run.issuedAt, targetTime,
          model: RUC_MODEL_ID, region, stationTier, leadHours, leadDay: Math.ceil(leadHours / 24),
          meanWindKnots: aggregate.meanWindKnots, meanDirectionDeg: aggregate.meanDirectionDeg,
          expectedCount: aggregate.expectedCount, cellRule: CELL_RULE, stationRule: STATION_RULE,
          cellQuality: worstQuality(cohort.map(spot => byKey.get(spot.key).cellQuality ?? "L")),
          ...(FAVORITE_GROUPS[region] ? { cohortFingerprint: cohortFingerprint(cohort) } : {})
        });
      }
    }
  }
  return pending;
}

export async function buildPendingForecasts(spots, stationData, issuedAtMs, fetchForecasts = fetchModelForecasts, cells = null, onlyModels = null) {
  const cohorts = buildCohorts(spots, stationData);
  const regions = [
    "north_sea", "baltic", "inland",
    ...Object.keys(FAVORITE_GROUPS).filter(group => spots.some(spot => spot.favoriteGroup === group))
  ];
  const pending = [];
  for (const region of regions) {
    const minSpots = FAVORITE_GROUPS[region]?.minSpots ?? MIN_REGION_SPOTS;
    const extended = cohorts.get(`${region}|extended`);
    if (!extended) {
      if (FAVORITE_GROUPS[region]) {
        console.warn(`[Open-Meteo] ${region}: fewer than ${minSpots} spots with nearby observations, skipping this run`);
        continue;
      }
      throw new Error(`[Open-Meteo] ${region}: fewer than ${minSpots} spots with nearby observations`);
    }
    const models = modelsForRegion(region).filter(model => !onlyModels || onlyModels.has(model));
    for (const model of models) {
      let forecasts;
      try {
        forecasts = await fetchForecasts(region, extended, model, cells);
      } catch (error) {
        throw new Error(`[Open-Meteo] ${model}/${region} failed: ${error.message}`, { cause: error });
      }

      const previousCount = pending.length;
      const timeKeys = [...forecasts.values()].find(values => values.size > 0)?.keys() ?? [];
      for (const targetTime of timeKeys) {
        const targetMs = Date.parse(targetTime);
        const leadHours = Math.ceil((targetMs - issuedAtMs) / 3600000);
        if (leadHours <= 0 || leadHours > MAX_LEAD_HOURS) continue;
        const leadDay = Math.ceil(leadHours / 24);
        for (const stationTier of Object.keys(STATION_TIERS)) {
          const cohort = cohorts.get(`${region}|${stationTier}`);
          if (!cohort) continue;
          const aggregate = aggregateCohort(cohort, forecasts, targetTime, minSpots);
          if (!aggregate || aggregate.sampleCount !== aggregate.expectedCount) continue;
          const row = {
            issuedAt: new Date(issuedAtMs).toISOString(),
            targetTime,
            model,
            region,
            stationTier,
            leadHours,
            leadDay,
            meanWindKnots: aggregate.meanWindKnots,
            meanDirectionDeg: aggregate.meanDirectionDeg,
            expectedCount: aggregate.expectedCount
          };
          if (cells) {
            row.cellRule = CELL_RULE;
            row.cellQuality = worstQuality(cohort.map(spot => cellPlan(cells.spots[spot.key], model)?.quality ?? "L"));
          }
          if (GERMAN_REGIONS.has(region)) row.stationRule = STATION_RULE;
          if (FAVORITE_GROUPS[region]) row.cohortFingerprint = cohortFingerprint(cohort);
          if (region === "favorites_cadiz")
            row.stationFingerprint = aemetStationFingerprint(cohort, stationData);
          pending.push(row);
        }
      }
      if (pending.length === previousCount)
        throw new Error(`[Open-Meteo] ${model}/${region}: no usable forecast aggregates`);
      console.log(`[Open-Meteo] ${model}/${region}: completed`);
    }
  }
  return pending;
}

async function run() {
  const html = await readFile(SPOTS_FILE, "utf8");
  const updates = JSON.parse(await readFile(SPOT_UPDATES_FILE, "utf8"));
  const cells = await loadSpotCells();
  if (!cells) console.warn("[Benchmark] docs/data/spot-cells.json missing; using the legacy region cell rule");
  const spots = selectBenchmarkSpots(parseSpots(html), updates.changes, cells);
  if (spots.length < MIN_REGION_SPOTS)
    throw new Error(`Only ${spots.length} candidate spots found`);
  console.log(`[Benchmark] ${spots.length} deterministic regional and favorite spots selected`);

  const rawState = await readFile(STATE_FILE, "utf8").catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  const state = readState(rawState);
  const rawMetrics = await readFile(METRICS_FILE, "utf8").catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  const publicMetrics = readMetrics(rawMetrics);
  const rawPudumapsHistory = await readFile(PUDUMAPS_HISTORY_FILE, "utf8").catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  const pudumapsHistory = rawPudumapsHistory === null ? null : JSON.parse(rawPudumapsHistory);
  const rawAemetHistory = await readFile(AEMET_HISTORY_FILE, "utf8").catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  const aemetHistory = rawAemetHistory === null ? null : JSON.parse(rawAemetHistory);
  let rucArchive = null;
  try {
    const files = (await readdir(RUC_ARCHIVE_DIR))
      .filter(name => /^ruc-forecast-\d{4}-\d{2}-\d{2}\.json$/.test(name))
      .sort();
    const runs = [];
    for (const filename of files) {
      const parsed = JSON.parse(await readFile(resolve(RUC_ARCHIVE_DIR, filename), "utf8"));
      if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.runs))
        throw new Error("Invalid RUC forecast archive schema in " + filename);
      runs.push(...parsed.runs);
    }
    runs.sort((a, b) => a.issuedAt.localeCompare(b.issuedAt));
    rucArchive = { schemaVersion: 1, runs, filesRead: files.length };
  } catch (error) {
    console.warn(`[RUC benchmark] Daily archives could not be read; skipping RUC evaluation: ${error.message}`);
  }
  const verifiedRucKeys = new Set(retainRucVerificationKeys(publicMetrics.verifiedRucKeys ?? []));
  const now = Date.now();
  const observationFreshness = {
    pudumaps: observationArchiveFreshness(pudumapsHistory, now, 4 * 60 * 60 * 1000),
    aemet: observationArchiveFreshness(aemetHistory, now, 8 * 60 * 60 * 1000)
  };
  reportObservationFreshness("Pudumaps/DMC (threshold 4 h)", observationFreshness.pudumaps);
  reportObservationFreshness("AEMET (threshold 8 h)", observationFreshness.aemet);
  const today = utcDate(now);
  const yesterday = utcDate(now - 24 * 60 * 60 * 1000);
  // Vorhersagen vor der festen Stationszuordnung (A4) lassen sich nicht mehr passend vergleichen.
  const currentRule = row => !GERMAN_REGIONS.has(row.region) || row.stationRule === STATION_RULE;
  const pending = state.pending.filter(row => pendingStatus(row, now) !== "expired" && currentRule(row));
  state.series = Object.fromEntries(Object.entries(state.series ?? {}).filter(([, rows]) => rows.every(currentRule)));

  const neededDates = new Set([yesterday]);
  for (const row of pending) {
    const targetDate = utcDate(Date.parse(row.targetTime));
    if (Date.parse(row.targetTime) < now) neededDates.add(targetDate);
  }
  const orderedDates = [...neededDates].sort((a, b) => b.localeCompare(a));
  const observationsByDate = new Map();
  const germanSpotsAll = spots.filter(spot => !["favorites_hanstholm", "favorites_ohiggins", "favorites_cadiz"].includes(spot.favoriteGroup));
  const germanByDate = orderedDates.length ? await loadObservationRange(germanSpotsAll, orderedDates) : new Map();
  for (const date of orderedDates) {
    const danishSpots = spots.filter(spot => spot.favoriteGroup === "favorites_hanstholm");
    const chileanSpots = spots.filter(spot => spot.favoriteGroup === "favorites_ohiggins");
    const spanishSpots = spots.filter(spot => spot.favoriteGroup === "favorites_cadiz");
    const observations = new Map(germanByDate.get(date));
    try {
      for (const [key, value] of await loadDmiObservationDay(danishSpots, date))
        observations.set(key, value);
    } catch (error) {
      // DMI data can lag or have gaps; skip Hanstholm for this date instead of failing the whole run.
      console.warn(`[DMI] ${date}: skipping Hanstholm spots (${error.message})`);
    }
    for (const [key, value] of mapPudumapsHistoryToSpots(
      pudumapsHistory, chileanSpots, date, MAX_STATION_DISTANCE_KM
    )) observations.set(key, value);
    for (const [key, value] of mapAemetHistoryToSpots(
      aemetHistory, spanishSpots, date, MAX_STATION_DISTANCE_KM
    )) observations.set(key, value);
    observationsByDate.set(date, observations);
  }

  const rucTargetDates = new Set();
  if (rucArchive) {
    for (const run of rucArchive.runs) {
      if (!Array.isArray(run?.times)) continue;
      for (const targetTime of run.times) {
        const targetMs = Date.parse(targetTime);
        if (!Number.isFinite(targetMs) || targetMs >= now) continue;
        const needsVerification = ["north_sea", "baltic", "inland", "favorites_baltic"]
          .some(region => Object.keys(STATION_TIERS).some(stationTier =>
            !verifiedRucKeys.has(rucVerificationKey(run.issuedAt, targetTime, region, stationTier))
          ));
        if (needsVerification) rucTargetDates.add(utcDate(targetMs));
      }
    }
  }

  const sortedRucTargetDates = [...rucTargetDates].sort();
  const rucDatesToLoad = sortedRucTargetDates.length <= MAX_RUC_BACKFILL_DATES_PER_RUN
    ? sortedRucTargetDates
    : [...new Set([
      ...sortedRucTargetDates.slice(0, 2),
      ...sortedRucTargetDates.slice(-2)
    ])];
  if (rucDatesToLoad.length < sortedRucTargetDates.length)
    console.warn(`[RUC benchmark] ${sortedRucTargetDates.length - rucDatesToLoad.length} older or newer dates remain queued for later backfill.`);

  const germanSpotsForRuc = spots.filter(spot =>
    !["favorites_hanstholm", "favorites_ohiggins", "favorites_cadiz"].includes(spot.favoriteGroup)
  );
  const missingRucDates = rucDatesToLoad.filter(date => !observationsByDate.has(date));
  if (missingRucDates.length) {
    try {
      for (const [date, data] of await loadObservationRange(germanSpotsForRuc, missingRucDates)) {
        observationsByDate.set(date, data);
        console.log(`[RUC benchmark] Loaded DWD observations for ${date}.`);
      }
    } catch (error) {
      console.warn(`[RUC benchmark] DWD observations for ${missingRucDates.join(", ")} unavailable; RUC verification will remain pending: ${error.message}`);
    }
  }

  const metrics = new Map(publicMetrics.metrics
    .filter(metric => metric.model !== RUC_MODEL_ID || metric.dataSource === "hourly_archive")
    .map(metric => [metricKey(metric), metric]));
  const verifiedPairs = [...(publicMetrics.verifiedPairs ?? [])];
  const leadMetrics = readLeadMetrics(await readFile(LEAD_FILE, "utf8").catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  }));
  if (rucArchive) {
    const verifiedAt = new Date(now).toISOString();
    for (const run of rucArchive.runs) {
      const dates = [...new Set((run.times ?? [])
        .filter(time => Date.parse(time) < now)
        .map(time => utcDate(Date.parse(time))))];
      for (const date of dates) {
        const stationData = observationsByDate.get(date);
        if (!stationData) continue;
        try {
          const count = evaluateRucForecastRun(run, spots, stationData, metrics, verifiedRucKeys, verifiedAt);
          if (count) console.log(`[RUC benchmark] ${run.issuedAt}, ${date}: verified ${count} region and lead time aggregates.`);
        } catch (error) {
          console.warn(`[RUC benchmark] ${run.issuedAt}, ${date}: evaluation skipped without affecting other models: ${error.message}`);
        }
      }
    }
  }
  const remainingPending = [];
  const todayStart = Date.parse(`${today}T00:00:00Z`);
  for (const row of pending) {
    const targetMs = Date.parse(row.targetTime);
    const targetDate = utcDate(targetMs);
    const status = pendingStatus(row, now);
    if (status === "future") {
      remainingPending.push(row);
      continue;
    }
    if (row.leadOnly && now - targetMs > 96 * 60 * 60 * 1000) continue;
    if (status === "expired" || targetMs < todayStart - 7 * 24 * 60 * 60 * 1000) continue;
    const stationData = observationsByDate.get(targetDate);
    if (!stationData) {
      remainingPending.push(row);
      continue;
    }
    const cohort = buildCohorts(spots, stationData).get(`${row.region}|${row.stationTier}`);
    if (!matchesPendingCohort(row, cohort, stationData)) {
      remainingPending.push(row);
      continue;
    }
    const valuesBySpot = new Map([...stationData.entries()].map(([key, data]) => [key, data.hourly]));
    const actual = aggregateCohort(cohort, valuesBySpot, row.targetTime,
      FAVORITE_GROUPS[row.region]?.minSpots ?? MIN_REGION_SPOTS);
    // DWD-Stationen liefern teils erst nach 1–2 Tagen: warten, bis alle Stationen der Gruppe gemeldet haben.
    if (!actual || (row.stationRule && actual.sampleCount < actual.expectedCount)) {
      remainingPending.push(row);
      continue;
    }
    if (row.lead) addLeadMetric(leadMetrics, row, actual);
    if (row.leadOnly) continue;
    addMetric(metrics, row, actual, new Date(now).toISOString());
    const verifiedPair = makeVerifiedPair(row, actual, new Date(now).toISOString());
    if (verifiedPair) verifiedPairs.push(verifiedPair);
  }

  const yesterdayData = observationsByDate.get(yesterday);
  // A1/A10: je 3-h-Fenster prüfen, nur Modelle mit neuem Lauf laden; einmal täglich alle voll (168 h).
  const kind = issueKind(state, now);
  const rucRuns = rucArchive?.runs ?? [];
  const markRuc = rows => rows.map(row => ({ ...row, lead: true, leadOnly: true }));
  let keptPending = [], series = state.series ?? {}, modelRuns = state.modelRuns ?? {}, rucIssues = state.rucIssues ?? [];
  // Stündliche RUC-Bewertungen seit dem letzten Fenster: jeweils mit dem damals schon vorliegenden Lauf
  for (const issue of rucIssues.filter(value => value <= now))
    keptPending.push(...markRuc(buildRucPending(rucRuns, spots, yesterdayData, issue)
      .filter(row => row.leadHours <= HOURLY_MAX_LEAD_HOURS)));
  rucIssues = rucIssues.filter(value => value > now);
  if (kind !== "none") {
    const current = await currentModelRuns();
    const wanted = modelsToFetch(kind, current, modelRuns, series);
    const fetched = wanted.size
      ? await buildPendingForecasts(spots, yesterdayData, now, fetchModelForecasts, cells, wanted) : [];
    series = { ...series };
    for (const model of wanted) series[model] = fetched.filter(row => row.model === model && row.leadHours <= SERIES_MAX_LEAD_HOURS);
    modelRuns = { ...modelRuns, ...current };
    console.log(`[Open-Meteo] New runs fetched: ${[...wanted].join(", ") || "none"}`);
    const all = Object.values(series).flat();
    keptPending.push(...(kind === "full" ? fetched.map(row => ({ ...row, lead: true })) : reissue(all, now, SHORT_ISSUE_MAX_LEAD_HOURS)));
    keptPending.push(...markRuc(buildRucPending(rucRuns, spots, yesterdayData, now)));
    for (const issue of hourlyIssues(now)) keptPending.push(...reissue(all, issue, HOURLY_MAX_LEAD_HOURS));
    rucIssues = hourlyIssues(now);
  }
  console.log(`[Benchmark] Forecast issue: ${kind}, ${keptPending.length} new aggregates`);
  const deduplicated = new Map();
  for (const row of [...remainingPending, ...keptPending]) deduplicated.set(pendingKey(row), row);

  const updatedAt = new Date(now).toISOString();
  const outputState = {
    schemaVersion: 1,
    updatedAt,
    lastAttempt: { status: "success", checkedAt: updatedAt },
    series, modelRuns, rucIssues,
    lastIssueSlot: kind === "none" ? state.lastIssueSlot : slotOf(now),
    lastFullIssueAt: kind === "full" ? updatedAt : state.lastFullIssueAt ?? null,
    pending: [...deduplicated.values()]
  };
  const outputMetrics = {
    schemaVersion: 1,
    updatedAt,
    observationSource: "DWD via Bright Sky; DMI for Hanstholm; DMC via archived Pudumaps snapshots for O'Higgins; AEMET for Cádiz",
    observationFreshness,
    forecastSource: "Open-Meteo",
    verifiedPairs: retainVerifiedPairs(verifiedPairs, now),
    verifiedRucKeys: retainRucVerificationKeys([...verifiedRucKeys], now),
    metrics: [...metrics.values()].sort((a, b) =>
      a.month.localeCompare(b.month) ||
      a.region.localeCompare(b.region) ||
      a.model.localeCompare(b.model) ||
      a.stationTier.localeCompare(b.stationTier) ||
      (a.leadDay ?? Infinity) - (b.leadDay ?? Infinity) ||
      (a.leadBand || "").localeCompare(b.leadBand || "")
    )
  };

  await mkdir(dirname(STATE_FILE), { recursive: true });
  await writeFile(STATE_FILE, `${JSON.stringify(outputState)}\n`);
  await writeFile(LEAD_FILE, `${JSON.stringify(leadReport(leadMetrics, updatedAt))}\n`);
  await writeFile(METRICS_FILE, `${JSON.stringify(outputMetrics, null, 2)}\n`);
  console.log(`[Benchmark] ${outputState.pending.length} pending aggregates; ${outputMetrics.metrics.length} metric buckets`);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  run().catch(async error => {
    console.error(`[Benchmark] ${error.stack || error.message}`);
    try {
      const rawState = await readFile(STATE_FILE, "utf8").catch(readError => {
        if (readError.code === "ENOENT") return null;
        throw readError;
      });
      const state = readState(rawState);
      state.lastAttempt = samplerFailureMetadata(error, Date.now(), state.lastAttempt);
      await mkdir(dirname(STATE_FILE), { recursive: true });
      await writeFile(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
      console.error(`[Benchmark] Failed attempt recorded; next retry not before ${state.lastAttempt.nextAttemptAt}.`);
    } catch (stateError) {
      console.error(`[Benchmark] Could not persist retry backoff: ${stateError.stack || stateError.message}`);
    }
    const report = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      workflow: {
        runId: process.env.GITHUB_RUN_ID || null,
        runAttempt: process.env.GITHUB_RUN_ATTEMPT || null,
        event: process.env.GITHUB_EVENT_NAME || null,
        ref: process.env.GITHUB_REF || null,
        commit: process.env.GITHUB_SHA || null
      },
      runtime: {
        node: process.version,
        platform: process.platform,
        architecture: process.arch
      },
      error: serializeForecastError(error)
    };
    try {
      await mkdir(dirname(DIAGNOSTICS_FILE), { recursive: true });
      await writeFile(DIAGNOSTICS_FILE, `${JSON.stringify(report, null, 2)}\n`);
      console.error(`[Benchmark] Debug report saved to ${DIAGNOSTICS_FILE}`);
    } catch (reportError) {
      console.error(`[Benchmark] Could not write debug report: ${reportError.stack || reportError.message}`);
    }
    process.exitCode = 1;
  });
}
