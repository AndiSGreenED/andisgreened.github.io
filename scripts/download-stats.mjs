#!/usr/bin/env node
import { isDeepStrictEqual } from "node:util";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

function count(value, label) {
  const parsed = value === undefined || value === null ? 0 : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0)
    throw new Error(`Invalid nonnegative integer for ${label}`);
  return parsed;
}

function assetDownloads(release, extension) {
  if (!Array.isArray(release?.assets))
    throw new Error("APK release is missing its assets array");
  return release.assets.reduce((total, asset) => {
    if (typeof asset?.name !== "string" || !asset.name.toLowerCase().endsWith(extension))
      return total;
    return total + count(asset.download_count, `${asset.name} download_count`);
  }, 0);
}

export function buildDownloadStats({ release, previous = {}, excludedApkDownloads = 0, now = Date.now() }) {
  if (!release || typeof release !== "object" || Array.isArray(release))
    throw new Error("Invalid APK release payload");
  if (!previous || typeof previous !== "object" || Array.isArray(previous))
    throw new Error("Invalid previous APK download statistics");

  const excluded = count(excludedApkDownloads, "excludedApkDownloads");
  const rawApk = assetDownloads(release, ".apk");
  const rawAab = assetDownloads(release, ".aab");
  const previousRawApk = count(previous.rawApkDownloads, "previous rawApkDownloads");
  const previousRawAab = count(previous.rawAabDownloads, "previous rawAabDownloads");
  const previousDownloadedApk = count(previous.downloadedApk, "previous downloadedApk");
  const previousDownloadedAab = count(previous.downloadedAab, "previous downloadedAab");
  const previousExcluded = count(previous.excludedApkDownloads, "previous excludedApkDownloads");
  const releasePublishedAt = release.published_at ?? null;
  const releaseChanged = Boolean(previous.releasePublishedAt) &&
    previous.releasePublishedAt !== releasePublishedAt;
  const apkDelta = releaseChanged || rawApk < previousRawApk
    ? rawApk
    : rawApk - previousRawApk;
  const aabDelta = releaseChanged || rawAab < previousRawAab
    ? rawAab
    : rawAab - previousRawAab;
  const excludedDelta = excluded - previousExcluded;

  return {
    updatedAt: new Date(now).toISOString(),
    release: "apk-latest",
    releasePublishedAt,
    downloadedApk: Math.max(0, previousDownloadedApk + apkDelta - excludedDelta),
    downloadedAab: previousDownloadedAab + aabDelta,
    rawApkDownloads: rawApk,
    rawAabDownloads: rawAab,
    excludedApkDownloads: excluded
  };
}

export function hasMaterialDownloadStatsChange(previous, next) {
  if (!previous || typeof previous !== "object") return true;
  const withoutTimestamp = value => {
    const copy = { ...value };
    delete copy.updatedAt;
    return copy;
  };
  return !isDeepStrictEqual(withoutTimestamp(previous), withoutTimestamp(next));
}

export async function publishDownloadStats({
  releasePath,
  outputPath,
  excludedApkDownloads = 0,
  now = Date.now()
}) {
  const release = JSON.parse(await readFile(releasePath, "utf8"));
  let previous = {};
  try {
    previous = JSON.parse(await readFile(outputPath, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const next = buildDownloadStats({ release, previous, excludedApkDownloads, now });
  if (!hasMaterialDownloadStatsChange(previous, next)) {
    console.log("[Downloads] No new APK/AAB downloads or release change; keeping the published statistics.");
    return { changed: false, stats: previous };
  }
  await writeFile(outputPath, `${JSON.stringify(next, null, 2)}\n`);
  return { changed: true, stats: next };
}

async function main() {
  const [releasePath, outputPath] = process.argv.slice(2);
  if (!releasePath || !outputPath)
    throw new Error("Usage: node scripts/download-stats.mjs <release.json> <output.json>");
  const result = await publishDownloadStats({
    releasePath,
    outputPath,
    excludedApkDownloads: process.env.EXCLUDE_DOWNLOADS ?? "0"
  });
  console.log(result.changed
    ? "[Downloads] APK download statistics changed and are ready to publish."
    : "[Downloads] No publication necessary.");
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
  main().catch(error => {
    console.error(`[Downloads] ${error.stack || error.message}`);
    process.exitCode = 1;
  });
