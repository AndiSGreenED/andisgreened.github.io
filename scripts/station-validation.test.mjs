import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nearestStation, buildCases, delayOf, describe, errorTable, failedEntry, isReleased, MOSMIX, mosmixSeries, robustness, latestRun, leadWeights, MODELS, modelsFor, outOfSample, reserveStart, runKey, stationsToLoad, STATIONS, wantedRuns } from "./station-validation.mjs";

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

test("V6: MOSMIX keeps only forecasts from the first full hour after the request", () => {
  const issue = at("2026-12-23T08:00Z"), row = (h, id) => ({ timestamp: new Date(issue + h * H).toISOString(), wind_speed: 18.52, source_id: id });
  const series = mosmixSeries({ sources: [{ id: 1, observation_type: "forecast" }, { id: 2, observation_type: "current" }],
    weather: [row(-1, 1), row(0, 2), row(1, 1), row(2, 1)] }, issue);
  assert.deepEqual(series.slice(0, 4), [null, 10, 10, null]);
});

test("V6: MOSMIX counts only for cases it was really collected for", () => {
  const from = at("2026-12-01T00:00Z"), runs = fakeRuns(from, 10, [1, 1, 1, 1]), start = from + 5 * 24 * H;
  const models = [...modelsFor("north"), MOSMIX];
  assert.equal(buildCases(station, runs, fakeObs(start, 24), models).cases.length, 0);
  runs[MOSMIX] = new Map([[start, Array(63).fill(10)]]);
  const { cases } = buildCases(station, runs, fakeObs(start, 24), models);
  assert.ok(cases.length && cases.every(c => c.target - c.lead * H >= start));
});

test("V6: weights that fail at an unseen station are not released", () => {
  const good = { gain: 0.05, daysBetter: 20, days: 25 }, bad = { gain: -0.1, daysBetter: 3, days: 25 };
  const both = b => ({ "1-12h": b, "13-24h": b });
  assert.equal(isReleased(true, [both(good), both(good)]), true);
  assert.equal(isReleased(true, [both(good), both(bad)]), false);
  assert.equal(isReleased(true, [both(good), null]), false);
  assert.equal(isReleased(false, [both(good)]), false);
  // Modell a ist an Station 1 perfekt und an Station 2 schlecht, b umgekehrt: zeitlich gut, nicht übertragbar
  const part = best => Array.from({ length: 20 * 24 }, (_, i) => ({ target: at("2026-12-01T00:00Z") + i * H, lead: 1 + i % 48, actual: 10,
    values: best ? [10, 16, 13] : [16, 10, 13] }));
  const result = robustness(["a", "b", "c"], [part(true), part(false)], true);
  assert.ok(result["1-12h"].weighted > result["1-12h"].median);
});

test("V5: a station added later is completed without reloading or losing stored runs", () => {
  const run = { area: "south", model: "gfs_seamless", init: at("2026-12-10T00:00Z") };
  const ids = known => stationsToLoad(run, known).map(s => s.id);
  const stored = { s: { "5995B": [1], "5996B": [1], "6001": [1] } };
  assert.deepEqual(ids(stored), ["5972Y"]);
  assert.deepEqual(ids({ s: { ...stored.s, "5972Y": [1] } }), []);
  assert.deepEqual(ids({ ...stored, late: { "5972Y": { missing: true } } }), []);
  assert.deepEqual(ids({ ...stored, late: { "5972Y": { fails: 1 } } }), ["5972Y"]);
  assert.equal(ids(undefined).length, 4);
  assert.deepEqual(ids({ missing: true }), []);
  assert.equal(stationsToLoad({ ...run, init: at("2026-11-01T00:00Z") }, stored).length, 0);
});

test("V7: a gain that needs the station's own MOSMIX does not count for a spot", () => {
  const start = Date.parse("2026-11-01T00:00:00Z");
  // Modell b trifft an der Station genau, am Spot (Wert der Nachbarstation) liegt es weit daneben
  const part = b => Array.from({ length: 20 * 24 }, (_, i) => ({ target: start + i * 3600000, lead: 1 + i % 12, actual: 10, values: [13, b, 12] }));
  const own = [part(10), part(10)], spot = [part(20), part(20)];
  const at = robustness(["a", "b", "c"], own, true), far = robustness(["a", "b", "c"], own, true, spot);
  assert.ok(at["1-12h"].gain > 0.5);
  assert.ok(far["1-12h"].gain < 0);
  assert.equal(isReleased(true, [at, at, far]), false);
});

test("V7: the neighbour is the closest other station", () => {
  const list = [{ id: "a", lat: 54, lon: 11 }, { id: "b", lat: 54.1, lon: 11 }, { id: "c", lat: 55, lon: 11 }];
  assert.equal(nearestStation(list[0], list).id, "b");
  assert.equal(nearestStation(list[0], [list[0]]), null);
});
