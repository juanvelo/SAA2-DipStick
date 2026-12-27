/**
 * phase6_v13_math.test.mjs — Unit tests for v1.3.0 Sub-phase 1A:
 *   1) impedanceExtras() (inductive nH/µH, capacitive pF/nF, resonant, |Z|, Q, R<=0.01 guard)
 *   2) refineDipFrequency() (3-point parabolic vertex interpolation & edge guards)
 *   3) bands.js ITU Regions 1, 2, 3 tables, visibility filtering, and storage persistence
 *
 * Run: node SAA2-DipStick-Web/tests/phase6_v13_math.test.mjs
 */

import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const jsDir = path.resolve(__dirname, '../js');

const {
  impedanceExtras,
  refineDipFrequency,
  enrichSample,
} = await import(pathToFileURL(path.join(jsDir, 'rf_math.js')).href);

const {
  DEFAULT_ITU_REGION,
  getBandsForRegion,
  getVisibleBands,
  loadSavedItuRegion,
  saveItuRegion,
  loadShowBands,
  saveShowBands,
} = await import(pathToFileURL(path.join(jsDir, 'bands.js')).href);

/* ==================== 1. impedanceExtras() ==================== */

{
  // Inductive: L = 43 nH at 145.3 MHz -> X = 2*pi*f*L ≈ +39.257 Ω
  const f = 145.3e6;
  const xInd = 2 * Math.PI * f * 43e-9;
  const ind = impedanceExtras(50, xInd, f);
  assert.equal(ind.kind, 'inductive');
  assert.ok(Math.abs(ind.lHenries - 43e-9) < 1e-15);
  assert.equal(ind.cFarads, null);
  assert.ok(Math.abs(ind.magZ - Math.hypot(50, xInd)) < 1e-9);
  assert.ok(Math.abs(ind.q - xInd / 50) < 1e-9);
  assert.equal(ind.formatted, '43.0 nH');

  // Inductive in µH range: L = 2.5 µH at 7.1 MHz
  const fHf = 7.1e6;
  const xHf = 2 * Math.PI * fHf * 2.5e-6;
  const indHf = impedanceExtras(35, xHf, fHf);
  assert.equal(indHf.kind, 'inductive');
  assert.equal(indHf.formatted, '2.50 µH');

  // Capacitive: C = 3.78 pF at 145.3 MHz -> X = -1 / (2*pi*f*C) ≈ -289.77 Ω
  const xCap = -1 / (2 * Math.PI * f * 3.78e-12);
  const cap = impedanceExtras(50, xCap, f);
  assert.equal(cap.kind, 'capacitive');
  assert.equal(cap.lHenries, null);
  assert.ok(Math.abs(cap.cFarads - 3.78e-12) < 1e-18);
  assert.ok(Math.abs(cap.q - Math.abs(xCap) / 50) < 1e-9);
  assert.equal(cap.formatted, '3.78 pF');

  // Capacitive in nF range: C = 1.50 nF at 3.6 MHz
  const f80 = 3.6e6;
  const x80 = -1 / (2 * Math.PI * f80 * 1.5e-9);
  const cap80 = impedanceExtras(40, x80, f80);
  assert.equal(cap80.kind, 'capacitive');
  assert.equal(cap80.formatted, '1.50 nF');

  // Resonant: |X| < 0.5 Ω
  const res = impedanceExtras(50.2, 0.25, f);
  assert.equal(res.kind, 'resonant');
  assert.equal(res.formatted, 'Resonant');
  assert.ok(Math.abs(res.magZ - Math.hypot(50.2, 0.25)) < 1e-9);
  assert.ok(res.q < 0.01);

  // Guard: R <= 0.01 Ω -> q is null (no division by zero)
  const lowR = impedanceExtras(0.005, 25, f);
  assert.equal(lowR.q, null);
  assert.equal(lowR.kind, 'inductive');
}

/* ==================== 2. refineDipFrequency() ==================== */

{
  // True parabolic minimum shifted to 145.30 MHz between 145.0 and 146.0 MHz
  const trueMin = 145.3e6;
  const parabola = (hz) => 1.12 + 0.8 * Math.pow((hz - trueMin) / 1e6, 2);
  const samples = [143e6, 144e6, 145e6, 146e6, 147e6].map((freqHz) => ({
    freqHz,
    vswr: parabola(freqHz),
  }));

  // Discrete min is at index 2 (145 MHz)
  const refined = refineDipFrequency(samples, 2);
  assert.ok(
    Math.abs(refined - trueMin) < 1.0,
    `Expected refined dip near ${trueMin} Hz, got ${refined} Hz`
  );

  // Negative shift: true minimum at 434.65 MHz, sampled every 1 MHz (discrete min at 435 MHz)
  const trueMin2 = 434.65e6;
  const samples2 = [433e6, 434e6, 435e6, 436e6].map((freqHz) => ({
    freqHz,
    vswr: 1.08 + 1.2 * Math.pow((freqHz - trueMin2) / 1e6, 2),
  }));
  const refined2 = refineDipFrequency(samples2, 2);
  assert.ok(Math.abs(refined2 - trueMin2) < 1.0);

  // Boundary index (0 or last) returns exact boundary freq without throwing
  assert.equal(refineDipFrequency(samples, 0), 143e6);
  assert.equal(refineDipFrequency(samples, samples.length - 1), 147e6);

  // Works on enriched samples from enrichSample() without mutating them
  const enriched = [
    { freqHz: 144e6, s11Re: 0.4, s11Im: 0 },
    { freqHz: 145e6, s11Re: 0.08, s11Im: 0 },
    { freqHz: 146e6, s11Re: 0.2, s11Im: 0 },
  ].map((s, i) => enrichSample({ ...s, s21Re: 0, s21Im: 0, freqIndex: i, flags: 1, reserved: 0 }));
  const refinedEnriched = refineDipFrequency(enriched, 1);
  assert.ok(refinedEnriched > 145e6 && refinedEnriched < 145.5e6);
  assert.equal(enriched[1].freqHz, 145e6); // Original sample untouched
}

/* ==================== 3. bands.js (ITU Regions 1 / 2 / 3) ==================== */

{
  assert.equal(DEFAULT_ITU_REGION, 2);

  const r1 = getBandsForRegion(1);
  const r2 = getBandsForRegion(2);
  const r3 = getBandsForRegion(3);

  // Check Region 2 includes all 16 bands including 1.25m & 33cm
  assert.equal(r2.length, 16);
  const byName = (arr, name) => arr.find((b) => b.name === name);

  assert.equal(byName(r1, '2m').stopHz, 146e6);
  assert.equal(byName(r2, '2m').stopHz, 148e6);
  assert.equal(byName(r3, '2m').stopHz, 148e6);

  assert.equal(byName(r1, '70cm').startHz, 430e6);
  assert.equal(byName(r1, '70cm').stopHz, 440e6);
  assert.equal(byName(r2, '70cm').startHz, 420e6);
  assert.equal(byName(r2, '70cm').stopHz, 450e6);
  assert.equal(byName(r3, '70cm').startHz, 430e6);
  assert.equal(byName(r3, '70cm').stopHz, 440e6);

  assert.equal(byName(r1, '40m').stopHz, 7.2e6);
  assert.equal(byName(r2, '40m').stopHz, 7.3e6);
  assert.equal(byName(r3, '40m').stopHz, 7.3e6);

  assert.equal(byName(r1, '80m').stopHz, 3.8e6);
  assert.equal(byName(r2, '80m').stopHz, 4.0e6);
  assert.equal(byName(r3, '80m').stopHz, 3.9e6);

  assert.ok(byName(r2, '1.25m') && byName(r2, '33cm'));
  assert.equal(byName(r1, '1.25m'), undefined);
  assert.equal(byName(r3, '33cm'), undefined);

  // Visible bands intersection
  const visVU = getVisibleBands(100e6, 500e6, 2).map((b) => b.name);
  assert.deepEqual(visVU, ['2m', '1.25m', '70cm']);

  const visVUR1 = getVisibleBands(100e6, 500e6, 1).map((b) => b.name);
  assert.deepEqual(visVUR1, ['2m', '70cm']);

  // Storage persistence
  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
  };
  assert.equal(loadSavedItuRegion(mockStorage), 2);
  saveItuRegion(1, mockStorage);
  assert.equal(loadSavedItuRegion(mockStorage), 1);
  assert.equal(loadShowBands(mockStorage), true);
  saveShowBands(false, mockStorage);
  assert.equal(loadShowBands(mockStorage), false);
}

console.log('ALL PHASE 6 V1.3 MATH & BANDS TESTS PASSED');
