import test from "node:test";
import assert from "node:assert/strict";
import {
  danishUrl, mergeDanishObservations, mergeObservations,
  normalizeDanishCsv, normalizeReola, reolaStatus, requestText, summarizeWaveHealth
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

test("wave requests retry one transient network failure and retain its cause details", async () => {
  let calls = 0;
  const waits = [];
  const networkError = new TypeError("fetch failed", {
    cause: Object.assign(new Error("DNS lookup failed"), {
      code: "EAI_AGAIN", syscall: "getaddrinfo", hostname: "kystatlas.kyst.dk"
    })
  });
  const result = await requestText("https://kystatlas.kyst.dk/data/boelge/response.aspx", {
    fetchImpl: async (_url, options) => {
      calls++;
      assert.equal(options.headers["user-agent"], "SurfsApp-WaveSampler/1.0");
      if (calls === 1) throw networkError;
      return { ok: true, text: async () => "Datotid,H_s\n" };
    },
    wait: async delay => waits.push(delay),
    timeoutMs: 1000
  });
  assert.equal(result, "Datotid,H_s\n");
  assert.equal(calls, 2);
  assert.deepEqual(waits, [15000]);
});

test("wave requests do not retry permanent HTTP errors and retry temporary server errors once", async () => {
  let calls = 0;
  const waits = [];
  await assert.rejects(requestText("https://example.invalid", {
    fetchImpl: async () => {
      calls++;
      return { ok: false, status: 404, headers: { get: () => null } };
    },
    wait: async delay => waits.push(delay),
    timeoutMs: 1000
  }), /HTTP 404/);
  assert.equal(calls, 1);
  assert.equal(waits.length, 0);

  calls = 0;
  waits.length = 0;
  await assert.rejects(requestText("https://example.invalid", {
    fetchImpl: async () => {
      calls++;
      return { ok: false, status: 503, headers: { get: () => null } };
    },
    wait: async delay => waits.push(delay),
    timeoutMs: 1000
  }), /HTTP 503/);
  assert.equal(calls, 2);
  assert.deepEqual(waits, [15000]);
});

test("overall wave health distinguishes healthy, partial and unavailable stations", () => {
  const checks = [
    { source: "reola", stationId: 1, status: "available", usable: 4 },
    { source: "reola", stationId: 2, status: "empty", usable: 0 },
    { source: "kystatlas", stationId: 3, status: "error", usable: 0 }
  ];
  assert.deepEqual(summarizeWaveHealth(checks, 4), {
    status: "partial", stationsChecked: 3, stationsWithData: 1,
    observationsCollected: 4, emptyStations: 1, staleStations: 0,
    invalidStations: 0, errorStations: 1
  });
  assert.equal(summarizeWaveHealth(checks.map(row => ({ ...row, status: "empty" }))).status, "unavailable");
  assert.equal(summarizeWaveHealth(checks.map(row => ({ ...row, status: "data", usable: 1 }))).status, "healthy");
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
