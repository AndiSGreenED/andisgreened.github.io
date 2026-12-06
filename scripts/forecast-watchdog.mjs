import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { observationArchiveFreshness } from "./observation-health.mjs";

const HOUR = 60 * 60 * 1000;
const SOURCES = {
  pudumaps: { interval: HOUR, maxObservationAge: 4 * HOUR },
  aemet: { interval: 6 * HOUR, maxObservationAge: 8 * HOUR },
  waves: { interval: HOUR },
  benchmark: { interval: 24 * HOUR }
};

export function isDue(source, data, now = Date.now()) {
  const config = SOURCES[source];
  if (!config) throw new Error(`Unknown watchdog source: ${source}`);
  const updatedAt = Date.parse(data?.updatedAt);
  if (!Number.isFinite(updatedAt) || updatedAt > now || now - updatedAt >= config.interval)
    return true;
  if (!config.maxObservationAge) return false;
  const observations = Array.isArray(data?.observations)
    ? data.observations.filter(row => Number.isFinite(row?.windKnots) && row.windKnots >= 0)
    : [];
  return !observationArchiveFreshness({ observations }, now, config.maxObservationAge).fresh;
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
