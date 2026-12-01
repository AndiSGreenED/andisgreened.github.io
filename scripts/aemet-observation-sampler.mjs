#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseSpots, selectBenchmarkSpots } from "./forecast-benchmark.mjs";
import { distanceKm, mergeAemetHistory, normalizeAemetObservations } from "./aemet-observations.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const STATE_FILE = resolve(process.env.AEMET_STATE_FILE || resolve(ROOT, ".benchmark/aemet-observations.json"));
const ENDPOINT = "https://opendata.aemet.es/opendata/api/observacion/convencional/todas";

async function getJson(url, options = {}) {
  const response = await fetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(45000) });
  if (!response.ok) throw new Error(`AEMET request failed: HTTP ${response.status}`);
  return response.json();
}

export async function fetchAemetObservations(apiKey, request = getJson) {
  if (!apiKey) throw new Error("AEMET_API_KEY is required");
  const envelope = await request(ENDPOINT, { headers: { api_key: apiKey } });
  if (envelope?.estado !== 200 || typeof envelope.datos !== "string")
    throw new Error(`AEMET response does not contain a data URL (status ${envelope?.estado ?? "missing"})`);
  const url = new URL(envelope.datos);
  if (url.protocol !== "https:" || url.hostname !== "opendata.aemet.es" ||
      url.port || url.username || url.password)
    throw new Error("Unexpected AEMET data URL");
  return request(url.href);
}

async function run() {
  const html = await readFile(resolve(ROOT, "docs/index.html"), "utf8");
  const updates = JSON.parse(await readFile(resolve(ROOT, "docs/spot-updates.json"), "utf8"));
  const spots = selectBenchmarkSpots(parseSpots(html), updates.changes)
    .filter(spot => spot.favoriteGroup === "favorites_cadiz");
  const data = await fetchAemetObservations(process.env.AEMET_API_KEY);
  const rows = normalizeAemetObservations(data, spots);
  if (!rows.length) throw new Error("AEMET returned no usable wind observations within 25 km of Cádiz favorites");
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
  run().catch(error => {
    console.error(`[AEMET] ${error.message}`);
    process.exitCode = 1;
  });
}
