#!/usr/bin/env node
// Stationsvalidierung (Anforderungen V1–V6 in ANFORDERUNGEN.md)
//
// Vorhersage und Messung immer am selben Ort: an der Messstation.
//   collect  – Modellläufe (Open-Meteo Single Runs API) und Messungen roh und dauerhaft ablegen
//   evaluate – alles aus den Rohdaten neu berechnen; es gibt keine fortgeschriebenen Summen.
//              Eine geänderte Auswertung verlangt deshalb nie einen Neustart der Sammlung.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = resolve(process.env.VALIDATION_DIR || resolve(ROOT, ".validation"));
const OUT_FILE = resolve(process.env.VALIDATION_OUT || resolve(ROOT, "docs/data/station-validation.json"));
const HOUR = 3600000, DAY = 24 * HOUR;
export const MAX_LEAD = 48, HOURLY_LEAD = 12;
export const MIN_DAYS = 21, MIN_SAMPLES = 200;

// Orte: nur Stationen mit nachgewiesenen Windwerten. spots = Favoriten, für die die Station repräsentativ ist.
export const STATIONS = [
  { id: "06101", name: "Bastorf-Kägsdorf", source: "dwd", lat: 54.1323, lon: 11.6719, group: "ostsee", spots: ["Kägsdorf", "Kühlungsborn"] },
  { id: "05516", name: "Westermarkelsdorf (Fehmarn)", source: "dwd", lat: 54.53, lon: 11.07, group: "ostsee", spots: ["Altenteil"] },
  { id: "05877", name: "Putlos", source: "dwd", lat: 54.316, lon: 10.8002, group: "ostsee", spots: ["Dazendorf", "Heiligenhafen"] },
  { id: "03897", name: "Pelzerhaken", source: "dwd", lat: 54.08, lon: 10.88, group: "ostsee", spots: ["Dahmeshöved", "Kellenhusen Südstrand", "Kellenhusen Nordstrand"] },
  { id: "04271", name: "Warnemünde", source: "dwd", lat: 54.18, lon: 12.08, group: "ostsee", spots: [] },
  { id: "06097", name: "Darßer Ort", source: "dwd", lat: 54.4738, lon: 12.5014, group: "ostsee", spots: [] },
  { id: "03032", name: "List auf Sylt", source: "dwd", lat: 55.02, lon: 8.42, group: "nordsee", spots: [] },
  { id: "04393", name: "St. Peter-Ording", source: "dwd", lat: 54.33, lon: 8.6, group: "nordsee", spots: [] },
  { id: "06021", name: "Hanstholm", source: "dmi", lat: 57.1248, lon: 8.6023, group: "hanstholm", spots: ["Hanstholm Middles", "Hanstholm Fischfabrik"] },
  { id: "5995B", name: "Vejer de la Frontera", source: "aemet", lat: 36.245361, lon: -5.965301, group: "cadiz", spots: ["Conil de la Frontera"] },
  { id: "5996B", name: "Barbate", source: "aemet", lat: 36.184722, lon: -5.909444, group: "cadiz", spots: ["Bolonia"] },
  { id: "6001", name: "Tarifa", source: "aemet", lat: 36.014396, lon: -5.597174, group: "cadiz", spots: [] },
  // Nachträglich aufgenommen (30.12.2026); AEMET-Messwerte liegen ab 01.12.2026 vor, ältere Läufe wären ohne Nutzen
  { id: "5972Y", name: "San Fernando", source: "aemet", lat: 36.462883, lon: -6.206294, group: "cadiz", since: "2026-11-28", spots: [] }
];
export const GROUP_NAMES = { ostsee: "Ostsee", nordsee: "Nordsee", hanstholm: "Hanstholm", cadiz: "Conil/Bolonia" };

// delayH: Zeit vom Modellstart bis zur Verfügbarkeit (meta.json, gemessen 22.12.2026, aufgerundet). Ein Lauf zählt
// erst ab dann. "icon_seamless" ist im deutschen Gebiet ICON-D2 und enthält dort die ersten ~27 h RUC.
export const MODELS = {
  icon_seamless: { name: "ICON (D2/RUC)", every: 3, delayH: 1.5, areas: ["north", "south"], delayBySouth: 5.5 },
  dmi_harmonie_arome_europe: { name: "DMI", every: 3, delayH: 3, areas: ["north"] },
  ecmwf_ifs025: { name: "ECMWF", every: 6, delayH: 8, areas: ["north", "south"] },
  gfs_seamless: { name: "GFS", every: 6, delayH: 5.5, areas: ["north", "south"] }
};
// V6: Die App rechnet in Deutschland zusätzlich mit DWD MOSMIX (über Bright Sky). Dafür gibt es kein Archiv alter
// Vorhersagen; gesammelt wird seit 23.12.2026 an denselben Stationen. Die Zeit gilt ab der vollen Stunde nach dem Abruf.
export const MOSMIX = "dwd_mosmix";
const SCHEDULE = { ...MODELS, [MOSMIX]: { name: "DWD MOSMIX", every: 6, delayH: 0 } };
const areaOf = station => station.group === "cadiz" ? "south" : "north";
export const delayOf = (model, area) => (area === "south" && SCHEDULE[model].delayBySouth) || SCHEDULE[model].delayH;
export const modelsFor = area => Object.keys(MODELS).filter(m => MODELS[m].areas.includes(area));
const RUN_HOURS = 63; // 48 h Vorlauf plus Alter des ältesten noch gültigen Laufs

const sleep = ms => new Promise(r => setTimeout(r, ms));
const readJson = async (path, fallback) => {
  try { return JSON.parse(await readFile(path, "utf8")); }
  catch (error) { if (error.code === "ENOENT") return fallback; throw error; }
};
const saveJson = async (path, data) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(data) + "\n");
};
const dayOf = ms => new Date(ms).toISOString().slice(0, 10);

// ---------- Sammeln ----------

export function wantedRuns(nowMs, days) {
  const runs = [];
  for (const area of ["north", "south"]) {
    for (const model of modelsFor(area)) {
      const step = MODELS[model].every * HOUR;
      for (let t = Math.floor((nowMs - delayOf(model, area) * HOUR) / step) * step; t >= nowMs - days * DAY; t -= step)
        runs.push({ area, model, init: t });
    }
  }
  return runs.sort((a, b) => b.init - a.init);
}
export const runKey = r => `${r.model}|${r.area}|${new Date(r.init).toISOString().slice(11, 13)}`;

// Startzeiten werden reserviert: Auch bei parallelen Abfragen liegen zwei Starts nie dichter als 3 s (A9)
let nextStart = 0;
export function reserveStart(nowMs, pauseMs) {
  const start = Math.max(nowMs, nextStart);
  nextStart = start + Math.max(pauseMs, 3000);
  return start;
}
async function getJson(url, pauseMs) {
  for (let attempt = 1; ; attempt++) {
    await sleep(reserveStart(Date.now(), pauseMs) - Date.now());
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(90000) });
      const text = await response.text();
      if (response.ok) return JSON.parse(text);
      const error = Object.assign(new Error(`HTTP ${response.status}: ${text.slice(0, 200)}`), { status: response.status, body: text });
      if (response.status < 500 && response.status !== 429) throw Object.assign(error, { final: true });
      throw error;
    } catch (error) {
      if (error.final || error.status === 429 || attempt >= 3) throw error;
      await sleep(20000);
    }
  }
}

// Dauerhaft fehlende Läufe merken, damit sie weder ständig neu abgefragt werden noch das Nachladen blockieren (V5)
export function failedEntry(known, error, ageMs) {
  if (error.status === 429 || ageMs < 2 * DAY) return null; // Limit oder frischer Lauf: einfach später erneut
  if (error.status === 400) return { missing: true };
  const fails = (known?.fails ?? 0) + 1;
  return fails >= 3 ? { missing: true, reason: error.message.slice(0, 120) } : { fails };
}

// Welche Stationen fehlen in einem Lauf noch? Neue Stationen werden ergänzt, Vorhandenes bleibt unangetastet.
export function stationsToLoad(run, known, stations = STATIONS) {
  if (known?.missing) return [];
  return stations.filter(s => areaOf(s) === run.area && !(s.since && run.init < Date.parse(s.since)) &&
    !known?.s?.[s.id] && !known?.late?.[s.id]?.missing);
}

async function collectRuns(nowMs, { days, budget, minutes, parallel }) {
  const deadline = Date.now() + minutes * 60000;
  const files = new Map();
  const load = async day => {
    if (!files.has(day)) files.set(day, readJson(resolve(DATA, "runs", `${day}.json`), {}).then(data => ({ dirty: false, data })));
    return files.get(day);
  };
  const save = async () => {
    for (const [day, pending] of files) { const f = await pending; if (f.dirty) { await saveJson(resolve(DATA, "runs", `${day}.json`), f.data); f.dirty = false; } }
  };
  let used = 0, fetched = 0, open = 0, failure = null;
  const queue = wantedRuns(nowMs, days);
  const loadRun = async run => {
    const file = await load(dayOf(run.init)), key = runKey(run);
    const known = file.data[key];
    const stations = stationsToLoad(run, known);
    if (!stations.length) return;
    if (failure || Date.now() > deadline || used + stations.length > budget) { open++; return; }
    const url = new URL("https://single-runs-api.open-meteo.com/v1/forecast");
    const params = { latitude: stations.map(s => s.lat), longitude: stations.map(s => s.lon), hourly: "wind_speed_10m,wind_direction_10m",
      wind_speed_unit: "kn", timezone: "UTC", cell_selection: "nearest", models: run.model,
      run: new Date(run.init).toISOString().slice(0, 16), forecast_hours: RUN_HOURS };
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, String(value));
    used += stations.length; // jeder Ort zählt als Abruf
    try {
      const data = await getJson(url, stations.length * 750); // höchstens 4.800 Orte je Stunde (Limit 5.000)
      const list = Array.isArray(data) ? data : [data];
      if (list.length !== stations.length) throw new Error(`expected ${stations.length} locations, received ${list.length}`);
      const entry = { s: { ...known?.s }, d: { ...known?.d }, cell: { ...known?.cell }, ...(known?.late ? { late: known.late } : {}) };
      list.forEach((location, i) => {
        const start = Date.parse(`${location.hourly.time[0]}Z`);
        if (start !== run.init) throw new Error(`unexpected start ${location.hourly.time[0]}`);
        const trim = values => { const v = values.map(x => Number.isFinite(x) ? x : null); while (v.length && v.at(-1) === null) v.pop(); return v; };
        entry.s[stations[i].id] = trim(location.hourly.wind_speed_10m);
        entry.d[stations[i].id] = trim(location.hourly.wind_direction_10m);
        entry.cell[stations[i].id] = [Number(location.latitude.toFixed(3)), Number(location.longitude.toFixed(3))];
      });
      file.data[key] = entry; file.dirty = true; fetched++;
    } catch (error) {
      console.warn(`[Runs] ${dayOf(run.init)} ${key}: ${error.message}`);
      const entry = failedEntry(known?.s ? known.late?.[stations[0].id] : known, error, nowMs - run.init);
      if (entry) {
        // Ein Fehler beim Ergänzen darf den schon gespeicherten Lauf nie ersetzen
        file.data[key] = known?.s ? { ...known, late: { ...known.late, ...Object.fromEntries(stations.map(s => [s.id, entry])) } } : entry;
        file.dirty = true;
      }
      if (!entry?.missing) open++;
      // A9: Limit oder Ausfall nach 3 Versuchen: Rest im nächsten 3-h-Fenster, statt weiter anzufragen
      if (error.status !== 400) failure = error.message;
    }
  };
  // Ältere ICON-Läufe brauchen beim Anbieter rund 30 s; deshalb laufen wenige Abfragen gleichzeitig
  await Promise.all(Array.from({ length: parallel }, async () => {
    for (let run = queue.shift(); run; run = queue.shift()) await loadRun(run);
  }));
  await save();
  console.log(`[Runs] ${fetched} neu geladen, ${used} Ortsabrufe, noch offen: ${open}`);
  return { fetched, used, open, failure };
}

const hourKey = ms => new Date(ms).toISOString().slice(0, 13);

async function collectObservations(nowMs, days) {
  const state = await readJson(resolve(DATA, "obs-state.json"), {});
  const months = new Map();
  const put = async (station, ms, speed, direction) => {
    const month = dayOf(ms).slice(0, 7);
    if (!months.has(month)) months.set(month, await readJson(resolve(DATA, "obs", `${month}.json`), {}));
    (months.get(month)[station] ??= {})[hourKey(ms)] = [Number(speed.toFixed(1)), Number.isFinite(direction) ? Math.round(direction) : null];
  };
  const errors = [];
  for (const station of STATIONS.filter(s => s.source !== "aemet")) {
    // Neu ab 4 Tage zurück (Stationen liefern bis zu 2 Tage später), einmalig die ganze Vorgeschichte
    const from = state[station.id]?.backfilledDays >= days ? nowMs - 4 * DAY : nowMs - days * DAY;
    try {
      let count = 0;
      for (let a = Date.parse(dayOf(from)); a < nowMs; a += 10 * DAY) {
        const b = Math.min(a + 10 * DAY, Date.parse(dayOf(nowMs)) + DAY);
        if (station.source === "dwd") {
          const data = await getJson(`https://api.brightsky.dev/weather?dwd_station_id=${station.id}&date=${dayOf(a)}&last_date=${dayOf(b)}&units=dwd&tz=UTC`, 3000);
          for (const row of data.weather ?? []) {
            const t = Date.parse(row.timestamp);
            if (Number.isFinite(row.wind_speed) && t <= nowMs) { await put(station.id, t, row.wind_speed / 1.852, row.wind_direction); count++; }
          }
        } else {
          const byTime = new Map();
          for (const parameter of ["wind_speed", "wind_dir"]) {
            const data = await getJson(`https://opendataapi.dmi.dk/v2/metObs/collections/observation/items?stationId=${station.id}&parameterId=${parameter}&datetime=${dayOf(a)}T00:00:00Z/${dayOf(b)}T00:00:00Z&limit=10000`, 3000);
            for (const f of data.features ?? []) {
              if (!f.properties.observed.endsWith(":00:00Z")) continue; // volle Stunde, wie die Vorhersage
              const t = Date.parse(f.properties.observed);
              byTime.set(t, { ...byTime.get(t), [parameter]: f.properties.value });
            }
          }
          for (const [t, v] of byTime) if (Number.isFinite(v.wind_speed)) { await put(station.id, t, v.wind_speed * 1.943844, v.wind_dir); count++; }
        }
      }
      state[station.id] = { backfilledDays: Math.max(days, state[station.id]?.backfilledDays ?? 0), checkedAt: new Date(nowMs).toISOString(), count };
    } catch (error) { errors.push(`${station.name}: ${error.message}`); }
  }
  const aemet = await readJson(resolve(ROOT, ".benchmark/aemet-observations.json"), null);
  const ids = new Set(STATIONS.filter(s => s.source === "aemet").map(s => s.id));
  for (const row of aemet?.observations ?? [])
    if (ids.has(row.stationCode) && Number.isFinite(row.windKnots)) await put(row.stationCode, Date.parse(row.timestamp), row.windKnots, row.direction);
  for (const [month, data] of months) await saveJson(resolve(DATA, "obs", `${month}.json`), data);
  await saveJson(resolve(DATA, "obs-state.json"), state);
  for (const error of errors) console.warn(`[Messung] ${error}`);
  return errors;
}

// Nur künftige Stunden und nur Vorhersagen: Bright Sky mischt sonst Messungen darunter
export function mosmixSeries(data, issueMs) {
  const forecast = new Set((data.sources ?? []).filter(x => x.observation_type === "forecast").map(x => x.id));
  const speeds = Array(RUN_HOURS).fill(null);
  for (const row of data.weather ?? []) {
    const k = (Date.parse(row.timestamp) - issueMs) / HOUR;
    if (Number.isInteger(k) && k >= 0 && k < RUN_HOURS && forecast.has(row.source_id) && Number.isFinite(row.wind_speed))
      speeds[k] = Number((row.wind_speed / 1.852).toFixed(1));
  }
  return speeds;
}

async function collectMosmix(nowMs) {
  const issue = Math.ceil(nowMs / HOUR) * HOUR, path = resolve(DATA, "mosmix", `${dayOf(issue)}.json`);
  const day = await readJson(path, {}), entry = {}, errors = [];
  for (const station of STATIONS.filter(s => s.source === "dwd")) {
    try {
      const iso = ms => new Date(ms).toISOString().slice(0, 16) + "Z";
      const data = await getJson(`https://api.brightsky.dev/weather?dwd_station_id=${station.id}&date=${iso(issue)}&last_date=${iso(issue + RUN_HOURS * HOUR)}&units=dwd&tz=UTC`, 3000);
      const speeds = mosmixSeries(data, issue);
      if (speeds.some(Number.isFinite)) entry[station.id] = speeds; else errors.push(`MOSMIX ${station.name}: keine Vorhersage`);
    } catch (error) { errors.push(`MOSMIX ${station.name}: ${error.message}`); }
  }
  if (Object.keys(entry).length) { day[new Date(issue).toISOString().slice(11, 13)] = entry; await saveJson(path, day); }
  for (const error of errors) console.warn(`[Messung] ${error}`);
  return errors;
}

// ---------- Auswerten ----------

export function latestRun(inits, issueMs, delayH) {
  // inits aufsteigend; neuester Lauf, der zum Zeitpunkt der Vorhersage schon verfügbar war
  const limit = issueMs - delayH * HOUR;
  let lo = 0, hi = inits.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (inits[mid] <= limit) lo = mid + 1; else hi = mid; }
  return lo ? inits[lo - 1] : null;
}

const median = values => { const s = [...values].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// Gemeinsame Fälle: je Messstunde und Vorlauf nur, wenn alle Modelle eine Vorhersage haben (V2).
export function buildCases(station, runs, observations, models = modelsFor(areaOf(station))) {
  const area = areaOf(station), cases = [];
  const inits = Object.fromEntries(models.map(m => [m, [...(runs[m]?.keys() ?? [])].sort((a, b) => a - b)]));
  for (const [key, [actual]] of Object.entries(observations)) {
    const target = Date.parse(`${key}:00:00Z`);
    for (let lead = 1; lead <= MAX_LEAD; lead++) {
      const values = [];
      for (const model of models) {
        const init = latestRun(inits[model], target - lead * HOUR, delayOf(model, area));
        // Fehlt ein Lauf im Archiv, nicht auf einen viel älteren ausweichen
        const tooOld = init === null || target - lead * HOUR - init > (delayOf(model, area) + SCHEDULE[model].every + 0.01) * HOUR;
        const at = (target - init) / HOUR, speeds = tooOld ? [] : runs[model].get(init);
        // DWD meldet das Mittel der vergangenen Stunde, DMI und AEMET 10-min-Mittel zur vollen Stunde
        const value = station.source === "dwd" ? (speeds[at - 1] + speeds[at]) / 2 : speeds[at];
        if (tooOld || !Number.isFinite(value) || speeds[at - 1] === null) break;
        values.push(value);
      }
      if (values.length === models.length) cases.push({ target, lead, actual, values });
    }
  }
  return { models, cases };
}

export function errorTable(models, cases) {
  const table = Object.fromEntries([...models, "median"].map(m => [m, Array.from({ length: MAX_LEAD }, () => ({ n: 0, abs: 0, bias: 0 }))]));
  for (const c of cases) {
    const add = (name, value) => { const cell = table[name][c.lead - 1]; cell.n++; cell.abs += Math.abs(value - c.actual); cell.bias += value - c.actual; };
    models.forEach((m, i) => add(m, c.values[i]));
    add("median", median(c.values));
  }
  return table;
}

// Gewichte 1/MAE² je Vorlaufstunde, geglättet über die Nachbarstunden: dadurch keine Sprünge (V4)
export function leadWeights(models, table) {
  const out = [];
  for (let lead = 1; lead <= MAX_LEAD; lead++) {
    const reach = lead <= HOURLY_LEAD ? 1 : 3, raw = models.map(m => {
      let n = 0, abs = 0;
      for (let l = Math.max(1, lead - reach); l <= Math.min(MAX_LEAD, lead + reach); l++) {
        const w = 1 + reach - Math.abs(l - lead);
        n += w * table[m][l - 1].n; abs += w * table[m][l - 1].abs;
      }
      return n ? 1 / Math.max(abs / n, 0.3) ** 2 : 0;
    });
    const total = raw.reduce((a, b) => a + b, 0);
    out.push(total ? raw.map(w => w / total) : null);
  }
  return out;
}

export const blend = (values, weights) => values.reduce((sum, v, i) => sum + v * weights[i], 0);

// V3: Gewichte auf den älteren zwei Dritteln der Tage lernen, auf dem jüngsten Drittel prüfen.
export function outOfSample(models, cases) {
  const days = [...new Set(cases.map(c => dayOf(c.target)))].sort();
  if (days.length < 6) return null;
  const split = days[Math.floor(days.length * 2 / 3)];
  const train = cases.filter(c => dayOf(c.target) < split), test = cases.filter(c => dayOf(c.target) >= split);
  const weights = leadWeights(models, errorTable(models, train)), trained = errorTable(models, train);
  const best = weights.map((w, i) => w ? models.reduce((a, m) => trained[m][i].abs < trained[a][i].abs ? m : a, models[0]) : null);
  const biasOf = (lead, w) => models.reduce((s, m, i) => s + w[i] * trained[m][lead - 1].bias / trained[m][lead - 1].n, 0);
  const bands = { "1-12h": [1, 12], "13-24h": [13, 24], "25-48h": [25, 48] }, out = {};
  for (const [band, [from, to]] of Object.entries(bands)) {
    const rows = test.filter(c => c.lead >= from && c.lead <= to && weights[c.lead - 1]);
    if (!rows.length) continue;
    const mae = f => Number((rows.reduce((s, c) => s + Math.abs(f(c) - c.actual), 0) / rows.length).toFixed(3));
    out[band] = { cases: rows.length, median: mae(c => median(c.values)), weighted: mae(c => blend(c.values, weights[c.lead - 1])),
      corrected: mae(c => { const w = weights[c.lead - 1]; return Math.max(0, blend(c.values, w) - biasOf(c.lead, w)); }),
      bestModel: mae(c => c.values[models.indexOf(best[c.lead - 1])]) };
  }
  return { trainDays: days.filter(d => d < split).length, testDays: days.filter(d => d >= split).length, bands: out };
}

// V3/V6: Hält der Vorteil auf ungelernten Tagen (5 Zeitblöcke) und an einer Station, die beim Lernen fehlte?
// Nur das zweite zeigt, ob sich Gewichte auf einen Spot ohne eigene Messstation übertragen lassen.
export const RELEASE = { minGain: 0.02, minDaysBetter: 0.6 };
// testParts: dieselben Stationen, aber mit den Eingangswerten, die ein Spot hätte (V7); gelernt wird weiter auf parts.
export function robustness(models, parts, leaveStationOut, testParts = parts) {
  const label = list => list.flatMap((p, i) => p.map(c => ({ ...c, part: i, day: dayOf(c.target) })));
  const cases = label(parts), tests = testParts === parts ? cases : label(testParts);
  const days = [...new Set(cases.map(c => c.day))].sort(), fold = new Map(days.map((d, i) => [d, Math.floor(i * 5 / days.length)]));
  if (days.length < 10 || (leaveStationOut && parts.length < 2)) return null;
  const sums = {};
  for (let part = 0; part < (leaveStationOut ? parts.length : 1); part++) for (let k = 0; k < 5; k++) {
    const weights = leadWeights(models, errorTable(models, cases.filter(c => fold.get(c.day) !== k && (!leaveStationOut || c.part !== part))));
    for (const c of tests) {
      if (fold.get(c.day) !== k || (leaveStationOut && c.part !== part) || !weights[c.lead - 1]) continue;
      const sum = sums[c.lead <= 12 ? "1-12h" : c.lead <= 24 ? "13-24h" : "25-48h"] ??= { n: 0, m: 0, w: 0, days: {} };
      const m = Math.abs(median(c.values) - c.actual), w = Math.abs(blend(c.values, weights[c.lead - 1]) - c.actual), day = sum.days[c.day] ??= [0, 0];
      sum.n++; sum.m += m; sum.w += w; day[0] += m; day[1] += w;
    }
  }
  return Object.fromEntries(Object.entries(sums).map(([band, x]) => { const d = Object.values(x.days);
    return [band, { median: Number((x.m / x.n).toFixed(2)), weighted: Number((x.w / x.n).toFixed(2)), gain: Number((1 - x.w / x.m).toFixed(3)),
      daysBetter: d.filter(v => v[1] < v[0]).length, days: d.length }]; }));
}
export function isReleased(ready, checks) {
  const bands = checks.flatMap(check => check ? [check["1-12h"], check["13-24h"]] : [null]);
  return Boolean(ready && bands.length && bands.every(b => b && b.gain >= RELEASE.minGain && b.daysBetter / b.days >= RELEASE.minDaysBetter));
}

export function describe(models, cases) {
  const table = errorTable(models, cases);
  const days = new Set(cases.map(c => dayOf(c.target))).size;
  const minN = Math.min(...table.median.slice(0, 44).map(c => c.n));
  const round = (v, d) => Number(v.toFixed(d));
  return {
    days, samplesPerHour: Number.isFinite(minN) ? minN : 0, ready: days >= MIN_DAYS && minN >= MIN_SAMPLES,
    n: table.median.map(c => c.n),
    mae: Object.fromEntries(Object.entries(table).map(([m, row]) => [m, row.map(c => c.n ? round(c.abs / c.n, 2) : null)])),
    bias: Object.fromEntries(Object.entries(table).map(([m, row]) => [m, row.map(c => c.n ? round(c.bias / c.n, 2) : null)])),
    weights: leadWeights(models, table).map(w => w && w.map(x => round(x, 3))),
    check: outOfSample(models, cases)
  };
}

// V7: DWD MOSMIX ist auf die Station selbst zugeschnitten. Ein Spot bekommt den Wert einer Station in der Umgebung.
// Geprüft wird deshalb auch mit dem MOSMIX-Wert der nächsten Nachbarstation im selben Gebiet.
const distanceKm = (a, b) => Math.hypot((a.lat - b.lat) * 111.2, (a.lon - b.lon) * 111.2 * Math.cos(a.lat * Math.PI / 180));
export const nearestStation = (station, list) => list.filter(s => s.id !== station.id).sort((a, b) => distanceKm(station, a) - distanceKm(station, b))[0] ?? null;

async function evaluate(nowMs, collection) {
  const runs = {}; // station -> model -> Map(init -> speeds)
  let runCount = 0, firstRun = null;
  for (const name of (await readdir(resolve(DATA, "runs")).catch(() => [])).filter(n => /^\d{4}-\d\d-\d\d\.json$/.test(n)).sort()) {
    for (const [key, entry] of Object.entries(await readJson(resolve(DATA, "runs", name), {}))) {
      if (!entry.s) continue;
      const [model, , hour] = key.split("|"), init = Date.parse(`${name.slice(0, 10)}T${hour}:00:00Z`);
      if (!MODELS[model]) continue;
      runCount++; firstRun = Math.min(firstRun ?? init, init);
      for (const [id, speeds] of Object.entries(entry.s)) ((runs[id] ??= {})[model] ??= new Map()).set(init, speeds);
    }
  }
  for (const name of (await readdir(resolve(DATA, "mosmix")).catch(() => [])).sort())
    for (const [hour, entry] of Object.entries(await readJson(resolve(DATA, "mosmix", name), {})))
      for (const [id, speeds] of Object.entries(entry)) ((runs[id] ??= {})[MOSMIX] ??= new Map()).set(Date.parse(`${name.slice(0, 10)}T${hour}:00:00Z`), speeds);
  const obs = {};
  for (const name of (await readdir(resolve(DATA, "obs")).catch(() => [])).sort())
    for (const [id, rows] of Object.entries(await readJson(resolve(DATA, "obs", name), {}))) Object.assign(obs[id] ??= {}, rows);

  const areas = [], byGroup = new Map();
  for (const station of STATIONS) {
    const { models, cases } = buildCases(station, runs[station.id] ?? {}, obs[station.id] ?? {});
    const latest = Object.keys(obs[station.id] ?? {}).sort().at(-1);
    areas.push({ id: station.id, kind: "station", name: station.name, group: station.group, spots: station.spots, models,
      latestObservation: latest ? `${latest}:00:00Z` : null, ...describe(models, cases) });
    if (!byGroup.has(station.group)) byGroup.set(station.group, { models, parts: [], appParts: [], spotParts: [] });
    byGroup.get(station.group).parts.push(cases);
    if (station.source === "dwd") {
      const neighbour = nearestStation(station, STATIONS.filter(s => s.group === station.group && s.source === "dwd"));
      const g = byGroup.get(station.group), withMosmix = source => buildCases(station, { ...runs[station.id], [MOSMIX]: source }, obs[station.id] ?? {}, [...models, MOSMIX]).cases;
      g.appParts.push(withMosmix(runs[station.id]?.[MOSMIX]));
      g.spotParts.push(neighbour ? withMosmix(runs[neighbour.id]?.[MOSMIX]) : []);
    }
  }
  const groups = [...byGroup].map(([id, g]) => {
    const report = (models, parts, spotParts) => {
      const result = describe(models, parts.flat()), time = robustness(models, parts, false), station = robustness(models, parts, true);
      const spot = spotParts ? robustness(models, parts, true, spotParts) : undefined;
      // Ohne zweite Station ist die Übertragung auf einen Spot nicht belegt (A1 Punkt 3): keine Freigabe
      return { models, ...result, time, station, ...(spotParts ? { spot } : {}), released: isReleased(result.ready, spotParts ? [time, station, spot] : [time, station]) };
    };
    // app: genau die Modelle, aus denen die App dort heute den Median bildet; nur das entscheidet über die Freigabe
    const base = report(g.models, g.parts), app = g.appParts.length ? report([...g.models, MOSMIX], g.appParts, g.spotParts) : null;
    return { id, kind: "group", name: GROUP_NAMES[id], stations: STATIONS.filter(s => s.group === id).map(s => s.name), ...base, app,
      released: app ? app.released : base.released };
  });
  await saveJson(OUT_FILE, { schemaVersion: 1, updatedAt: new Date(nowMs).toISOString(),
    method: "Vorhersage und Messung am Stationsstandort; je Messstunde und Vorlauf 1–48 h der neueste damals verfügbare Lauf",
    release: { minDays: MIN_DAYS, minSamples: MIN_SAMPLES, ...RELEASE }, archive: { runs: runCount, since: firstRun ? dayOf(firstRun) : null, ...collection },
    modelNames: Object.fromEntries(Object.entries(SCHEDULE).map(([id, m]) => [id, m.name])), groups, stations: areas });
  for (const a of groups) console.log(`[Auswertung] ${a.name}: ${a.days} Tage, ${a.samplesPerHour} Fälle je Vorlaufstunde`, `frei: ${a.released}`, JSON.stringify({ zeit: a.time, station: a.station, mitDwdTage: a.app?.days, spot: a.app?.spot }));
}

async function main() {
  const now = Date.now(), days = Number(process.env.VALIDATION_DAYS || 60), budget = Number(process.env.VALIDATION_BUDGET || 1200);
  const mode = process.argv[2] || "all";
  let collection = {};
  if (mode !== "evaluate") {
    const errors = [...await collectMosmix(now), ...await collectObservations(now, days)];
    const result = await collectRuns(now, { days, budget, parallel: 4, minutes: Number(process.env.VALIDATION_MINUTES || 60) });
    collection = { openRuns: result.open, observationErrors: errors };
    if (result.failure) errors.push(`Vorhersagen: ${result.failure}`);
    await saveJson(resolve(ROOT, ".benchmark/validation-state.json"), { updatedAt: new Date(now).toISOString(), openRuns: result.open, errors });
  }
  await evaluate(now, collection);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
  main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
