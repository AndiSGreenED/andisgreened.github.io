import test from "node:test";
import assert from "node:assert/strict";
import { fatalSamplerError, runSamplerWithRetries, SAMPLER_BACKOFF_MS, SAMPLER_MAX_ATTEMPTS, SAMPLER_RETRY_INTERVAL_MS, samplerFailureMetadata } from "./sampler-retry.mjs";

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
test("records a one-hour cooldown after the final failed attempt", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  assert.equal(SAMPLER_BACKOFF_MS, 3600000);
  assert.deepEqual(samplerFailureMetadata(new Error("HTTP 500"), now), {
    status: "error", checkedAt: "2026-12-09T12:00:00.000Z",
    nextAttemptAt: "2026-12-09T13:00:00.000Z", error: "HTTP 500"
  });
});
