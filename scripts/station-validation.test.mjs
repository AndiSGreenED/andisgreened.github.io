import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildCases, delayOf, describe, errorTable, failedEntry, latestRun, leadWeights, MODELS, modelsFor, outOfSample, reserveStart, runKey, STATIONS, wantedRuns } from "./station-validation.mjs";

const H = 3600000, at = t => Date.parse(t);
const station = STATIONS.find(s => s.id === "06101");
const hour = ms => new Date(ms).toISOString().slice(0, 13);

test("V1: forecasts are requested at the coordinates of the measuring station", () => {
  const source = readFileSync(new URL("./station-validation.mjs", import.meta.url), "utf8");
  assert.match(source, /latitude: stations\.map\(s => s\.lat\), longitude: stations\.map\(s => s\.lon\)/);
  assert.match(source, /dwd_station_id=\$\{station\.id\}/);
});

test("V1: every reachable favorite is assigned to exactly one representative station", () => {
  const names = STATIONS.flatMap(s => s.spots);
  assert.equal(new Set(names).size, names.length);
  for (const name of ["Altenteil", "Heiligenhafen", "Dazendorf", "Kägsdorf", "Kühlungsborn", "Kellenhusen Südstrand", "Kellenhusen Nordstrand",
    "Dahmeshöved", "Hanstholm Middles", "Hanstholm Fischfabrik", "Conil de la Frontera", "Bolonia"]) assert.ok(names.includes(name), name);
  const html = readFileSync(new URL("../docs/index.html", import.meta.url), "utf8");
  for (const name of names) assert.ok(html.includes(`name:"${name}"`), name);
});

test("V2: only runs that were already available at issue time are used", () => {
  const inits = [at("2026-12-20T00:00Z"), at("2026-12-20T03:00Z")];
  assert.equal(latestRun(inits, at("2026-12-20T04:00Z"), 1.5), inits[0]);
  assert.equal(latestRun(inits, at("2026-12-20T04:30Z"), 1.5), inits[1]);
  assert.equal(latestRun(inits, at("2026-12-20T01:00Z"), 1.5), null);
});

function fakeRuns(from, count, offsets) {
  return Object.fromEntries(modelsFor("north").map((m, i) => {
    const map = new Map();
    for (let t = from; t < from + count * 24 * H; t += MODELS[m].every * H) map.set(t, Array.from({ length: 63 }, () => 10 + offsets[i]));
    return [m, map];
  }));
}
const fakeObs = (from, hours) => Object.fromEntries(Array.from({ length: hours }, (_, i) => [hour(from + i * H), [10, 90]]));

test("V2: all models are compared on identical cases, every lead hour at every time of day", () => {
  const from = at("2026-12-01T00:00Z"), runs = fakeRuns(from, 10, [1, -2, 3, 4]);
  const { models, cases } = buildCases(station, runs, fakeObs(from + 5 * 24 * H, 24));
  assert.equal(cases.length, 24 * 48);
  assert.ok(cases.every(c => c.values.length === models.length));
  const table = errorTable(models, cases);
  assert.ok(Object.values(table).every(row => row.every(c => c.n === 24)));
  assert.equal(table.icon_seamless[0].abs / 24, 1);
  // fehlt ein Lauf, wird nicht auf einen älteren ausgewichen, und der Fall zählt für kein Modell
  const init = at("2026-12-06T06:00Z");
  runs.dmi_harmonie_arome_europe.delete(init);
  assert.ok(buildCases(station, runs, fakeObs(from + 5 * 24 * H, 24)).cases.length < cases.length);
});

test("V3: weights are checked on days they were not trained on", () => {
  const from = at("2026-12-01T00:00Z"), runs = fakeRuns(from, 20, [0.5, 4, 5, 6]);
  const { models, cases } = buildCases(station, runs, fakeObs(from + 3 * 24 * H, 15 * 24));
  const check = outOfSample(models, cases);
  assert.deepEqual([check.trainDays, check.testDays], [10, 5]);
  assert.ok(check.bands["1-12h"].weighted < check.bands["1-12h"].median);
  assert.equal(outOfSample(models, cases.filter(c => c.target < from + 5 * 24 * H)), null);
  assert.equal(describe(models, cases).ready, false);
});

test("V4: weights sum to one and change smoothly between lead hours", () => {
  const cell = mae => ({ n: 100, abs: mae * 100, bias: 0 }), models = ["a", "b"];
  const table = { a: Array.from({ length: 48 }, (_, i) => cell(1 + i / 12)), b: Array.from({ length: 48 }, () => cell(2.5)) };
  const weights = leadWeights(models, table);
  for (const [i, w] of weights.entries()) {
    assert.ok(Math.abs(w[0] + w[1] - 1) < 1e-9);
    if (i) assert.ok(Math.abs(w[0] - weights[i - 1][0]) < 0.06, `Sprung bei ${i + 1} h`);
  }
});

test("V5: runs are requested newest first, once, and only after they can be available", () => {
  const now = at("2026-12-22T09:00Z"), runs = wantedRuns(now, 2);
  assert.ok(runs.every(r => now - r.init >= delayOf(r.model, r.area) * H));
  assert.ok(runs.every((r, i) => !i || r.init <= runs[i - 1].init));
  assert.equal(new Set(runs.map(r => r.init + runKey(r))).size, runs.length);
  assert.ok(runs.filter(r => r.model === "gfs_seamless").every(r => new Date(r.init).getUTCHours() % 6 === 0));
});

test("V5: parallel requests never start closer than three seconds", () => {
  const starts = [0, 0, 0, 100, 50000].map(now => reserveStart(now, 1000));
  assert.ok(starts.every((t, i) => !i || t - starts[i - 1] >= 3000), starts.join(","));
  const slow = reserveStart(100000, 6750);
  assert.equal(reserveStart(100000, 3000) - slow, 6750);
});

test("V5: a broken archived run cannot block the backfill, a rate limit never marks data as missing", () => {
  const day = 24 * H, down = new Error("HTTP 502");
  assert.equal(failedEntry(undefined, Object.assign(new Error("x"), { status: 429 }), 9 * day), null);
  assert.equal(failedEntry(undefined, down, day), null);
  assert.deepEqual(failedEntry(undefined, Object.assign(new Error("x"), { status: 400 }), 9 * day), { missing: true });
  assert.deepEqual(failedEntry({ fails: 1 }, down, 9 * day), { fails: 2 });
  assert.equal(failedEntry({ fails: 2 }, down, 9 * day).missing, true);
});
