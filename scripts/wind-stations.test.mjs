import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadWindStations, nearestStation } from "./wind-stations.mjs";
import { assignStations, parseSpots, selectBenchmarkSpots } from "./forecast-benchmark.mjs";
import { loadSpotCells } from "./spot-cells.mjs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("A4: the nearest station within the limit is chosen", () => {
  const stations = [{ id: "far", lat: 54.18, lon: 12.08 }, { id: "near", lat: 54.13, lon: 11.68 }];
  assert.equal(nearestStation({ lat: 54.1435, lon: 11.6656 }, stations).id, "near");
  assert.equal(nearestStation({ lat: 54.1435, lon: 11.6656 }, [stations[0]]), null);
});

test("A4: every Baltic favorite has a fixed station; Kägsdorf uses Bastorf, not Warnemünde", async () => {
  const updates = JSON.parse(read("../docs/spot-updates.json")).changes;
  const raw = parseSpots(read("../docs/index.html"));
  const spots = selectBenchmarkSpots(raw, updates, await loadSpotCells());
  const assigned = assignStations(spots, await loadWindStations());
  for (const spot of spots.filter(s => s.favoriteGroup === "favorites_baltic")) assert.ok(assigned.has(spot.key), spot.key);
  const k = updates.Kägsdorf;
  const station = assigned.get(`${k.lat.toFixed(5)},${k.lon.toFixed(5)}`);
  assert.equal(station.id, "06101");
  assert.ok(station.distanceKm < 3);
});

test("A4: observations are requested per station, never by coordinates", () => {
  const source = read("./forecast-benchmark.mjs");
  assert.match(source, /searchParams\.set\("dwd_station_id", stationId\)/);
  assert.doesNotMatch(source, /urlForBrightSky/);
});
