import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDue } from "./forecast-watchdog.mjs";

const sources = [
  { name: "pudumaps", workflow: "pudumaps-observation-sampler.yml" },
  { name: "aemet", workflow: "aemet-observation-sampler.yml" }
];
const sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms));

export async function coordinateSamplers({ list, dispatch, due, now = Date.now, wait = sleep, timeoutMs = 180000, pollMs = 15000, log = console.log }) {
  const targets = [];
  for (const source of sources) {
    const runs = await list(source.workflow);
    const active = runs.find(run => run.status !== "completed");
    if (active) {
      targets.push({ ...source, id: active.databaseId });
      log(`[Coordination] ${source.name}: waiting for active run ${active.databaseId}`);
    } else if (await due(source.name)) {
      const after = now() - 5000;
      try {
        await dispatch(source.workflow);
        targets.push({ ...source, after });
        log(`[Coordination] ${source.name}: requested collection`);
      } catch (error) {
        log(`::warning::Could not dispatch ${source.name}: ${error.message}; benchmark will use available observations.`);
      }
    } else {
      log(`[Coordination] ${source.name}: recent archive, no request`);
    }
  }
  const deadline = now() + timeoutMs;
  while (targets.length && now() < deadline) {
    for (let index = targets.length - 1; index >= 0; index--) {
      const target = targets[index];
      const runs = await list(target.workflow);
      const run = target.id
        ? runs.find(candidate => candidate.databaseId === target.id)
        : runs.find(candidate => Date.parse(candidate.createdAt) >= target.after);
      if (run) target.id = run.databaseId;
      if (run?.status === "completed") {
        log(`[Coordination] ${target.name}: run ${run.databaseId} ${run.conclusion}`);
        targets.splice(index, 1);
      }
    }
    if (targets.length && now() < deadline) await wait(Math.min(pollMs, deadline - now()));
  }
  for (const target of targets)
    log(`::warning::${target.name} collection did not finish within ${timeoutMs / 1000}s; benchmark will use available observations.`);
}

async function main() {
  const list = workflow => JSON.parse(execFileSync("gh", [
    "run", "list", "--workflow", workflow, "--limit", "20",
    "--json", "databaseId,status,conclusion,createdAt"
  ], { encoding: "utf8" }));
  const dispatch = workflow => execFileSync("gh", [
    "workflow", "run", workflow, "--ref", "main", "-f", "only_if_due=true"
  ], { stdio: "inherit" });
  const due = async name => {
    let data = null;
    try {
      data = JSON.parse(await readFile(`.benchmark/${name}-observations.json`, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    return isDue(name, data);
  };
  await coordinateSamplers({ list, dispatch, due });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => {
    console.error(`[Coordination] ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
