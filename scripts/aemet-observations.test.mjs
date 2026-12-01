import test from "node:test";
import assert from "node:assert/strict";
import {
  aemetStationFingerprint,
  mapAemetHistoryToSpots,
  mergeAemetHistory,
  normalizeAemetObservations
} from "./aemet-observations.mjs";
import { fetchAemetObservations } from "./aemet-observation-sampler.mjs";

const spots = [{ key: "conil", lat: 36.27, lon: -6.09 }];
const row = {
  idema: "5973X", ubi: "Station", lat: 36.27, lon: -6.09,
  fint: "2026-12-01T10:00:00", vv: 5, dv: 350
};

test("normalizes measured hourly AEMET wind and rejects distant or incomplete readings", () => {
  const rows = normalizeAemetObservations([
    { ...row, fint: "2026-12-01T10:00:00+0000" },
    { ...row, fint: "2026-12-01T10:10:00" },
    { ...row, idema: "far", lat: 39 },
    { ...row, idema: "missing", vv: null },
    { ...row, idema: "bad", dv: 361 }
  ], spots);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].timestamp, "2026-12-01T10:00:00.000Z");
  assert.ok(Math.abs(rows[0].windKnots - 5 * 3600 / 1852) < 1e-10);
  assert.equal(rows[0].direction, 350);
  assert.equal(rows[1].direction, null);
  assert.equal(normalizeAemetObservations([row], spots)[0].timestamp, "2026-12-01T10:00:00.000Z");
  assert.equal(normalizeAemetObservations([{ ...row, fint: "2026-12-01T11:00:00+01:00" }], spots)[0].timestamp,
    "2026-12-01T10:00:00.000Z");
  assert.throws(() => normalizeAemetObservations({}, spots), /Unexpected AEMET/);
});

test("retains deduplicated observations and maps only nearby stations", () => {
  const now = Date.parse("2026-12-01T11:00:00Z");
  const [reading] = normalizeAemetObservations([row], spots);
  const first = mergeAemetHistory(null, [reading], now);
  const history = mergeAemetHistory(first, [reading, {
    ...reading, timestamp: "2026-01-01T00:00:00.000Z"
  }], now);
  assert.equal(history.observations.length, 1);
  const stations = mapAemetHistoryToSpots(history, [...spots, { key: "far", lat: 40, lon: -6 }], "2026-12-01");
  assert.equal(stations.get("conil").stationCode, "5973X");
  assert.equal(stations.get("conil").hourly.get(reading.timestamp).meanDirectionDeg, 350);
  assert.equal(stations.has("far"), false);
  assert.equal(mapAemetHistoryToSpots(history, spots, "2026-12-02").size, 0);
  assert.notEqual(aemetStationFingerprint(spots, stations),
    aemetStationFingerprint(spots, new Map([["conil", { stationCode: "other" }]])));
  assert.throws(() => mergeAemetHistory({}, [], now), /Invalid AEMET/);
});

test("sends the key only to AEMET and rejects untrusted data URLs", async () => {
  const calls = [];
  const result = await fetchAemetObservations("test-key", async (url, options) => {
    calls.push({ url, options });
    return calls.length === 1
      ? { estado: 200, datos: "https://opendata.aemet.es/opendata/sh/abcdef" }
      : [row];
  });
  assert.equal(result.length, 1);
  assert.equal(calls[0].options.headers.api_key, "test-key");
  assert.equal(calls[1].options, undefined);
  await assert.rejects(fetchAemetObservations("test-key", async () =>
    ({ estado: 200, datos: "https://example.com/data" })), /Unexpected AEMET data URL/);
  await assert.rejects(fetchAemetObservations("", async () => []), /AEMET_API_KEY is required/);
});
