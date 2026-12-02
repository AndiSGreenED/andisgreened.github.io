import test from "node:test";
import assert from "node:assert/strict";
import {
  fatalSamplerError,
  runSamplerWithRetries,
  SAMPLER_MAX_ATTEMPTS,
  SAMPLER_RETRY_INTERVAL_MS
} from "./sampler-retry.mjs";

test("retries sampler failures every 19 minutes until a usable result arrives", async () => {
  let attempts = 0;
  const waits = [];
  const warnings = [];
  const result = await runSamplerWithRetries(async () => {
    attempts++;
    if (attempts < 3) throw new Error("no usable wind observations");
    return "archived";
  }, {
    wait: async delay => waits.push(delay),
    warn: message => warnings.push(message)
  });

  assert.equal(result, "archived");
  assert.equal(attempts, 3);
  assert.deepEqual(waits, [SAMPLER_RETRY_INTERVAL_MS, SAMPLER_RETRY_INTERVAL_MS]);
  assert.equal(waits[0], 19 * 60 * 1000);
  assert.equal(warnings.length, 2);
});

test("stops after four attempts and does not retry fatal API errors", async () => {
  let attempts = 0;
  const waits = [];
  await assert.rejects(runSamplerWithRetries(async () => {
    attempts++;
    throw new Error("service unavailable");
  }, { wait: async delay => waits.push(delay), warn() {} }), /service unavailable/);
  assert.equal(attempts, SAMPLER_MAX_ATTEMPTS);
  assert.equal(waits.length, SAMPLER_MAX_ATTEMPTS - 1);

  attempts = 0;
  await assert.rejects(runSamplerWithRetries(async () => {
    attempts++;
    throw fatalSamplerError("invalid API key", 401);
  }, { wait: async () => assert.fail("fatal error must not be retried") }), /invalid API key/);
  assert.equal(attempts, 1);
});

test("retries rate limits and server errors but not other client errors", async () => {
  const waits = [];
  await assert.rejects(runSamplerWithRetries(async () => {
    throw Object.assign(new Error("rate limited"), { status: 429 });
  }, { wait: async delay => waits.push(delay), warn() {} }), /rate limited/);
  assert.equal(waits.length, SAMPLER_MAX_ATTEMPTS - 1);

  waits.length = 0;
  await assert.rejects(runSamplerWithRetries(async () => {
    throw Object.assign(new Error("not found"), { status: 404 });
  }, { wait: async delay => waits.push(delay), warn() {} }), /not found/);
  assert.equal(waits.length, 0);

  await assert.rejects(runSamplerWithRetries(async () => {
    throw Object.assign(new Error("unauthorized"), { status: 401 });
  }, { wait: async delay => waits.push(delay), warn() {} }), /unauthorized/);
  assert.equal(waits.length, 0);
});
