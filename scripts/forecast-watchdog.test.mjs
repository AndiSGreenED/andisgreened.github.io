import test from "node:test";
import assert from "node:assert/strict";
import { isDue, requireFreshObservations } from "./forecast-watchdog.mjs";

const now = Date.parse("2026-12-03T12:00:00Z");
const observation = (time, windKnots = 10) => ({ timestamp: time, windKnots });

test("old measurements remain useful and do not trigger immediate re-fetch loops", () => {
  const staleArchive = {
    updatedAt: "2026-12-03T11:40:00Z",
    lastAttempt: { status: "stale", checkedAt: "2026-12-03T11:40:00Z" },
    observations: [observation("2026-12-03T07:00:00Z")]
  };
  assert.equal(isDue("pudumaps", staleArchive, now), false);
  assert.equal(isDue("aemet", staleArchive, now), false);
  assert.equal(isDue("pudumaps", { ...staleArchive, lastAttempt: { checkedAt: "2026-12-03T11:00:00Z" } }, now), true);
  assert.equal(isDue("aemet", { ...staleArchive, lastAttempt: { checkedAt: "2026-12-03T06:00:00Z" } }, now), true);
  const oldButRecentlyCollected = { updatedAt: "2026-12-03T11:55:00Z", observations: [observation("2026-12-02T07:00:00Z")] };
  assert.equal(isDue("pudumaps", oldButRecentlyCollected, now), false);
  assert.equal(isDue("aemet", oldButRecentlyCollected, now), false);
});

test("failed samplers wait until their persisted one-hour retry time", () => {
  const failed = { updatedAt: "2026-12-03T10:00:00Z", lastAttempt: {
    status: "error", checkedAt: "2026-12-03T12:00:00Z", nextAttemptAt: "2026-12-03T13:00:00Z"
  } };
  assert.equal(isDue("pudumaps", failed, Date.parse("2026-12-03T12:59:59Z")), false);
  assert.equal(isDue("aemet", failed, Date.parse("2026-12-03T12:59:59Z")), false);
  assert.equal(isDue("pudumaps", failed, Date.parse("2026-12-03T13:00:00Z")), true);
  assert.equal(isDue("aemet", failed, Date.parse("2026-12-03T13:00:00Z")), true);
});

test("validation and wave schedules use their last collection time", () => {
  const at = time => Date.parse(`2026-12-22T${time}:00Z`);
  assert.equal(isDue("validation", { updatedAt: "2026-12-22T09:04:00Z" }, at("11:59")), false);
  assert.equal(isDue("validation", { updatedAt: "2026-12-22T11:50:00Z" }, at("12:01")), true);
  assert.equal(isDue("validation", { updatedAt: "2026-12-22T00:05:00Z" }, at("06:01")), true);
  assert.equal(isDue("validation", null, now), true);
  assert.equal(isDue("waves", { updatedAt: "2026-12-03T11:30:00Z" }, now), false);
  assert.equal(isDue("waves", { updatedAt: "2026-12-03T11:00:00Z" }, now), true);
});

test("freshness remains available as a diagnostic, not as the retry scheduler", () => {
  assert.doesNotThrow(() => requireFreshObservations("pudumaps", [observation("2026-12-03T11:00:00Z")], now));
  assert.throws(() => requireFreshObservations("pudumaps", [observation("2026-12-03T07:00:00Z")], now), /no fresh usable wind/);
  assert.throws(() => requireFreshObservations("aemet", [], now), /no fresh usable wind/);
  assert.throws(() => requireFreshObservations("aemet", [observation("2026-12-03T13:00:00Z")], now), /no fresh usable wind/);
});
