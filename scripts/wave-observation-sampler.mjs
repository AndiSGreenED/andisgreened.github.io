#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const BASE = "https://ws229.juntadeandalucia.es/agenciaagrariaypesquera/pleamar/conectormarabierto/apiboyachica/proyecto/AgapaMancadiz/boyachica/";
const DK_URL = "https://kystatlas.kyst.dk/data/boelge/response.aspx?ident=2031&startdate=20181001&enddate=20181002&format=csv";
const STATIONS = [
  { id: 4743, name: "Puerto de Conil" },
  { id: 4742, name: "Puerto de Barbate" },
  { id: 4741, name: "Puerto de Tarifa" },
  { id: 4481, name: "La Barrosa" },
  { id: 4480, name: "Camposoto" }
];
const DK_STATIONS = [
  { id: 2041, name: "Nymindegab" },
  { id: 3071, name: "Fanø Bugt" }
];
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = resolve(process.env.WAVE_DATA_DIR || resolve(ROOT, "docs/data/waves"));
const HOUR = 3600000;

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}

function number(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function normalizeReola(payload, station, now = Date.now()) {
  if (!payload || Number(payload.id) !== station.id || !Array.isArray(payload.data))
    throw new Error("Unexpected REOLA response structure or station ID");
  const observations = [];
  let invalid = 0;
  for (const row of payload.data) {
    const time = number(row?.time);
    const height = number(row?.hm0);
    const timestamp = time === null ? NaN : time * 1000;
    if (!row || typeof row !== "object" || !Number.isInteger(time) ||
        timestamp < Date.UTC(2000, 0, 1) || timestamp > now ||
        height === null || height < 0 || height > 30 ||
        ![undefined, null, false, 0, "0", "false"].includes(row.invalid)) {
      invalid++;
      continue;
    }
    const optional = (key, min, max) => {
      const value = number(row[key]);
      return value !== null && value >= min && value <= max ? value : null;
    };
    observations.push({
      stationId: station.id,
      timestamp: new Date(timestamp).toISOString(),
      heightM: height,
      peakPeriodS: optional("tp", 0, 60),
      peakDirectionDeg: optional("dirp", 0, 360),
      lat: optional("lat", -90, 90),
      lon: optional("lon", -180, 180)
    });
  }
  return { observations, invalid, total: payload.data.length };
}

export function reolaStatus(result, now = Date.now()) {
  const latest = result.observations.reduce((max, row) => Math.max(max, Date.parse(row.timestamp)), 0);
  return {
    status: !result.total ? "empty" : !latest ? "invalid" : now - latest > 4 * HOUR ? "stale" : "available",
    records: result.total,
    usable: result.observations.length,
    invalid: result.invalid,
    latestObservationAt: latest ? new Date(latest).toISOString() : null,
    ageMinutes: latest ? Math.floor((now - latest) / 60000) : null
  };
}

export function mergeObservations(previous, additions) {
  const rows = new Map(previous.map(row => [`${row.stationId}:${row.timestamp}`, row]));
  for (const row of additions) rows.set(`${row.stationId}:${row.timestamp}`, row);
  return [...rows.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.stationId - b.stationId);
}

async function request(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

export function danishProbe(text) {
  const lines = text.trim().split(/\r?\n/);
  const columns = lines[0].split(",").map(value => value.trim());
  if (columns[0] !== "Datotid" || !columns.includes("H_M0") || lines.length < 2 ||
      !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d,/.test(lines[1]))
    throw new Error("Unexpected historical CSV response");
  return { status: "reachable", rows: lines.length - 1 };
}

export function danishUrl(id, now = Date.now()) {
  const date = offset => new Date(now + offset * 24 * HOUR).toISOString().slice(0, 10).replaceAll("-", "");
  const url = new URL("https://kystatlas.kyst.dk/data/boelge/response.aspx");
  url.search = new URLSearchParams({
    ident: String(id), startdate: date(-30), enddate: date(1), format: "csv"
  });
  return url.href;
}

export function normalizeDanishCsv(text, station, now = Date.now()) {
  const lines = text.trim().split(/\r?\n/);
  const columns = lines[0].replace(/^\uFEFF/, "").split(",").map(value => value.trim());
  const heightColumn = columns.includes("H_M0") ? "H_M0" : "H_s";
  if (!["Datotid", heightColumn, "slut_dato"].every(column => columns.includes(column)))
    throw new Error("Unexpected Kystatlas CSV header");
  const observations = [];
  let invalid = 0;
  const firstDay = new Date(now - 30 * 24 * HOUR).toISOString().slice(0, 10);
  const lastDay = new Date(now + 24 * HOUR).toISOString().slice(0, 10);
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    const values = line.split(",").map(value => value.trim());
    if (values.length !== columns.length) {
      invalid++;
      continue;
    }
    const row = Object.fromEntries(columns.map((name, index) => [name, values[index]]));
    const time = row.Datotid;
    const parsedTime = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(time)
      ? Date.parse(`${time.replace(" ", "T")}Z`) : NaN;
    const height = number(row[heightColumn]);
    if (!Number.isFinite(parsedTime) || new Date(parsedTime).toISOString().slice(0, 19).replace("T", " ") !== time ||
        time.slice(0, 10) < firstDay || time.slice(0, 10) > lastDay ||
        height === null || height < 0 || height > 30) {
      invalid++;
      continue;
    }
    const optional = (key, min, max) => {
      const value = number(row[key]);
      return value !== null && value >= min && value <= max ? value : null;
    };
    observations.push({
      stationId: station.id,
      sourceTime: time,
      heightM: height,
      significantPeriodS: optional("T_s", 0, 60),
      peakDirectionDeg: optional("Dir", 0, 360),
      eastUtm32: optional("East", 0, 1000000),
      northUtm32: optional("North", 0, 10000000),
      stationEndTime: row.slut_dato || null
    });
  }
  return { observations, invalid, total: observations.length + invalid };
}

export function mergeDanishObservations(previous, additions) {
  const rows = new Map(previous.map(row => [`${row.stationId}:${row.sourceTime}`, row]));
  for (const row of additions) rows.set(`${row.stationId}:${row.sourceTime}`, row);
  return [...rows.values()].sort((a, b) => a.sourceTime.localeCompare(b.sourceTime) || a.stationId - b.stationId);
}

async function run() {
  const now = Date.now();
  const checkedAt = new Date(now).toISOString();
  const checks = [];
  const observations = [];
  const danishObservations = [];
  for (const station of STATIONS) {
    try {
      const result = normalizeReola(JSON.parse(await request(`${BASE}${station.id}`)), station, now);
      observations.push(...result.observations);
      checks.push({ source: "reola", stationId: station.id, name: station.name, ...reolaStatus(result, now) });
    } catch (error) {
      checks.push({ source: "reola", stationId: station.id, name: station.name, status: "error", error: error.message });
    }
  }
  try {
    checks.push({ source: "kystatlas-historical-probe", stationId: 2031, ...danishProbe(await request(DK_URL)) });
  } catch (error) {
    checks.push({ source: "kystatlas-historical-probe", stationId: 2031, status: "error", error: error.message });
  }
  for (const station of DK_STATIONS) {
    try {
      const result = normalizeDanishCsv(await request(danishUrl(station.id, now)), station, now);
      danishObservations.push(...result.observations);
      const latest = result.observations.reduce((max, row) => row.sourceTime > max ? row.sourceTime : max, "");
      checks.push({
        source: "kystatlas", stationId: station.id, name: station.name,
        status: !result.total ? "empty" : !latest ? "invalid" : "data",
        records: result.total, usable: result.observations.length, invalid: result.invalid,
        latestSourceTime: latest || null, timeZone: "unverified"
      });
    } catch (error) {
      checks.push({ source: "kystatlas", stationId: station.id, name: station.name, status: "error", error: error.message });
    }
  }
  await mkdir(OUT, { recursive: true });
  const months = new Map();
  for (const row of observations) {
    const month = row.timestamp.slice(0, 7);
    if (!months.has(month)) months.set(month, []);
    months.get(month).push(row);
  }
  for (const [month, rows] of months) {
    const path = resolve(OUT, `reola-${month}.json`);
    const previous = await readJson(path, { observations: [] });
    if (!Array.isArray(previous.observations)) throw new Error(`Invalid archive ${path}`);
    await writeFile(path, `${JSON.stringify({ source: "REOLA", observations: mergeObservations(previous.observations, rows) }, null, 2)}\n`);
  }
  const danishMonths = new Map();
  for (const row of danishObservations) {
    const month = row.sourceTime.slice(0, 7);
    if (!danishMonths.has(month)) danishMonths.set(month, []);
    danishMonths.get(month).push(row);
  }
  for (const [month, rows] of danishMonths) {
    const path = resolve(OUT, `kystatlas-${month}.json`);
    const previous = await readJson(path, { observations: [] });
    if (!Array.isArray(previous.observations)) throw new Error(`Invalid archive ${path}`);
    await writeFile(path, `${JSON.stringify({
      source: "Kystatlas", timeZone: "unverified", quality: "not verified",
      observations: mergeDanishObservations(previous.observations, rows)
    }, null, 2)}\n`);
  }
  const statusPath = resolve(OUT, "status.json");
  const previous = await readJson(statusPath, { checks: [] });
  if (!Array.isArray(previous.checks)) throw new Error("Invalid wave status archive");
  const retained = previous.checks.filter(row => Date.parse(row.checkedAt) >= now - 90 * 24 * HOUR);
  retained.push({ checkedAt, sources: checks });
  await writeFile(statusPath, `${JSON.stringify({ updatedAt: checkedAt, checks: retained }, null, 2)}\n`);
  for (const check of checks) console.log(`[Waves] ${check.source} ${check.stationId}: ${check.status}${check.error ? ` (${check.error})` : ""}`);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  run().catch(error => {
    console.error(`[Waves] ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
