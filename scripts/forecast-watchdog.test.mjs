import test from "node:test";
import assert from "node:assert/strict";
import { isDue, requireFreshObservations } from "./forecast-watchdog.mjs";
import { runSamplerWithRetries } from "./sampler-retry.mjs";

const now = Date.parse("2026-12-03T12:00:00Z");
const observation = (time, windKnots = 10) => ({ timestamp: time, windKnots });

test("samplers require both a recent collection and a fresh usable measurement", () => {
  const history = {
    updatedAt: "2026-12-03T11:40:00Z",
    observations: [observation("2026-12-03T11:00:00Z")]
  };
  assert.equal(isDue("pudumaps", history, now), false);
  assert.equal(isDue("aemet", history, now), false);
  assert.equal(isDue("pudumaps", { ...history, updatedAt: "2026-12-03T11:00:00Z" }, now), true);
  assert.equal(isDue("aemet", { ...history, updatedAt: "2026-12-03T06:00:00Z" }, now), true);
  assert.equal(isDue("pudumaps", {
    ...history, observations: [observation("2026-12-03T07:00:00Z")]
  }, now), true);
  assert.equal(isDue("aemet", {
    ...history, observations: [observation("2026-12-03T11:00:00Z", null)]
  }, now), true);
  assert.equal(isDue("pudumaps", null, now), true);
});

test("benchmark is due only after 24 hours or with missing or future state", () => {
  assert.equal(isDue("benchmark", { updatedAt: "2026-12-02T12:01:00Z" }, now), false);
  assert.equal(isDue("benchmark", { updatedAt: "2026-12-02T12:00:00Z" }, now), true);
  assert.equal(isDue("benchmark", { updatedAt: "2026-12-03T13:00:00Z" }, now), true);
  assert.equal(isDue("benchmark", null, now), true);
});

test("sampler attempts reject old, missing and future wind measurements", () => {
  assert.doesNotThrow(() => requireFreshObservations("pudumaps",
    [observation("2026-12-03T11:00:00Z")], now));
  assert.throws(() => requireFreshObservations("pudumaps",
    [observation("2026-12-03T07:00:00Z")], now), /no fresh usable wind/);
  assert.throws(() => requireFreshObservations("aemet", [], now), /no fresh usable wind/);
  assert.throws(() => requireFreshObservations("aemet",
    [observation("2026-12-03T13:00:00Z")], now), /no fresh usable wind/);
});

test("a stale snapshot triggers a retry and a fresh snapshot ends it", async () => {
  let attempts = 0;
  const waits = [];
  await runSamplerWithRetries(async () => {
    attempts++;
    requireFreshObservations("pudumaps", [
      observation(attempts === 1 ? "2026-12-03T07:00:00Z" : "2026-12-03T11:00:00Z")
    ], now);
  }, { wait: async delay => waits.push(delay), warn() {} });
  assert.equal(attempts, 2);
  assert.deepEqual(waits, [19 * 60 * 1000]);
});
