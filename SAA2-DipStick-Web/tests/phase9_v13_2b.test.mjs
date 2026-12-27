import assert from 'node:assert/strict';
import { analyzeFilterS21 } from '../js/mode_filter.js';
import { simulateSweep } from '../js/demo_sim.js';
import { enrichSample } from '../js/rf_math.js';

function dbToLin(db) {
  return Math.pow(10, db / 20);
}

function makeFilterSweep(startHz, stopHz, count, fn) {
  const step = (stopHz - startHz) / (count - 1);
  const out = [];
  for (let i = 0; i < count; i++) {
    const freqHz = startHz + step * i;
    const { s21Db, s11Db = -20 } = fn(freqHz, i);
    const s21Mag = dbToLin(s21Db);
    const s11Mag = dbToLin(s11Db);
    out.push(
      enrichSample({
        freqHz,
        freqIndex: i,
        s11Re: s11Mag,
        s11Im: 0,
        s21Re: s21Mag,
        s21Im: 0,
        flags: 0x03,
      })
    );
  }
  return out;
}

/* ==================== 1. Band-Pass (with off-grid -3 dB interpolation) ==================== */
{
  // Centered at 10.00 MHz, half-BW = 0.50 MHz -> exact -3.01 dB edges at 9.50 and 10.50 MHz.
  // Use 161 points over 6..14 MHz (step = 50 kHz) and shift range slightly (6.013..14.013 MHz)
  // so 9.50 and 10.50 MHz fall strictly between sample points to test linear interpolation!
  const samples = makeFilterSweep(6.013e6, 14.013e6, 161, (f) => {
    const u = (f - 10.0e6) / 0.5e6;
    const gainDb = -1.5 - 10 * Math.log10(1 + Math.pow(u, 8));
    const s11Db = Math.abs(u) < 0.8 ? -22 : -1;
    return { s21Db: Math.max(-75, gainDb), s11Db };
  });

  const res = analyzeFilterS21(samples);
  assert.ok(res);
  assert.equal(res.type, 'band-pass');
  assert.ok(Math.abs(res.insertionLossDb - 1.5) < 0.05, `IL expected ~1.5 dB, got ${res.insertionLossDb}`);
  assert.ok(Math.abs(res.fLowHz - 9.50e6) < 25e3, `fLow expected ~9.50 MHz, got ${res.fLowHz / 1e6}`);
  assert.ok(Math.abs(res.fHighHz - 10.50e6) < 25e3, `fHigh expected ~10.50 MHz, got ${res.fHighHz / 1e6}`);
  assert.ok(Math.abs(res.bwHz - 1.00e6) < 35e3, `BW expected ~1.00 MHz, got ${res.bwHz / 1e6}`);
  assert.ok(Math.abs(res.centerFreqHz - Math.sqrt(9.5e6 * 10.5e6)) < 25e3);
  assert.ok(Math.abs(res.qFactor - 10.0) < 0.4, `Q expected ~10, got ${res.qFactor}`);
  assert.ok(res.stopbandDb > 55, `Stopband rejection expected >55 dB, got ${res.stopbandDb}`);
  assert.ok(Math.abs(res.passbandS11Db - -22) < 0.5, `Passband S11 expected ~-22 dB, got ${res.passbandS11Db}`);
  console.log('✓ analyzeFilterS21() band-pass with off-grid -3.01 dB interpolation');
}

/* ==================== 2. Low-Pass ==================== */
{
  const fc = 30.0e6;
  const samples = makeFilterSweep(1e6, 100e6, 199, (f) => {
    const ratio = f / fc;
    const gainDb = -0.4 - 10 * Math.log10(1 + Math.pow(ratio, 8));
    return { s21Db: Math.max(-70, gainDb), s11Db: f < fc ? -18 : -0.5 };
  });

  const res = analyzeFilterS21(samples);
  assert.equal(res.type, 'low-pass');
  assert.equal(res.fLowHz, null);
  assert.ok(Math.abs(res.fHighHz - fc) < 200e3, `LPF fH expected ~30 MHz, got ${res.fHighHz / 1e6}`);
  assert.ok(Math.abs(res.insertionLossDb - 0.4) < 0.05);
  assert.ok(res.stopbandDb > 40, `LPF stopband expected >40 dB, got ${res.stopbandDb}`);
  console.log('✓ analyzeFilterS21() low-pass cutoff & stopband rejection');
}

/* ==================== 3. High-Pass ==================== */
{
  const fc = 50.0e6;
  const samples = makeFilterSweep(5e6, 150e6, 201, (f) => {
    const ratio = fc / f;
    const gainDb = -0.6 - 10 * Math.log10(1 + Math.pow(ratio, 8));
    return { s21Db: Math.max(-75, gainDb), s11Db: f > fc ? -19 : -0.8 };
  });

  const res = analyzeFilterS21(samples);
  assert.equal(res.type, 'high-pass');
  assert.equal(res.fHighHz, null);
  assert.ok(Math.abs(res.fLowHz - fc) < 250e3, `HPF fL expected ~50 MHz, got ${res.fLowHz / 1e6}`);
  assert.ok(Math.abs(res.insertionLossDb - 0.6) < 0.05);
  assert.ok(res.stopbandDb > 45, `HPF stopband expected >45 dB, got ${res.stopbandDb}`);
  console.log('✓ analyzeFilterS21() high-pass cutoff & stopband rejection');
}

/* ==================== 4. Band-Stop (Notch) ==================== */
{
  const f0 = 88.0e6;
  const halfBw = 2.0e6; // -3 dB notch width = 4.0 MHz (86..90 MHz)
  const samples = makeFilterSweep(70e6, 106e6, 181, (f) => {
    const u = (f - f0) / halfBw;
    // Notch transfer function: |H| = |u| / sqrt(1 + u^2) + floor (~ -35 dB)
    const mag = Math.pow(10, -0.5 / 20) * (Math.abs(u) / Math.sqrt(1 + u * u) + 0.0178);
    const s21Db = 20 * Math.log10(Math.min(1, mag));
    return { s21Db, s11Db: Math.abs(u) > 2 ? -24 : -2 };
  });

  const res = analyzeFilterS21(samples);
  assert.equal(res.type, 'band-stop');
  assert.ok(Math.abs(res.notchFreqHz - f0) < 250e3, `Notch expected ~88 MHz, got ${res.notchFreqHz / 1e6}`);
  assert.ok(res.notchDepthDb > 30, `Notch depth expected >30 dB, got ${res.notchDepthDb}`);
  assert.ok(Math.abs(res.fLowHz - 86.0e6) < 350e3, `Notch fL expected ~86 MHz, got ${res.fLowHz / 1e6}`);
  assert.ok(Math.abs(res.fHighHz - 90.0e6) < 350e3, `Notch fH expected ~90 MHz, got ${res.fHighHz / 1e6}`);
  assert.ok(Math.abs(res.bwHz - 4.0e6) < 500e3, `Notch BW expected ~4 MHz, got ${res.bwHz / 1e6}`);
  assert.ok(res.qFactor > 18 && res.qFactor < 26, `Notch Q expected ~22, got ${res.qFactor}`);
  console.log('✓ analyzeFilterS21() band-stop (notch) frequency, depth, -3 dB width & Q');
}

/* ==================== 4b. Asymmetric FM Band-Stop (geometric centerFreqHz vs notchFreqHz) ==================== */
{
  // Asymmetric FM broadcast trap: -3 dB cutoffs at ~82 MHz and ~116 MHz, deepest dip at 92 MHz
  const samples = makeFilterSweep(60e6, 140e6, 161, (f) => {
    let s21Db;
    if (f <= 82e6) {
      s21Db = -0.5 - 2.51 * Math.pow(Math.max(0, (f - 76e6) / 6e6), 2);
    } else if (f <= 92e6) {
      // Steep left slope from -3.01 dB at 82 MHz down to -42 dB at 92 MHz
      s21Db = -3.01 - 38.99 * ((f - 82e6) / 10e6);
    } else if (f <= 116e6) {
      // Gentler right slope from -42 dB at 92 MHz back to -3.01 dB at 116 MHz
      s21Db = -42.0 + 38.99 * ((f - 92e6) / 24e6);
    } else {
      s21Db = -0.5 - 2.51 * Math.pow(Math.max(0, (122e6 - f) / 6e6), 2);
    }
    return { s21Db: Math.min(-0.5, s21Db), s11Db: f < 80e6 || f > 118e6 ? -20 : -1 };
  });

  const res = analyzeFilterS21(samples);
  assert.equal(res.type, 'band-stop');
  const expectedGeomCenter = Math.sqrt(res.fLowHz * res.fHighHz);
  assert.ok(
    Math.abs(res.centerFreqHz - expectedGeomCenter) < 1,
    `Expected exact geometric center ${expectedGeomCenter}, got ${res.centerFreqHz}`
  );
  assert.ok(
    Math.abs(res.qFactor - res.centerFreqHz / res.bwHz) < 1e-9,
    `Expected qFactor = centerFreqHz / bwHz`
  );
  assert.ok(
    Math.abs(res.notchFreqHz - 92e6) < 600e3,
    `Expected notchFreqHz at deepest dip (~92 MHz), got ${res.notchFreqHz / 1e6}`
  );
  assert.ok(
    Math.abs(res.centerFreqHz - res.notchFreqHz) > 3e6,
    `Geometric center (${(res.centerFreqHz / 1e6).toFixed(2)} MHz) must remain distinct from asymmetric notch (${(res.notchFreqHz / 1e6).toFixed(2)} MHz)`
  );
  console.log('✓ analyzeFilterS21() asymmetric FM band-stop: geometric centerFreqHz, Q & distinct notchFreqHz');
}

/* ==================== 5. Flat (Thru / Attenuator) ==================== */
{
  const samples = makeFilterSweep(1e6, 100e6, 101, (_f, i) => ({
    s21Db: -6.0 + Math.sin(i * 0.3) * 0.15,
    s11Db: -26,
  }));

  const res = analyzeFilterS21(samples);
  assert.equal(res.type, 'flat');
  assert.ok(Math.abs(res.meanDb - -6.0) < 0.05);
  assert.ok(Math.abs(res.insertionLossDb - 6.0) < 0.05);
  assert.ok(res.passbandRippleDb < 0.4);
  assert.equal(res.fLowHz, null);
  assert.equal(res.fHighHz, null);
  assert.equal(res.stopbandDb, null);
  console.log('✓ analyzeFilterS21() flat attenuator detection & mean attenuation');
}

/* ==================== 6. Integration with demo_sim.js 'filter' profile ==================== */
{
  const sim = simulateSweep(13.0e6, 15.4e6, 201, 'filter', { noiseLevel: 0 });
  const enriched = sim.samples.map((s) => enrichSample(s));
  const res = analyzeFilterS21(enriched);

  assert.equal(res.type, 'band-pass');
  assert.ok(Math.abs(res.insertionLossDb - 1.2) < 0.1, `Demo filter IL expected ~1.2 dB, got ${res.insertionLossDb}`);
  assert.ok(Math.abs(res.fLowHz - 14.0e6) < 25e3, `Demo filter fL expected ~14.0 MHz, got ${res.fLowHz / 1e6}`);
  assert.ok(Math.abs(res.fHighHz - 14.4e6) < 25e3, `Demo filter fH expected ~14.4 MHz, got ${res.fHighHz / 1e6}`);
  assert.ok(Math.abs(res.bwHz - 400e3) < 40e3, `Demo filter BW expected ~400 kHz, got ${res.bwHz / 1e3} kHz`);
  assert.ok(res.qFactor > 32 && res.qFactor < 39, `Demo filter Q expected ~35.5, got ${res.qFactor}`);
  assert.ok(res.stopbandDb > 55, `Demo filter stopband expected >55 dB, got ${res.stopbandDb}`);
  console.log('✓ analyzeFilterS21() direct compatibility with demo_sim.js filter profile');
}

/* ==================== 7. Edge cases ==================== */
{
  assert.equal(analyzeFilterS21([]), null);
  assert.equal(analyzeFilterS21([{ freqHz: 1e6, s21Re: 1, s21Im: 0 }]), null);
  console.log('✓ analyzeFilterS21() edge cases');
}

console.log('\nALL PHASE 9 (v1.3 2B) FILTER S21 TESTS PASSED');
