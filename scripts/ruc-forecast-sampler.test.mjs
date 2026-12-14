import test from "node:test";
import assert from "node:assert/strict";
import {
  hasRucRun,
  mergeRucArchive,
  normalizeRucForecastResponse,
  normalizeRucMetadata,
  rucMetadataReady,
  selectRucSpots,
  RUC_AVAILABILITY_BUFFER_MS,
  RUC_MODEL_ID,
  rucArchiveFilename
} from "./ruc-forecast-sampler.mjs";

const unix = value => Math.floor(Date.parse(value) / 1000);

test("normalizes official RUC metadata using model initialization and availability timestamps", () => {
  const metadata = normalizeRucMetadata({
    last_run_initialisation_time: unix("2026-12-09T10:00:00Z"),
    last_run_availability_time: unix("2026-12-09T10:42:00Z"),
    last_run_modification_time: unix("2026-12-09T10:40:00Z"),
    temporal_resolution_seconds: 3600,
    update_interval_seconds: 3600
  });
  assert.equal(metadata.issuedAt, "2026-12-09T10:00:00.000Z");
  assert.equal(metadata.availableAt, "2026-12-09T10:42:00.000Z");
  assert.equal(metadata.updateIntervalSeconds, 3600);
  assert.equal(metadata.temporalResolutionSeconds, 3600);
  assert.equal(metadata.dataEndAt, "2026-12-10T13:00:00.000Z");
  assert.equal(RUC_MODEL_ID, "dwd_icon_d2_ruc_native");
  assert.throws(() => normalizeRucMetadata({}), /invalid initialisation time/);
});

test("waits ten minutes after the model is available on Open Meteo", () => {
  const metadata = { availableAt: "2026-12-09T10:42:00.000Z" };
  assert.equal(RUC_AVAILABILITY_BUFFER_MS, 600000);
  assert.equal(rucMetadataReady(metadata, Date.parse("2026-12-09T10:51:59Z")), false);
  assert.equal(rucMetadataReady(metadata, Date.parse("2026-12-09T10:52:00Z")), true);
});

test("selects only supported German benchmark spots and excludes overseas favorites", () => {
  const spots = [
    { key: "north", lat: 54, lon: 8, region: "north_sea" },
    { key: "baltic", lat: 54, lon: 11, region: "baltic", favoriteGroup: "favorites_baltic" },
    { key: "inland", lat: 49, lon: 11, region: "inland" },
    { key: "hanstholm", lat: 57, lon: 8, region: "north_sea", favoriteGroup: "favorites_hanstholm" },
    { key: "chile", lat: -34, lon: -72, region: "inland", favoriteGroup: "favorites_ohiggins" },
    { key: "cadiz", lat: 36, lon: -6, region: "inland", favoriteGroup: "favorites_cadiz" }
  ];
  assert.deepEqual(selectRucSpots(spots).map(spot => spot.key), ["baltic", "inland", "north"]);
});

test("normalizes per spot forecast series and stores the snapped grid coordinates", () => {
  const issuedAt = "2026-12-09T10:00:00.000Z";
  const metadata = { issuedAt, dataEndAt: "2026-12-09T13:00:00.000Z" };
  const times = [
    "2026-12-09T09:00:00Z",
    "2026-12-09T10:00:00Z",
    "2026-12-09T11:00:00Z",
    "2026-12-09T12:00:00Z",
    "2026-12-09T13:00:00Z"
  ];
  const spots = [
    { key: "one", lat: 54, lon: 8, region: "north_sea" },
    { key: "two", lat: 49, lon: 11, region: "inland" }
  ];
  const response = [
    { latitude: 54.01, longitude: 8.02, hourly: {
      time: times, wind_speed_10m: [4, 8, 10, 12, 14], wind_direction_10m: [180, 270, 280, 360, 90]
    } },
    { latitude: 49.02, longitude: 12.0, hourly: {
      time: times, wind_speed_10m: [null, null, 7, 8, 9], wind_direction_10m: [null, null, 270, 270, 270]
    } }
  ];
  const result = normalizeRucForecastResponse(response, spots, metadata);
  assert.equal(result.status, "partial");
  assert.equal(result.requestedLocations, 2);
  assert.equal(result.storedLocations, 1);
  assert.deepEqual(result.times, ["2026-12-09T11:00:00.000Z", "2026-12-09T12:00:00.000Z"]);
  assert.equal(result.locations[0].key, "one");
  assert.deepEqual(result.locations[0].windSpeedKnots, [10, 12]);
  assert.deepEqual(result.locations[0].windDirectionDeg, [280, 0]);
  assert.equal(result.locations[0].gridLatitude, 54.01);
  assert.equal(result.locations[0].gridLongitude, 8.02);
  assert.ok(result.locations[0].gridDistanceKm < 2);
  const inDomainMissingWind = [response[0], {
    latitude: 49.02, longitude: 11.01,
    hourly: { time: times, wind_speed_10m: [null, null, null, null, null] }
  }];
  assert.throws(() => normalizeRucForecastResponse(inDomainMissingWind, spots, metadata),
    /no usable wind values for in-domain spot/);
});

test("rejects inconsistent time axes instead of silently shifting values", () => {
  const metadata = { issuedAt: "2026-12-09T10:00:00Z", dataEndAt: "2026-12-09T13:00:00Z" };
  const spots = [
    { key: "one", lat: 54, lon: 8, region: "north_sea" },
    { key: "two", lat: 49, lon: 11, region: "inland" }
  ];
  const response = [
    { latitude: 54.01, longitude: 8.02, hourly: { time: ["2026-12-09T11:00:00Z"], wind_speed_10m: [10] } },
    { latitude: 49.02, longitude: 11.01, hourly: { time: ["2026-12-09T12:00:00Z"], wind_speed_10m: [12] } }
  ];
  assert.throws(() => normalizeRucForecastResponse(response, spots, metadata), /same forecast time axis/);
});

test("keeps all historical model runs and deduplicates by initialization time", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  const oldRun = { issuedAt: "2026-12-01T10:00:00Z", status: "complete" };
  const recentRun = { issuedAt: "2026-12-08T10:00:00Z", status: "complete" };
  const first = mergeRucArchive({ schemaVersion: 1, runs: [oldRun] }, recentRun, now);
  assert.deepEqual(first.runs.map(run => run.issuedAt), [oldRun.issuedAt, recentRun.issuedAt]);
  const replaced = mergeRucArchive(first, { ...recentRun, status: "partial", storedLocations: 59 }, now);
  assert.equal(replaced.runs.length, 2);
  assert.equal(replaced.runs[0].issuedAt, oldRun.issuedAt);
  assert.equal(rucArchiveFilename(oldRun.issuedAt), "ruc-forecast-2026-12-01.json");
  assert.equal(replaced.runs[1].status, "partial");
  assert.equal(hasRucRun(replaced, recentRun.issuedAt), true);
  assert.equal(hasRucRun(replaced, "2026-12-09T10:00:00Z"), false);
});

test("A10: favorites are fetched first and kept when the remaining spots fail", async () => {
  const { splitFavoritesFirst, combineRucResults } = await import("./ruc-forecast-sampler.mjs");
  const spots = [{ key: "a" }, { key: "f1", favoriteGroup: "favorites_baltic" }, { key: "b" }, { key: "f2", favoriteGroup: "favorites_baltic" }];
  const [first, second] = splitFavoritesFirst(spots);
  assert.deepEqual(first.map(s => s.key), ["f1", "f2"]);
  assert.deepEqual(second.map(s => s.key), ["a", "b"]);
  assert.equal(splitFavoritesFirst([{ key: "a" }]).length, 1);
  const fav = { cellSelection: "nearest", times: ["t1"], locations: [{ key: "f1" }, { key: "f2" }] };
  const partial = combineRucResults([fav], 4);
  assert.equal(partial.status, "partial");
  assert.equal(partial.storedLocations, 2);
  const full = combineRucResults([fav, { ...fav, locations: [{ key: "a" }, { key: "b" }] }], 4);
  assert.equal(full.status, "complete");
  assert.throws(() => combineRucResults([], 4), /no usable result/);
});

test("A10: remaining spots are fetched at most every three hours", async () => {
  const { includeRemainingSpots, RUC_REST_INTERVAL_MS } = await import("./ruc-forecast-sampler.mjs");
  assert.equal(RUC_REST_INTERVAL_MS, 3 * 3600000);
  assert.equal(includeRemainingSpots({}, "2026-12-14T10:00:00Z"), true);
  const control = { lastFullRunIssuedAt: "2026-12-14T10:00:00.000Z" };
  assert.equal(includeRemainingSpots(control, "2026-12-14T11:00:00Z"), false);
  assert.equal(includeRemainingSpots(control, "2026-12-14T12:00:00Z"), false);
  assert.equal(includeRemainingSpots(control, "2026-12-14T13:00:00Z"), true);
  // fällt ein Lauf aus, kommt der Rest beim nächsten verfügbaren Lauf
  assert.equal(includeRemainingSpots(control, "2026-12-14T15:00:00Z"), true);
});
