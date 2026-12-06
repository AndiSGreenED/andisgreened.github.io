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

async function run() {
  const now = Date.now();
  const checkedAt = new Date(now).toISOString();
  const checks = [];
  const observations = [];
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
