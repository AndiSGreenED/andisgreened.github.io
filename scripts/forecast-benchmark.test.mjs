import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  addMetric,
  aggregateCohort,
  aggregateObservationRows,
  buildCohorts,
  buildPendingForecasts,
  cohortFingerprint,
  leadBandForHours,
  makeVerifiedPair,
  matchesPendingCohort,
  normalizeBrightSkyResponse,
  normalizeDmiObservations,
  parseSpots,
  pendingStatus,
  retainVerifiedPairs,
  regionForSpot,
  retryForecastRequest,
  RUC_MODEL_ID,
  modelsForRegion,
  evaluateRucForecastRun,
  retainRucVerificationKeys,
  rucVerificationKey,
  selectBenchmarkSpots,
  selectCandidateSpots,
  serializeForecastError
} from "./forecast-benchmark.mjs";

test("queued benchmark runs check out current main before restoring previous state", () => {
  const workflow = readFileSync(new URL("../.github/workflows/forecast-benchmark.yml", import.meta.url), "utf8");
  assert.match(workflow, /if: github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /- uses: actions\/checkout@v7\s+with:\s+ref: main/);
  assert.ok(workflow.indexOf("ref: main") < workflow.indexOf("Restore pending state from the latest run"));
});

test("groups forecast verification into useful lead-time bands", () => {
  assert.equal(leadBandForHours(1), "0-30h");
  assert.equal(leadBandForHours(24), "0-30h");
  assert.equal(leadBandForHours(30), "0-30h");
  assert.equal(leadBandForHours(31), "30-48h");
  assert.equal(leadBandForHours(48), "30-48h");
  assert.equal(leadBandForHours(49), "48-72h");
  assert.equal(leadBandForHours(72), "48-72h");
  assert.equal(leadBandForHours(73), "72h+");
  assert.throws(() => leadBandForHours(0), /Invalid forecast lead time/);
  assert.throws(() => leadBandForHours(169), /Invalid forecast lead time/);
});

test("counts distinct verification dates rather than treating every hour as a day", () => {
  const metrics = new Map();
  const pending = {
    targetTime: "2026-11-22T10:00:00.000Z",
    model: "icon_seamless",
    region: "favorites_baltic",
    stationTier: "extended",
    leadHours: 30,
    leadDay: 2,
    meanWindKnots: 12,
    meanDirectionDeg: 270
  };
  const actual = {
    meanWindKnots: 10,
    meanDirectionDeg: 250,
    sampleCount: 8,
    expectedCount: 8,
    coverage: 1
  };
  addMetric(metrics, pending, actual, "2026-11-23T00:00:00.000Z");
  addMetric(metrics, { ...pending, targetTime: "2026-11-22T11:00:00.000Z" },
    actual, "2026-11-23T00:00:00.000Z");
  const metric = [...metrics.values()][0];
  assert.equal(metric.leadBand, "0-30h");
  assert.equal(metric.samples, 2);
  assert.deepEqual(metric.verifiedDates, ["2026-11-22"]);
  addMetric(metrics, { ...pending, targetTime: "2026-11-23T11:00:00.000Z" },
    actual, "2026-11-24T00:00:00.000Z");
  assert.deepEqual(metric.verifiedDates, ["2026-11-22", "2026-11-23"]);
});

test("migrates pending rows from the prior schema and leaves 72h+ lead day unset", () => {
  const metrics = new Map();
  const pending = {
    issuedAt: "2026-11-20T00:00:00.000Z",
    targetTime: "2026-11-23T01:00:00.000Z",
    model: "icon_seamless",
    region: "favorites_baltic",
    stationTier: "extended",
    leadDay: 4,
    meanWindKnots: 12,
    meanDirectionDeg: 270
  };
  const actual = {
    meanWindKnots: 10,
    meanDirectionDeg: 250,
    sampleCount: 8,
    expectedCount: 8,
    coverage: 1
  };
  addMetric(metrics, pending, actual, "2026-11-24T00:00:00.000Z");
  const metric = [...metrics.values()][0];
  assert.equal(metric.leadBand, "72h+");
  assert.equal(metric.leadDay, null);
});

test("archives stale DMC observations against the forecast for the same UTC hour", () => {
  const pending = {
    issuedAt: "2026-12-07T03:00:00.000Z",
    targetTime: "2026-12-08T07:00:00.000Z",
    model: "icon_seamless",
    region: "favorites_ohiggins",
    stationTier: "extended",
    leadHours: 28,
    meanWindKnots: 12,
    meanDirectionDeg: 270
  };
  const actual = {
    meanWindKnots: 10,
    meanDirectionDeg: 250,
    sampleCount: 3,
    expectedCount: 3,
    coverage: 1,
    observationStartAt: "2026-12-08T07:05:00.000Z",
    observationEndAt: "2026-12-08T07:45:00.000Z"
  };
  const pair = makeVerifiedPair(pending, actual, "2026-12-08T19:14:00.000Z");
  assert.equal(pair.observationHour, pending.targetTime);
  assert.equal(pair.observationAgeMinutes, 689);
  assert.equal(pair.observationStartAt, actual.observationStartAt);
  assert.equal(pair.observationEndAt, actual.observationEndAt);
  assert.equal(pair.forecastWindKnots, 12);
  assert.equal(pair.observedWindKnots, 10);
  assert.equal(makeVerifiedPair({ ...pending, region: "baltic" }, actual,
    "2026-12-08T19:14:00.000Z"), null);
  assert.throws(() => makeVerifiedPair({
    ...pending, issuedAt: "2026-12-08T08:00:00.000Z"
  }, actual, "2026-12-08T19:14:00.000Z"), /Invalid timestamps/);
});

test("keeps unique verified DMC pairs for 90 days", () => {
  const now = Date.parse("2026-12-08T19:00:00.000Z");
  const retained = {
    issuedAt: "2026-12-08T03:00:00.000Z",
    targetTime: "2026-12-08T07:00:00.000Z",
    observationHour: "2026-12-08T07:00:00.000Z",
    model: "icon_seamless",
    region: "favorites_ohiggins",
    stationTier: "extended"
  };
  const nearCutoff = {
    ...retained,
    issuedAt: "2026-09-09T00:00:00.000Z",
    targetTime: "2026-09-10T00:00:00.000Z",
    observationHour: "2026-09-10T00:00:00.000Z"
  };
  const expired = {
    ...retained,
    issuedAt: "2026-09-09T00:00:00.000Z",
    targetTime: "2026-09-09T18:00:00.000Z",
    observationHour: "2026-09-09T18:00:00.000Z"
  };
  assert.deepEqual(retainVerifiedPairs([retained, nearCutoff, expired, retained], now),
    [nearCutoff, retained]);
});

test("retries transient forecast failures at one-minute intervals with a three-attempt cap", async () => {
  let attempts = 0;
  const waits = [];
  const result = await retryForecastRequest(async () => {
    attempts++;
    if (attempts < 3) {
      const timeout = Object.assign(new Error("connect timeout"), { code: "UND_ERR_CONNECT_TIMEOUT" });
      throw new Error("connection failed", { cause: new TypeError("fetch failed", { cause: timeout }) });
    }
    return "ok";
  }, async delay => waits.push(delay));
  assert.equal(result, "ok");
  assert.equal(attempts, 3);
  assert.deepEqual(waits, [60000, 60000]);

  let serverAttempts = 0;
  const serverWaits = [];
  const serverResult = await retryForecastRequest(async () => {
    serverAttempts++;
    if (serverAttempts < 3) throw Object.assign(new Error("HTTP 503"), { status: 503 });
    return "server recovered";
  }, async delay => serverWaits.push(delay));
  assert.equal(serverResult, "server recovered");
  assert.equal(serverAttempts, 3);
  assert.deepEqual(serverWaits, [60000, 60000]);

  let rateLimitAttempts = 0;
  const rateLimitWaits = [];
  await assert.rejects(retryForecastRequest(async () => {
    rateLimitAttempts++;
    throw Object.assign(new Error("HTTP 429"), { status: 429 });
  }, async delay => rateLimitWaits.push(delay)), /HTTP 429/);
  assert.equal(rateLimitAttempts, 3);
  assert.deepEqual(rateLimitWaits, [60000, 60000]);

  const retryAfterWaits = [];
  let retryAfterAttempts = 0;
  const retryAfterResult = await retryForecastRequest(async () => {
    retryAfterAttempts++;
    if (retryAfterAttempts === 1)
      throw Object.assign(new Error("HTTP 429"), { status: 429, retryAfterMs: 90000 });
    return "after server cooldown";
  }, async delay => retryAfterWaits.push(delay));
  assert.equal(retryAfterResult, "after server cooldown");
  assert.deepEqual(retryAfterWaits, [90000]);

  let failures = 0;
  const failureWaits = [];
  await assert.rejects(retryForecastRequest(async () => {
    failures++;
    throw new Error("server unavailable", { cause: new TypeError("fetch failed") });
  }, async delay => failureWaits.push(delay)), /server unavailable/);
  assert.equal(failures, 3);
  assert.deepEqual(failureWaits, [60000, 60000]);
});

test("serializes nested network causes for failure diagnostics", () => {
  const timeout = Object.assign(new Error("socket timed out"), { code: "UND_ERR_CONNECT_TIMEOUT" });
  const error = new Error("Open-Meteo request failed", {
    cause: new TypeError("fetch failed", { cause: timeout })
  });
  const report = serializeForecastError(error);
  assert.equal(report.message, "Open-Meteo request failed");
  assert.equal(report.causes.length, 3);
  assert.equal(report.causes[1].name, "TypeError");
  assert.equal(report.causes[2].code, "UND_ERR_CONNECT_TIMEOUT");
});

test("keeps RUC out of the daily multi model request list", () => {
  assert.equal(RUC_MODEL_ID, "dwd_icon_d2_ruc_native");
  assert.ok(!modelsForRegion("north_sea").includes(RUC_MODEL_ID));
  assert.ok(!modelsForRegion("baltic").includes(RUC_MODEL_ID));
  assert.ok(!modelsForRegion("inland").includes(RUC_MODEL_ID));
  assert.ok(!modelsForRegion("favorites_baltic").includes(RUC_MODEL_ID));
  assert.ok(!modelsForRegion("favorites_hanstholm").includes(RUC_MODEL_ID));
  assert.ok(!modelsForRegion("favorites_ohiggins").includes(RUC_MODEL_ID));
  assert.ok(!modelsForRegion("favorites_cadiz").includes(RUC_MODEL_ID));
});

test("evaluates archived RUC runs against matching DWD observations once", () => {
  const spots = ["north_sea", "baltic", "inland"].flatMap(region =>
    [1, 2, 3].map(id => ({ key: `${region}-${id}`, lat: 54, lon: 8, region }))
  );
  spots.push(...[1, 2, 3].map(id => ({
    key: `favorite-${id}`, lat: 54, lon: 11, region: "baltic", favoriteGroup: "favorites_baltic"
  })));
  const targetTimes = ["2026-12-07T01:00:00.000Z", "2026-12-07T02:00:00.000Z"];
  const issuedAt = "2026-12-07T00:00:00.000Z";
  const stationData = new Map(spots.map(spot => [spot.key, {
    distanceKm: 5,
    hourly: new Map(targetTimes.map((time, index) => [time, {
      meanWindKnots: 10 + index, meanDirectionDeg: 270
    }]))
  }]));
  const run = {
    issuedAt,
    times: targetTimes,
    locations: spots.map(spot => ({
      key: spot.key,
      gridDistanceKm: 1.5,
      windSpeedKnots: [8, 10],
      windDirectionDeg: [260, 270]
    }))
  };
  const metrics = new Map();
  const verified = new Set();
  const count = evaluateRucForecastRun(run, spots, stationData, metrics, verified,
    "2026-12-08T03:00:00.000Z");
  assert.equal(count, 16);
  assert.equal(verified.size, 16);
  assert.ok([...metrics.values()].every(metric => metric.model === RUC_MODEL_ID));
  assert.ok([...metrics.values()].every(metric => metric.samples >= 1));
  assert.equal(evaluateRucForecastRun(run, spots, stationData, metrics, verified,
    "2026-12-08T03:00:00.000Z"), 0);
  assert.equal(verified.has(rucVerificationKey(issuedAt, targetTimes[0], "north_sea", "near")), true);
  assert.equal(retainRucVerificationKeys([...verified], Date.parse("2026-12-08T03:00:00Z")).length, 16);
  assert.equal(retainRucVerificationKeys([...verified], Date.parse("2026-12-20T03:00:00Z")).length, 16);
});

test("keeps RUC verification keys indefinitely and migrates legacy full length keys", () => {
  const issuedAt = "2026-01-03T04:00:00.000Z";
  const targetTime = "2026-01-04T06:00:00.000Z";
  const legacy = [issuedAt, targetTime, "favorites_baltic", "extended"].join("|");
  const compact = rucVerificationKey(issuedAt, targetTime, "favorites_baltic", "extended");
  assert.match(compact, /^[0-9a-z]+\.[0-9a-z]+\.fe$/);
  assert.deepEqual(retainRucVerificationKeys([legacy], Date.parse("2036-01-01T00:00:00Z")), [compact]);
  assert.deepEqual(retainRucVerificationKeys([compact], Date.parse("2036-01-01T00:00:00Z")), [compact]);
});
test("requires usable forecasts for every region and model", async () => {
  const spots = ["north_sea", "baltic", "inland"].flatMap(region =>
    [1, 2, 3].map(id => ({ key: `${region}-${id}`, region }))
  );
  const stations = new Map(spots.map(spot => [spot.key, { distanceKm: 5 }]));
  const now = Date.parse("2026-11-18T03:00:00Z");
  const target = "2026-11-18T04:00:00.000Z";
  const valid = async (_region, cohort) => new Map(cohort.map(spot => [
    spot.key, new Map([[target, { speed: 10, direction: 270 }]])
  ]));
  assert.equal((await buildPendingForecasts(spots, stations, now, valid)).length, 30);
  await assert.rejects(buildPendingForecasts(spots, stations, now, async (region, cohort, model) => {
    if (region === "baltic" && model === "gfs_seamless") throw new Error("network down");
    return valid(region, cohort);
  }), /gfs_seamless\/baltic failed: network down/);
  await assert.rejects(buildPendingForecasts(spots, stations, now, async () => new Map()),
    /no usable forecast aggregates/);
  await assert.rejects(buildPendingForecasts(spots.filter(spot => spot.region !== "baltic"), stations, now, valid),
    /baltic: fewer than 3/);
});

test("adds favorite cohorts without changing regional spot selection", () => {
  const raw = parseSpots(readFileSync(new URL("../docs/index.html", import.meta.url), "utf8"));
  const updates = JSON.parse(readFileSync(new URL("../docs/spot-updates.json", import.meta.url), "utf8"));
  const regional = selectCandidateSpots(raw);
  const all = selectBenchmarkSpots(raw, updates.changes);
  assert.deepEqual(all.filter(spot => !spot.favoriteOnly).map(spot => spot.key), regional.map(spot => spot.key));
  assert.equal(all.filter(spot => spot.favoriteGroup === "favorites_baltic").length, 8);
  assert.equal(all.filter(spot => spot.favoriteGroup === "favorites_hanstholm").length, 2);
  assert.equal(all.filter(spot => spot.favoriteGroup === "favorites_ohiggins").length, 3);
  assert.equal(all.filter(spot => spot.favoriteGroup === "favorites_cadiz").length, 2);
  const stations = new Map(all.map(spot => [spot.key, { distanceKm: 5 }]));
  const cohorts = buildCohorts(all, stations);
  assert.equal(cohorts.get("baltic|near").length, regional.filter(spot => spot.region === "baltic").length);
  assert.equal(cohorts.get("favorites_baltic|near").length, 8);
  assert.equal(cohorts.get("favorites_hanstholm|near").length, 2);
  assert.ok(all.some(spot => spot.favoriteGroup === "favorites_baltic" &&
    spot.lat === updates.changes.Altenteil.lat && spot.lon === updates.changes.Altenteil.lon));
  assert.notEqual(cohortFingerprint([{ key: "a" }, { key: "b" }]),
    cohortFingerprint([{ key: "a" }, { key: "c" }]));
  assert.equal(cohortFingerprint([{ key: "a" }, { key: "b" }]),
    cohortFingerprint([{ key: "b" }, { key: "a" }]));
});

test("uses global models for overseas favorites and skips groups without enough stations", async () => {
  const spots = ["north_sea", "baltic", "inland"].flatMap(region =>
    [1, 2, 3].map(id => ({ key: `${region}-${id}`, region }))
  );
  spots.push(
    ...[1, 2, 3].map(id => ({
      key: `chile-${id}`, region: "inland", favoriteOnly: true, favoriteGroup: "favorites_ohiggins"
    })),
    ...[1, 2].map(id => ({
      key: `spain-${id}`, region: "inland", favoriteOnly: true, favoriteGroup: "favorites_cadiz"
    }))
  );
  const stations = new Map(spots
    .filter(spot => !spot.favoriteOnly)
    .map(spot => [spot.key, { distanceKm: 5 }]));
  const requests = [];
  const target = "2026-11-18T04:00:00.000Z";
  const forecasts = await buildPendingForecasts(spots, stations, Date.parse("2026-11-18T03:00:00Z"),
    async (region, cohort, model) => {
      requests.push(`${region}|${model}`);
      return new Map(cohort.map(spot => [spot.key, new Map([[target, { speed: 10, direction: 270 }]])]));
    });

  assert.equal(forecasts.length, 30);
  assert.equal(requests.length, 15);
  assert.ok(requests.every(request => !request.startsWith("favorites_")));

  const allStations = new Map(spots.map(spot => [spot.key, { distanceKm: 5 }]));
  const supportedRequests = [];
  const supportedForecasts = await buildPendingForecasts(
    spots, allStations, Date.parse("2026-11-18T03:00:00Z"),
    async (region, cohort, model) => {
      supportedRequests.push(`${region}|${model}`);
      return new Map(cohort.map(spot => [spot.key, new Map([[target, { speed: 10, direction: 270 }]])]));
    }
  );
  const overseasRequests = supportedRequests.filter(request =>
    request.startsWith("favorites_ohiggins|") || request.startsWith("favorites_cadiz|")
  );
  assert.equal(overseasRequests.length, 6);
  assert.ok(overseasRequests.every(request =>
    ["icon_seamless", "gfs_seamless", "ecmwf_ifs025"].some(model => request.endsWith(`|${model}`))
  ));
  assert.ok(overseasRequests.every(request =>
    !request.includes("icon_d2") && !request.includes("dmi_harmonie_arome_europe")
  ));
  assert.equal(supportedForecasts.length, 42);
  assert.equal(supportedForecasts.filter(row => row.region === "favorites_ohiggins").length, 6);
  assert.equal(supportedForecasts.filter(row => row.region === "favorites_cadiz").length, 6);

  const oneNearbyChileStation = new Map([
    ...stations,
    ["chile-3", { distanceKm: 5 }]
  ]);
  const singleSpotForecasts = await buildPendingForecasts(
    spots, oneNearbyChileStation, Date.parse("2026-11-18T03:00:00Z"),
    async (region, cohort, model) => new Map(
      cohort.map(spot => [spot.key, new Map([[target, { speed: 10, direction: 270 }]])])
    )
  );
  const singleSpotChile = singleSpotForecasts.filter(row => row.region === "favorites_ohiggins");
  assert.equal(singleSpotChile.length, 6);
  assert.ok(singleSpotChile.every(row => row.expectedCount === 1));
});

test("does not compare Cádiz predictions against changed station assignments", async () => {
  const { aemetStationFingerprint } = await import("./aemet-observations.mjs");
  const cohort = [{ key: "a" }, { key: "b" }];
  const stations = new Map([["a", { stationCode: "1" }], ["b", { stationCode: "2" }]]);
  const row = {
    region: "favorites_cadiz",
    expectedCount: 2,
    cohortFingerprint: cohortFingerprint(cohort),
    stationFingerprint: aemetStationFingerprint(cohort, stations)
  };
  assert.equal(matchesPendingCohort(row, cohort, stations), true);
  stations.set("b", { stationCode: "3" });
  assert.equal(matchesPendingCohort(row, cohort, stations), false);
  assert.equal(matchesPendingCohort({ ...row, stationFingerprint: null }, cohort, stations), false);
});

test("collects regional and favorite forecasts independently", async () => {
  const spots = ["north_sea", "baltic", "inland"].flatMap(region =>
    [1, 2, 3].map(id => ({
      key: `${region}-${id}`, region,
      ...(region === "baltic" ? { favoriteGroup: "favorites_baltic" } : {})
    }))
  );
  spots.push(...[1, 2].map(id => ({
    key: `dk-${id}`, region: "inland", favoriteOnly: true, favoriteGroup: "favorites_hanstholm"
  })));
  const stations = new Map(spots.map(spot => [spot.key, { distanceKm: 5 }]));
  const target = "2026-11-18T04:00:00.000Z";
  const requests = [];
  const forecasts = await buildPendingForecasts(spots, stations, Date.parse("2026-11-18T03:00:00Z"),
    async (region, cohort, model) => {
      requests.push(`${region}|${model}`);
      return new Map(cohort.map(spot => [spot.key, new Map([[target, { speed: 10, direction: 270 }]])]));
    });
  assert.equal(requests.length, 25);
  assert.equal(forecasts.filter(row => row.region === "favorites_baltic").length, 10);
  assert.equal(forecasts.filter(row => row.region === "favorites_hanstholm").length, 10);
  assert.ok(forecasts.filter(row => row.region.startsWith("favorites_")).every(row => row.cohortFingerprint));
  assert.ok(forecasts.every(row => !("key" in row) && !("lat" in row) && !("lon" in row)));
});

test("converts DMI station wind observations to hourly knots and ignores other stations", () => {
  const feature = (parameterId, value, observed, stationId = "06021") => ({
    geometry: { coordinates: [8.6023, 57.1248] },
    properties: { parameterId, value, observed, stationId }
  });
  const data = normalizeDmiObservations({ features: [
    feature("wind_speed", 5.144444444444445, "2026-11-22T10:00:00Z"),
    feature("wind_dir", 350, "2026-11-22T10:00:00Z"),
    feature("wind_speed", 5.144444444444445, "2026-11-22T10:10:00Z"),
    feature("wind_dir", 10, "2026-11-22T10:10:00Z"),
    feature("wind_speed", 99, "2026-11-22T10:10:00Z", "other")
  ] });
  const hour = data.hourly.get("2026-11-22T10:00:00.000Z");
  assert.ok(Math.abs(hour.meanWindKnots - 10) < 1e-10);
  assert.ok(hour.meanDirectionDeg < 1 || hour.meanDirectionDeg > 359);
  assert.deepEqual(data.coordinates, [8.6023, 57.1248]);
  assert.throws(() => normalizeDmiObservations({}), /Unexpected DMI/);
});

test("parses the checked-in SPOTS_RAW literal including nested spot metadata", () => {
  const spots = parseSpots(`const SPOTS_RAW = [
{name:"Nordstrand",area:"Nordsee",lat:54.3,lon:8.6,dirs:["NW"],waveStar:{min:1,max:2}},
{name:"Binnensee",area:"Bayern",lat:48.2,lon:11.5}
];`);
  assert.equal(spots.length, 2);
  assert.equal(spots[0].waveStar.max, 2);
});

test("classifies broad regions without treating inland-water names as coastline", () => {
  assert.equal(regionForSpot({ name: "Büsum", area: "Dithmarschen" }), "north_sea");
  assert.equal(regionForSpot({ name: "Fehmarn", area: "Ostsee" }), "baltic");
  assert.equal(regionForSpot({ name: "Chiemsee", area: "Bayern" }), "inland");
});

test("candidate selection de-duplicates coordinates and samples deterministically", () => {
  const spots = [
    { name: "A", area: "Nordsee", lat: 54, lon: 8 },
    { name: "A duplicate", area: "Nordsee", lat: 54, lon: 8 },
    { name: "B", area: "Fehmarn", lat: 54, lon: 11 },
    { name: "C", area: "Bayern", lat: 48, lon: 11 },
    { name: "Outside", area: "Spain", lat: 40, lon: -4 }
  ];
  assert.deepEqual(selectCandidateSpots(spots, 2), selectCandidateSpots(spots, 2));
  assert.equal(selectCandidateSpots(spots, 10).length, 3);
});

test("aggregates Bright Sky km/h readings into UTC hourly knots", () => {
  const hourly = aggregateObservationRows([
    { timestamp: "2026-11-18T10:05:00+00:00", wind_speed: 18.52, wind_direction: 350 },
    { timestamp: "2026-11-18T10:45:00+00:00", wind_speed: 18.52, wind_direction: 10 },
    { timestamp: "2026-11-18T11:00:00+00:00", wind_speed: null, wind_direction: null }
  ]);
  const value = hourly.get("2026-11-18T10:00:00.000Z");
  assert.equal(value.meanWindKnots, 10);
  assert.equal(value.observationStartAt, "2026-11-18T10:05:00.000Z");
  assert.equal(value.observationEndAt, "2026-11-18T10:45:00.000Z");
  assert.ok(value.meanDirectionDeg < 1 || value.meanDirectionDeg > 359);
  assert.equal(hourly.size, 1);
});

test("uses only nearby historical/current station rows, never forecast rows", () => {
  const data = normalizeBrightSkyResponse({
    sources: [
      { id: 1, observation_type: "historical", distance: 10000 },
      { id: 2, observation_type: "forecast", distance: 100 },
      { id: 3, observation_type: "current", distance: 30000 }
    ],
    weather: [
      { timestamp: "2026-11-18T10:00:00Z", source_id: 1, wind_speed: 18.52, wind_direction: 270 },
      { timestamp: "2026-11-18T10:00:00Z", source_id: 2, wind_speed: 100, wind_direction: 90 },
      { timestamp: "2026-11-18T10:00:00Z", source_id: 3, wind_speed: 36, wind_direction: 180 }
    ]
  });
  assert.equal(data.distanceKm, 10);
  assert.equal(data.hourly.get("2026-11-18T10:00:00.000Z").meanWindKnots, 10);
});

test("requires matching, sufficiently complete station cohorts", () => {
  const spots = [
    { key: "a", region: "baltic" },
    { key: "b", region: "baltic" },
    { key: "c", region: "baltic" },
    { key: "d", region: "baltic" }
  ];
  const stations = new Map(spots.map(spot => [spot.key, { distanceKm: 8 }]));
  const cohorts = buildCohorts(spots, stations);
  const cohort = cohorts.get("baltic|near");
  const values = new Map(spots.slice(0, 3).map(spot => [
    spot.key,
    new Map([["2026-11-18T10:00:00.000Z", { speed: 12, direction: 270 }]])
  ]));
  const aggregate = aggregateCohort(cohort, values, "2026-11-18T10:00:00.000Z");
  assert.equal(aggregate, null);
  values.set(spots[3].key, new Map([["2026-11-18T10:00:00.000Z", { speed: 16, direction: 270 }]]));
  const complete = aggregateCohort(cohort, values, "2026-11-18T10:00:00.000Z");
  assert.equal(complete.sampleCount, 4);
  assert.equal(complete.expectedCount, 4);
  assert.equal(complete.meanWindKnots, 13);

  const observations = new Map(spots.map(spot => [
    spot.key,
    new Map([["2026-11-18T10:00:00.000Z", {
      meanWindKnots: 15,
      meanDirectionDeg: 270
    }]])
  ]));
  const observedAggregate = aggregateCohort(cohort, observations, "2026-11-18T10:00:00.000Z");
  assert.equal(observedAggregate.meanWindKnots, 15);
  assert.equal(observedAggregate.meanDirectionDeg, 270);
});

test("keeps future regional means pending and expires them after seven days", () => {
  const issuedAt = "2026-11-18T03:00:00.000Z";
  assert.equal(pendingStatus({
    issuedAt,
    targetTime: "2026-11-20T03:00:00.000Z"
  }, Date.parse("2026-11-19T03:00:00.000Z")), "future");
  assert.equal(pendingStatus({
    issuedAt,
    targetTime: "2026-11-19T03:00:00.000Z"
  }, Date.parse("2026-11-19T04:00:00.000Z")), "ready");
  assert.equal(pendingStatus({
    issuedAt,
    targetTime: "2026-11-25T03:00:00.000Z"
  }, Date.parse("2026-11-26T03:00:00.000Z")), "expired");
});

test("A10: observation days are grouped into ranges of at most ten days", async () => {
  const { dateChunks } = await import("./forecast-benchmark.mjs");
  assert.deepEqual(dateChunks(["2026-12-13", "2026-12-11", "2026-12-12"]), [["2026-12-11", "2026-12-12", "2026-12-13"]]);
  assert.deepEqual(dateChunks(["2026-10-01", "2026-12-13", "2026-12-12"]), [["2026-10-01"], ["2026-12-12", "2026-12-13"]]);
  assert.equal(dateChunks(Array.from({ length: 12 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`)).length, 2);
  assert.deepEqual(dateChunks([]), []);
});
