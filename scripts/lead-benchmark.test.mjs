import test from "node:test";
import assert from "node:assert/strict";
import { addLeadMetric, blendedWeights, HOUR_BANDS, hourlyIssues, issueKind, reissue, leadReport, leadStep, readLeadMetrics, slotOf, summarizeLead } from "./lead-benchmark.mjs";
import { buildRucPending, MODEL_META, modelsToFetch } from "./forecast-benchmark.mjs";

const at = t => Date.parse(t);

test("A1: lead steps never straddle a band edge", () => {
  assert.deepEqual([0.5, 3, 3.1, 6, 6.1, 12, 12.5, 24, 24.1, 48, 48.1, 72, 73].map(leadStep),
    [0, 2, 3, 5, 6, 11, 12, 21, 24, 45, 48, 48, 72]);
  assert.throws(() => leadStep(0), /Invalid/);
});

test("A1: one issue per 3 h slot, full once a day", () => {
  const now = at("2026-12-22T12:05:00Z");
  assert.equal(issueKind({}, now), "full");
  assert.equal(issueKind({ lastIssueSlot: slotOf(now), lastFullIssueAt: "2026-12-20T00:00:00Z" }, now), "none");
  assert.equal(issueKind({ lastIssueSlot: slotOf(now) - 1, lastFullIssueAt: "2026-12-22T06:05:00Z" }, now), "short");
  assert.equal(issueKind({ lastIssueSlot: slotOf(now) - 1, lastFullIssueAt: "2026-12-21T12:06:00Z" }, now), "full");
  assert.equal(issueKind({ lastIssueSlot: slotOf(now) - 1, lastFullIssueAt: "2026-12-21T15:06:00Z" }, now), "short");
});

test("A1: every 1 h step up to 12 h meets each hour of the day exactly once", () => {
  const issues = [];
  for (let slot = 0; slot < 8; slot++) {
    const now = at("2026-12-22T00:05:00Z") + slot * 3 * 3600000;
    issues.push(now, ...hourlyIssues(now));
  }
  assert.equal(issues.length, 24);
  const rows = Array.from({ length: 60 }, (_, h) => ({ model: "a", targetTime: new Date(at("2026-12-22T00:00:00Z") + h * 3600000).toISOString() }));
  const seen = new Map();
  for (const issue of issues) for (const row of reissue(rows, issue, 12)) {
    const step = leadStep((at(row.targetTime) - issue) / 3600000);
    if (!seen.has(step)) seen.set(step, []);
    seen.get(step).push(new Date(row.targetTime).getUTCHours());
  }
  assert.equal(seen.size, 12);
  for (const hours of seen.values())
    assert.deepEqual(hours.sort((a, b) => a - b), Array.from({ length: 24 }, (_, i) => i));
  assert.equal(HOUR_BANDS.length, 12);
});

test("A10: only models with a new run are fetched", async () => {
  const runs = Object.fromEntries(Object.keys(MODEL_META).map(m => [m, "1"]));
  const series = Object.fromEntries(Object.keys(MODEL_META).map(m => [m, [{}]]));
  assert.equal(modelsToFetch("short", runs, runs, series).size, 0);
  assert.deepEqual([...modelsToFetch("short", { ...runs, icon_d2: "2" }, runs, series)], ["icon_d2"]);
  assert.deepEqual([...modelsToFetch("short", { ...runs, gfs_seamless: null }, runs, series)], ["gfs_seamless"]);
  assert.equal(modelsToFetch("full", runs, runs, series).size, 5);
  assert.equal(modelsToFetch("short", runs, undefined, undefined).size, 5);
  // gleiche Zuordnung wie in der App
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(new URL("../docs/index.html", import.meta.url), "utf8");
  for (const [model, ids] of Object.entries(MODEL_META)) assert.ok(html.includes(`${model}:${JSON.stringify(ids)}`), model);
});

const pending = (model, target, wind) => ({ model, targetTime: target, issuedAt: "2026-12-22T06:05:00.000Z",
  region: "baltic", stationTier: "near", cellQuality: "A", meanWindKnots: wind, meanDirectionDeg: 10 });

test("A5: errors, independent days and round trip", () => {
  const rows = new Map();
  addLeadMetric(rows, pending("a", "2026-12-22T08:00:00.000Z", 12), { meanWindKnots: 10, meanDirectionDeg: 350 });
  addLeadMetric(rows, pending("a", "2026-12-22T09:00:00.000Z", 9), { meanWindKnots: 10, meanDirectionDeg: 10 });
  const report = leadReport(rows, "2026-12-22T12:00:00Z");
  assert.equal(report.rows.length, 2);
  assert.deepEqual(report.hourly.map(h => [h.band, h.maeKnots]), [["2h", 2], ["3h", 1]]);
  assert.equal(report.rows.find(r => r.step === 1).dirAbs, 20);
  const [s] = report.summary;
  assert.deepEqual([s.band, s.samples, s.days, s.maeKnots, s.biasKnots, s.ready], ["0-6h", 2, 1, 1.5, 0.5, false]);
  assert.deepEqual([...readLeadMetrics(JSON.stringify(report)).values()], report.rows);
});

test("A5: the 31st counts as a day and unequal samples are not comparable", () => {
  const rows = new Map();
  for (let i = 0; i < 10; i++) addLeadMetric(rows, { ...pending("a", "2026-12-31T08:00:00.000Z", 12), issuedAt: "2026-12-31T06:00:00.000Z" }, { meanWindKnots: 10 });
  addLeadMetric(rows, { ...pending("b", "2026-12-31T08:00:00.000Z", 10), issuedAt: "2026-12-31T06:00:00.000Z" }, { meanWindKnots: 10 });
  const s = summarizeLead([...rows.values()]);
  assert.equal(s.find(x => x.model === "a").days, 1);
  assert.equal(s.find(x => x.model === "b").comparable, false);
});

test("A1: weights blend without a jump at 6, 12, 24 and 48 h and fall back to the median", () => {
  const mae = { "0-6h": [1, 3], "6-12h": [1.5, 2.5], "12-24h": [2, 2], "24-48h": [3, 2], "48h+": [5, 2] };
  const summary = Object.entries(mae).flatMap(([band, [a, b]]) => [["a", a], ["b", b]].map(([model, m]) =>
    ({ region: "baltic", band, model, maeKnots: m, ready: true })));
  for (const edge of [6, 12, 24, 48]) {
    const before = blendedWeights(summary, "baltic", edge - 0.01), after = blendedWeights(summary, "baltic", edge + 0.01);
    assert.ok(Math.abs(before.a - after.a) < 0.001, `Sprung bei ${edge} h`);
  }
  for (const h of [1, 7, 20, 40, 100]) {
    const w = blendedWeights(summary, "baltic", h);
    assert.ok(Math.abs(w.a + w.b - 1) < 1e-9);
  }
  assert.ok(blendedWeights(summary, "baltic", 2).a > 0.85);
  assert.equal(blendedWeights(summary.map(s => ({ ...s, ready: false })), "baltic", 2), null);
});

test("A1: RUC joins with the newest run available at retrieval that holds all spots", () => {
  const spots = [1, 2, 3].map(i => ({ key: `s${i}`, lat: 54 + i / 10, lon: 11, region: "baltic" }));
  const stations = new Map(spots.map(s => [s.key, { distanceKm: 3, hourly: new Map([["2026-12-21T00:00:00.000Z", { speed: 5, direction: 1 }]]) }]));
  const run = (hour, fetched, keys, speed) => ({ issuedAt: `2026-12-22T${hour}:00:00.000Z`, fetchedAt: `2026-12-22T${fetched}:00.000Z`, cellRule: "A2-v1",
    times: ["2026-12-22T06:00:00.000Z", "2026-12-22T07:00:00.000Z"],
    locations: keys.map(key => ({ key, cellQuality: "A", windSpeedKnots: [speed, speed], windDirectionDeg: [1, 1] })) });
  const all = ["s1", "s2", "s3"];
  const rows = buildRucPending([run("03", "04:00", all, 10), run("04", "05:00", ["s1"], 20), run("05", "06:30", all, 30)],
    spots, stations, at("2026-12-22T06:05:00Z")).filter(r => r.region === "baltic" && r.stationTier === "near");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].targetTime, "2026-12-22T07:00:00.000Z");
  assert.ok(Math.abs(rows[0].meanWindKnots - 10) < 1e-9);
});

test("A5: regions without a station within 10 km are rated with stations up to 25 km", () => {
  const rows = new Map();
  const add = (region, stationTier) => addLeadMetric(rows, { ...pending("a", "2026-12-22T08:00:00.000Z", 12), region, stationTier }, { meanWindKnots: 10 });
  add("favorites_cadiz", "extended"); add("baltic", "near"); add("baltic", "extended");
  assert.deepEqual(summarizeLead([...rows.values()]).map(s => [s.region, s.tier, s.samples]),
    [["baltic", "near", 1], ["favorites_cadiz", "extended", 1]]);
});
