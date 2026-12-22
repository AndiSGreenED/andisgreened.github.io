// Anforderung A1/A5: Vorhersagegüte nach Vorlaufzeit, fair zwischen den Modellen.
//
// - Vorlauf = Zielstunde minus Abrufzeitpunkt, also "wie weit schaue ich von jetzt aus voraus". Für alle Modelle
//   gleich, auch für RUC; das Alter des Modelllaufs steckt damit im Fehler, so wie es die App erlebt.
// - Je 3-h-Fenster (UTC) wird geprüft, ob es neue Modellläufe gibt; nur diese werden geladen (A10).
// - Bis 12 h Vorlauf wird zu jeder vollen Stunde dazwischen neu bewertet, mit der bis dahin vorliegenden Vorhersage.
//   So kommt jeder 1-h-Schritt zu allen 24 Tagesstunden vor; mit wenigen Abrufen am Tag wäre "in 1 h" immer
//   dieselbe Uhrzeit.
// - Gespeichert wird in 1-h-Schritten bis 12 h, in 3-h-Schritten bis 48 h, danach in 24-h-Schritten.
// - Übergänge: Gewichte werden zwischen den Bereichsmitten linear überblendet, es gibt keinen Sprung bei 6/12/24 h.
export const SLOT_MS = 3 * 60 * 60 * 1000;
export const FULL_ISSUE_MIN_GAP_MS = 22 * 60 * 60 * 1000;
export const SHORT_ISSUE_MAX_LEAD_HOURS = 48;
export const LEAD_SERIES = "V2";
export const HOURLY_MAX_LEAD_HOURS = 12;
export const SERIES_MAX_LEAD_HOURS = 72;
const HOUR_MS = 60 * 60 * 1000;
export const LEAD_BANDS = [
  { name: "0-6h", from: 0, to: 6, center: 3 },
  { name: "6-12h", from: 6, to: 12, center: 9 },
  { name: "12-24h", from: 12, to: 24, center: 18 },
  { name: "24-48h", from: 24, to: 48, center: 36 },
  { name: "48h+", from: 48, to: Infinity, center: 72 }
];
// Freigabe je Modell, Region und Bereich (Entscheidung 14.12.2026)
export const MIN_DAYS = 21, MIN_SAMPLES = 200;
// Nur Modelle mit nahezu gleicher Stichprobe werden miteinander verglichen.
export const MIN_SHARE_OF_LARGEST = 0.9;

export const slotOf = ms => Math.floor(ms / SLOT_MS);

export function issueKind(state, nowMs) {
  if (Number.isInteger(state?.lastIssueSlot) && state.lastIssueSlot >= slotOf(nowMs)) return "none";
  const lastFull = Date.parse(state?.lastFullIssueAt);
  return !Number.isFinite(lastFull) || nowMs - lastFull >= FULL_ISSUE_MIN_GAP_MS ? "full" : "short";
}

export function leadStep(leadHours) {
  if (!Number.isFinite(leadHours) || leadHours <= 0) throw new Error(`Invalid forecast lead time: ${leadHours}`);
  const size = leadHours <= 12 ? 1 : leadHours <= 48 ? 3 : 24;
  return (Math.ceil(leadHours / size) - 1) * size;
}

export function readLeadMetrics(raw) {
  if (!raw) return new Map();
  const data = JSON.parse(raw);
  if (data.schemaVersion !== 1 || !Array.isArray(data.rows)) throw new Error("Unexpected lead benchmark schema");
  if (data.series !== LEAD_SERIES) return new Map(); // andere Schrittweite, nicht mischbar
  return new Map(data.rows.map(row => [leadKey(row), row]));
}

const leadKey = r => [r.month, r.model, r.region, r.tier, r.step, r.quality].join("|");

export function addLeadMetric(rows, pending, actual) {
  const leadHours = (Date.parse(pending.targetTime) - Date.parse(pending.issuedAt)) / 3600000;
  const base = { month: pending.targetTime.slice(0, 7), model: pending.model, region: pending.region,
    tier: pending.stationTier, step: leadStep(leadHours), quality: pending.cellQuality ?? "?" };
  const key = leadKey(base);
  let row = rows.get(key);
  if (!row) rows.set(key, row = { ...base, n: 0, abs: 0, sq: 0, bias: 0, dirN: 0, dirAbs: 0, days: 0 });
  const error = pending.meanWindKnots - actual.meanWindKnots;
  row.n++;
  row.abs += Math.abs(error);
  row.sq += error * error;
  row.bias += error;
  // Bitmaske der Kalendertage im Monat, für die Zählung unabhängiger Messtage
  row.days = (row.days | (1 << (Number(pending.targetTime.slice(8, 10)) - 1))) >>> 0;
  if (Number.isFinite(pending.meanDirectionDeg) && Number.isFinite(actual.meanDirectionDeg)) {
    row.dirN++;
    row.dirAbs += Math.abs(((pending.meanDirectionDeg - actual.meanDirectionDeg + 540) % 360) - 180);
  }
}

const countDays = mask => { let n = 0; for (let m = mask >>> 0; m; m >>>= 1) n += m & 1; return n; };

// Stationen bis 10 km ("near"); Regionen ohne solche Station (Cádiz) werden mit Stationen bis 25 km bewertet.
export function summarizeLead(rows, bands = LEAD_BANDS) {
  const groups = new Map();
  const withNear = new Set(rows.filter(row => row.tier === "near").map(row => row.region));
  for (const row of rows) {
    if (row.tier !== (withNear.has(row.region) ? "near" : "extended")) continue;
    const band = bands.find(b => row.step >= b.from && row.step < b.to);
    if (!band) continue;
    const key = `${row.region}|${band.name}|${row.model}`;
    let g = groups.get(key);
    if (!g) groups.set(key, g = { region: row.region, band: band.name, model: row.model, n: 0, abs: 0, bias: 0, months: {} });
    g.n += row.n; g.abs += row.abs; g.bias += row.bias;
    g.months[row.month] = ((g.months[row.month] ?? 0) | row.days) >>> 0;
  }
  const out = [...groups.values()].map(g => ({ region: g.region, tier: withNear.has(g.region) ? "near" : "extended", band: g.band, model: g.model, samples: g.n,
    days: Object.values(g.months).reduce((sum, mask) => sum + countDays(mask), 0),
    maeKnots: Number((g.abs / g.n).toFixed(2)), biasKnots: Number((g.bias / g.n).toFixed(2)) }));
  for (const item of out) {
    const largest = Math.max(...out.filter(o => o.region === item.region && o.band === item.band).map(o => o.samples));
    item.comparable = item.samples >= largest * MIN_SHARE_OF_LARGEST;
    item.ready = item.comparable && item.days >= MIN_DAYS && item.samples >= MIN_SAMPLES;
  }
  const order = bands.map(b => b.name);
  return out.sort((a, b) => a.region.localeCompare(b.region) || order.indexOf(a.band) - order.indexOf(b.band) || a.maeKnots - b.maeKnots);
}

export const HOUR_BANDS = Array.from({ length: HOURLY_MAX_LEAD_HOURS }, (_, i) => ({ name: `${i + 1}h`, from: i, to: i + 1 }));

// Zuletzt geladene Vorhersage eines Modells ab einem späteren Zeitpunkt neu bewerten, ohne neuen Abruf.
export function reissue(rows, issuedAtMs, maxLeadHours) {
  const issuedAt = new Date(issuedAtMs).toISOString();
  return rows.flatMap(row => {
    const leadHours = Math.ceil((Date.parse(row.targetTime) - issuedAtMs) / HOUR_MS);
    return leadHours > 0 && leadHours <= maxLeadHours
      ? [{ ...row, issuedAt, leadHours, leadDay: Math.ceil(leadHours / 24), lead: true, leadOnly: true }] : [];
  });
}

// Stündliche Bewertungen zwischen diesem und dem nächsten 3-h-Fenster
export const hourlyIssues = nowMs => Array.from({ length: SLOT_MS / HOUR_MS - 1 }, (_, i) => nowMs + (i + 1) * HOUR_MS);

function bandWeights(summary, region, band) {
  const usable = summary.filter(s => s.region === region && s.band === band && s.ready);
  if (!usable.length) return null;
  const raw = usable.map(s => [s.model, 1 / Math.max(s.maeKnots, 0.3) ** 2]);
  const total = raw.reduce((sum, [, w]) => sum + w, 0);
  return Object.fromEntries(raw.map(([model, w]) => [model, w / total]));
}

// Referenz für den späteren Einbau in die App. null = noch nicht freigegeben, es gilt der Median.
export function blendedWeights(summary, region, leadHours) {
  const h = Math.max(leadHours, LEAD_BANDS[0].center);
  let hi = LEAD_BANDS.findIndex(b => b.center >= h);
  if (hi === -1) hi = LEAD_BANDS.length - 1;
  const lo = LEAD_BANDS[hi].center <= h ? hi : Math.max(0, hi - 1);
  const a = bandWeights(summary, region, LEAD_BANDS[lo].name);
  const b = bandWeights(summary, region, LEAD_BANDS[hi].name);
  if (!a || !b) return null;
  const span = LEAD_BANDS[hi].center - LEAD_BANDS[lo].center;
  const t = span > 0 ? (h - LEAD_BANDS[lo].center) / span : 0;
  const out = {};
  for (const model of new Set([...Object.keys(a), ...Object.keys(b)]))
    out[model] = (a[model] ?? 0) * (1 - t) + (b[model] ?? 0) * t;
  return out;
}

export function leadReport(rows, updatedAt) {
  const list = [...rows.values()].map(r => ({ ...r, abs: Number(r.abs.toFixed(3)), sq: Number(r.sq.toFixed(3)),
    bias: Number(r.bias.toFixed(3)), dirAbs: Number(r.dirAbs.toFixed(1)) }))
    .sort((a, b) => leadKey(a).localeCompare(leadKey(b)));
  return { schemaVersion: 1, series: LEAD_SERIES, updatedAt, startedAt: "2026-12-22",
    lead: "target minus retrieval time; rated every hour up to 12 h lead, every 3 h beyond; steps of 1 h up to 12 h, 3 h up to 48 h, then 24 h",
    release: { minDays: MIN_DAYS, minSamples: MIN_SAMPLES },
    summary: summarizeLead(list), hourly: summarizeLead(list, HOUR_BANDS), rows: list };
}
