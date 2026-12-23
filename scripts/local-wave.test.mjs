// A11: Welle an geschützten Flachwasserspots
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../docs/index.html", import.meta.url), "utf8");
const data = JSON.parse(readFileSync(new URL("../docs/data/local-wave.json", import.meta.url), "utf8"));
const start = source.indexOf("const WAVE_EWAM ="), end = source.indexOf("\nconst EXTRA_MODELS", start);
const a = source.indexOf("function medianModelEntry("), b = source.indexOf("\nconst pad =", a);
const app = vm.runInNewContext(`${source.slice(start, end)}\n${source.slice(a, b)}; ({LOCAL_WAVE,WAVE_LOCAL,hasLocalWave,localWave,scoreRows})`, {
  getActiveModels: () => new Set(["ICON"]), waveSrcOf: () => "bm", compass: d => String(d) });
const spot = name => ({ name, lat: data.spots[name].lat, lon: data.spots[name].lon, dirs: [] });
const score = (s, wind, dir) => app.scoreRows([{ hour: 12, time: "2026-12-24T12:00", dl: true, wave: 0.74, waveSource: "Best Match",
  models: { ICON: { wind, dir } }, waveModels: { "DWD EWAM (~5 km)": 0.36, "Best Match": 0.74 } }],
  { date: "2026-12-24", startHour: null, minwind: 0, maxwind: 100, minwave: 0, maxwave: 10, usedir: false }, s);

test("A11: Gold, Orth and Lemkenhafen use the local wave instead of the open sea", () => {
  for (const name of ["Gold", "Orth", "Lemkenhafen Orther Reede"]) {
    const row = score(spot(name), 20, 225).day[0];
    assert.equal(row.waveSource, app.WAVE_LOCAL);
    assert.ok(row.wave > 0.05 && row.wave < 0.35, `${name}: ${row.wave}`);
    assert.equal(row.waveModels["Best Match"], 0.74); // Modellwert bleibt zum Vergleich sichtbar
  }
});

test("A11: open spots keep the wave model", () => {
  const row = score({ name: "Altenteil", lat: 54.53, lon: 11.08, dirs: [] }, 20, 300).day[0];
  assert.equal(row.wave, 0.74);
  assert.equal(row.waveSource, "Best Match");
});

test("A11: a missing wind never falls back to the open-sea wave", () => {
  assert.ok(Number.isNaN(score(spot("Gold"), NaN, NaN).day[0].wave));
});

test("A11: table is complete, grows with wind and is interpolated without jumps", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(app.LOCAL_WAVE.spots)), data.spots);
  for (const [name, { cm }] of Object.entries(data.spots)) {
    assert.ok(source.includes(`name:"${name}"`), name);
    assert.equal(cm.length, data.winds.length);
    cm.forEach((row, i) => { assert.equal(row.length, 16); if (i) row.forEach((v, k) => assert.ok(v >= cm[i - 1][k], name)); });
    assert.ok(Math.max(...cm[3]) <= 60, `${name} ist nicht geschützt`);
  }
  const gold = spot("Gold");
  assert.equal(app.localWave(gold, 0, 225), 0);
  assert.equal(app.localWave(gold, 20, 360), app.localWave(gold, 20, 0));
  for (let d = 0; d < 360; d++) assert.ok(Math.abs(app.localWave(gold, 20, d) - app.localWave(gold, 20, d + 1)) < 0.01);
  for (let w = 0; w < 50; w++) assert.ok(Math.abs(app.localWave(gold, w, 240) - app.localWave(gold, w + 1, 240)) < 0.03);
});

test("A11: the table does not apply to own spots or a spot moved elsewhere", () => {
  assert.equal(app.hasLocalWave({ ...spot("Gold"), custom: true }), false);
  assert.equal(app.hasLocalWave({ ...spot("Gold"), lat: 54.5 }), false);
  assert.equal(app.hasLocalWave(spot("Gold")), true);
});
