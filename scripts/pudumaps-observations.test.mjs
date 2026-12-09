import test from "node:test";
import assert from "node:assert/strict";
import {
  mapPudumapsHistoryToSpots,
  mergePudumapsHistory,
  normalizePudumapsObservations,
  normalizePudumapsStations,
  PUDUMAPS_PICHILEMU_STATION_CODE,
  pudumapsOhigginsSpots,
  summarizePudumapsAttempt
} from "./pudumaps-observations.mjs";

test("normalizes DMC station and latest wind observations from Pudumaps", () => {
  const stations = normalizePudumapsStations({ data: [
    {
      codigo_nacional: 123,
      nombre: "Coastal station",
      region: "Región del Libertador General Bernardo O'Higgins",
      lat: -34,
      lon: -72
    },
    {
      codigo_nacional: 456,
      nombre: "Other region",
      region: "Valparaíso",
      lat: -33,
      lon: -71
    }
  ] });
  assert.equal(stations.length, 1);
  assert.equal(stations[0].code, "123");

  const observations = normalizePudumapsObservations({ data: [
    {
      codigo_nacional: 123,
      snapshot_at: "2026-11-22T10:05:00Z",
      viento_kt: 12,
      viento_dir_deg: 360
    },
    {
      codigo_nacional: 456,
      snapshot_at: "2026-11-22T10:05:00Z",
      viento_kt: 99,
      viento_dir_deg: 90
    },
    {
      codigo_nacional: 123,
      snapshot_at: "2026-11-22T10:05:00Z",
      viento_kt: null,
      viento_dir_deg: null
    }
  ] }, stations);
  assert.deepEqual(observations, [{
    stationCode: "123",
    timestamp: "2026-11-22T10:05:00.000Z",
    windKnots: 12,
    windDirectionDeg: 0
  }]);
  assert.throws(() => normalizePudumapsStations({}), /Unexpected Pudumaps station/);
  assert.throws(() => normalizePudumapsObservations({}, stations), /Unexpected Pudumaps observation/);
});

test("filters new DMC collection to the Pichilemu aerodrome station", () => {
  assert.equal(PUDUMAPS_PICHILEMU_STATION_CODE, "340115");
  assert.deepEqual(pudumapsOhigginsSpots(), [
    { name: "Pichilemu", lat: -34.39, lon: -72.01 }
  ]);

  const stations = normalizePudumapsStations({ data: [
    { codigo_nacional: 340115, nombre: "Pichilemu aeródromo",
      region: "Región del Libertador General Bernardo O\u0027Higgins",
      lat: -34.39417, lon: -72.01861 },
    { codigo_nacional: 340045, nombre: "Rancagua",
      region: "Región del Libertador General Bernardo O\u0027Higgins",
      lat: -34.17222, lon: -70.77611 }
  ] }, new Set([PUDUMAPS_PICHILEMU_STATION_CODE]));
  assert.equal(stations.length, 1);
  assert.equal(stations[0].code, "340115");

  const observations = normalizePudumapsObservations({ data: [
    { codigo_nacional: 340115, snapshot_at: "2026-12-08T07:00:00Z", viento_kt: 12, viento_dir_deg: 180 },
    { codigo_nacional: 340045, snapshot_at: "2026-12-08T07:00:00Z", viento_kt: 25, viento_dir_deg: 270 }
  ] }, stations);
  assert.equal(observations.length, 1);
  assert.equal(observations[0].stationCode, "340115");

  const history = mergePudumapsHistory(null, stations, observations, Date.parse("2026-12-08T08:00:00Z"));
  const mapped = mapPudumapsHistoryToSpots(history, [
    { key: "pichilemu", lat: -34.39, lon: -72.01 }
  ], "2026-12-08").get("pichilemu");
  assert.equal(mapped.stationCode, "340115");
  assert.ok(mapped.distanceKm < 1);
});

test("archives unique snapshots and maps hourly wind to nearby Chile spots", () => {
  const stations = [{
    code: "123",
    name: "Coastal station",
    region: "O'Higgins",
    lat: -34,
    lon: -72
  }];
  const observations = [
    {
      stationCode: "123",
      timestamp: "2026-11-22T10:05:00Z",
      windKnots: 10,
      windDirectionDeg: 350
    },
    {
      stationCode: "123",
      timestamp: "2026-11-22T10:45:00Z",
      windKnots: 12,
      windDirectionDeg: 10
    }
  ];
  const now = Date.parse("2026-11-22T11:00:00Z");
  const history = mergePudumapsHistory(null, stations, observations, now);
  const deduplicated = mergePudumapsHistory(history, stations, observations, now);
  assert.equal(deduplicated.observations.length, 2);

  const spot = { key: "coast", lat: -34, lon: -72 };
  const nearby = mapPudumapsHistoryToSpots(deduplicated, [spot], "2026-11-22").get(spot.key);
  assert.equal(nearby.distanceKm, 0);
  assert.equal(nearby.stationCode, "123");
  assert.equal(nearby.hourly.get("2026-11-22T10:00:00.000Z").meanWindKnots, 11);
  assert.equal(nearby.hourly.get("2026-11-22T10:00:00.000Z").observationStartAt,
    "2026-11-22T10:05:00.000Z");
  assert.equal(nearby.hourly.get("2026-11-22T10:00:00.000Z").observationEndAt,
    "2026-11-22T10:45:00.000Z");
  assert.ok(nearby.hourly.get("2026-11-22T10:00:00.000Z").meanDirectionDeg < 1 ||
    nearby.hourly.get("2026-11-22T10:00:00.000Z").meanDirectionDeg > 359);

  const far = mapPudumapsHistoryToSpots(
    deduplicated, [{ key: "far", lat: -35, lon: -74 }], "2026-11-22", 1
  ).get("far");
  assert.equal(far.distanceKm, null);
  assert.equal(mapPudumapsHistoryToSpots(null, [spot], "2026-11-22").get("coast").distanceKm, null);
});

test("prunes archived DMC observations older than 90 days", () => {
  const previous = {
    schemaVersion: 1,
    updatedAt: "2026-08-01T00:00:00.000Z",
    stations: [],
    observations: [{
      stationCode: "123",
      timestamp: "2026-08-01T00:00:00.000Z",
      windKnots: 5,
      windDirectionDeg: 180
    }]
  };
  const now = Date.parse("2026-11-22T00:00:00Z");
  const history = mergePudumapsHistory(previous, [], [], now);
  assert.deepEqual(history.observations, []);
  assert.throws(() => mergePudumapsHistory({ schemaVersion: 2 }, [], [], now),
    /Invalid Pudumaps observation archive/);
});

test("records stale and empty Pudumaps responses once without misreporting fresh data", () => {
  const now = Date.parse("2026-12-08T12:00:00Z");
  const observations = [{ timestamp: "2026-12-08T07:00:00Z", windKnots: 5 }];
  assert.deepEqual(summarizePudumapsAttempt(observations, now, {
    data: [{}, {}], updated_at: "2026-12-08T07:01:00Z"
  }), {
    status: "stale", checkedAt: "2026-12-08T12:00:00.000Z",
    responseRecords: 2, usableObservations: 1,
    latestObservationAt: "2026-12-08T07:00:00.000Z", ageMinutes: 300,
    sourceUpdatedAt: "2026-12-08T07:01:00Z"
  });
  assert.equal(summarizePudumapsAttempt([], now, { data: [] }).status, "empty");
  assert.equal(summarizePudumapsAttempt([
    { timestamp: "2026-12-08T13:00:00Z", windKnots: 5 }
  ], now).status, "future");
  const history = mergePudumapsHistory(null, [], [
    { stationCode: "123", timestamp: "2026-12-08T14:00:00Z", windKnots: 5 }
  ], now);
  assert.deepEqual(history.observations, []);
});
