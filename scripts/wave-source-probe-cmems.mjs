#!/usr/bin/env node
// Erkundung (A7), Teil 2: Copernicus Marine In Situ NRT über die öffentlichen STAC-/S3-Ablagen.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { throttledFetch } from "./sampler-retry.mjs";
import { AREAS, inArea } from "./wave-source-probe.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = resolve(ROOT, "docs/data/waves/source-probe-cmems.json");
const PRODUCTS = {
  BAL: { platforms: "https://s3.waw3-1.cloudferro.com/mdl-arco-time-056/arco/INSITU_BAL_PHYBGCWAV_DISCRETE_MYNRT_013_032/cmems_obs-ins_bal_phybgcwav_mynrt_na_irr_202311--ext--latest/platforms.json.gz",
    native: { bucket: "https://s3.waw3-1.cloudferro.com/mdl-native-08", prefix: "native/INSITU_BAL_PHYBGCWAV_DISCRETE_MYNRT_013_032/cmems_obs-ins_bal_phybgcwav_mynrt_na_irr_202311/latest/" } },
  IBI: { platforms: "https://s3.waw3-1.cloudferro.com/mdl-arco-time-058/arco/INSITU_IBI_PHYBGCWAV_DISCRETE_MYNRT_013_033/cmems_obs-ins_ibi_phybgcwav_mynrt_na_irr_202311--ext--latest/platforms.json.gz",
    native: { bucket: "https://s3.waw3-1.cloudferro.com/mdl-native-03", prefix: "native/INSITU_IBI_PHYBGCWAV_DISCRETE_MYNRT_013_033/cmems_obs-ins_ibi_phybgcwav_mynrt_na_irr_202311/latest/" } }
};

async function fetchBuf(url) {
  const res = await throttledFetch(url, { signal: AbortSignal.timeout(90000) });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, buf };
}

// Sucht in beliebig geschachteltem JSON nach Plattform-Objekten mit Koordinaten.
function collectPlatforms(node, out = [], keyHint = null) {
  if (Array.isArray(node)) { node.forEach(n => collectPlatforms(n, out)); return out; }
  if (node && typeof node === "object") {
    const lat = node.latitude ?? node.lat ?? node.LATITUDE ?? node.last_latitude ?? node.bbox?.[1];
    const lon = node.longitude ?? node.lon ?? node.LONGITUDE ?? node.last_longitude ?? node.bbox?.[0];
    if (Number.isFinite(Number(lat)) && Number.isFinite(Number(lon)))
      out.push({ id: node.id ?? node.platform_code ?? node.platform_id ?? node.code ?? keyHint, lat: Number(lat), lon: Number(lon), raw: node });
    for (const [k, v] of Object.entries(node)) if (v && typeof v === "object") collectPlatforms(v, out, k);
  }
  return out;
}

async function main() {
  const report = { createdAt: new Date().toISOString(), products: {} };
  for (const [name, p] of Object.entries(PRODUCTS)) {
    const entry = report.products[name] = {};
    try {
      const { status, buf } = await fetchBuf(p.platforms);
      entry.platformsStatus = status;
      if (status === 200) {
        const json = JSON.parse(gunzipSync(buf).toString("utf8"));
        entry.platformsTopKeys = Object.keys(json).slice(0, 10);
        entry.sample = JSON.stringify(json).slice(0, 1500);
        const platforms = collectPlatforms(json);
        entry.platformCount = platforms.length;
        entry.inAreas = platforms.flatMap(pl => Object.entries(AREAS).filter(([, box]) => inArea(pl.lat, pl.lon, box))
          .map(([area]) => ({ area, id: pl.id, lat: pl.lat, lon: pl.lon, raw: JSON.stringify(pl.raw).slice(0, 600) })));
      } else entry.platformsBody = buf.toString("utf8").slice(0, 300);
    } catch (e) { entry.platformsError = e.message; }
    try {
      const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
      const url = `${p.native.bucket}?list-type=2&max-keys=1000&prefix=${encodeURIComponent(p.native.prefix + day + "/")}`;
      const { status, buf } = await fetchBuf(url);
      const text = buf.toString("utf8");
      entry.nativeListStatus = status;
      entry.nativeKeys = [...text.matchAll(/<Key>([^<]+)<\/Key>/g)].map(m => m[1].split("/").pop());
      entry.nativeWaveFiles = entry.nativeKeys.filter(k => /_MO_|_WAVE|VHM0/i.test(k)).slice(0, 200);
      if (status !== 200) entry.nativeBody = text.slice(0, 300);
    } catch (e) { entry.nativeError = e.message; }
  }
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(report, null, 1) + "\n");
  console.log(JSON.stringify(Object.fromEntries(Object.entries(report.products).map(([k, v]) =>
    [k, { platformsStatus: v.platformsStatus, platformCount: v.platformCount, inAreas: v.inAreas?.length, nativeListStatus: v.nativeListStatus, nativeKeys: v.nativeKeys?.length }])), null, 1));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(e => { console.error(e); process.exitCode = 1; });
