import test from "node:test";
import assert from "node:assert/strict";
import {
  danishProbe, danishUrl, mergeDanishObservations, mergeObservations,
  normalizeDanishCsv, normalizeReola, reolaStatus
} from "./wave-observation-sampler.mjs";
import { isDue } from "./forecast-watchdog.mjs";

const now = Date.parse("2026-12-06T12:00:00Z");
const station = { id: 4743 };
const payload = data => ({ id: 4743, data });

test("REOLA validates documented UNIX time, height, station and invalid flag", () => {
  const result = normalizeReola(payload([
    { time: 1796554800, hm0: 1.2, invalid: false, tp: 8, dirp: 260 },
    { time: 1796554800000, hm0: 1 },
    { time: 1796554800, hm0: -1 },
    { time: 1796554800, hm0: null },
    { time: 1796554800, hm0: 1, invalid: true },
    { time: 1796554800, hm0: 1, invalid: "unknown" }
  ]), station, now);
  assert.equal(result.observations.length, 1);
  assert.equal(result.invalid, 5);
  assert.equal(result.observations[0].timestamp, "2026-12-06T11:00:00.000Z");
  assert.equal(result.observations[0].peakPeriodS, 8);
  assert.throws(() => normalizeReola({ id: 1, data: [] }, station, now), /station ID/);
  assert.throws(() => normalizeReola({ id: 4743, data: {} }, station, now), /structure/);
});

test("source status separates empty, invalid, stale and fresh records", () => {
  assert.equal(reolaStatus(normalizeReola(payload([]), station, now), now).status, "empty");
  assert.equal(reolaStatus(normalizeReola(payload([{ hm0: 1 }]), station, now), now).status, "invalid");
  const row = time => normalizeReola(payload([{ time, hm0: 1 }]), station, now);
  assert.equal(reolaStatus(row((now - 5 * 3600000) / 1000), now).status, "stale");
  assert.equal(reolaStatus(row((now - 3600000) / 1000), now).status, "available");
});

test("archive deduplicates by station and measurement time", () => {
  const row = { stationId: 4743, timestamp: "2026-12-06T11:00:00.000Z", heightM: 1 };
  assert.deepEqual(mergeObservations([row], [{ ...row, heightM: 2 }, { ...row, stationId: 4742 }]), [
    { ...row, stationId: 4742 }, { ...row, heightM: 2 }
  ]);
});

test("historical Danish probe distinguishes CSV from errors without treating it as live data", () => {
  assert.equal(danishProbe("Datotid, H_M0\n2018-10-01 00:00:00,1.82\n").status, "reachable");
  assert.throws(() => danishProbe("<html>error</html>"), /CSV/);
  assert.throws(() => danishProbe("Datotid, H_M0\n"), /CSV/);
});

test("Danish CSV stores plausible recent measurements without inventing a timezone", () => {
  const header = "Datotid, H_M0, T_s, Dir, East, North, slut_dato";
  const data = [
    "2026-12-06 11:30:00,1.82,6.7,286.9,441896,6259258,",
    "2026-12-06 12:00:00,,6.7,286.9,441896,6259258,",
    "2018-10-01 00:00:00,1.82,6.7,286.9,441896,6259258,",
    "2026-02-30 00:00:00,1.82,6.7,286.9,441896,6259258,",
    "broken,row"
  ];
  const result = normalizeDanishCsv([header, ...data].join("\n"), { id: 1053 }, now);
  assert.equal(result.invalid, 4);
  assert.equal(result.observations.length, 1);
  assert.equal(result.observations[0].sourceTime, "2026-12-06 11:30:00");
  assert.equal(result.observations[0].heightM, 1.82);
  assert.equal(result.observations[0].stationEndTime, null);
  assert.equal("timestamp" in result.observations[0], false);
  assert.equal(normalizeDanishCsv(header, { id: 1053 }, now).total, 0);
  assert.throws(() => normalizeDanishCsv("<html>Error</html>", { id: 1053 }, now), /header/);
  const hS = normalizeDanishCsv("Datotid,H_s,slut_dato\n2026-12-06 11:30:00,1.1,2026-12-06", { id: 1053 }, now);
  assert.equal(hS.observations[0].stationEndTime, "2026-12-06");
});

test("Danish observations deduplicate by station and unmodified source time", () => {
  const row = { stationId: 1053, sourceTime: "2026-12-06 11:30:00", heightM: 1 };
  assert.deepEqual(mergeDanishObservations([row], [{ ...row, heightM: 2 }, { ...row, stationId: 1043 }]), [
    { ...row, stationId: 1043 }, { ...row, heightM: 2 }
  ]);
  const url = new URL(danishUrl(1053, now));
  assert.equal(url.searchParams.get("startdate"), "20261106");
  assert.equal(url.searchParams.get("enddate"), "20261207");
});

test("wave watchdog uses last check even if sources were empty", () => {
  assert.equal(isDue("waves", { updatedAt: "2026-12-06T11:30:00Z" }, now), false);
  assert.equal(isDue("waves", { updatedAt: "2026-12-06T11:00:00Z" }, now), true);
  assert.equal(isDue("waves", null, now), true);
});
