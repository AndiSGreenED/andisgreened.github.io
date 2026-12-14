import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  appInlandWater, appSelection, auditSpot, a2Selection, classifyNearest,
  summarize, RUC_SELECTION, APP_COASTAL_MAX_KM
} from "./grid-audit.mjs";

const html = await readFile(new URL("../docs/index.html", import.meta.url), "utf8");
const bench = await readFile(new URL("./forecast-benchmark.mjs", import.meta.url), "utf8");
const ruc = await readFile(new URL("./ruc-forecast-sampler.mjs", import.meta.url), "utf8");

test("audit rules are bound to the real source code", () => {
  // App: Binnenwasser-Regex und 8-km-Küstenregel
  const src = appInlandWater.toString().split("\n").slice(1, 6).map(l => l.trim()).join("\n");
  for (const line of src.split("\n").filter(l => l.startsWith("return") || l.startsWith("||")))
    assert.ok(html.includes(line.replace(/^return /, "return ")), `index.html enthält nicht: ${line}`);
  assert.match(html, /distanceKm\(s\.lat,s\.lon,sea\[i\]\.latitude,sea\[i\]\.longitude\) <= 8/);
  assert.equal(APP_COASTAL_MAX_KM, 8);
  // A2: Benchmark und RUC wählen die Zelle je Spot über die gemeinsame Regel (scripts/spot-cells.mjs)
  assert.match(bench, /const plan = cellPlan\(cells\?\.spots\?\.\[spot\.key\], model\);/);
  assert.match(ruc, /cellPlan\(cells\.spots\[spot\.key\], RUC_MODEL_ID\)\?\.selection/);
  assert.equal(RUC_SELECTION, "a2");
});

test("app selection follows the 8 km coastal rule", () => {
  const baltic = { name: "Heiligenhafen", area: "Ostsee" };
  const lake = { name: "Dümmer See", area: "Niedersachsen" };
  assert.equal(appSelection(baltic, "ecmwf_ifs025", 3, 13), "sea");
  assert.equal(appSelection(baltic, "ecmwf_ifs025", 9, 1), "land");
  assert.equal(appSelection(lake, "icon_seamless", 2, 2), "sea");
  assert.equal(appSelection(lake, "gfs_seamless", 2, 30), "land");
  assert.equal(appSelection(baltic, "icon_d2", 3, 9), null);
  assert.equal(appSelection(baltic, "dwd_icon_d2_ruc_native", 3, 1), null);
  assert.equal(a2Selection(baltic, "gfs_seamless", 3), "sea");
  assert.equal(a2Selection(baltic, "gfs_seamless", 9), "land");
  assert.equal(a2Selection(lake, "gfs_seamless", 2), "land");
  assert.equal(a2Selection(lake, "dwd_icon_d2_ruc_native", 2), "sea");
});

test("classifies the nearest cell as sea or land", () => {
  const sea = { latitude: 54.40, longitude: 11.00 }, land = { latitude: 54.38, longitude: 11.02 };
  assert.equal(classifyNearest({ sea, land, nearest: land }), "land");
  assert.equal(classifyNearest({ sea, land, nearest: sea }), "sea");
  assert.equal(classifyNearest({ sea, land: sea, nearest: sea }), "same");
  assert.equal(classifyNearest({ sea, land }), "unknown");
});

test("A2: RUC uses the sea cell at a coastal spot", () => {
  const spot = { name: "Testspot", area: "Ostsee", region: "baltic", lat: 54.39, lon: 11.01, inBenchmark: true };
  const sea = { latitude: 54.40, longitude: 11.00 }, land = { latitude: 54.38, longitude: 11.02 };
  const audited = auditSpot(spot, {
    icon_seamless: { sea, land, nearest: land },
    dwd_icon_d2_ruc_native: { sea, land, nearest: land }
  });
  assert.equal(audited.appCoastal, true);
  assert.equal(audited.models.icon_seamless.usesSeaCell.app, true);
  assert.equal(audited.models.icon_seamless.usesSeaCell.benchmark, true);
  // seit A2 nimmt RUC an Küstenspots die Meereszelle
  assert.equal(audited.models.dwd_icon_d2_ruc_native.usesSeaCell.ruc, true);
  const summary = summarize([audited]);
  assert.equal(summary.rucWithoutSeaCell, 0);
  assert.equal(summary.benchmarkWithoutSeaCell, 0);
});

test("flags spots the benchmark treats as coast although the app treats them as inland", () => {
  const spot = { name: "Weit weg", area: "Ostsee", region: "baltic", lat: 54.0, lon: 11.0, inBenchmark: true };
  const far = { latitude: 54.2, longitude: 11.0 }, land = { latitude: 54.0, longitude: 11.0 };
  const audited = auditSpot(spot, { icon_seamless: { sea: far, land, nearest: land } });
  assert.equal(audited.appCoastal, false);
  const summary = summarize([audited]);
  assert.equal(summary.regionMismatch, 1);
});
