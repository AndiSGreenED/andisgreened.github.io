import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const RUC_WATCHDOG_MIN_INTERVAL_MS = 15 * 60 * 1000;
export const RUC_DEFAULT_UPDATE_INTERVAL_MS = 60 * 60 * 1000;
export const RUC_AVAILABILITY_BUFFER_MS = 10 * 60 * 1000;

export function isRucDue(control, now = Date.now()) {
  if (control === null || control === undefined) return true;
  if (typeof control !== "object" || Array.isArray(control) || control.schemaVersion !== 1)
    throw new Error("Invalid RUC sampler control state");

  const nextAttemptAt = Date.parse(control.lastAttempt?.nextAttemptAt);
  if (control.lastAttempt?.nextAttemptAt) {
    if (!Number.isFinite(nextAttemptAt))
      throw new Error("Invalid RUC retry deadline in sampler control state");
    return nextAttemptAt <= now;
  }

  const checkedAt = Date.parse(control.lastAttempt?.checkedAt);
  const updatedAt = Date.parse(control.updatedAt);
  const lastAttemptAt = Number.isFinite(checkedAt) ? checkedAt : updatedAt;
  if (!Number.isFinite(lastAttemptAt)) return true;
  if (lastAttemptAt > now) return false;

  const updateIntervalSeconds = Number(control.updateIntervalSeconds);
  const intervalMs = Number.isFinite(updateIntervalSeconds) && updateIntervalSeconds > 0
    ? updateIntervalSeconds * 1000
    : RUC_DEFAULT_UPDATE_INTERVAL_MS;
  const latestAvailableAt = Date.parse(control.latestModelRunAvailableAt);
  const nextModelDueAt = Number.isFinite(latestAvailableAt)
    ? latestAvailableAt + intervalMs + RUC_AVAILABILITY_BUFFER_MS
    : lastAttemptAt + intervalMs;
  const minimumNextAttemptAt = lastAttemptAt + RUC_WATCHDOG_MIN_INTERVAL_MS;
  return now >= Math.max(nextModelDueAt, minimumNextAttemptAt);
}

async function main() {
  const path = process.argv[2];
  if (!path) throw new Error("Usage: node scripts/ruc-watchdog.mjs <ruc-sampler-state.json>");
  let control = null;
  try {
    control = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const due = isRucDue(control);
  console.error(`[RUC Watchdog] ${due ? "sampler due" : "sampler not due"}`);
  console.log(due);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => {
    console.error(`[RUC Watchdog] ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
