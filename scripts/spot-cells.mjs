#!/usr/bin/env node
// Anforderung A2: eine Zellregel für App, Tagesbenchmark und RUC-Sammler.
// Grundlage ist das Gitter-Audit (docs/data/grid-audit.json). Daraus entsteht die feste Zuordnung
// docs/data/spot-cells.json, die die Sammler lesen – ohne eigene Zusatzabfragen (A10).
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const SPOT_CELLS_FILE = resolve(ROOT, "docs/data/spot-cells.json");
export const CELL_RULE = "A2-v1";
export const COASTAL_MAX_KM = 8;
// Modelle mit feinem Gitter kennen Binnenseen als Wasserzellen; grobe Modelle nehmen dort den Landpunkt (wie die App).
export const FINE_MODELS = new Set(["icon_seamless", "icon_d2", "dmi_harmonie_arome_europe", "dwd_icon_d2_ruc_native"]);
const QUALITY_ORDER = ["A", "B", "C", "L"];

// Wortgleich mit docs/index.html (inlandWater); scripts/grid-audit.test.mjs prüft die Übereinstimmung.
export function appInlandWater(s) {
  const name = s.name || "", area = s.area || "", type = s.type || "";
  return /(see|sø)(\s|$)|plas\b|großes meer|\blake\b|\blac\s+(?:de|du|des)\b|\blago\b|\btalsperre\b|\bstausee\b|\breservoir\b|\bbecken\b|\bbinnensee\b|\brietvlei\b|\bearnewald\b/i.test(name)
    || /\b(?:ijsselmeer|markermeer|veluwemeer|grevelingenmeer|steinhuder meer)\b/i.test(area)
    || /\briver\b/i.test(type)
    || (/\b(?:rio|río)\b/i.test(name) && !/\bwave\b/i.test(type));
}

// Abstufung (Entscheidung 14.12.2026): Meereszelle bis 8 km A, bis 12 km B, weiter C, sonst Landzelle L.
export function cellQuality(selection, seaKm) {
  if (selection !== "sea" || !Number.isFinite(seaKm)) return "L";
  return seaKm <= 8 ? "A" : seaKm <= 12 ? "B" : "C";
}

export function worstQuality(qualities) {
  const known = qualities.filter(q => QUALITY_ORDER.includes(q));
  return known.length ? known.reduce((a, b) => QUALITY_ORDER.indexOf(b) > QUALITY_ORDER.indexOf(a) ? b : a) : null;
}

export function cellPlan(entry, model) {
  if (!entry) return null;
  const sea = entry.coastal && (FINE_MODELS.has(model) || !entry.inlandWater);
  const selection = sea ? "sea" : "land";
  return { selection, quality: cellQuality(selection, entry.seaKm?.[model]) };
}

// Küstenspots, die das Namensmuster der Regionen nicht erkennt (z. B. Norddorf/Amrum, Januskopf/Norderney),
// kommen in die passende Küstenregion. Echte See: Die grobe ECMWF-Meereszelle unterscheidet sich vom Landpunkt
// (bei Flüssen und Binnenseen liefert Open-Meteo für ECMWF dieselbe Zelle).
export function effectiveRegion(region, entry, lat, lon) {
  if (region !== "inland" || !entry?.coastal || entry.inlandWater || !entry.realSea || !(lat >= 53.2)) return region;
  return lon < 9.6 ? "north_sea" : "baltic";
}

export function buildSpotCells(audit) {
  const spots = {};
  for (const s of audit.spots || []) {
    const key = `${Number(s.lat).toFixed(5)},${Number(s.lon).toFixed(5)}`;
    const seaKm = {}, landKm = {};
    for (const [model, m] of Object.entries(s.models || {})) {
      if (Number.isFinite(m.seaKm)) seaKm[model] = m.seaKm;
      if (Number.isFinite(m.landKm)) landKm[model] = m.landKm;
    }
    const ecmwf = s.models?.ecmwf_ifs025;
    spots[key] = {
      name: s.name, coastal: !!s.appCoastal, inlandWater: !!s.inlandWater,
      realSea: !!ecmwf && Number.isFinite(ecmwf.seaKm) && ecmwf.seaKm !== ecmwf.landKm,
      seaKm, landKm
    };
  }
  return { schemaVersion: 1, cellRule: CELL_RULE, source: "docs/data/grid-audit.json", auditCreatedAt: audit.createdAt, spots };
}

export async function loadSpotCells(path = SPOT_CELLS_FILE) {
  try {
    const data = JSON.parse(await readFile(path, "utf8"));
    return data?.cellRule === CELL_RULE && data.spots ? data : null;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const audit = JSON.parse(await readFile(resolve(ROOT, "docs/data/grid-audit.json"), "utf8"));
  if (!audit.complete) throw new Error("Grid audit is incomplete; spot cells are not regenerated");
  const cells = buildSpotCells(audit);
  await writeFile(SPOT_CELLS_FILE, JSON.stringify(cells, null, 1) + "\n");
  console.log(`[Cells] ${Object.keys(cells.spots).length} spots written (${CELL_RULE}).`);
}
