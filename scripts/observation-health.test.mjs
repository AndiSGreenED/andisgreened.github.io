import test from "node:test";
import assert from "node:assert/strict";
import {
  observationArchiveFreshness,
  reportObservationFreshness
} from "./observation-health.mjs";

test("reports the newest archived observation and its age", () => {
  const now = Date.parse("2026-12-02T12:00:00Z");
  const freshness = observationArchiveFreshness({
    observations: [
      { timestamp: "2026-12-02T10:00:00Z" },
      { timestamp: "2026-12-02T11:30:00Z" }
    ]
  }, now, 60 * 60 * 1000);
  assert.deepEqual(freshness, {
    latestObservationAt: "2026-12-02T11:30:00.000Z",
    ageMinutes: 30,
    fresh: true
  });
});

test("warns when observation archives are empty, stale, or future-dated", () => {
  const now = Date.parse("2026-12-02T12:00:00Z");
  const warnings = [];
  const warn = message => warnings.push(message);
  const maxAge = 60 * 60 * 1000;
  const empty = observationArchiveFreshness(null, now, maxAge);
  reportObservationFreshness("AEMET", empty, warn);
  const stale = observationArchiveFreshness({
    observations: [{ timestamp: "2026-12-02T10:00:00Z" }]
  }, now, maxAge);
  reportObservationFreshness("Pudumaps", stale, warn);
  const future = observationArchiveFreshness({
    observations: [{ timestamp: "2026-12-02T13:00:00Z" }]
  }, now, maxAge);
  reportObservationFreshness("DMC", future, warn);
  assert.equal(warnings.length, 3);
  assert.match(warnings[0], /no usable measurements/);
  assert.match(warnings[1], /120 minutes old/);
  assert.match(warnings[2], /timestamp is in the future/);
});
