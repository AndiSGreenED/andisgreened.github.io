import test from "node:test";
import assert from "node:assert/strict";
import { buildDownloadStats, hasMaterialDownloadStatsChange } from "./download-stats.mjs";

const release = (publishedAt, apkDownloads, aabDownloads) => ({
  published_at: publishedAt,
  assets: [
    { name: "ANDIsGREENed.apk", download_count: apkDownloads },
    { name: "ANDIsGREENed.aab", download_count: aabDownloads },
    { name: "checksums.txt", download_count: 500 }
  ]
});

test("initial download statistics count only APK and AAB assets", () => {
  const result = buildDownloadStats({
    release: release("2026-12-01T10:00:00Z", 20, 7),
    now: Date.parse("2026-12-10T12:00:00Z")
  });
  assert.equal(result.downloadedApk, 20);
  assert.equal(result.downloadedAab, 7);
  assert.equal(result.rawApkDownloads, 20);
  assert.equal(result.rawAabDownloads, 7);
  assert.equal(result.excludedApkDownloads, 0);
});

test("unchanged download counters do not create a material update", () => {
  const previous = buildDownloadStats({
    release: release("2026-12-01T10:00:00Z", 20, 7),
    now: Date.parse("2026-12-09T12:00:00Z")
  });
  const next = buildDownloadStats({
    release: release("2026-12-01T10:00:00Z", 20, 7),
    previous,
    now: Date.parse("2026-12-10T12:00:00Z")
  });
  assert.equal(hasMaterialDownloadStatsChange(previous, next), false);
});

test("new downloads create an update and preserve cumulative totals", () => {
  const previous = buildDownloadStats({
    release: release("2026-12-01T10:00:00Z", 20, 7),
    excludedApkDownloads: 3,
    now: Date.parse("2026-12-09T12:00:00Z")
  });
  const next = buildDownloadStats({
    release: release("2026-12-01T10:00:00Z", 24, 9),
    previous,
    excludedApkDownloads: 3,
    now: Date.parse("2026-12-10T12:00:00Z")
  });
  assert.equal(next.downloadedApk, 24 - 3);
  assert.equal(next.downloadedAab, 9);
  assert.equal(hasMaterialDownloadStatsChange(previous, next), true);
});

test("a changed release timestamp starts a new counter baseline", () => {
  const previous = buildDownloadStats({
    release: release("2026-12-01T10:00:00Z", 20, 7),
    now: Date.parse("2026-12-09T12:00:00Z")
  });
  const next = buildDownloadStats({
    release: release("2026-12-10T10:00:00Z", 2, 1),
    previous,
    now: Date.parse("2026-12-10T12:00:00Z")
  });
  assert.equal(next.downloadedApk, 22);
  assert.equal(next.downloadedAab, 8);
  assert.equal(hasMaterialDownloadStatsChange(previous, next), true);
});

test("excluded APK downloads are applied incrementally", () => {
  const previous = buildDownloadStats({
    release: release("2026-12-01T10:00:00Z", 20, 7),
    excludedApkDownloads: 3,
    now: Date.parse("2026-12-09T12:00:00Z")
  });
  const next = buildDownloadStats({
    release: release("2026-12-01T10:00:00Z", 20, 7),
    previous,
    excludedApkDownloads: 5,
    now: Date.parse("2026-12-10T12:00:00Z")
  });
  assert.equal(next.downloadedApk, 15);
  assert.equal(hasMaterialDownloadStatsChange(previous, next), true);
});

test("missing or malformed release assets are rejected", () => {
  assert.throws(() => buildDownloadStats({ release: { published_at: "x" } }), /assets array/);
  assert.throws(() => buildDownloadStats({
    release: { published_at: "x", assets: [{ name: "app.apk", download_count: -1 }] }
  }), /Invalid nonnegative integer/);
});
