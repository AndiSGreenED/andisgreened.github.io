import test from "node:test";
import assert from "node:assert/strict";
import { makeStatus, rucSummary, windSummary } from "./sampler-status.mjs";

test("status distinguishes measurements, actual collection and workflow runs", async () => {
  const now = Date.parse("2026-12-08T12:00:00Z");
  const run = { databaseId: 7, createdAt: "2026-12-08T11:00:00Z", status: "completed", conclusion: "success", event: "schedule" };
  const archive = {
    updatedAt: "2026-12-08T07:30:00Z",
    lastAttempt: { status: "stale", checkedAt: "2026-12-08T07:30:00Z", ageMinutes: 300 },
    observations: [{ timestamp: "2026-12-08T07:00:00Z" }]
  };
  const result = await makeStatus({
    now, runs: { pudumaps: [run], aemet: [], waves: [run], validation: [run], ruc: [run] },
    archives: { pudumaps: archive, aemet: null, ruc: { schemaVersion: 1, updatedAt: "2026-12-08T11:58:00Z", lastAttempt: { status: "complete" }, runs: [{ issuedAt: "2026-12-08T10:00:00Z", availableAt: "2026-12-08T10:48:00Z", updateIntervalSeconds: 3600, temporalResolutionSeconds: 3600, status: "complete", requestedLocations: 60, storedLocations: 58 }] } },
    waves: { updatedAt: "2026-12-08T08:00:00Z", checks: [{
      checkedAt: "2026-12-08T08:00:00Z",
      health: { status: "unavailable", stationsChecked: 7, stationsWithData: 0, observationsCollected: 0, errorStations: 2 },
      sources: [{ status: "empty" }]
    }] },
    validation: { updatedAt: "2026-12-07T23:00:00Z" }
  });
  assert.equal(result.sources.pudumaps.lastRun.conclusion, "success");
  assert.equal(result.sources.pudumaps.lastCollectedAt, archive.updatedAt);
  assert.equal(result.sources.pudumaps.lastAttempt.status, "stale");
  assert.equal(result.sources.pudumaps.latestObservationAt, archive.observations[0].timestamp);
  assert.equal(result.sources.aemet.latestObservationAt, null);
  assert.equal(result.sources.waves.checksLast24h, 1);
  assert.equal(result.sources.waves.lastChecks[0].status, "empty");
  assert.equal(result.sources.waves.lastHealth.status, "unavailable");
  assert.equal(result.sources.waves.lastHealth.errorStations, 2);
  assert.equal(result.sources.validation.lastCalculatedAt, "2026-12-07T23:00:00Z");
  assert.equal(result.sources.ruc.latestModelRunInitializedAt, "2026-12-08T10:00:00Z");
  assert.equal(result.sources.ruc.latestModelRunAvailableAt, "2026-12-08T10:48:00Z");
  assert.equal(result.sources.ruc.updateIntervalSeconds, 3600);
  assert.equal(result.sources.ruc.storedLocations, 58);
  assert.equal(result.sources.ruc.archivedRuns, 1);
  assert.deepEqual(rucSummary(null), { lastCollectedAt: null, lastAttempt: null, latestModelRunInitializedAt: null, latestModelRunAvailableAt: null, updateIntervalSeconds: null, temporalResolutionSeconds: null, latestRunStatus: null, requestedLocations: 0, storedLocations: 0, archivedRuns: 0 });
  assert.deepEqual(rucSummary({ schemaVersion: 1, updatedAt: "2026-12-09T12:00:00Z", archivedRuns: 2160, latestModelRunInitializedAt: "2026-12-09T11:00:00Z", latestModelRunAvailableAt: "2026-12-09T11:48:00Z", updateIntervalSeconds: 3600, temporalResolutionSeconds: 3600, latestRunStatus: "complete", requestedLocations: 66, storedLocations: 66 }), { lastCollectedAt: "2026-12-09T12:00:00Z", lastAttempt: null, latestModelRunInitializedAt: "2026-12-09T11:00:00Z", latestModelRunAvailableAt: "2026-12-09T11:48:00Z", updateIntervalSeconds: 3600, temporalResolutionSeconds: 3600, latestRunStatus: "complete", requestedLocations: 66, storedLocations: 66, archivedRuns: 2160 });
  assert.throws(() => rucSummary({ runs: {} }), /Invalid RUC forecast archive/);
  assert.deepEqual(windSummary(null), {
    lastCollectedAt: null, lastAttempt: null, latestObservationAt: null, archivedObservations: 0
  });
  assert.throws(() => windSummary({ observations: {} }), /Invalid wind observation archive/);
});


function emptyStatusInput(now) {
  return {
    now,
    runs: { pudumaps: [], aemet: [], waves: [], validation: [], ruc: [] },
    archives: { pudumaps: null, aemet: null, ruc: null },
    waves: null,
    validation: null
  };
}

test("unchanged sampler data keeps the last published timestamp", async () => {
  const first = await makeStatus(emptyStatusInput(Date.parse("2026-12-10T12:00:00Z")));
  const later = await makeStatus({
    ...emptyStatusInput(Date.parse("2026-12-10T13:00:00Z")),
    previousStatus: first
  });
  assert.deepEqual(later, first);
});

test("a new workflow result advances the sampler status timestamp", async () => {
  const first = await makeStatus(emptyStatusInput(Date.parse("2026-12-10T12:00:00Z")));
  const run = {
    databaseId: 99,
    createdAt: "2026-12-10T12:59:00Z",
    status: "completed",
    conclusion: "success",
    event: "schedule"
  };
  const later = await makeStatus({
    ...emptyStatusInput(Date.parse("2026-12-10T13:00:00Z")),
    runs: { pudumaps: [run], aemet: [], waves: [], validation: [], ruc: [] },
    previousStatus: first
  });
  assert.equal(later.updatedAt, "2026-12-10T13:00:00.000Z");
  assert.equal(later.sources.pudumaps.lastRun.id, 99);
});
