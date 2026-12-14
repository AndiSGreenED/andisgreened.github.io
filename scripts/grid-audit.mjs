#!/usr/bin/env node
// Gitterpunkt-Audit (Anforderung A2 in ANFORDERUNGEN.md).
// Prüft je Spot und Modell, welchen Open-Meteo-Gitterpunkt die App, der Tagesbenchmark
// und der RUC-Sammler tatsächlich verwenden, und ob diese Pfade dieselbe Zelle nutzen.
// Die Regeln der drei Pfade sind hier bewusst nachgebildet und per Test an den Quelltext gebunden.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseSpots, regionForSpot, selectBenchmarkSpots } from "./forecast-benchmark.mjs";
import { throttledFetch } from "./sampler-retry.mjs";
import { appInlandWater, buildSpotCells, FINE_MODELS, SPOT_CELLS_FILE } from "./spot-cells.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_FILE = resolve(process.env.GRID_AUDIT_OUT || resolve(ROOT, "docs/data/grid-audit.json"));
const OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast";
// bis 50 Orte je Abfrage, Open-Meteo erlaubt rund 600 Ortsabrufe je Minute
const REQUEST_PAUSE_MS = 12000;
const CHUNK = 50;

// App: Küstenspot = ICON-Wasserzelle höchstens 8 km entfernt (docs/index.html, 5.17.0)
export const APP_COASTAL_MAX_KM = 8;
// App: ICON-D2 und DMI nur mit Meereszelle innerhalb 8 km (EXTRA_MODELS.maxCell)
export const APP_EXTRA_MAX_KM = 8;
export const AUDIT_MODELS = [
  "icon_seamless", "icon_d2", "dmi_harmonie_arome_europe",
  "ecmwf_ifs025", "gfs_seamless", "dwd_icon_d2_ruc_native"
];
const APP_BASE_MODELS = new Set(["icon_seamless", "gfs_seamless", "ecmwf_ifs025"]);
const APP_EXTRA_MODELS = new Set(["icon_d2", "dmi_harmonie_arome_europe"]);
export const SELECTIONS = ["sea", "land", "nearest"];

export function distanceKm(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export { appInlandWater };

const cellKey = cell => cell ? `${cell.latitude.toFixed(4)},${cell.longitude.toFixed(4)}` : null;

// Welche Auswahl ("sea" | "land") verwendet ein Pfad für dieses Modell?
// null = Pfad nutzt das Modell für diesen Spot nicht.
export function appSelection(spot, model, iconSeaDistanceKm, modelSeaDistanceKm) {
  const coastal = Number.isFinite(iconSeaDistanceKm) && iconSeaDistanceKm <= APP_COASTAL_MAX_KM;
  if (APP_BASE_MODELS.has(model)) {
    if (model === "icon_seamless") return coastal ? "sea" : "land";
    return coastal && !appInlandWater(spot) ? "sea" : "land";
  }
  if (APP_EXTRA_MODELS.has(model))
    return Number.isFinite(modelSeaDistanceKm) && modelSeaDistanceKm <= APP_EXTRA_MAX_KM ? "sea" : null;
  return null; // RUC ist in der App nicht vorhanden
}

// Seit A2 (14.12.2026) nutzen Benchmark und RUC dieselbe Regel: Küstenspot → Meereszelle,
// grobe Modelle an Binnengewässern → Landpunkt, sonst Landpunkt (scripts/spot-cells.mjs).
export function a2Selection(spot, model, iconSeaDistanceKm) {
  const coastal = Number.isFinite(iconSeaDistanceKm) && iconSeaDistanceKm <= APP_COASTAL_MAX_KM;
  return coastal && (FINE_MODELS.has(model) || !appInlandWater(spot)) ? "sea" : "land";
}

export const RUC_SELECTION = "a2";

// Ein Modell-Abruf je Auswahl liefert eine Zelle; daraus folgt die Art der "nearest"-Zelle.
export function classifyNearest(cells) {
  const sea = cellKey(cells.sea), land = cellKey(cells.land), nearest = cellKey(cells.nearest);
  if (!nearest) return "unknown";
  if (sea && sea === land) return nearest === sea ? "same" : "unknown";
  if (nearest === sea) return "sea";
  if (nearest === land) return "land";
  return "unknown";
}

export function auditSpot(spot, cellsByModel) {
  const out = { name: spot.name, region: spot.region, lat: spot.lat, lon: spot.lon,
    inBenchmark: !!spot.inBenchmark, inlandWater: appInlandWater(spot), models: {} };
  const dist = cell => cell ? Number(distanceKm(spot.lat, spot.lon, cell.latitude, cell.longitude).toFixed(2)) : null;
  const iconSeaKm = dist(cellsByModel.icon_seamless?.sea);
  out.appCoastal = Number.isFinite(iconSeaKm) && iconSeaKm <= APP_COASTAL_MAX_KM;
  for (const model of AUDIT_MODELS) {
    const cells = cellsByModel[model];
    if (!cells) continue;
    const nearestKind = classifyNearest(cells);
    const cellFor = sel => sel === "nearest"
      ? cellKey(cells.nearest)
      : sel ? cellKey(cells[sel]) : null;
    const app = appSelection(spot, model, iconSeaKm, dist(cells.sea));
    const bench = spot.inBenchmark && model !== "dwd_icon_d2_ruc_native" ? a2Selection(spot, model, iconSeaKm) : null;
    const ruc = spot.inBenchmark && model === "dwd_icon_d2_ruc_native" ? a2Selection(spot, model, iconSeaKm) : null;
    const used = { app: cellFor(app), benchmark: cellFor(bench), ruc: cellFor(ruc) };
    const keys = Object.values(used).filter(Boolean);
    out.models[model] = {
      seaKm: dist(cells.sea), landKm: dist(cells.land), nearestKm: dist(cells.nearest), nearestKind,
      selection: { app, benchmark: bench, ruc },
      cell: used,
      // Bewertet wird, ob die Pfade einer Küsten-Anforderung folgen: Küstenspot → Meereszelle.
      usesSeaCell: Object.fromEntries(Object.entries(used).map(([path, key]) =>
        [path, key ? key === cellKey(cells.sea) : null])),
      consistent: new Set(keys).size <= 1
    };
  }
  return out;
}

export function summarize(spots) {
  const findings = [];
  for (const spot of spots) {
    for (const [model, m] of Object.entries(spot.models)) {
      for (const path of ["app", "benchmark", "ruc"]) {
        if (m.usesSeaCell[path] === false && spot.appCoastal && !spot.inlandWater)
          findings.push({ spot: spot.name, region: spot.region, model, path,
            issue: "Küstenspot ohne Meereszelle", selection: m.selection[path],
            usedKm: path === "ruc" ? m.nearestKm : m.landKm, seaKm: m.seaKm });
      }
      if (m.seaKm !== null && m.seaKm > APP_COASTAL_MAX_KM && spot.appCoastal && m.selection.benchmark === "sea")
        findings.push({ spot: spot.name, region: spot.region, model, path: "benchmark",
          issue: `Meereszelle weiter als ${APP_COASTAL_MAX_KM} km`, seaKm: m.seaKm });
    }
    if (spot.inBenchmark && spot.region !== "inland" && !spot.appCoastal)
      findings.push({ spot: spot.name, region: spot.region, path: "benchmark",
        issue: "Benchmark wertet als Küste, App als Binnen" });
    if (spot.inBenchmark && spot.region === "inland" && spot.appCoastal && !spot.inlandWater)
      findings.push({ spot: spot.name, region: spot.region, path: "benchmark",
        issue: "App wertet als Küste, Benchmark als Binnen (Landzelle)" });
  }
  const count = (pred) => findings.filter(pred).length;
  return {
    spots: spots.length,
    benchmarkSpots: spots.filter(s => s.inBenchmark).length,
    coastalSpots: spots.filter(s => s.appCoastal && !s.inlandWater).length,
    findings: findings.length,
    rucWithoutSeaCell: count(f => f.path === "ruc"),
    benchmarkWithoutSeaCell: count(f => f.path === "benchmark" && f.issue === "Küstenspot ohne Meereszelle"),
    appWithoutSeaCell: count(f => f.path === "app"),
    regionMismatch: count(f => /wertet/.test(f.issue)),
    findingsList: findings
  };
}

export function auditSpotList(rawSpots, updates = {}) {
  const benchmarkKeys = new Set(selectBenchmarkSpots(rawSpots, updates).map(s => s.key));
  const seen = new Set();
  return rawSpots.flatMap(raw => {
    const u = updates[raw.name];
    const lat = Number(Number.isFinite(u?.lat) ? u.lat : raw.lat);
    const lon = Number(Number.isFinite(u?.lon) ? u.lon : raw.lon);
    // Gebiet: Vereinigung der ICON-D2- und DMI-Gebiete aus docs/index.html (EXTRA_MODELS.box), damit auch
    // Dänemark, die Niederlande und Belgien geprüft werden.
    if (!((lat >= 46 && lat <= 58 && lon >= 2 && lon <= 18) || (lat >= 50 && lat <= 66 && lon >= 3 && lon <= 18))) return [];
    const key = `${lat.toFixed(5)},${lon.toFixed(5)}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ name: raw.name, area: raw.area, type: raw.type, lat, lon, key,
      region: regionForSpot(raw), inBenchmark: benchmarkKeys.has(key) }];
  });
}

async function fetchCells(spots, model, selection) {
  const url = new URL(OPEN_METEO_URL);
  url.searchParams.set("latitude", spots.map(s => s.lat).join(","));
  url.searchParams.set("longitude", spots.map(s => s.lon).join(","));
  url.searchParams.set("hourly", "wind_speed_10m");
  url.searchParams.set("models", model);
  url.searchParams.set("forecast_days", "1");
  url.searchParams.set("cell_selection", selection);
  let res;
  for (let attempt = 0; ; attempt++) {
    try {
      res = await throttledFetch(url, { signal: AbortSignal.timeout(60000) });
    } catch (error) {
      if (attempt >= 3) throw new Error(`${model}/${selection}: ${error.cause?.code || error.message}`);
      await new Promise(r => setTimeout(r, 30000 * (attempt + 1)));
      continue;
    }
    // Open-Meteo zählt jeden Ort als Abruf (Limit je Minute): bei 429 eine Minute warten.
    if (res.status !== 429 || attempt >= 3) break;
    const retryAfter = Number(res.headers.get("Retry-After"));
    await new Promise(r => setTimeout(r, (Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 65) * 1000));
  }
  if (!res.ok) throw new Error(`${model}/${selection}: HTTP ${res.status}`);
  const data = await res.json();
  const list = Array.isArray(data) ? data : [data];
  if (list.length !== spots.length) throw new Error(`${model}/${selection}: ${list.length} statt ${spots.length} Orte`);
  return list.map(x => Number.isFinite(x?.latitude) ? { latitude: x.latitude, longitude: x.longitude, elevation: x.elevation } : null);
}

async function main() {
  const html = await readFile(resolve(ROOT, "docs/index.html"), "utf8");
  const updates = JSON.parse(await readFile(resolve(ROOT, "docs/spot-updates.json"), "utf8")).changes || {};
  const spots = auditSpotList(parseSpots(html), updates);
  const cells = spots.map(() => ({}));
  const errors = [];
  const writeReport = async (complete) => {
    const audited = spots.map((spot, i) => auditSpot(spot, cells[i]));
    const report = { schemaVersion: 1, createdAt: new Date().toISOString(), complete, source: "Open-Meteo",
      rules: { appCoastalMaxKm: APP_COASTAL_MAX_KM, appExtraMaxKm: APP_EXTRA_MAX_KM,
        benchmark: "A2: Küstenspot → sea, sonst land", ruc: "A2: Küstenspot → sea, sonst land" },
      errors, summary: summarize(audited), spots: audited };
    await mkdir(dirname(OUT_FILE), { recursive: true });
    await writeFile(OUT_FILE, JSON.stringify(report, null, 1) + "\n");
    return report;
  };
  // ICON zuerst: davon hängt ab, ob ein Spot als Küste gilt. "nearest" nutzt nur der RUC-Sammler.
  for (const model of AUDIT_MODELS) {
    const selections = model === "dwd_icon_d2_ruc_native" ? SELECTIONS : ["sea", "land"];
    for (const selection of selections) {
      for (let c = 0; c < spots.length; c += CHUNK) {
        const chunk = spots.slice(c, c + CHUNK);
        try {
          const got = await fetchCells(chunk, model, selection);
          got.forEach((cell, i) => { (cells[c + i][model] ??= {})[selection] = cell; });
        } catch (error) { errors.push(error.message); }
        await writeReport(false); // Zwischenstand, falls der Lauf abbricht
        await new Promise(r => setTimeout(r, REQUEST_PAUSE_MS));
      }
    }
  }
  const report = await writeReport(errors.length === 0);
  // A2: vollständiges Audit erneuert die feste Zellzuordnung für die Sammler.
  if (report.complete) await writeFile(SPOT_CELLS_FILE, JSON.stringify(buildSpotCells(report), null, 1) + "\n");
  const { findingsList, ...short } = report.summary;
  console.log(JSON.stringify({ errors, ...short }, null, 1));
  if (errors.length) process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
  main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
