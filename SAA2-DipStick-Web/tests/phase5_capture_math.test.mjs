/**
 * phase5_capture_math.test.mjs — Unit tests for Phase 5 additions:
 *   1) computeVswrBandwidth() in js/rf_math.js:
 *      - Symmetric dip (exact linear interpolation at 1.5:1 and 2.0:1)
 *      - Asymmetric dip
 *      - Sweep that never drops below threshold (returns null)
 *      - Sweep clipped at low edge (boundedLow = false), high edge (boundedHigh = false),
 *        and both edges (boundedLow = false, boundedHigh = false)
 *      - Integration with analyzeSweep() (bw15 & bw20)
 *   2) js/capture.js helpers:
 *      - buildCaptureFilename() safe formatting for PNG screenshots and video clips
 *      - selectSupportedVideoMime() codec priority & fallback / unsupported handling
 *      - formatRecordingTime() MM:SS formatting
 *
 * Run: node SAA2-DipStick-Web/tests/phase5_capture_math.test.mjs
 */

import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const jsDir = path.resolve(__dirname, '../js');

const {
  computeVswrBandwidth,
  analyzeSweep,
  enrichSample,
} = await import(pathToFileURL(path.join(jsDir, 'rf_math.js')).href);

const {
  buildCaptureFilename,
  resolveCaptureLayout,
  selectSupportedVideoMime,
  formatRecordingTime,
} = await import(pathToFileURL(path.join(jsDir, 'capture.js')).href);

/* ==================== 1. computeVswrBandwidth() ==================== */

// 1a) Symmetric dip: V-shaped curve centered at 146.0 MHz (VSWR 1.10 -> 2.10 over ±1 MHz)
{
  const freqs = [144e6, 145e6, 146e6, 147e6, 148e6];
  const vswrs = [3.1, 2.1, 1.1, 2.1, 3.1];

  // At 2.0:1: crosses at 145.1 MHz and 146.9 MHz -> BW = 1.8 MHz
  const bw20 = computeVswrBandwidth(freqs, vswrs, 2.0);
  assert.ok(bw20 !== null);
  assert.equal(bw20.boundedLow, true);
  assert.equal(bw20.boundedHigh, true);
  assert.equal(bw20.fMinHz, 146e6);
  assert.ok(Math.abs(bw20.vswrMin - 1.1) < 1e-9);
  assert.ok(Math.abs(bw20.fLowHz - 145.1e6) < 1);
  assert.ok(Math.abs(bw20.fHighHz - 146.9e6) < 1);
  assert.ok(Math.abs(bw20.bwHz - 1.8e6) < 1);

  // At 1.5:1: crosses at 145.6 MHz and 146.4 MHz -> BW = 0.8 MHz
  const bw15 = computeVswrBandwidth(freqs, vswrs, 1.5);
  assert.ok(bw15 !== null);
  assert.equal(bw15.boundedLow, true);
  assert.equal(bw15.boundedHigh, true);
  assert.ok(Math.abs(bw15.fLowHz - 145.6e6) < 1);
  assert.ok(Math.abs(bw15.fHighHz - 146.4e6) < 1);
  assert.ok(Math.abs(bw15.bwHz - 0.8e6) < 1);
}

// 1b) Asymmetric dip (steep left edge, gentle right edge)
{
  const freqs = [430e6, 432e6, 434e6, 436e6, 438e6, 440e6];
  const vswrs = [3.2, 1.2, 1.4, 1.8, 2.2, 3.0];

  // Left crossing of 2.0 between 430 (3.2) and 432 (1.2):
  // t = (2.0 - 1.2) / (3.2 - 1.2) = 0.4 -> fLow = 432 - 0.4*2 = 431.2 MHz
  // Right crossing of 2.0 between 436 (1.8) and 438 (2.2):
  // t = (2.0 - 1.8) / (2.2 - 1.8) = 0.5 -> fHigh = 436 + 0.5*2 = 437.0 MHz
  const bw20 = computeVswrBandwidth(freqs, vswrs, 2.0);
  assert.ok(bw20 !== null);
  assert.equal(bw20.boundedLow, true);
  assert.equal(bw20.boundedHigh, true);
  assert.equal(bw20.fMinHz, 432e6);
  assert.ok(Math.abs(bw20.fLowHz - 431.2e6) < 1);
  assert.ok(Math.abs(bw20.fHighHz - 437.0e6) < 1);
  assert.ok(Math.abs(bw20.bwHz - 5.8e6) < 1);
}

// 1c) Sweep that never drops below 2.0:1 -> returns null
{
  const freqs = [140e6, 145e6, 150e6];
  const vswrs = [3.5, 2.05, 4.1];
  assert.equal(computeVswrBandwidth(freqs, vswrs, 2.0), null);
  assert.equal(computeVswrBandwidth(freqs, vswrs, 1.5), null);
}

// 1d) Dip below 2.0:1 but above 1.5:1 -> bw20 valid, bw15 null
{
  const freqs = [140e6, 145e6, 150e6];
  const vswrs = [2.6, 1.6, 2.6];
  assert.equal(computeVswrBandwidth(freqs, vswrs, 1.5), null);
  const bw20 = computeVswrBandwidth(freqs, vswrs, 2.0);
  assert.ok(bw20 !== null);
  assert.ok(Math.abs(bw20.bwHz - 4e6) < 1);
}

// 1e) Clipped on low edge (boundedLow = false, boundedHigh = true)
{
  const freqs = [144e6, 145e6, 146e6, 147e6];
  const vswrs = [1.4, 1.2, 1.6, 2.4];
  const bw20 = computeVswrBandwidth(freqs, vswrs, 2.0);
  assert.ok(bw20 !== null);
  assert.equal(bw20.boundedLow, false);
  assert.equal(bw20.boundedHigh, true);
  assert.equal(bw20.fLowHz, 144e6);
  assert.ok(Math.abs(bw20.fHighHz - 146.5e6) < 1);
  assert.ok(Math.abs(bw20.bwHz - 2.5e6) < 1);
}

// 1f) Clipped on high edge (boundedLow = true, boundedHigh = false)
{
  const freqs = [144e6, 145e6, 146e6, 147e6];
  const vswrs = [2.4, 1.6, 1.2, 1.4];
  const bw20 = computeVswrBandwidth(freqs, vswrs, 2.0);
  assert.ok(bw20 !== null);
  assert.equal(bw20.boundedLow, true);
  assert.equal(bw20.boundedHigh, false);
  assert.ok(Math.abs(bw20.fLowHz - 144.5e6) < 1);
  assert.equal(bw20.fHighHz, 147e6);
  assert.ok(Math.abs(bw20.bwHz - 2.5e6) < 1);
}

// 1g) Clipped on BOTH edges (e.g. 50 Ω dummy load across entire sweep)
{
  const freqs = [50e6, 250e6, 500e6];
  const vswrs = [1.05, 1.03, 1.08];
  const bw15 = computeVswrBandwidth(freqs, vswrs, 1.5);
  assert.ok(bw15 !== null);
  assert.equal(bw15.boundedLow, false);
  assert.equal(bw15.boundedHigh, false);
  assert.equal(bw15.fLowHz, 50e6);
  assert.equal(bw15.fHighHz, 500e6);
  assert.equal(bw15.bwHz, 450e6);
}

// 1h) Regression: analyzeSweep() preserves exact HEAD contract on 50 Ω load and Open
{
  // 50 Ω matched load (Gamma ≈ 0 -> center of Smith Chart, VSWR ≈ 1.0..1.12, high Return Loss)
  const loadPts = [140e6, 145e6, 150e6].map((freqHz, i) =>
    enrichSample({
      freqIndex: i,
      freqHz,
      s11Re: 0.04,
      s11Im: -0.01,
      s21Re: 5e-5,
      s21Im: -5e-5,
      flags: 0x01,
      reserved: 0,
    })
  );
  const anLoad = analyzeSweep(loadPts);
  assert.ok(anLoad.minPoint !== null);
  assert.ok(anLoad.minPoint.s11.vswr >= 1.0 && anLoad.minPoint.s11.vswr < 1.15);
  assert.ok(anLoad.minPoint.s11.returnLossDb > 25);
  assert.ok(Math.abs(anLoad.minPoint.s11.re) < 0.05 && Math.abs(anLoad.minPoint.s11.im) < 0.05);
  assert.ok(anLoad.minPoint.s11.r > 45 && anLoad.minPoint.s11.r < 60);
  assert.equal(anLoad.bw2.valid, true);

  // Open standard (Gamma ≈ +1 -> right edge of Smith Chart, angle ≈ 0°, NOT short -1)
  const openPts = [140e6, 145e6, 150e6].map((freqHz, i) =>
    enrichSample({
      freqIndex: i,
      freqHz,
      s11Re: 0.995,
      s11Im: 0.005,
      s21Re: 5e-5,
      s21Im: 5e-5,
      flags: 0x01,
      reserved: 0,
    })
  );
  const anOpen = analyzeSweep(openPts);
  assert.ok(anOpen.minPoint !== null);
  assert.ok(anOpen.minPoint.s11.re > 0.99, 'Open must remain near +1 (right edge of Smith)');
  assert.ok(Math.abs(anOpen.minPoint.s11.phaseDeg) < 2.0, 'Open angle must be near 0°');
  assert.ok(anOpen.minPoint.s11.vswr >= 99.99);
  assert.equal(anOpen.bw2.valid, false);

  // Resonant dipole sweep: analyzeSweep() + additive computeVswrBandwidth() agree
  const dipPts = [
    { freqHz: 144e6, s11Re: 0.5, s11Im: 0, s21Re: 0.1, s21Im: 0 },     // VSWR 3.0
    { freqHz: 145e6, s11Re: 1 / 3, s11Im: 0, s21Re: 0.1, s21Im: 0 },   // VSWR 2.0
    { freqHz: 146e6, s11Re: 0.05, s11Im: 0, s21Re: 0.1, s21Im: 0 },    // VSWR 1.105
    { freqHz: 147e6, s11Re: 1 / 3, s11Im: 0, s21Re: 0.1, s21Im: 0 },   // VSWR 2.0
    { freqHz: 148e6, s11Re: 0.5, s11Im: 0, s21Re: 0.1, s21Im: 0 },     // VSWR 3.0
  ].map((s, i) => enrichSample({ ...s, freqIndex: i, flags: 1, reserved: 0 }));

  const anDip = analyzeSweep(dipPts);
  const bw15 = computeVswrBandwidth(
    dipPts.map((p) => p.freqHz),
    dipPts.map((p) => p.s11.vswr),
    1.5
  );
  const bw20 = computeVswrBandwidth(
    dipPts.map((p) => p.freqHz),
    dipPts.map((p) => p.s11.vswr),
    2.0
  );
  assert.ok(bw15 !== null && bw20 !== null);
  assert.ok(bw15.bwHz < bw20.bwHz);
  assert.ok(Math.abs(bw20.bwHz - anDip.bw2.spanHz) < 1);
}

/* ==================== 2. capture.js Helpers ==================== */

{
  const d = new Date(2026, 11, 23, 17, 25, 9); // 2026-12-23 17:25:09 local

  const pngName = buildCaptureFilename({
    startHz: 140e6,
    stopHz: 150e6,
    prefix: 'SAA2',
    ext: 'png',
    date: d,
  });
  assert.equal(pngName, 'SAA2_140-150MHz_20261223_172509.png');

  const clipName = buildCaptureFilename({
    startHz: 432.5e6,
    stopHz: 438.25e6,
    prefix: 'SAA2_clip',
    ext: '.webm',
    date: d,
  });
  assert.equal(clipName, 'SAA2_clip_432.5-438.25MHz_20261223_172509.webm');

  // Sanitizes unsafe filename chars
  const safeName = buildCaptureFilename({
    startHz: 1e6,
    stopHz: 30e6,
    prefix: 'SAA2 / test:*?',
    ext: '..MP4!',
    date: d,
  });
  assert.equal(safeName, 'SAA2_test_1-30MHz_20261223_172509.mp4');

  // Recording time formatter
  assert.equal(formatRecordingTime(0), '00:00');
  assert.equal(formatRecordingTime(12), '00:12');
  assert.equal(formatRecordingTime(60), '01:00');

  // MIME selection priority
  const MockVP9 = function () {};
  MockVP9.isTypeSupported = (m) => m === 'video/webm;codecs=vp9' || m === 'video/webm';
  assert.deepEqual(selectSupportedVideoMime(MockVP9), {
    mimeType: 'video/webm;codecs=vp9',
    ext: 'webm',
  });

  const MockVP8Only = function () {};
  MockVP8Only.isTypeSupported = (m) => m === 'video/webm;codecs=vp8';
  assert.deepEqual(selectSupportedVideoMime(MockVP8Only), {
    mimeType: 'video/webm;codecs=vp8',
    ext: 'webm',
  });

  const MockMP4Only = function () {};
  MockMP4Only.isTypeSupported = (m) => m === 'video/mp4';
  assert.deepEqual(selectSupportedVideoMime(MockMP4Only), {
    mimeType: 'video/mp4',
    ext: 'mp4',
  });

  const MockNone = function () {};
  MockNone.isTypeSupported = () => false;
  assert.equal(selectSupportedVideoMime(MockNone), null);
  assert.equal(selectSupportedVideoMime(undefined), null);

  // Per-tab capture layout resolution (VNA dual, Tune single, Filter single)
  const fakeCart = { id: 'cart' };
  const fakeSmith = { id: 'smith' };
  const fakeTune = { id: 'tune' };
  const fakeFilter = { id: 'filter' };

  const vnaLayout = resolveCaptureLayout({
    tab: 'vna',
    cartesianCanvas: fakeCart,
    smithCanvas: fakeSmith,
  });
  assert.equal(vnaLayout.tab, 'vna');
  assert.equal(vnaLayout.layout, 'dual');
  assert.deepEqual(vnaLayout.canvases, [fakeCart, fakeSmith]);
  assert.equal(vnaLayout.filenamePrefix, 'SAA2');
  assert.equal(vnaLayout.clipPrefix, 'SAA2_clip');

  const tuneLayout = resolveCaptureLayout({
    tab: 'tune',
    primaryCanvas: fakeTune,
  });
  assert.equal(tuneLayout.tab, 'tune');
  assert.equal(tuneLayout.layout, 'single');
  assert.deepEqual(tuneLayout.canvases, [fakeTune]);
  assert.equal(tuneLayout.filenamePrefix, 'SAA2_tune');
  assert.equal(tuneLayout.clipPrefix, 'SAA2_tune_clip');

  const filterLayout = resolveCaptureLayout({
    tab: 'filter',
    primaryCanvas: fakeFilter,
  });
  assert.equal(filterLayout.tab, 'filter');
  assert.equal(filterLayout.layout, 'single');
  assert.deepEqual(filterLayout.canvases, [fakeFilter]);
  assert.equal(filterLayout.filenamePrefix, 'SAA2_filter');
  assert.equal(filterLayout.clipPrefix, 'SAA2_filter_clip');

  // Single-frequency filename (Tune mode where startHz === stopHz)
  const tunePng = buildCaptureFilename({
    startHz: 146.52e6,
    stopHz: 146.52e6,
    prefix: tuneLayout.filenamePrefix,
    ext: 'png',
    date: d,
  });
  assert.equal(tunePng, 'SAA2_tune_146.52MHz_20261223_172509.png');
}

console.log('ALL PHASE 5 CAPTURE & BANDWIDTH TESTS PASSED');
