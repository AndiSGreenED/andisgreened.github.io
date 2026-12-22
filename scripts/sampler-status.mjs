import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

const workflows = {
  pudumaps: "pudumaps-observation-sampler.yml",
  aemet: "aemet-observation-sampler.yml",
  waves: "wave-observation-sampler.yml",
  validation: "station-validation.yml",
  ruc: "ruc-forecast-sampler.yml"
};
async function optionalJson(path) {
  try { return JSON.parse(await readFile(path, "utf8")); }
  catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export function windSummary(archive) {
  if (archive !== null && !Array.isArray(archive?.observations))
    throw new Error("Invalid wind observation archive");
  const observations = archive?.observations || [];
  const times = observations.map(row => row.timestamp).filter(time => Number.isFinite(Date.parse(time))).sort();
  return {
    lastCollectedAt: archive?.updatedAt || null,
    lastAttempt: archive?.lastAttempt || null,
    latestObservationAt: times.at(-1) || null,
    archivedObservations: observations.length
  };
}

export function rucSummary(archive) {
  if (archive !== null && (archive?.schemaVersion !== 1 ||
      (!Array.isArray(archive?.runs) && !Number.isInteger(archive?.archivedRuns))))
    throw new Error("Invalid RUC forecast archive or sampler state");
  const latest = archive?.runs?.at(-1) || null;
  return {
    lastCollectedAt: archive?.updatedAt || null,
    lastAttempt: archive?.lastAttempt || null,
    latestModelRunInitializedAt: archive?.latestModelRunInitializedAt || latest?.issuedAt || null,
    latestModelRunAvailableAt: archive?.latestModelRunAvailableAt || latest?.availableAt || null,
    updateIntervalSeconds: archive?.updateIntervalSeconds ?? latest?.updateIntervalSeconds ?? null,
    temporalResolutionSeconds: archive?.temporalResolutionSeconds ?? latest?.temporalResolutionSeconds ?? null,
    latestRunStatus: archive?.latestRunStatus || latest?.status || null,
    requestedLocations: archive?.requestedLocations ?? latest?.requestedLocations ?? 0,
    storedLocations: archive?.storedLocations ?? latest?.storedLocations ?? 0,
    archivedRuns: archive?.archivedRuns ?? archive?.runs?.length ?? 0
  };
}

export async function makeStatus({ runs, archives, waves, validation, previousStatus = null, now = Date.now() }) {
  const cutoff = now - 24 * 3600000;
  const sources = {};
  for (const name of Object.keys(workflows)) {
    const sourceRuns = runs[name];
    if (!Array.isArray(sourceRuns)) throw new Error(`Missing runs for ${name}`);
    const latest = sourceRuns[0] || null;
    sources[name] = {
      lastRun: latest ? {
        id: latest.databaseId, createdAt: latest.createdAt,
        status: latest.status, conclusion: latest.conclusion, event: latest.event
      } : null,
      runsLast24h: sourceRuns.filter(run => Date.parse(run.createdAt) >= cutoff).length
    };
  }
  Object.assign(sources.pudumaps, windSummary(archives.pudumaps));
  Object.assign(sources.aemet, windSummary(archives.aemet));
  Object.assign(sources.ruc, rucSummary(archives.ruc));
  sources.waves.lastCheckedAt = waves?.updatedAt || null;
  sources.waves.lastChecks = waves?.checks?.at(-1)?.sources || [];
  sources.waves.lastHealth = waves?.checks?.at(-1)?.health || waves?.health || null;
  sources.waves.checksLast24h = (waves?.checks || []).filter(check => Date.parse(check.checkedAt) >= cutoff).length;
  sources.validation.lastCalculatedAt = validation?.updatedAt || null;
  sources.validation.openRuns = validation?.openRuns ?? null;
  sources.validation.errors = validation?.errors || [];
  const previousTimestamp = previousStatus?.updatedAt;
  const unchanged = previousStatus && isDeepStrictEqual(previousStatus.sources, sources);
  const updatedAt = unchanged && typeof previousTimestamp === "string" &&
    Number.isFinite(Date.parse(previousTimestamp))
    ? previousTimestamp
    : new Date(now).toISOString();
  return { updatedAt, sources };
}

async function main() {
  const runs = {};
  for (const [name, workflow] of Object.entries(workflows)) {
    runs[name] = JSON.parse(execFileSync("gh", [
      "run", "list", "--workflow", workflow, "--limit", "100",
      "--json", "databaseId,createdAt,status,conclusion,event"
    ], { encoding: "utf8" }));
  }
  const archives = {
    pudumaps: await optionalJson(".benchmark/pudumaps-observations.json"),
    aemet: await optionalJson(".benchmark/aemet-observations.json"),
    ruc: await optionalJson(".benchmark/ruc-sampler-state.json") ||
      await optionalJson(".benchmark/ruc-forecast-archive.json")
  };
  const previousStatus = await optionalJson("docs/data/sampler-status.json");
  const status = await makeStatus({
    runs, archives, waves: await optionalJson(".benchmark/current-waves.json"),
    validation: await optionalJson(".benchmark/validation-state.json"), previousStatus
  });
  if (previousStatus && isDeepStrictEqual(previousStatus, status)) {
    console.log("[Status] No material status change; keeping the published snapshot.");
    return;
  }
  await writeFile("docs/data/sampler-status.json", `${JSON.stringify(status, null, 2)}\n`);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
  main().catch(error => { console.error(`[Status] ${error.stack || error.message}`); process.exitCode = 1; });
