import test from "node:test";
import assert from "node:assert/strict";
import { backoffAfterFailures, fatalSamplerError, REQUEST_MIN_INTERVAL_MS, runSamplerWithRetries, SAMPLER_BACKOFF_LADDER_MIN, SAMPLER_BACKOFF_MS, SAMPLER_MAX_ATTEMPTS, SAMPLER_RETRY_INTERVAL_MS, samplerFailureMetadata, waitForRequestSlot } from "./sampler-retry.mjs";

test("retries transient sampler failures no faster than once per minute", async () => {
  let attempts = 0;
  const waits = [];
  const result = await runSamplerWithRetries(async () => {
    attempts++;
    if (attempts < 3) throw new Error("temporary provider failure");
    return "archived";
  }, { wait: async delay => waits.push(delay), warn() {} });
  assert.equal(result, "archived");
  assert.equal(attempts, SAMPLER_MAX_ATTEMPTS);
  assert.deepEqual(waits, [SAMPLER_RETRY_INTERVAL_MS, SAMPLER_RETRY_INTERVAL_MS]);
  assert.equal(SAMPLER_RETRY_INTERVAL_MS, 60000);
});

test("stops after three attempts and does not retry explicitly fatal API errors", async () => {
  let attempts = 0;
  const waits = [];
  await assert.rejects(runSamplerWithRetries(async () => { attempts++; throw new Error("service unavailable"); },
    { wait: async delay => waits.push(delay), warn() {} }), /service unavailable/);
  assert.equal(attempts, 3);
  assert.equal(waits.length, 2);
  attempts = 0;
  await assert.rejects(runSamplerWithRetries(async () => { attempts++; throw fatalSamplerError("invalid API key", 401); },
    { wait: async () => assert.fail("fatal error must not be retried") }), /invalid API key/);
  assert.equal(attempts, 1);
});

test("retries temporary 404, rate limits and server errors, but not permanent client errors", async () => {
  for (const status of [404, 429, 503]) {
    let attempts = 0;
    const waits = [];
    await assert.rejects(runSamplerWithRetries(async () => { attempts++; throw Object.assign(new Error(`HTTP ${status}`), { status }); },
      { wait: async delay => waits.push(delay), warn() {} }), new RegExp(`HTTP ${status}`));
    assert.equal(attempts, 3);
    assert.deepEqual(waits, [60000, 60000]);
  }
  for (const status of [400, 401, 403]) {
    const waits = [];
    await assert.rejects(runSamplerWithRetries(async () => { throw Object.assign(new Error(`HTTP ${status}`), { status }); },
      { wait: async delay => waits.push(delay), warn() {} }), new RegExp(`HTTP ${status}`));
    assert.equal(waits.length, 0);
  }
});

test("honors provider Retry After when it exceeds the one minute minimum", async () => {
  let attempts = 0;
  const waits = [];
  const result = await runSamplerWithRetries(async () => {
    attempts++;
    if (attempts === 1)
      throw Object.assign(new Error("rate limited"), { status: 429, retryAfterMs: 90000 });
    return "ok";
  }, { wait: async delay => waits.push(delay), warn() {} });
  assert.equal(result, "ok");
  assert.equal(attempts, 2);
  assert.deepEqual(waits, [90000]);
});
test("A9: pauses 10, 31, 61, then at most 121 minutes after every third failed attempt", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  assert.deepEqual(SAMPLER_BACKOFF_LADDER_MIN, [10, 31, 61, 121]);
  assert.equal(SAMPLER_BACKOFF_MS, 600000);
  // Ein Lauf mit drei Versuchen (runSamplerWithRetries setzt error.attempts) → 10 min
  const first = samplerFailureMetadata(Object.assign(new Error("HTTP 500"), { attempts: 3 }), now);
  assert.deepEqual(first, { status: "error", checkedAt: "2026-12-09T12:00:00.000Z", failedAttempts: 3,
    nextAttemptAt: "2026-12-09T12:10:00.000Z", pauseMinutes: 10, error: "HTTP 500" });
  const second = samplerFailureMetadata(Object.assign(new Error("HTTP 500"), { attempts: 3 }), now, first);
  assert.equal(second.failedAttempts, 6);
  assert.equal(second.pauseMinutes, 31);
  const third = samplerFailureMetadata(Object.assign(new Error("x"), { attempts: 3 }), now, second);
  assert.equal(third.pauseMinutes, 61);
  let last = third;
  for (let i = 0; i < 5; i++) last = samplerFailureMetadata(Object.assign(new Error("x"), { attempts: 3 }), now, last);
  assert.equal(last.pauseMinutes, 121);
});

test("A9: single failed attempts accumulate and only every third one pauses", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  const a = samplerFailureMetadata(new Error("x"), now);
  assert.equal(a.failedAttempts, 1);
  assert.equal(a.pauseMinutes, undefined);
  assert.equal(a.nextAttemptAt, "2026-12-09T12:00:03.000Z");
  const b = samplerFailureMetadata(new Error("x"), now, a);
  assert.equal(b.pauseMinutes, undefined);
  const c = samplerFailureMetadata(new Error("x"), now, b);
  assert.equal(c.failedAttempts, 3);
  assert.equal(c.pauseMinutes, 10);
  // Ein Erfolg setzt die Zählung zurück
  const afterSuccess = samplerFailureMetadata(new Error("x"), now, { status: "fresh", checkedAt: "x" });
  assert.equal(afterSuccess.failedAttempts, 1);
  assert.equal(backoffAfterFailures(0), 0);
  assert.equal(backoffAfterFailures(9), 61 * 60000);
});

test("A9: requests start at least three seconds apart", async () => {
  assert.equal(REQUEST_MIN_INTERVAL_MS, 3000);
  let clock = 1_000_000;
  const waits = [];
  const wait = async ms => { waits.push(ms); clock += ms; };
  const now = () => clock;
  await waitForRequestSlot(wait, now);
  clock += 1000;
  await waitForRequestSlot(wait, now);
  clock += 5000;
  await waitForRequestSlot(wait, now);
  assert.deepEqual(waits, [2000]);
});

test("runSamplerWithRetries reports how many attempts were made", async () => {
  const error = await runSamplerWithRetries(async () => { throw new Error("down"); },
    { wait: async () => {}, warn() {} }).catch(e => e);
  assert.equal(error.attempts, 3);
});

test("A10: stale data backs off like failures, never below the normal interval, reset by fresh data", async () => {
  const { staleBackoff } = await import("./sampler-retry.mjs");
  const now = Date.parse("2026-12-17T08:00:00Z"), hour = 3600000;
  assert.deepEqual(staleBackoff("fresh", { status: "stale", staleChecks: 8 }, now, hour), {});
  let prev = null;
  const pauses = [];
  for (let i = 0; i < 14; i++) {
    const meta = staleBackoff("stale", prev, now, hour);
    pauses.push(meta.pauseMinutes ?? 0);
    prev = { status: "stale", ...meta };
  }
  assert.deepEqual(pauses, [0, 0, 10, 10, 10, 31, 31, 31, 61, 61, 61, 121, 121, 121]);
  assert.equal(prev.staleChecks, 14);
  // die Pause unterschreitet nie das normale Intervall
  assert.equal(staleBackoff("stale", { status: "stale", staleChecks: 2 }, now, hour).nextAttemptAt, "2026-12-17T09:00:00.000Z");
  assert.equal(staleBackoff("stale", { status: "stale", staleChecks: 11 }, now, hour).nextAttemptAt, "2026-12-17T10:01:00.000Z");
  // nach einem Fehler beginnt die Zählung neu
  assert.equal(staleBackoff("stale", { status: "error", staleChecks: 9 }, now, hour).staleChecks, 1);
});
