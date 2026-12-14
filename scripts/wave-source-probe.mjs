#!/usr/bin/env node
// Erkundung (A7): Welche frei abrufbaren Wellenmessungen gibt es aktuell nahe den Favoriten-Revieren?
// Fragt den EMODnet-Physics-ERDDAP-Katalog ab und protokolliert jede Antwort, auch Fehler.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { throttledFetch } from "./sampler-retry.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = resolve(ROOT, "docs/data/waves/source-probe.json");
const SERVERS = (process.env.WAVE_PROBE_SERVERS || "https://nrt.cmems-du.eu/erddap,https://erddap.emodnet-physics.eu/erddap").split(",");
const STAC = [
  "https://stac.marine.copernicus.eu/metadata/INSITU_BAL_PHYBGCWAV_DISCRETE_MYNRT_013_032/cmems_obs-ins_bal_phybgcwav_mynrt_na_irr_202311--ext--latest/dataset.stac.json",
  "https://stac.marine.copernicus.eu/metadata/INSITU_IBI_PHYBGCWAV_DISCRETE_MYNRT_013_033/cmems_obs-ins_ibi_phybgcwav_mynrt_na_irr_202311--ext--latest/dataset.stac.json"
];
export const AREAS = {
  ostsee_favoriten: { lat: [53.8, 55.2], lon: [9.8, 13.0] },
  hanstholm: { lat: [56.3, 58.0], lon: [7.0, 10.0] },
  cadiz: { lat: [35.6, 36.9], lon: [-7.6, -5.4] },
  ohiggins: { lat: [-35.0, -33.5], lon: [-72.8, -71.5] }
};
const SEARCH_TERMS = ["VHM0", "sea_surface_wave_significant_height", "insitu nrt"];
const WAVE_VARS = ["VHM0", "VAVH", "VGHS", "VHZA", "SWHT"];

async function getJson(url) {
  const res = await throttledFetch(url, { signal: AbortSignal.timeout(60000) });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
  return JSON.parse(text);
}

const rowsOf = table => (table?.table?.rows || []).map(r =>
  Object.fromEntries(table.table.columnNames.map((c, i) => [c, r[i]])));

export function inArea(lat, lon, area) {
  return lat >= area.lat[0] && lat <= area.lat[1] && lon >= area.lon[0] && lon <= area.lon[1];
}

async function save(report) {
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(report, null, 1) + "\n");
}

async function main() {
  const report = { createdAt: new Date().toISOString(), servers: SERVERS, searches: [], datasets: [], hits: [], stac: [] };
  for (const url of STAC) {
    try {
      const res = await throttledFetch(url, { signal: AbortSignal.timeout(60000) });
      const text = await res.text();
      const entry = { url, status: res.status };
      try { const j = JSON.parse(text); entry.assets = Object.fromEntries(Object.entries(j.assets || {}).map(([k, a]) => [k, a.href])); entry.links = (j.links || []).map(l => l.href).slice(0, 20); }
      catch { entry.body = text.slice(0, 300); }
      report.stac.push(entry);
    } catch (e) { report.stac.push({ url, error: e.message }); }
  }
  await save(report);
  const since = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 19) + "Z";
  for (const ERDDAP of SERVERS) {
    const ids = new Map();
    for (const term of SEARCH_TERMS) {
      const url = `${ERDDAP}/search/index.json?page=1&itemsPerPage=1000&searchFor=${encodeURIComponent(term)}`;
      try {
        const rows = rowsOf(await getJson(url));
        report.searches.push({ server: ERDDAP, term, found: rows.length });
        for (const r of rows) if (r.tabledap) ids.set(r["Dataset ID"], r.Title);
      } catch (e) { report.searches.push({ server: ERDDAP, term, error: e.message.slice(0, 200) }); }
    }
    await save(report);
    for (const [id, title] of ids) {
      const entry = { server: ERDDAP, id, title };
      report.datasets.push(entry);
      try {
        const info = rowsOf(await getJson(`${ERDDAP}/info/${id}/index.json`));
        const vars = info.filter(r => r["Row Type"] === "variable").map(r => r["Variable Name"]);
        entry.variables = vars.slice(0, 60);
        const wave = WAVE_VARS.find(v => vars.includes(v));
        if (!wave || !vars.includes("latitude") || !vars.includes("longitude") || !vars.includes("time")) {
          entry.skipped = "keine Wellenhöhe/Koordinaten"; continue;
        }
        const platform = ["platform_code", "PLATFORMCODE", "platform_id", "station_id", "EP_PLATFORM_CODE"].find(v => vars.includes(v));
        for (const [area, box] of Object.entries(AREAS)) {
          const cols = ["time", "latitude", "longitude", wave, platform].filter(Boolean).join(",");
          const q = `${ERDDAP}/tabledap/${id}.json?${cols}&time>=${since}&latitude>=${box.lat[0]}&latitude<=${box.lat[1]}&longitude>=${box.lon[0]}&longitude<=${box.lon[1]}&${wave}!=NaN`;
          try {
            const rows = rowsOf(await getJson(q));
            const byPlatform = new Map();
            for (const r of rows) {
              const key = platform ? r[platform] : `${r.latitude},${r.longitude}`;
              const prev = byPlatform.get(key);
              if (!prev || r.time > prev.time) byPlatform.set(key, { ...r, count: (prev?.count || 0) + 1 });
              else prev.count++;
            }
            for (const [key, r] of byPlatform)
              report.hits.push({ server: ERDDAP, area, dataset: id, platform: key, latitude: r.latitude, longitude: r.longitude,
                variable: wave, latestTime: r.time, latestValue: r[wave], valuesLast3Days: r.count });
            (entry.areas ??= {})[area] = rows.length;
          } catch (e) { (entry.areas ??= {})[area] = /HTTP 404/.test(e.message) ? 0 : `Fehler: ${e.message.slice(0, 120)}`; }
        }
      } catch (e) { entry.error = e.message.slice(0, 200); }
      await save(report);
    }
  }
  await save(report);
  console.log(JSON.stringify({ searches: report.searches, stac: report.stac.map(x => ({ url: x.url, status: x.status, error: x.error })), datasets: report.datasets.length, hits: report.hits }, null, 1));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(e => { console.error(e); process.exitCode = 1; });
