import assert from 'node:assert/strict';
import {
  C_LIGHT,
  METERS_TO_FEET,
  VF_PRESETS,
  calibrateVelocityFactor,
  analyzeCableS11,
  computeUnknownZ0,
} from '../js/mode_cable.js';
import { simulateSweep } from '../js/demo_sim.js';
import { resolveCaptureLayout, buildCaptureFilename } from '../js/capture.js';
import { enrichSample } from '../js/rf_math.js';

/**
 * Simulates a transmission line of physical length L, velocity factor VF,
 * characteristic impedance Zc (measured on a 50 Ohm VNA), and frequency-dependent loss.
 * termination: 'OPEN' | 'SHORT' | 'LOAD50'
 */
function makeSyntheticCoaxSweep({
  startHz,
  stopHz,
  points,
  lengthM,
  vf,
  z0Line = 50,
  termination = 'OPEN',
  alphaDbPerM = 0.04,
}) {
  const step = (stopHz - startHz) / (points - 1);
  const vp = C_LIGHT * vf;
  const out = [];

  for (let i = 0; i < points; i++) {
    const freqHz = startHz + step * i;
    const fMHz = freqHz / 1e6;
    // Skin-effect-like attenuation (dB/m)
    const lossDbPerM = alphaDbPerM * Math.sqrt(Math.max(0.1, fMHz) / 10);
    const alphaNpPerM = (lossDbPerM * Math.LN10) / 20;
    const beta = (2 * Math.PI * freqHz) / vp;
    const gammaLRe = alphaNpPerM * lengthM;
    const gammaLIm = beta * lengthM;

    // Complex tanh(gamma * L) = sinh / cosh
    const shRe = Math.sinh(gammaLRe) * Math.cos(gammaLIm);
    const shIm = Math.cosh(gammaLRe) * Math.sin(gammaLIm);
    const chRe = Math.cosh(gammaLRe) * Math.cos(gammaLIm);
    const chIm = Math.sinh(gammaLRe) * Math.sin(gammaLIm);

    let zinRe;
    let zinIm;
    if (termination === 'OPEN') {
      // Z_in = Zc * coth(gamma * L) = Zc * ch / sh
      const den = shRe * shRe + shIm * shIm;
      zinRe = den > 1e-18 ? (z0Line * (chRe * shRe + chIm * shIm)) / den : 1e9;
      zinIm = den > 1e-18 ? (z0Line * (chIm * shRe - chRe * shIm)) / den : 0;
    } else if (termination === 'SHORT') {
      // Z_in = Zc * tanh(gamma * L) = Zc * sh / ch
      const den = chRe * chRe + chIm * chIm;
      zinRe = den > 1e-18 ? (z0Line * (shRe * chRe + shIm * chIm)) / den : 1e9;
      zinIm = den > 1e-18 ? (z0Line * (shIm * chRe - shRe * chIm)) / den : 0;
    } else {
      zinRe = 50.0;
      zinIm = 0.0;
    }

    // Reflection seen by 50 Ohm VNA: Gamma = (Zin - 50) / (Zin + 50)
    const numRe = zinRe - 50;
    const numIm = zinIm;
    const denRe = zinRe + 50;
    const denIm = zinIm;
    const denSq = denRe * denRe + denIm * denIm;
    const s11Re = denSq > 1e-18 ? (numRe * denRe + numIm * denIm) / denSq : 1;
    const s11Im = denSq > 1e-18 ? (numIm * denRe - numRe * denIm) / denSq : 0;

    out.push(
      enrichSample({
        freqHz,
        freqIndex: i,
        s11Re,
        s11Im,
        s21Re: 0,
        s21Im: 0,
        flags: 0x01,
      })
    );
  }
  return out;
}

/* ==================== 1. VF Presets & Synthetic 12m OPEN (VF 0.66) ==================== */
{
  assert.ok(VF_PRESETS.length >= 9);

  const sweep = makeSyntheticCoaxSweep({
    startHz: 1e6,
    stopHz: 50e6,
    points: 101,
    lengthM: 12.0,
    vf: 0.66,
    termination: 'OPEN',
    alphaDbPerM: 0.05,
  });

  const res = analyzeCableS11(sweep, 0.66);
  assert.ok(res);
  assert.equal(res.termination, 'OPEN');
  assert.ok(res.rSquared > 0.999, `Expected R^2 > 0.999, got ${res.rSquared}`);
  const relErr = Math.abs(res.lengthMeters - 12.0) / 12.0;
  assert.ok(relErr < 0.02, `12m OPEN length error ${(relErr * 100).toFixed(2)}% >= 2% (got ${res.lengthMeters} m)`);

  // At 10 MHz, alphaDbPerM = 0.05 dB/m -> one-way loss = 12 * 0.05 = 0.60 dB
  const ref10 = res.refLosses.find((r) => r.freqMHz === 10);
  assert.ok(ref10, 'Expected 10 MHz reference loss entry');
  assert.ok(Math.abs(ref10.lossDb - 0.60) < 0.05, `Expected ~0.60 dB @ 10 MHz, got ${ref10.lossDb}`);
  assert.ok(Math.abs(ref10.dbPer100m - 5.0) < 0.4, `Expected ~5.0 dB/100m @ 10 MHz, got ${ref10.dbPer100m}`);

  console.log('✓ analyzeCableS11() 12m VF=0.66 OPEN length (<2% err), termination & one-way loss');
}

/* ==================== 2. Synthetic 25m SHORT (VF 0.85, LMR-400) ==================== */
{
  const sweep = makeSyntheticCoaxSweep({
    startHz: 1e6,
    stopHz: 50e6,
    points: 201,
    lengthM: 25.0,
    vf: 0.85,
    termination: 'SHORT',
    alphaDbPerM: 0.02,
  });

  const res = analyzeCableS11(sweep, 0.85);
  assert.ok(res);
  assert.equal(res.termination, 'SHORT');
  const relErr = Math.abs(res.lengthMeters - 25.0) / 25.0;
  assert.ok(relErr < 0.02, `25m SHORT length error ${(relErr * 100).toFixed(2)}% >= 2% (got ${res.lengthMeters} m)`);
  assert.ok(Math.abs(res.electricalLengthMeters - 25.0 / 0.85) < 0.5);

  console.log('✓ analyzeCableS11() 25m VF=0.85 SHORT length (<2% err) & SHORT detection');
}

/* ==================== 3. LOADED Far End Detection ==================== */
{
  const loaded = makeSyntheticCoaxSweep({
    startHz: 1e6,
    stopHz: 50e6,
    points: 51,
    lengthM: 10.0,
    vf: 0.66,
    termination: 'LOAD50',
  });
  const res = analyzeCableS11(loaded, 0.66);
  assert.ok(res);
  assert.equal(res.termination, 'LOADED');
  console.log('✓ analyzeCableS11() LOADED (50 Ω) far-end detection');
}

/* ==================== 4. Direct Compatibility with demo_sim.js 'coax' ==================== */
{
  const sim = simulateSweep(1e6, 50e6, 101, 'coax', { noiseLevel: 0 });
  const enriched = sim.samples.map((s) => enrichSample(s));
  const res = analyzeCableS11(enriched, 0.66);
  assert.ok(res);
  assert.equal(res.termination, 'OPEN');
  const relErr = Math.abs(res.lengthMeters - 12.0) / 12.0;
  assert.ok(relErr < 0.02, `demo coax length expected ~12.0 m, got ${res.lengthMeters.toFixed(3)} m`);
  assert.ok(res.oneWayLossDb[res.oneWayLossDb.length - 1] > res.oneWayLossDb[0]);
  console.log('✓ analyzeCableS11() direct compatibility with demo_sim.js coax profile (~12 m, OPEN)');
}

/* ==================== 5. computeUnknownZ0() for 50 Ω and 75 Ω (+ quarter-wave outlier rejection) ==================== */
{
  // 50 Ω coax (span crosses multiple λ/4 and λ/2 resonances where |Z| shoots past 2000 Ω or drops < 1 Ω)
  const open50 = makeSyntheticCoaxSweep({
    startHz: 1e6,
    stopHz: 50e6,
    points: 101,
    lengthM: 12.0,
    vf: 0.66,
    z0Line: 50,
    termination: 'OPEN',
    alphaDbPerM: 0.005, // Very low loss -> sharp quarter-wave singularities!
  });
  const short50 = makeSyntheticCoaxSweep({
    startHz: 1e6,
    stopHz: 50e6,
    points: 101,
    lengthM: 12.0,
    vf: 0.66,
    z0Line: 50,
    termination: 'SHORT',
    alphaDbPerM: 0.005,
  });

  const z50 = computeUnknownZ0(open50, short50);
  assert.equal(z50.valid, true);
  assert.ok(Math.abs(z50.z0Ohm - 50.0) < 1.0, `Expected ~50 Ω, got ${z50.z0Ohm}`);
  assert.equal(z50.label, '~50 Ω');
  assert.ok(z50.validPoints < z50.totalPoints, 'Quarter-wave singularities should be filtered out');

  // 75 Ω coax (e.g. RG-6, VF 0.82)
  const open75 = makeSyntheticCoaxSweep({
    startHz: 1e6,
    stopHz: 50e6,
    points: 101,
    lengthM: 15.0,
    vf: 0.82,
    z0Line: 75,
    termination: 'OPEN',
    alphaDbPerM: 0.006,
  });
  const short75 = makeSyntheticCoaxSweep({
    startHz: 1e6,
    stopHz: 50e6,
    points: 101,
    lengthM: 15.0,
    vf: 0.82,
    z0Line: 75,
    termination: 'SHORT',
    alphaDbPerM: 0.006,
  });

  const z75 = computeUnknownZ0(open75, short75);
  assert.equal(z75.valid, true);
  assert.ok(Math.abs(z75.z0Ohm - 75.0) < 1.5, `Expected ~75 Ω, got ${z75.z0Ohm}`);
  assert.equal(z75.label, '~75 Ω');

  // Missing capture returns invalid cleanly
  assert.equal(computeUnknownZ0([], short75).valid, false);

  console.log('✓ computeUnknownZ0() 50 Ω & 75 Ω median recovery with quarter-wave outlier rejection');
}

/* ==================== 6. Capture Layout Resolution for 'cable' Tab ==================== */
{
  const fakeCableCanvas = { id: 'cable' };
  const layout = resolveCaptureLayout({ tab: 'cable', primaryCanvas: fakeCableCanvas });
  assert.equal(layout.tab, 'cable');
  assert.equal(layout.layout, 'single');
  assert.deepEqual(layout.canvases, [fakeCableCanvas]);
  assert.equal(layout.filenamePrefix, 'SAA2_cable');
  assert.equal(layout.clipPrefix, 'SAA2_cable_clip');

  const fname = buildCaptureFilename({
    startHz: 1e6,
    stopHz: 50e6,
    prefix: layout.filenamePrefix,
    ext: 'png',
    date: new Date(2026, 11, 27, 6, 10, 0),
  });
  assert.equal(fname, 'SAA2_cable_1-50MHz_20261227_061000.png');
  console.log('✓ capture.js resolveCaptureLayout() & filename for cable tab');
}

/* ==================== 7. calibrateVelocityFactor() ==================== */
{
  // Real-world case: 1.82 m jumper measured at 2.455 m electrical length -> VF ~ 0.741
  const okM = calibrateVelocityFactor(1.82, 2.455);
  assert.equal(okM.ok, true);
  assert.ok(Math.abs(okM.vf - 0.741344) < 1e-4, `Expected ~0.7413, got ${okM.vf}`);

  // Feet conversion case: 6.0 ft jumper -> ~1.8288 m / 2.455 m -> VF ~ 0.745
  const knownFromFt = 6.0 / METERS_TO_FEET;
  const okFt = calibrateVelocityFactor(knownFromFt, 2.455);
  assert.equal(okFt.ok, true);
  assert.ok(Math.abs(okFt.vf - 0.74493) < 1e-3, `Expected ~0.745, got ${okFt.vf}`);

  // Out-of-range rejections (< 0.30 or > 0.99)
  const tooLow = calibrateVelocityFactor(0.5, 2.455); // 0.203 < 0.30
  assert.equal(tooLow.ok, false);
  assert.equal(tooLow.reason, 'VF_OUT_OF_RANGE');

  const tooHigh = calibrateVelocityFactor(2.5, 2.455); // 1.018 > 0.99
  assert.equal(tooHigh.ok, false);
  assert.equal(tooHigh.reason, 'VF_OUT_OF_RANGE');

  // Invalid inputs (<= 0 or NaN)
  assert.equal(calibrateVelocityFactor(0, 2.455).ok, false);
  assert.equal(calibrateVelocityFactor(-1.2, 2.455).ok, false);
  assert.equal(calibrateVelocityFactor(NaN, 2.455).ok, false);
  assert.equal(calibrateVelocityFactor(1.82, 0).ok, false);
  assert.equal(calibrateVelocityFactor(1.82, -2.0).ok, false);

  console.log('✓ calibrateVelocityFactor() meters/feet calibration & bounds validation');
}

console.log('\nALL PHASE 10 (v1.3 2C) CABLE / COAX TESTS PASSED');
