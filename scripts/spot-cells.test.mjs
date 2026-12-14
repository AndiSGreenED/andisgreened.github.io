import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSpotCells, cellPlan, cellQuality, effectiveRegion, worstQuality, CELL_RULE } from "./spot-cells.mjs";
import { parseSpots, selectBenchmarkSpots } from "./forecast-benchmark.mjs";
import { groupBySelection } from "./forecast-benchmark.mjs";
import { splitBySelection } from "./ruc-forecast-sampler.mjs";

const cellsFile = JSON.parse(readFileSync(new URL("../docs/data/spot-cells.json", import.meta.url), "utf8"));

test("A2: quality cascade A ≤ 8 km, B ≤ 12 km, C beyond, L for land", () => {
  assert.equal(cellQuality("sea", 0.9), "A");
  assert.equal(cellQuality("sea", 8), "A");
  assert.equal(cellQuality("sea", 11.9), "B");
  assert.equal(cellQuality("sea", 34.6), "C");
  assert.equal(cellQuality("land", 1), "L");
  assert.equal(cellQuality("sea", undefined), "L");
  assert.equal(worstQuality(["A", "C", "B"]), "C");
  assert.equal(worstQuality([]), null);
});

test("A2: coastal spots use sea cells; coarse models use land at inland waters", () => {
  const coast = { coastal: true, inlandWater: false, seaKm: { ecmwf_ifs025: 34.6, icon_d2: 1 } };
  assert.deepEqual(cellPlan(coast, "ecmwf_ifs025"), { selection: "sea", quality: "C" });
  assert.deepEqual(cellPlan(coast, "icon_d2"), { selection: "sea", quality: "A" });
  const lake = { coastal: true, inlandWater: true, seaKm: { gfs_seamless: 30, dwd_icon_d2_ruc_native: 1 } };
  assert.equal(cellPlan(lake, "gfs_seamless").selection, "land");
  assert.equal(cellPlan(lake, "dwd_icon_d2_ruc_native").selection, "sea");
  assert.equal(cellPlan({ coastal: false, inlandWater: false, seaKm: {} }, "icon_seamless").quality, "L");
  assert.equal(cellPlan(undefined, "icon_seamless"), null);
});

test("A2: coastal spots missed by the name pattern join their coast region", () => {
  const sea = { coastal: true, inlandWater: false, realSea: true };
  assert.equal(effectiveRegion("inland", sea, 53.71, 7.15), "north_sea"); // Januskopf, Norderney
  assert.equal(effectiveRegion("inland", sea, 54.0, 14.0), "baltic");
  assert.equal(effectiveRegion("inland", { ...sea, realSea: false }, 50.9, 7.0), "inland"); // Köln Westhoven
  assert.equal(effectiveRegion("baltic", sea, 54.5, 11), "baltic");
});

test("A2: the committed spot cells cover every benchmark spot", () => {
  assert.equal(cellsFile.cellRule, CELL_RULE);
  const html = readFileSync(new URL("../docs/index.html", import.meta.url), "utf8");
  const updates = JSON.parse(readFileSync(new URL("../docs/spot-updates.json", import.meta.url), "utf8"));
  const spots = selectBenchmarkSpots(parseSpots(html), updates.changes, cellsFile);
  const missing = spots.filter(spot => !cellsFile.spots[spot.key]).map(spot => spot.key);
  // Überseefavoriten liegen außerhalb des Audit-Gebiets und behalten die Regionsregel.
  const domestic = missing.filter(key => { const [lat, lon] = key.split(",").map(Number); return lat >= 47 && lat <= 55.2 && lon >= 5.5 && lon <= 15.5; });
  assert.deepEqual(domestic, []);
  for (const name of ["Januskopf", "Norddorf"]) {
    const raw = parseSpots(html).find(s => s?.name === name);
    const key = `${Number(raw.lat).toFixed(5)},${Number(raw.lon).toFixed(5)}`;
    const spot = spots.find(s => s.key === key);
    if (spot) assert.equal(spot.region, "north_sea", name);
  }
});

test("A2: benchmark and RUC group spots by cell selection", () => {
  const cells = { spots: { a: { coastal: true, inlandWater: false, seaKm: {} }, b: { coastal: false, inlandWater: false, seaKm: {} } } };
  const groups = groupBySelection("baltic", [{ key: "a" }, { key: "b" }], "gfs_seamless", cells);
  assert.deepEqual([...groups.keys()].sort(), ["land", "sea"]);
  // ohne Zuordnung: alte Regionsregel
  assert.deepEqual([...groupBySelection("baltic", [{ key: "a" }], "gfs_seamless", null).keys()], ["sea"]);
  const ruc = splitBySelection([{ key: "a" }, { key: "b" }], cells);
  assert.deepEqual(ruc.map(([sel, part]) => [sel, part.map(s => s.key)]), [["sea", ["a"]], ["land", ["b"]]]);
  assert.deepEqual(splitBySelection([{ key: "a" }], null), [["nearest", [{ key: "a" }]]]);
});

test("A2: spot cells are derived from the audit", () => {
  const audit = { createdAt: "x", spots: [{ name: "S", lat: 54, lon: 11, appCoastal: true, inlandWater: false,
    models: { ecmwf_ifs025: { seaKm: 20, landKm: 5 } } }] };
  const cells = buildSpotCells(audit);
  assert.deepEqual(cells.spots["54.00000,11.00000"], { name: "S", coastal: true, inlandWater: false, realSea: true,
    seaKm: { ecmwf_ifs025: 20 }, landKm: { ecmwf_ifs025: 5 } });
});
