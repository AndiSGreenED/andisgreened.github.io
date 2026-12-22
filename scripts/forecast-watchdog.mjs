import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { observationArchiveFreshness } from "./observation-health.mjs";

const HOUR = 60 * 60 * 1000;
const SOURCES = {
  pudumaps: { interval: HOUR, maxObservationAge: 4 * HOUR },
  aemet: { interval: 6 * HOUR, maxObservationAge: 8 * HOUR },
  waves: { interval: HOUR },
  validation: { slot: 3 * HOUR }, // V5: je 3-h-Fenster (00/03/06 … UTC) auf neue Modellläufe prüfen
  downloads: { interval: 24 * HOUR }
};

export function isDue(source, data, now = Date.now()) {
  const config = SOURCES[source];
  if (!config) throw new Error(`Unknown watchdog source: ${source}`);

  const nextAttemptAt = Date.parse(data?.lastAttempt?.nextAttemptAt);
  if (Number.isFinite(nextAttemptAt)) return nextAttemptAt <= now;

  const checkedAt = Date.parse(data?.lastAttempt?.checkedAt);
  const updatedAt = Date.parse(data?.updatedAt);
  const lastAttemptAt = Number.isFinite(checkedAt) ? checkedAt : updatedAt;
  if (!Number.isFinite(lastAttemptAt) || lastAttemptAt > now) return true;
  if (config.slot) return Math.floor(now / config.slot) > Math.floor(lastAttemptAt / config.slot);
  return now - lastAttemptAt >= config.interval;
}

export function requireFreshObservations(source, observations, now = Date.now()) {
  const config = SOURCES[source];
  if (!config?.maxObservationAge) throw new Error(`Unknown observation source: ${source}`);
  const freshness = observationArchiveFreshness({ observations }, now, config.maxObservationAge);
  if (!freshness.fresh)
    throw new Error(`${source}: no fresh usable wind observations (latest: ${freshness.latestObservationAt ?? "none"})`);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [source, path] = process.argv.slice(2);
  try {
    let data = null;
    try {
      data = JSON.parse(await readFile(path, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    const due = isDue(source, data);
    console.error(`[Watchdog] ${source}: ${due ? "due" : "not due"}`);
    console.log(due);
  } catch (error) {
    console.error(`[Watchdog] ${error.message}`);
    process.exitCode = 1;
  }
}
