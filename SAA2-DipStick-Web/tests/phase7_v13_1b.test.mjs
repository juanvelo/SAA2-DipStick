import assert from 'node:assert/strict';
import { averageSweeps, computeTrimHint, enrichSample } from '../js/rf_math.js';
import { validateSoltStandard } from '../js/cal_solt.js';

function makeRawSweep(freqsHz, fn) {
  return freqsHz.map((freqHz, i) => {
    const vals = fn(freqHz, i);
    return {
      freqHz,
      freqIndex: i,
      s11Re: vals.s11Re ?? 0,
      s11Im: vals.s11Im ?? 0,
      s21Re: vals.s21Re ?? 0,
      s21Im: vals.s21Im ?? 0,
      flags: vals.flags ?? 0x01,
    };
  });
}

function makeDipSweep(freqsHz, fDipHz, minVswr = 1.2, spanVswr = 4.0) {
  return freqsHz.map((freqHz, i) => {
    const dfMHz = (freqHz - fDipHz) / 1e6;
    const vswr = minVswr + Math.min(spanVswr, dfMHz * dfMHz * 0.45);
    const gamma = Math.max(0, Math.min(0.99, (vswr - 1) / (vswr + 1)));
    return enrichSample({
      freqHz,
      freqIndex: i,
      s11Re: gamma,
      s11Im: 0,
      s21Re: 0.001,
      s21Im: 0,
      flags: 0x01,
    });
  });
}

/* ==================== 1. averageSweeps() ==================== */
{
  const freqs = [140e6, 145e6, 150e6];

  // Opposite-phase imaginary noise must cancel vectorially (+j0.2 and -j0.2 -> 0)
  const sw1 = makeRawSweep(freqs, () => ({ s11Re: 0.1, s11Im: 0.2, s21Re: 0.5, s21Im: 0.1 }));
  const sw2 = makeRawSweep(freqs, () => ({ s11Re: 0.1, s11Im: -0.2, s21Re: 0.5, s21Im: -0.1 }));

  const avgRaw = averageSweeps([sw1, sw2]);
  assert.equal(avgRaw.length, 3);
  for (let i = 0; i < 3; i++) {
    assert.ok(Math.abs(avgRaw[i].s11Re - 0.1) < 1e-12, 's11Re average');
    assert.ok(Math.abs(avgRaw[i].s11Im - 0.0) < 1e-12, 's11Im opposite noise cancels');
    assert.ok(Math.abs(avgRaw[i].s21Re - 0.5) < 1e-12, 's21Re average');
    assert.ok(Math.abs(avgRaw[i].s21Im - 0.0) < 1e-12, 's21Im opposite noise cancels');
    assert.equal(avgRaw[i].s11, undefined, 'raw sweeps remain raw');
  }

  // Enriched sweeps: must re-enrich metrics from averaged phasors (not scalar VSWR average!)
  const e1 = sw1.map(enrichSample);
  const e2 = sw2.map(enrichSample);
  const avgEnriched = averageSweeps([e1, e2]);
  assert.equal(avgEnriched.length, 3);
  // |Gamma| of each individual point is hypot(0.1, 0.2) = 0.2236 (VSWR = 1.576)
  // Vector average is 0.1 + j0 -> |Gamma| = 0.1 (VSWR = (1+0.1)/(1-0.1) = 1.2222)
  const expectedVswr = (1 + 0.1) / (1 - 0.1);
  assert.ok(
    Math.abs(avgEnriched[1].s11.vswr - expectedVswr) < 1e-6,
    `expected vectorial VSWR ${expectedVswr}, got ${avgEnriched[1].s11.vswr}`
  );
  assert.ok(
    Math.abs(avgEnriched[1].s21.db - 20 * Math.log10(0.5)) < 1e-6,
    'recomputed S21 dB matches averaged phasor'
  );

  // Edge cases: empty / single sweep / mismatched length ignored
  assert.deepEqual(averageSweeps([]), []);
  assert.deepEqual(averageSweeps(null), []);
  const single = averageSweeps([e1]);
  assert.equal(single.length, 3);
  assert.ok(Math.abs(single[0].s11Im - 0.2) < 1e-12);

  const mismatched = averageSweeps([sw1.slice(0, 2), sw2]);
  assert.equal(mismatched.length, 3);
  assert.ok(Math.abs(mismatched[0].s11Im - -0.2) < 1e-12, 'only matching length sweeps averaged');

  console.log('✓ averageSweeps() vectorial complex averaging (raw, enriched, edge cases)');
}

/* ==================== 2. computeTrimHint() ==================== */
{
  const freqs = Array.from({ length: 101 }, (_, i) => 140e6 + i * 100e3); // 140..150 MHz

  // 2a. SHORTEN: dip at 142.0 MHz, target 146.0 MHz -> antenna too long, shorten ~2.74%
  const dipLow = makeDipSweep(freqs, 142.0e6, 1.15);
  const resShorten = computeTrimHint(142.0e6, 146.0e6, dipLow);
  assert.equal(resShorten.status, 'shorten');
  assert.ok(Math.abs(resShorten.percent - ((146 - 142) / 146) * 100) < 1e-6);
  assert.ok(Math.abs(resShorten.diffKHz - 4000) < 1e-6);

  // 2b. LENGTHEN: dip at 148.5 MHz, target 145.0 MHz -> antenna too short, lengthen ~2.41%
  const dipHigh = makeDipSweep(freqs, 148.5e6, 1.25);
  const resLengthen = computeTrimHint(148.5e6, 145.0e6, dipHigh);
  assert.equal(resLengthen.status, 'lengthen');
  assert.ok(resLengthen.percent < 0);
  assert.ok(Math.abs(resLengthen.absPercent - ((148.5 - 145) / 145) * 100) < 1e-6);
  assert.ok(Math.abs(resLengthen.diffKHz - -3500) < 1e-6);

  // 2c. ON TARGET: |diff%| < 0.25% (e.g. 146.0 vs 146.2 MHz -> 0.137%)
  const dipTarget = makeDipSweep(freqs, 146.0e6, 1.12);
  const resOnTarget = computeTrimHint(146.0e6, 146.2e6, dipTarget);
  assert.equal(resOnTarget.status, 'on_target');
  assert.ok(resOnTarget.absPercent < 0.25);

  // 2d. FLAT: 50 Ohm dummy load (VSWR ~ 1.05 +/- 0.005 -> span < 0.05)
  const flatSweep = freqs.map((freqHz, i) =>
    enrichSample({
      freqHz,
      freqIndex: i,
      s11Re: 0.025 + (i % 2) * 0.001,
      s11Im: 0,
      s21Re: 0,
      s21Im: 0,
      flags: 0x01,
    })
  );
  const resFlat = computeTrimHint(145e6, 146e6, flatSweep);
  assert.equal(resFlat.status, 'flat');

  // 2e. NO LOAD: open/short (VSWR >= 10 everywhere)
  const openSweep = freqs.map((freqHz, i) =>
    enrichSample({
      freqHz,
      freqIndex: i,
      s11Re: 0.98,
      s11Im: 0.02,
      s21Re: 0,
      s21Im: 0,
      flags: 0x01,
    })
  );
  const resNoLoad = computeTrimHint(145e6, 146e6, openSweep);
  assert.equal(resNoLoad.status, 'no_load');

  // 2f. NO TARGET: missing/invalid target frequency
  const resNoTarget = computeTrimHint(145e6, NaN, dipLow);
  assert.equal(resNoTarget.status, 'no_target');

  console.log('✓ computeTrimHint() shorten / lengthen / on_target / flat / no_load / no_target');
}

/* ==================== 3. validateSoltStandard() ==================== */
{
  const freqs = [140e6, 145e6, 150e6];

  const goodOpen = makeRawSweep(freqs, () => ({ s11Re: 0.85, s11Im: 0.1, s21Re: 1e-4, s21Im: 0 }));
  const goodShort = makeRawSweep(freqs, () => ({ s11Re: -0.85, s11Im: -0.1, s21Re: 1e-4, s21Im: 0 }));
  const goodLoad = makeRawSweep(freqs, () => ({ s11Re: 0.03, s11Im: -0.02, s21Re: 1e-4, s21Im: 0 }));
  const goodThru = makeRawSweep(freqs, () => ({ s11Re: 0.05, s11Im: 0, s21Re: 0.72, s21Im: 0.05 }));
  const goodIsoln = makeRawSweep(freqs, () => ({ s11Re: 0.02, s11Im: 0, s21Re: 1e-4, s21Im: 1e-4 }));

  // All valid standards pass with ok === true and zero warnings
  assert.equal(validateSoltStandard('open', goodOpen, { short: goodShort }).ok, true);
  assert.equal(validateSoltStandard('short', goodShort, { open: goodOpen }).ok, true);
  assert.equal(validateSoltStandard('load', goodLoad, { open: goodOpen }).ok, true);
  assert.equal(validateSoltStandard('thru', goodThru).ok, true);
  assert.equal(validateSoltStandard('isoln', goodIsoln).ok, true);

  // Bad LOAD (looks like open/short, standalone and relative to open)
  const badLoad = makeRawSweep(freqs, () => ({ s11Re: 0.82, s11Im: 0.05 }));
  const loadWarnRel = validateSoltStandard('load', badLoad, { open: goodOpen });
  assert.equal(loadWarnRel.ok, false);
  assert.ok(loadWarnRel.warnings.some((w) => w.code === 'LOAD_HIGH_REFLECTION'));

  const loadWarnSolo = validateSoltStandard('load', badLoad);
  assert.equal(loadWarnSolo.ok, false);
  assert.ok(loadWarnSolo.warnings.some((w) => w.code === 'LOAD_HIGH_REFLECTION'));

  // OPEN and SHORT nearly in phase (< 35 deg) -> forgot to swap piece
  const dupShort = makeRawSweep(freqs, () => ({ s11Re: 0.84, s11Im: 0.14 }));
  const phaseWarn = validateSoltStandard('short', dupShort, { open: goodOpen });
  assert.equal(phaseWarn.ok, false);
  assert.ok(phaseWarn.warnings.some((w) => w.code === 'OPEN_SHORT_PHASE_TOO_CLOSE'));

  // Weak OPEN signal (e.g. left 50 Ohm load on Port 1)
  const weakOpen = makeRawSweep(freqs, () => ({ s11Re: 0.005, s11Im: 0.005 }));
  const weakWarn = validateSoltStandard('open', weakOpen);
  assert.equal(weakWarn.ok, false);
  assert.ok(weakWarn.warnings.some((w) => w.code === 'LOW_REFLECTION_SIGNAL'));

  // Disconnected THRU cable (< -35 dB)
  const badThru = makeRawSweep(freqs, () => ({ s21Re: 0.001, s21Im: 0 })); // -60 dB
  const thruWarn = validateSoltStandard('thru', badThru);
  assert.equal(thruWarn.ok, false);
  assert.ok(thruWarn.warnings.some((w) => w.code === 'THRU_SEVERE_ATTENUATION'));

  // Connected jumper during ISOLN (> -25 dB)
  const badIsoln = makeRawSweep(freqs, () => ({ s21Re: 0.5, s21Im: 0 })); // -6 dB
  const isolnWarn = validateSoltStandard('isoln', badIsoln);
  assert.equal(isolnWarn.ok, false);
  assert.ok(isolnWarn.warnings.some((w) => w.code === 'ISOLN_HIGH_LEAKAGE'));

  // Empty samples
  const emptyWarn = validateSoltStandard('load', []);
  assert.equal(emptyWarn.ok, false);
  assert.ok(emptyWarn.warnings.some((w) => w.code === 'EMPTY_SAMPLES'));

  console.log('✓ validateSoltStandard() valid & warning heuristics (LOAD, OPEN/SHORT, THRU, ISOLN)');
}

console.log('\nAll Phase 7 (v1.3 1B) tests passed!');
