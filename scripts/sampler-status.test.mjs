import test from "node:test";
import assert from "node:assert/strict";
import { makeStatus, windSummary } from "./sampler-status.mjs";

test("status distinguishes measurements, actual collection and workflow runs", async () => {
  const now = Date.parse("2026-12-08T12:00:00Z");
  const run = { databaseId: 7, createdAt: "2026-12-08T11:00:00Z", status: "completed", conclusion: "success", event: "schedule" };
  const archive = {
    updatedAt: "2026-12-08T07:30:00Z",
    lastAttempt: { status: "stale", checkedAt: "2026-12-08T07:30:00Z", ageMinutes: 300 },
    observations: [{ timestamp: "2026-12-08T07:00:00Z" }]
  };
  const result = await makeStatus({
    now, runs: { pudumaps: [run], aemet: [], waves: [run], benchmark: [run] },
    archives: { pudumaps: archive, aemet: null },
    waves: { updatedAt: "2026-12-08T08:00:00Z", checks: [{ checkedAt: "2026-12-08T08:00:00Z", sources: [{ status: "empty" }] }] },
    benchmark: { updatedAt: "2026-12-07T23:00:00Z" }
  });
  assert.equal(result.sources.pudumaps.lastRun.conclusion, "success");
  assert.equal(result.sources.pudumaps.lastCollectedAt, archive.updatedAt);
  assert.equal(result.sources.pudumaps.lastAttempt.status, "stale");
  assert.equal(result.sources.pudumaps.latestObservationAt, archive.observations[0].timestamp);
  assert.equal(result.sources.aemet.latestObservationAt, null);
  assert.equal(result.sources.waves.checksLast24h, 1);
  assert.equal(result.sources.waves.lastChecks[0].status, "empty");
  assert.equal(result.sources.benchmark.lastCalculatedAt, "2026-12-07T23:00:00Z");
  assert.deepEqual(windSummary(null), {
    lastCollectedAt: null, lastAttempt: null, latestObservationAt: null, archivedObservations: 0
  });
  assert.throws(() => windSummary({ observations: {} }), /Invalid wind observation archive/);
});
