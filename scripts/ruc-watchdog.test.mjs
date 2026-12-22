import test from "node:test";
import assert from "node:assert/strict";
import { isRucDue, RUC_AVAILABILITY_BUFFER_MS, RUC_DEFAULT_UPDATE_INTERVAL_MS, RUC_WATCHDOG_MIN_INTERVAL_MS } from "./ruc-watchdog.mjs";

const now = Date.parse("2026-12-10T12:00:00Z");

test("starts a first collection when no durable control state exists", () => {
  assert.equal(isRucDue(null, now), true);
  assert.equal(isRucDue(undefined, now), true);
});

test("waits for the model update interval after a successful collection", () => {
  const control = {
    schemaVersion: 1,
    updatedAt: "2026-12-10T11:10:00Z",
    updateIntervalSeconds: 3600,
    lastAttempt: { status: "complete", checkedAt: "2026-12-10T11:10:00Z" }
  };
  assert.equal(isRucDue(control, now), false);
  assert.equal(isRucDue(control, Date.parse("2026-12-10T12:09:59Z")), false);
  assert.equal(isRucDue(control, Date.parse("2026-12-10T12:10:00Z")), true);
});

test("schedules against the model availability interval and its propagation buffer", () => {
  const control = {
    schemaVersion: 1,
    updatedAt: "2026-12-10T14:24:37Z",
    latestModelRunAvailableAt: "2026-12-10T13:53:18Z",
    updateIntervalSeconds: 3600,
    lastAttempt: { status: "complete", checkedAt: "2026-12-10T14:24:37Z" }
  };
  assert.equal(isRucDue(control, Date.parse("2026-12-10T15:03:17Z")), false);
  assert.equal(isRucDue(control, Date.parse("2026-12-10T15:03:18Z")), true);
  assert.equal(RUC_AVAILABILITY_BUFFER_MS, 600000);
});

test("uses a safe one hour default when model interval is not yet known", () => {
  const control = { schemaVersion: 1, updatedAt: "2026-12-10T11:00:00Z" };
  assert.equal(isRucDue(control, Date.parse("2026-12-10T11:59:59Z")), false);
  assert.equal(isRucDue(control, now), true);
  assert.equal(RUC_DEFAULT_UPDATE_INTERVAL_MS, 3600000);
});

test("honors the persisted one hour failure cooldown", () => {
  const control = {
    schemaVersion: 1,
    updatedAt: "2026-12-10T11:00:00Z",
    updateIntervalSeconds: 3600,
    lastAttempt: {
      status: "error",
      checkedAt: "2026-12-10T11:00:00Z",
      nextAttemptAt: "2026-12-10T12:00:00Z"
    }
  };
  assert.equal(isRucDue(control, Date.parse("2026-12-10T11:59:59Z")), false);
  assert.equal(isRucDue(control, now), true);
});

test("never starts more often than the configured minimum interval", () => {
  const control = {
    schemaVersion: 1,
    updatedAt: "2026-12-10T11:50:00Z",
    updateIntervalSeconds: 60,
    lastAttempt: { checkedAt: "2026-12-10T11:50:00Z" }
  };
  assert.equal(isRucDue(control, now), false);
  assert.equal(isRucDue(control, Date.parse("2026-12-10T12:05:00Z")), true);
  assert.equal(RUC_WATCHDOG_MIN_INTERVAL_MS, 900000);
});

test("does not trigger immediately for a future state timestamp", () => {
  const control = { schemaVersion: 1, updatedAt: "2026-12-10T12:01:00Z" };
  assert.equal(isRucDue(control, now), false);
});

test("fails closed for malformed control state and retry deadlines", () => {
  assert.throws(() => isRucDue({ schemaVersion: 2 }, now), /Invalid RUC sampler control state/);
  assert.throws(() => isRucDue({ schemaVersion: 1, lastAttempt: { nextAttemptAt: "bad" } }, now), /Invalid RUC retry deadline/);
});

test("A6: the central watchdog also checks RUC on every run, each source isolated", async () => {
  const { readFileSync } = await import("node:fs");
  const wf = readFileSync(new URL("../.github/workflows/forecast-watchdog.yml", import.meta.url), "utf8");
  assert.match(wf, /for source in ruc pudumaps aemet validation waves downloads; do/);
  assert.match(wf, /checker=\(node scripts\/ruc-watchdog\.mjs "\$file"\)/);
  assert.doesNotMatch(wf, /github\.event\.workflow_run\.name == 'APK Download Statistik'/);
  // Ein Fehler bei einer Quelle bricht die Schleife nicht ab, sondern markiert nur den Lauf.
  assert.ok((wf.match(/failed=1\n\s+continue/g) || []).length >= 3);
  // Download-Statistik: Fälligkeit nach dem letzten Lauf, nicht nach der Datei (die sich ohne neue Downloads nicht ändert).
  assert.match(wf, /file=\.benchmark\/download-stats-last-run\.json/);
  assert.match(wf, /jq '\{updatedAt: \(\[\.\[\] \| \.createdAt\] \| max\)\}'/);
  // Jede Quelle behält einen eigenen Zeitplan: Nur zeitgesteuerte (nicht vom Wächter gestartete) Sammelläufe
  // lösen den Wächter über workflow_run aus. Ohne sie bricht die Kette ab (14.12.2026: 0 Läufe von 23:17 bis 09:00).
  const { readdirSync } = await import("node:fs");
  const dir = new URL("../.github/workflows/", import.meta.url);
  const scheduled = readdirSync(dir).filter(f => /^\s*schedule:/m.test(readFileSync(new URL(f, dir), "utf8"))).sort();
  assert.deepEqual(scheduled, ["aemet-observation-sampler.yml", "download-stats.yml", "forecast-watchdog.yml",
    "pudumaps-observation-sampler.yml", "ruc-forecast-watchdog.yml", "station-validation.yml", "wave-observation-sampler.yml"]);
});

test("A6: the relay ticks the watchdog, hands over to itself and ends on the agreed date", async () => {
  const { readFileSync } = await import("node:fs");
  const relay = readFileSync(new URL("../.github/workflows/ruc-relay.yml", import.meta.url), "utf8");
  const watchdog = readFileSync(new URL("../.github/workflows/forecast-watchdog.yml", import.meta.url), "utf8");
  const until = relay.match(/RELAY_UNTIL: "([^"]+)"/)[1];
  assert.equal(until, "2027-01-14T23:59:00Z");
  assert.ok(watchdog.includes(`RELAY_UNTIL: "${until}"`), "Wächter und Relais nutzen dieselbe Frist");
  assert.match(relay, /gh workflow run forecast-watchdog\.yml --ref main/);
  assert.match(relay, /gh workflow run ruc-relay\.yml --ref main/);
  assert.match(relay, /group: sammler-relais\n\s+cancel-in-progress: false/);
  const runSeconds = Number(relay.match(/RUN_SECONDS: "(\d+)"/)[1]);
  const timeoutMinutes = Number(relay.match(/timeout-minutes: (\d+)/)[1]);
  assert.ok(runSeconds / 60 + 5 < timeoutMinutes && timeoutMinutes < 360, "Übergabe vor dem Job-Zeitlimit");
  assert.match(watchdog, /gh run list --workflow ruc-relay\.yml/);
});
