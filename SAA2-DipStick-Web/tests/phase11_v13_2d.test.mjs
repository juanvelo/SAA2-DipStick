import assert from 'node:assert/strict';
import {
  analyzeChokeS21,
  rateChokeAttenuation,
  formatChokeOhm,
  CHOKE_Z_MAX_OHM,
} from '../js/mode_choke.js';
import {
  summarizeBandSweep,
  classifyBandVswr,
  getMultiBandList,
  resolveMultiBandPresetStates,
  toggleMultiBandPreset,
  matchesFreqPreset,
  MULTIBAND_GROUP_PRESETS,
} from '../js/mode_multiband.js';
import { simulateSweep } from '../js/demo_sim.js';
import { resolveCaptureLayout, buildCaptureFilename } from '../js/capture.js';
import { enrichSample } from '../js/rf_math.js';

function s21FromSeriesZ(r, x, z0 = 50) {
  const twoZ0 = 2 * z0;
  const denRe = twoZ0 + r;
  const denIm = x;
  const denSq = denRe * denRe + denIm * denIm;
  return {
    s21Re: (twoZ0 * denRe) / denSq,
    s21Im: (-twoZ0 * denIm) / denSq,
  };
}

function makeBandSweepWithMinVswr(band, targetMinVswr) {
  const count = 51;
  const step = (band.stopHz - band.startHz) / (count - 1);
  const fCenter = (band.startHz + band.stopHz) / 2;
  const halfSpan = (band.stopHz - band.startHz) / 2;
  const out = [];
  for (let i = 0; i < count; i++) {
    const freqHz = band.startHz + step * i;
    const norm = (freqHz - fCenter) / halfSpan; // -1..+1
    const vswr = targetMinVswr + norm * norm * 2.5;
    const gamma = Math.min(0.99, Math.max(0, (vswr - 1) / (vswr + 1)));
    out.push(
      enrichSample({
        freqHz,
        freqIndex: i,
        s11Re: gamma,
        s11Im: 0,
        s21Re: 0,
        s21Im: 0,
        flags: 0x01,
      })
    );
  }
  return out;
}

/* ==================== 1. analyzeChokeS21() exact math & ratings ==================== */
{
  assert.equal(rateChokeAttenuation(30), 'GOOD');
  assert.equal(rateChokeAttenuation(25), 'GOOD');
  assert.equal(rateChokeAttenuation(20), 'MARGINAL');
  assert.equal(rateChokeAttenuation(14.9), 'WEAK');
  assert.equal(formatChokeOhm(4500), '4.50 kΩ');
  assert.equal(formatChokeOhm(350), '350 Ω');

  // Construct exact series impedance points on 40m (4000 Ω resistive -> GOOD),
  // 20m (j1000 Ω reactive -> MARGINAL), and 10m (200 Ω resistive -> WEAK), plus zero S21 edge
  const p40 = s21FromSeriesZ(4000, 0, 50);
  const p20 = s21FromSeriesZ(0, 1000, 50);
  const p10 = s21FromSeriesZ(200, 0, 50);

  const samples = [
    { freqHz: 7.10e6, ...p40, s11Re: 0.95, s11Im: 0 },
    { freqHz: 14.15e6, ...p20, s11Re: 0.9, s11Im: 0 },
    { freqHz: 28.50e6, ...p10, s11Re: 0.6, s11Im: 0 },
  ];

  const res = analyzeChokeS21(samples, 50, 2);
  assert.ok(res);

  // Verify exact Zcm = 2*Z0*(1 - S21)/S21 recovery
  assert.ok(Math.abs(res.rcmOhm[0] - 4000) < 1e-3, `Expected Rcm=4000, got ${res.rcmOhm[0]}`);
  assert.ok(Math.abs(res.xcmOhm[0]) < 1e-3, `Expected Xcm=0, got ${res.xcmOhm[0]}`);
  assert.ok(Math.abs(res.zcmMag[0] - 4000) < 1e-3);
  const expectedAtten40 = -20 * Math.log10(100 / 4100);
  assert.ok(Math.abs(res.attenDb[0] - expectedAtten40) < 1e-3);

  assert.ok(Math.abs(res.rcmOhm[1]) < 1e-3, `Expected Rcm=0 for pure j1000, got ${res.rcmOhm[1]}`);
  assert.ok(Math.abs(res.xcmOhm[1] - 1000) < 1e-3, `Expected Xcm=+1000, got ${res.xcmOhm[1]}`);
  assert.ok(Math.abs(res.zcmMag[1] - 1000) < 1e-3);

  assert.ok(Math.abs(res.rcmOhm[2] - 200) < 1e-3);

  // Band classification checks
  const b40 = res.bandResults.find((b) => b.band === '40m');
  const b20 = res.bandResults.find((b) => b.band === '20m');
  const b10 = res.bandResults.find((b) => b.band === '10m');
  assert.ok(b40 && b20 && b10);
  assert.equal(b40.character, 'Resistive');
  assert.equal(b40.rating, 'GOOD');
  assert.equal(b20.character, 'Reactive');
  assert.equal(b20.rating, 'MARGINAL');
  assert.equal(b10.character, 'Resistive');
  assert.equal(b10.rating, 'WEAK');

  // Zero-S21 protection (must not produce NaN or Infinity)
  const zeroRes = analyzeChokeS21(
    [
      { freqHz: 7.0e6, s21Re: 0, s21Im: 0 },
      { freqHz: 14.0e6, s21Re: 0, s21Im: 0 },
    ],
    50,
    2
  );
  assert.ok(Number.isFinite(zeroRes.zcmMag[0]) && zeroRes.zcmMag[0] <= CHOKE_Z_MAX_OHM);

  console.log('✓ analyzeChokeS21() exact Zcm formula, attenuation dB, Resistive/Reactive & band ratings');
}

/* ==================== 2. analyzeChokeS21() with demo_sim.js 'choke' profile ==================== */
{
  const sim = simulateSweep(1e6, 30e6, 151, 'choke', { noiseLevel: 0 });
  const enriched = sim.samples.map((s) => enrichSample(s));
  const res = analyzeChokeS21(enriched, 50, 2);

  assert.ok(res);
  assert.ok(
    res.peakAttenDb >= 32 && res.peakAttenDb <= 36,
    `Expected FT240-43 peak ~32-36 dB, got ${res.peakAttenDb.toFixed(2)} dB`
  );
  assert.ok(
    res.peakZcmOhm >= 3500 && res.peakZcmOhm <= 4700,
    `Expected peak |Zcm| ~3.5-4.5 kΩ, got ${res.peakZcmOhm.toFixed(0)} Ω`
  );
  assert.equal(res.peakCharacter, 'Resistive');

  const b20 = res.bandResults.find((b) => b.band === '20m');
  const b15 = res.bandResults.find((b) => b.band === '15m');
  assert.ok(b20 && b15);
  assert.equal(b20.rating, 'GOOD');
  assert.equal(b20.character, 'Resistive');
  assert.equal(b15.rating, 'GOOD');
  assert.equal(b15.character, 'Resistive');
  assert.ok(res.bandsPassing >= 6, `Expected >= 6 HF bands passing, got ${res.bandsPassing}`);

  console.log('✓ analyzeChokeS21() direct compatibility with demo_sim.js FT240-43 choke profile');
}

/* ==================== 3. summarizeBandSweep() 4 status tiers ==================== */
{
  assert.equal(classifyBandVswr(1.15), 'EXCELLENT');
  assert.equal(classifyBandVswr(1.5), 'EXCELLENT');
  assert.equal(classifyBandVswr(1.8), 'GOOD');
  assert.equal(classifyBandVswr(2.0), 'GOOD');
  assert.equal(classifyBandVswr(2.5), 'TUNER');
  assert.equal(classifyBandVswr(3.0), 'TUNER');
  assert.equal(classifyBandVswr(4.2), 'HIGH');

  const band20 = { name: '20m', startHz: 14.0e6, stopHz: 14.35e6 };

  const ex = summarizeBandSweep(band20, makeBandSweepWithMinVswr(band20, 1.12));
  assert.equal(ex.status, 'EXCELLENT');
  assert.ok(Math.abs(ex.minVswr - 1.12) < 0.02);
  assert.ok(ex.bw15Hz > 0 && ex.bw20Hz > ex.bw15Hz);
  assert.ok(ex.returnLossDb > 22);

  const gd = summarizeBandSweep(band20, makeBandSweepWithMinVswr(band20, 1.75));
  assert.equal(gd.status, 'GOOD');
  assert.equal(gd.bw15Hz, 0);
  assert.ok(gd.bw20Hz > 0);

  const tn = summarizeBandSweep(band20, makeBandSweepWithMinVswr(band20, 2.45));
  assert.equal(tn.status, 'TUNER');
  assert.equal(tn.bw20Hz, 0);

  const hi = summarizeBandSweep(band20, makeBandSweepWithMinVswr(band20, 5.5));
  assert.equal(hi.status, 'HIGH');

  console.log('✓ summarizeBandSweep() EXCELLENT / GOOD / TUNER / HIGH tiers & BW 1.5/2.0');
}

/* ==================== 4. summarizeBandSweep() with demo_sim.js 'multiband' EFHW ==================== */
{
  const bands = getMultiBandList(2);
  assert.ok(MULTIBAND_GROUP_PRESETS.efhw.length === 4);

  const expectedDips = {
    '40m': 7.12e6,
    '20m': 14.20e6,
    '15m': 21.25e6,
    '10m': 28.45e6,
  };

  for (const [name, fExpected] of Object.entries(expectedDips)) {
    const band = bands.find((b) => b.name === name);
    assert.ok(band);
    const sim = simulateSweep(band.startHz, band.stopHz, 101, 'multiband', { noiseLevel: 0 });
    const summary = summarizeBandSweep(band, sim.samples);
    assert.ok(summary);
    assert.ok(
      summary.status === 'EXCELLENT' || summary.status === 'GOOD',
      `EFHW ${name} expected EXCELLENT/GOOD, got ${summary.status} (VSWR ${summary.minVswr})`
    );
    assert.ok(
      Math.abs(summary.resFreqHz - fExpected) < 60e3,
      `EFHW ${name} dip expected ~${fExpected / 1e6} MHz, got ${summary.resFreqHz / 1e6} MHz`
    );
  }

  // Non-harmonic band (17m) must show HIGH VSWR
  const band17 = bands.find((b) => b.name === '17m');
  const sim17 = simulateSweep(band17.startHz, band17.stopHz, 51, 'multiband', { noiseLevel: 0 });
  const sum17 = summarizeBandSweep(band17, sim17.samples);
  assert.equal(sum17.status, 'HIGH');

  console.log('✓ summarizeBandSweep() direct compatibility with demo_sim.js EFHW multiband profile');
}

/* ==================== 5. capture.js layout resolution for 'choke' & 'multiband' ==================== */
{
  const fakeChoke = { id: 'choke' };
  const chokeLayout = resolveCaptureLayout({ tab: 'choke', primaryCanvas: fakeChoke });
  assert.equal(chokeLayout.tab, 'choke');
  assert.equal(chokeLayout.layout, 'single');
  assert.deepEqual(chokeLayout.canvases, [fakeChoke]);
  assert.equal(chokeLayout.filenamePrefix, 'SAA2_choke');
  assert.equal(chokeLayout.clipPrefix, 'SAA2_choke_clip');

  const fakeMb = { id: 'mb' };
  const mbLayout = resolveCaptureLayout({ tab: 'multiband', primaryCanvas: fakeMb });
  assert.equal(mbLayout.tab, 'multiband');
  assert.equal(mbLayout.layout, 'single');
  assert.deepEqual(mbLayout.canvases, [fakeMb]);
  assert.equal(mbLayout.filenamePrefix, 'SAA2_multiband');
  assert.equal(mbLayout.clipPrefix, 'SAA2_multiband_clip');

  const fname = buildCaptureFilename({
    startHz: 1e6,
    stopHz: 30e6,
    prefix: chokeLayout.filenamePrefix,
    ext: 'png',
    date: new Date(2026, 11, 27, 7, 30, 0),
  });
  assert.equal(fname, 'SAA2_choke_1-30MHz_20261227_073000.png');
  console.log('✓ capture.js resolveCaptureLayout() & filenames for choke and multiband tabs');
}

/* ==================== 6. Multi-Band 0-band, Clear, Preset Toggle & Range Preset Sync ==================== */
{
  // Initial EFHW preset matches only 'efhw'
  let sel = new Set(MULTIBAND_GROUP_PRESETS.efhw);
  let states = resolveMultiBandPresetStates(sel);
  assert.equal(states.efhw, true);
  assert.equal(states.hf_all, false);
  assert.equal(states.hf_6m, false);
  assert.equal(states.vu, false);

  // Clicking an already-active preset toggles it OFF (0 bands selected)
  sel = toggleMultiBandPreset(sel, 'efhw');
  assert.equal(sel.size, 0);
  states = resolveMultiBandPresetStates(sel);
  assert.equal(states.efhw, false);
  assert.equal(states.hf_all, false);
  assert.equal(states.hf_6m, false);
  assert.equal(states.vu, false);

  // Clicking 'vu' selects exactly 6m/2m/70cm
  sel = toggleMultiBandPreset(sel, 'vu');
  assert.deepEqual(Array.from(sel), ['6m', '2m', '70cm']);
  assert.equal(resolveMultiBandPresetStates(sel).vu, true);

  // Unchecking individual bands down to 0 works and clears preset highlight immediately
  sel.delete('70cm');
  assert.equal(resolveMultiBandPresetStates(sel).vu, false);
  sel.delete('2m');
  sel.delete('6m');
  assert.equal(sel.size, 0);

  // Re-adding manually to match 'efhw' restores the highlight automatically
  for (const b of ['40m', '20m', '15m', '10m']) sel.add(b);
  assert.equal(resolveMultiBandPresetStates(sel).efhw, true);

  // Clear sets selection to 0 bands cleanly
  sel = new Set();
  assert.equal(sel.size, 0);
  assert.equal(Object.values(resolveMultiBandPresetStates(sel)).some(Boolean), false);

  // Shared range preset matching across VNA, Filter, Cable, Choke
  assert.equal(matchesFreqPreset(13, 15.4, 13, 15.4), true); // Filter 20m
  assert.equal(matchesFreqPreset(13.1, 15.4, 13, 15.4), false); // Manual edit clears match
  assert.equal(matchesFreqPreset(1, 30, 1, 30), true); // Cable Short / Choke HF
  assert.equal(matchesFreqPreset(NaN, 30, 1, 30), false);

  console.log('✓ Multi-Band 0-band uncheck, Clear, preset toggle & range preset matching');
}

console.log('\nALL PHASE 11 (v1.3 2D) CHOKE & MULTI-BAND TESTS PASSED');
