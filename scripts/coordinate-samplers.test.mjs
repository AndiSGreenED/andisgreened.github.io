import test from "node:test";
import assert from "node:assert/strict";
import { coordinateSamplers } from "./coordinate-samplers.mjs";

test("coordinates active and due samplers, waiting for completion", async () => {
  let time = Date.parse("2026-12-08T12:00:00Z");
  let calls = 0;
  const dispatched = [];
  const logs = [];
  await coordinateSamplers({
    now: () => time, wait: async ms => { time += ms; },
    list: async workflow => {
      if (workflow.startsWith("pudumaps"))
        return [{ databaseId: 1, status: calls++ ? "completed" : "in_progress", conclusion: "success" }];
      return dispatched.length ? [{ databaseId: 2, status: "completed", conclusion: "success", createdAt: new Date(time).toISOString() }] : [];
    },
    dispatch: async workflow => dispatched.push(workflow),
    due: async () => true,
    log: message => logs.push(message),
    timeoutMs: 2000, pollMs: 1000
  });
  assert.deepEqual(dispatched, ["aemet-observation-sampler.yml"]);
  assert.ok(logs.some(message => message.includes("pudumaps: run 1 success")));
  assert.ok(logs.some(message => message.includes("aemet: run 2 success")));
});

test("does not dispatch recent archives and bounds wait for stalled runs", async () => {
  let time = 0;
  const logs = [];
  await coordinateSamplers({
    now: () => time, wait: async ms => { time += ms; },
    list: async workflow => workflow.startsWith("pudumaps")
      ? [{ databaseId: 3, status: "in_progress" }] : [],
    dispatch: async () => assert.fail("unexpected dispatch"),
    due: async () => false,
    log: message => logs.push(message),
    timeoutMs: 2000, pollMs: 1000
  });
  assert.equal(time, 2000);
  assert.ok(logs.some(message => message.includes("did not finish")));
  assert.ok(logs.some(message => message.includes("recent archive")));
});

test("dispatch failure is visible and does not prevent the benchmark", async () => {
  const logs = [];
  await coordinateSamplers({
    list: async () => [], dispatch: async () => { throw new Error("HTTP 403"); },
    due: async () => true, log: message => logs.push(message)
  });
  assert.equal(logs.filter(message => message.includes("HTTP 403")).length, 2);
});
