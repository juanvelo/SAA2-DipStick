import assert from 'node:assert/strict';
import {
  simulateSample,
  simulateSweep,
  ANTENNA_RESONANCES,
  DEMO_PROFILES,
} from '../js/demo_sim.js';
import {
  classifySwr,
  stepFrequencyHz,
  swrToMeterPercent,
  TuneTracker,
  TUNE_HISTORY_MAX,
  TUNE_STEPS_HZ,
} from '../js/mode_tune.js';
import { enrichSample } from '../js/rf_math.js';

/* ==================== 1. demo_sim.js ==================== */

// 1a. Antenna profile: multiband resonances at 7.10, 14.20, 146.0, 435.0 MHz
{
  assert.deepEqual(DEMO_PROFILES, ['antenna', 'filter', 'coax', 'choke', 'multiband']);

  for (const res of ANTENNA_RESONANCES) {
    const raw = simulateSample(res.freqHz, 'antenna', { noiseLevel: 0 });
    const pt = enrichSample(raw);
    assert.ok(
      pt.s11.vswr < 1.25,
      `Expected low VSWR at ${res.name} (${res.freqHz / 1e6} MHz), got ${pt.s11.vswr}`
    );
  }

  // Off-band (e.g. 90 MHz) should have high VSWR
  const offBand = enrichSample(simulateSample(90e6, 'antenna', { noiseLevel: 0 }));
  assert.ok(offBand.s11.vswr > 3.0, `Expected off-band VSWR > 3, got ${offBand.s11.vswr}`);

  // Sweep around 2m (140-150 MHz) must find dip near 146.0 MHz
  const sw2m = simulateSweep(140e6, 150e6, 101, 'antenna', { noiseLevel: 0 });
  assert.equal(sw2m.samples.length, 101);
  assert.equal(sw2m.aborted, false);
  const enriched = sw2m.samples.map((s) => enrichSample(s));
  let minPt = enriched[0];
  for (const p of enriched) {
    if (p.s11.vswr < minPt.s11.vswr) minPt = p;
  }
  assert.ok(
    Math.abs(minPt.freqHz - 146.0e6) <= 150e3,
    `Expected 2m dip near 146.0 MHz, got ${minPt.freqHz / 1e6} MHz`
  );
  console.log('✓ demo_sim antenna: resonances at 7.10 / 14.20 / 146.0 / 435.0 MHz');
}

// 1b. Filter profile: 14.20 MHz bandpass, BW ~400 kHz, IL ~1.2 dB, stopband >50 dB
{
  const center = enrichSample(simulateSample(14.20e6, 'filter', { noiseLevel: 0 }));
  assert.ok(
    center.s21.db > -1.5 && center.s21.db < -0.9,
    `Expected ~ -1.2 dB passband IL, got ${center.s21.db.toFixed(2)} dB`
  );

  // -3 dB edges at 14.00 and 14.40 MHz (~ -4.2 dB absolute)
  const edgeLow = enrichSample(simulateSample(14.00e6, 'filter', { noiseLevel: 0 }));
  const edgeHigh = enrichSample(simulateSample(14.40e6, 'filter', { noiseLevel: 0 }));
  assert.ok(
    Math.abs(center.s21.db - edgeLow.s21.db - 3.0) < 0.3,
    `Expected ~3 dB drop at 14.00 MHz, got ${(center.s21.db - edgeLow.s21.db).toFixed(2)} dB`
  );
  assert.ok(
    Math.abs(center.s21.db - edgeHigh.s21.db - 3.0) < 0.3,
    `Expected ~3 dB drop at 14.40 MHz, got ${(center.s21.db - edgeHigh.s21.db).toFixed(2)} dB`
  );

  // Out-of-band rejection > 50 dB
  const stopLow = enrichSample(simulateSample(12.50e6, 'filter', { noiseLevel: 0 }));
  const stopHigh = enrichSample(simulateSample(16.00e6, 'filter', { noiseLevel: 0 }));
  assert.ok(stopLow.s21.db < -50, `Expected stopband < -50 dB at 12.5 MHz, got ${stopLow.s21.db}`);
  assert.ok(stopHigh.s21.db < -50, `Expected stopband < -50 dB at 16.0 MHz, got ${stopHigh.s21.db}`);

  console.log('✓ demo_sim filter: 14.20 MHz passband (-1.2 dB, BW 400 kHz, >50 dB rejection)');
}

// 1c. Coax profile: 12m open cable (VF 0.66) phase rotation + frequency-dependent loss
{
  const p1 = enrichSample(simulateSample(2e6, 'coax', { noiseLevel: 0 }));
  const p2 = enrichSample(simulateSample(4e6, 'coax', { noiseLevel: 0 }));
  const p3 = enrichSample(simulateSample(100e6, 'coax', { noiseLevel: 0 }));

  // Phase must rotate negatively (clockwise on Smith Chart) with increasing frequency
  let dPhase = p2.s11.phaseDeg - p1.s11.phaseDeg;
  if (dPhase > 180) dPhase -= 360;
  if (dPhase < -180) dPhase += 360;
  // Round-trip tau = 2*12 / (299792458*0.66) = 121.296 ns -> dPhi for 2 MHz = -87.33 deg
  assert.ok(
    Math.abs(dPhase - -87.33) < 1.5,
    `Expected ~ -87.3° phase shift over 2 MHz, got ${dPhase.toFixed(2)}°`
  );

  // Attenuation increases with frequency -> |Gamma| strictly decreases
  assert.ok(
    p3.s11.mag < p2.s11.mag && p2.s11.mag < p1.s11.mag,
    `Expected |Gamma| to decrease with frequency: ${p1.s11.mag} > ${p2.s11.mag} > ${p3.s11.mag}`
  );

  console.log('✓ demo_sim coax: 12m VF=0.66 phase rotation and frequency-dependent loss');
}

// 1d. Choke profile: HF common-mode attenuation ~32-38 dB (40m-10m), lower at 2m
{
  const hf40 = enrichSample(simulateSample(7.1e6, 'choke', { noiseLevel: 0 }));
  const hf20 = enrichSample(simulateSample(14.2e6, 'choke', { noiseLevel: 0 }));
  const hf10 = enrichSample(simulateSample(28.5e6, 'choke', { noiseLevel: 0 }));
  const vhf2 = enrichSample(simulateSample(146.0e6, 'choke', { noiseLevel: 0 }));

  for (const [label, pt] of [
    ['40m', hf40],
    ['20m', hf20],
    ['10m', hf10],
  ]) {
    assert.ok(
      pt.s21.db <= -32 && pt.s21.db >= -39,
      `Expected choke ${label} S21 in [-39, -32] dB, got ${pt.s21.db.toFixed(2)} dB`
    );
  }
  assert.ok(
    vhf2.s21.db > hf20.s21.db + 10,
    `Expected lower choke attenuation at 2m (${vhf2.s21.db.toFixed(1)} dB) than 20m (${hf20.s21.db.toFixed(1)} dB)`
  );

  console.log('✓ demo_sim choke: HF S21 attenuation (~33–37 dB) & VHF roll-off');
}

/* ==================== 2. mode_tune.js ==================== */

// 2a. classifySwr & swrToMeterPercent
{
  assert.equal(classifySwr(1.0), 'good');
  assert.equal(classifySwr(1.5), 'good');
  assert.equal(classifySwr(1.51), 'ok');
  assert.equal(classifySwr(2.0), 'ok');
  assert.equal(classifySwr(2.01), 'high');
  assert.equal(classifySwr(12.5), 'high');
  assert.equal(classifySwr(NaN), 'high');

  assert.equal(swrToMeterPercent(1.0), 0);
  assert.equal(swrToMeterPercent(1.5), 12.5);
  assert.equal(swrToMeterPercent(2.0), 25);
  assert.equal(swrToMeterPercent(3.0), 50);
  assert.equal(swrToMeterPercent(5.0), 100);
  assert.equal(swrToMeterPercent(25.0), 100);
  assert.equal(swrToMeterPercent(0.8), 0);

  console.log('✓ classifySwr() & swrToMeterPercent() thresholds');
}

// 2b. stepFrequencyHz() & TUNE_STEPS_HZ
{
  assert.deepEqual(TUNE_STEPS_HZ, [10e3, 50e3, 100e3, 500e3, 1e6]);
  assert.equal(stepFrequencyHz(146e6, 100e3, 1), 146.1e6);
  assert.equal(stepFrequencyHz(146e6, 100e3, -1), 145.9e6);
  assert.equal(stepFrequencyHz(50e3, 100e3, -1), 50e3); // Clamped to lower bound
  assert.equal(stepFrequencyHz(3000e6, 1e6, 1), 3000e6); // Clamped to upper bound

  console.log('✓ stepFrequencyHz() +/- steps and SAA-2 frequency bounds');
}

// 2c. TuneTracker: bestSwr tracking, resetBest, frequency change reset & circular history buffer
{
  const makePt = (vswr, freqHz = 146e6) => {
    const gamma = (vswr - 1) / (vswr + 1);
    return enrichSample({
      freqHz,
      freqIndex: 0,
      s11Re: gamma,
      s11Im: 0,
      s21Re: 0,
      s21Im: 0,
      flags: 0x01,
    });
  };

  const tr = new TuneTracker({ freqHz: 146e6, stepHz: 50e3, maxHistory: 12 });
  assert.equal(tr.bestSwr, Infinity);
  assert.equal(TUNE_HISTORY_MAX, 120);

  const r1 = tr.recordSample(makePt(2.4));
  assert.equal(r1.status, 'high');
  assert.ok(Math.abs(tr.bestSwr - 2.4) < 1e-4);

  const r2 = tr.recordSample(makePt(1.3));
  assert.equal(r2.status, 'good');
  assert.ok(Math.abs(tr.bestSwr - 1.3) < 1e-4);

  // Worse reading does not overwrite bestSwr
  const r3 = tr.recordSample(makePt(1.8));
  assert.equal(r3.status, 'ok');
  assert.ok(Math.abs(tr.bestSwr - 1.3) < 1e-4);

  // resetBest() resets bestSwr to current sample (1.8)
  tr.resetBest();
  assert.ok(Math.abs(tr.bestSwr - 1.8) < 1e-4);

  // Circular buffer never exceeds maxHistory
  for (let i = 0; i < 25; i++) {
    tr.recordSample(makePt(1.2 + (i % 5) * 0.2));
  }
  assert.equal(tr.history.length, 12);

  // Stepping frequency resets bestSwr and clears history
  const nextHz = tr.step(1);
  assert.equal(nextHz, 146.05e6);
  assert.equal(tr.bestSwr, Infinity);
  assert.equal(tr.history.length, 0);
  assert.equal(tr.lastSample, null);

  console.log('✓ TuneTracker bestSwr tracking, resetBest, step reset & circular buffer');
}

console.log('\nALL PHASE 8 (v1.3 2A) DEMO & TUNE TESTS PASSED');
