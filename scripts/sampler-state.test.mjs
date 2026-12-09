import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

test("durable state survives separate checkouts and preserves other sources", () => {
  const tmp = mkdtempSync(join(tmpdir(), "sampler-state-test-"));
  const script = fileURLToPath(new URL("./sampler-state.sh", import.meta.url));
  const run = (command, args, cwd, env = {}) =>
    execFileSync(command, args, { cwd, env: { ...process.env, ...env }, stdio: "pipe", encoding: "utf8" });
  try {
    const remote = join(tmp, "remote.git"), first = join(tmp, "first"), second = join(tmp, "second");
    run("git", ["init", "--bare", remote], tmp);
    run("git", ["init", first], tmp);
    run("git", ["config", "user.name", "Test"], first);
    run("git", ["config", "user.email", "test@example.invalid"], first);
    writeFileSync(join(first, "README"), "test\n");
    run("git", ["add", "README"], first);
    run("git", ["commit", "-m", "initial"], first);
    run("git", ["remote", "add", "origin", remote], first);
    run("git", ["push", "origin", "HEAD:refs/heads/main"], first);
    run("git", ["clone", "-b", "main", remote, second], tmp);
    for (const dir of [first, second]) mkdirSync(join(dir, ".benchmark"));
    writeFileSync(join(first, ".benchmark/aemet-observations.json"), '{"observations":[1]}\n');
    run("bash", [script, "publish", "aemet-observations.json"], first, { RUNNER_TEMP: tmp });
    run("bash", [script, "restore", "aemet-observations.json"], second);
    assert.deepEqual(JSON.parse(readFileSync(join(second, ".benchmark/aemet-observations.json"))), { observations: [1] });
    writeFileSync(join(second, ".benchmark/pudumaps-observations.json"), '{"observations":[2]}\n');
    run("bash", [script, "publish", "pudumaps-observations.json"], second, { RUNNER_TEMP: tmp });
    run("bash", [script, "restore", "pudumaps-observations.json"], first);
    assert.deepEqual(JSON.parse(readFileSync(join(first, ".benchmark/pudumaps-observations.json"))), { observations: [2] });
    run("bash", [script, "restore", "aemet-observations.json"], first);
    assert.deepEqual(JSON.parse(readFileSync(join(first, ".benchmark/aemet-observations.json"))), { observations: [1] });
    assert.throws(() => run("bash", [script, "publish", "../unsafe"], first));
    const today = new Date().toISOString().slice(0, 10);
    const todayArchive = \`ruc-forecast-\${today}.json\`;
    const oldDate = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const oldArchive = \`ruc-forecast-\${oldDate}.json\`;
    writeFileSync(join(first, \`.benchmark/\${todayArchive}\`), '{"runs":[{"issuedAt":"today"}]}\n');
    writeFileSync(join(first, \`.benchmark/\${oldArchive}\`), '{"runs":[{"issuedAt":"historic"}]}\n');
    writeFileSync(join(first, ".benchmark/ruc-sampler-state.json"), '{"schemaVersion":1,"archivedRuns":40}\n');
    run("bash", [script, "publish", todayArchive], first, { RUNNER_TEMP: tmp });
    run("bash", [script, "publish", oldArchive], first, { RUNNER_TEMP: tmp });
    run("bash", [script, "publish", "ruc-sampler-state.json"], first, { RUNNER_TEMP: tmp });
    run("bash", [script, "restore-ruc-history", "1"], second);
    assert.deepEqual(JSON.parse(readFileSync(join(second, \`.benchmark/\${todayArchive}\`))), { runs: [{ issuedAt: "today" }] });
    assert.equal(readFileSync(join(second, ".benchmark/ruc-sampler-state.json"), "utf8").includes("archivedRuns"), true);
    assert.throws(() => readFileSync(join(second, \`.benchmark/\${oldArchive}\`)));

  } finally {
    rmSync(resolve(tmp), { recursive: true, force: true });
  }
});
