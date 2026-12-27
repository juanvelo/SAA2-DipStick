/**
 * phase3.test.mjs — Pruebas unitarias en Node para Fase 3 de SAA2-DipStick Web:
 *   1) Motor SOLT Float64 (cal_solt.js): recuperación exacta de Open (+1), Short (-1),
 *      Load (0), Isoln (0), Thru (1) y DUT arbitrario; frontera de hardware de 140 MHz;
 *      serialización JSON y perfiles.
 *   2) Exportador Touchstone v1.1 (export_touchstone.js): .s1p, .s2p y nombres de archivo.
 *   3) Lector crudo FIFO 0x30 (protocol_v2.js): 32 B LE, checksum rodante 0x46,
 *      división Float64 protegida y cancelación segura entre bloques.
 *
 * Ejecución: node SAA2-DipStick-Web/tests/phase3.test.mjs
 */

import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const jsDir = path.resolve(__dirname, '../js');

const {
  SOLTCalibration,
  HW_BAND_SPLIT_HZ,
  saveSoltProfile,
  listSoltProfiles,
  loadSoltProfile,
  deleteSoltProfile,
} = await import(pathToFileURL(path.join(jsDir, 'cal_solt.js')).href);

const {
  buildTouchstoneS1P,
  buildTouchstoneS2P,
  buildTouchstoneFilename,
} = await import(pathToFileURL(path.join(jsDir, 'export_touchstone.js')).href);

const {
  SAA2Protocol,
  computeV2FifoChecksum,
  RAW_SAMPLE_BYTES,
} = await import(pathToFileURL(path.join(jsDir, 'protocol_v2.js')).href);

/* ==================== Helpers Complejos ==================== */

function cAdd(a, b) { return [a[0] + b[0], a[1] + b[1]]; }
function cSub(a, b) { return [a[0] - b[0], a[1] - b[1]]; }
function cMul(a, b) { return [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]]; }
function cDiv(a, b) {
  const d = b[0] * b[0] + b[1] * b[1];
  return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
}

// Modelo directo 1-puerto: m(Γ) = e00 + (e10e01 * Γ) / (1 - e11 * Γ)
function forwardS11(gamma, e00, e11, e10e01) {
  const num = cMul(e10e01, gamma);
  const den = cSub([1, 0], cMul(e11, gamma));
  return cAdd(e00, cDiv(num, den));
}

// Modelo directo 2-puertos: m21(S21) = e30 + e10e32 * S21
function forwardS21(s21, e30, e10e32) {
  return cAdd(e30, cMul(e10e32, s21));
}

function assertComplexClose(actualRe, actualIm, expRe, expIm, tol = 1e-12, label = '') {
  assert.ok(
    Math.abs(actualRe - expRe) < tol && Math.abs(actualIm - expIm) < tol,
    `${label}: esperado (${expRe}, ${expIm}), obtenido (${actualRe}, ${actualIm})`
  );
}

/* ==================== 1. Pruebas cal_solt.js ==================== */

{
  // Red de errores sintéticos conocidos dependientes de la frecuencia
  const freqs = [140e6, 142.5e6, 145e6, 147.5e6, 150e6];
  const makeErrors = (f) => {
    const k = (f - 140e6) / 10e6;
    return {
      e00: [0.04 + 0.01 * k, -0.03 + 0.005 * k],
      e11: [-0.08 + 0.02 * k, 0.06 - 0.01 * k],
      e10e01: [0.85 - 0.05 * k, 0.22 + 0.04 * k],
      e30: [0.002 + 0.0005 * k, -0.0015],
      e10e32: [0.72 * Math.cos(0.4 + k), 0.72 * Math.sin(0.4 + k)],
    };
  };

  const open = [];
  const short = [];
  const load = [];
  const isoln = [];
  const thru = [];
  const dut = [];

  const dutS11 = [0.25, -0.35];
  const dutS21 = [-0.15, 0.4];

  for (let i = 0; i < freqs.length; i++) {
    const f = freqs[i];
    const e = makeErrors(f);
    const mO = forwardS11([1, 0], e.e00, e.e11, e.e10e01);
    const mS = forwardS11([-1, 0], e.e00, e.e11, e.e10e01);
    const mL = forwardS11([0, 0], e.e00, e.e11, e.e10e01);
    const mI = forwardS21([0, 0], e.e30, e.e10e32);
    const mT = forwardS21([1, 0], e.e30, e.e10e32);
    const mD11 = forwardS11(dutS11, e.e00, e.e11, e.e10e01);
    const mD21 = forwardS21(dutS21, e.e30, e.e10e32);

    open.push({ freqHz: f, s11Re: mO[0], s11Im: mO[1], s21Re: 0, s21Im: 0 });
    short.push({ freqHz: f, s11Re: mS[0], s11Im: mS[1], s21Re: 0, s21Im: 0 });
    load.push({ freqHz: f, s11Re: mL[0], s11Im: mL[1], s21Re: 0, s21Im: 0 });
    isoln.push({ freqHz: f, s11Re: 0, s11Im: 0, s21Re: mI[0], s21Im: mI[1] });
    thru.push({ freqHz: f, s11Re: 0, s11Im: 0, s21Re: mT[0], s21Im: mT[1] });
    dut.push({ freqHz: f, s11Re: mD11[0], s11Im: mD11[1], s21Re: mD21[0], s21Im: mD21[1] });
  }

  const cal = new SOLTCalibration();
  cal.computeFromStandards({ open, short, load, isoln, thru, name: 'Test 2m' });

  // Verificar almacenamiento en Float64Array
  assert.ok(cal.freqs instanceof Float64Array);
  assert.ok(cal.e00Re instanceof Float64Array);
  assert.ok(cal.e11Re instanceof Float64Array);
  assert.ok(cal.e10e01Re instanceof Float64Array);
  assert.ok(cal.e30Re instanceof Float64Array);
  assert.ok(cal.e10e32Re instanceof Float64Array);

  // Recuperación exacta: Open -> +1, Short -> -1, Load -> 0, Isoln -> 0, Thru -> 1, DUT -> exacto
  const resOpen = cal.applySweep(open);
  const resShort = cal.applySweep(short);
  const resLoad = cal.applySweep(load);
  const resIsoln = cal.applySweep(isoln);
  const resThru = cal.applySweep(thru);
  const resDut = cal.applySweep(dut);

  assert.equal(resOpen.status, 'EXACT');
  assert.equal(resDut.status, 'EXACT');
  assert.equal(resDut.flagsUnion, 0x07); // OSL + S21 + ISOLN

  for (let i = 0; i < freqs.length; i++) {
    assertComplexClose(resOpen.samples[i].s11Re, resOpen.samples[i].s11Im, 1, 0, 1e-12, `Open[${i}]`);
    assertComplexClose(resShort.samples[i].s11Re, resShort.samples[i].s11Im, -1, 0, 1e-12, `Short[${i}]`);
    assertComplexClose(resLoad.samples[i].s11Re, resLoad.samples[i].s11Im, 0, 0, 1e-12, `Load[${i}]`);
    assertComplexClose(resIsoln.samples[i].s21Re, resIsoln.samples[i].s21Im, 0, 0, 1e-12, `Isoln[${i}]`);
    assertComplexClose(resThru.samples[i].s21Re, resThru.samples[i].s21Im, 1, 0, 1e-12, `Thru[${i}]`);
    assertComplexClose(resDut.samples[i].s11Re, resDut.samples[i].s11Im, dutS11[0], dutS11[1], 1e-12, `DUT S11[${i}]`);
    assertComplexClose(resDut.samples[i].s21Re, resDut.samples[i].s21Im, dutS21[0], dutS21[1], 1e-12, `DUT S21[${i}]`);
  }

  // Serialización JSON y perfiles en storage simulado
  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
  };
  saveSoltProfile(cal, 'SMA Directo 140-150', mockStorage);
  assert.equal(listSoltProfiles(mockStorage).length, 1);
  const loaded = loadSoltProfile('SMA Directo 140-150', mockStorage);
  assert.ok(loaded.e10e01Re instanceof Float64Array);
  const resLoaded = loaded.applySweep(dut);
  assertComplexClose(resLoaded.samples[2].s11Re, resLoaded.samples[2].s11Im, dutS11[0], dutS11[1], 1e-12, 'Loaded profile DUT');
  deleteSoltProfile('SMA Directo 140-150', mockStorage);
  assert.equal(listSoltProfiles(mockStorage).length, 0);
}

/* ==================== 2. Frontera de Hardware 140 MHz ==================== */

{
  // Calibrar en ambas bandas con términos completamente distintos (discontinuidad en 140 MHz)
  const freqs = [120e6, 139e6, 140e6, 160e6];
  const lowErr = { e00: [0.1, 0], e11: [0, 0], e10e01: [0.5, 0] };
  const highErr = { e00: [-0.4, 0.2], e11: [0, 0], e10e01: [0.9, 0.1] };

  const mk = (gamma) =>
    freqs.map((f) => {
      const e = f < HW_BAND_SPLIT_HZ ? lowErr : highErr;
      const m = forwardS11(gamma, e.e00, e.e11, e.e10e01);
      return { freqHz: f, s11Re: m[0], s11Im: m[1], s21Re: 0, s21Im: 0 };
    });

  const cal = new SOLTCalibration();
  cal.computeFromStandards({ open: mk([1, 0]), short: mk([-1, 0]), load: mk([0, 0]) });

  // 139.5 MHz (< 140 MHz) NO debe interpolarse con 140 MHz (>= 140 MHz): debe usar banda baja
  const tLow = cal.getTermsAtFreq(139.5e6);
  assert.equal(tLow.valid, true);
  assert.equal(tLow.exact, false);
  assertComplexClose(tLow.terms.e00Re, tLow.terms.e00Im, 0.1, 0, 1e-12, 'Banda <140 MHz sin mezcla');

  // 150 MHz (>= 140 MHz) debe interpolar dentro de banda alta -> INTERP
  const mMid = forwardS11([0.3, 0.1], highErr.e00, highErr.e11, highErr.e10e01);
  const interpSweep = cal.applySweep([{ freqHz: 150e6, s11Re: mMid[0], s11Im: mMid[1], s21Re: 0, s21Im: 0 }]);
  assert.equal(interpSweep.status, 'INTERP');
  assertComplexClose(interpSweep.samples[0].s11Re, interpSweep.samples[0].s11Im, 0.3, 0.1, 1e-12, 'Interp banda >=140 MHz');

  // Calibración solo en banda alta (>=140 MHz) NO debe aplicarse a <140 MHz
  const highOnlyFreqs = [140e6, 150e6];
  const mkH = (g) =>
    highOnlyFreqs.map((f) => {
      const m = forwardS11(g, highErr.e00, highErr.e11, highErr.e10e01);
      return { freqHz: f, s11Re: m[0], s11Im: m[1], s21Re: 0, s21Im: 0 };
    });
  const calHigh = new SOLTCalibration();
  calHigh.computeFromStandards({ open: mkH([1, 0]), short: mkH([-1, 0]), load: mkH([0, 0]) });
  assert.equal(calHigh.getTermsAtFreq(135e6).valid, false);
  const rawFallback = calHigh.applySweep([{ freqHz: 135e6, s11Re: 0.2, s11Im: -0.1, s21Re: 0, s21Im: 0 }]);
  assert.equal(rawFallback.status, 'RAW');
}

/* ==================== 3. Pruebas export_touchstone.js ==================== */

{
  const pts = [
    { freqHz: 140_000_000, s11Re: 0.1234567, s11Im: -0.00000000001, s21Re: 0.9981234, s21Im: -0.0123456 },
    { freqHz: 145_000_000, s11Re: -0.05, s11Im: 0.02, s21Re: 0.999, s21Im: 0.001 },
    { freqHz: 150_000_000, s11Re: 0.2, s11Im: -0.1, s21Re: 0.995, s21Im: -0.02 },
  ];
  const fixedDate = new Date(2026, 11, 20, 19, 30, 5); // 2026-12-20 19:30:05 local

  const fname1 = buildTouchstoneFilename(pts, 's1p', fixedDate);
  const fname2 = buildTouchstoneFilename(pts, 's2p', fixedDate);
  assert.equal(fname1, 'saa2_140-150MHz_3pts_20261220_193005.s1p');
  assert.equal(fname2, 'saa2_140-150MHz_3pts_20261220_193005.s2p');

  const s1p = buildTouchstoneS1P(pts, { mode: 'Flash 0x88', device: 'SAA-2 2.8" v1.2', date: fixedDate });
  const s1pLines = s1p.trim().split('\n');
  assert.equal(s1pLines[0], '! SAA2-DipStick Web');
  assert.ok(s1pLines.includes('# HZ S RI R 50'));
  const dataS1P = s1pLines.filter((l) => !l.startsWith('!') && !l.startsWith('#'));
  assert.equal(dataS1P.length, 3);
  assert.equal(dataS1P[0], '140000000 0.123457 0.000000'); // Sin "-0.000000"

  const s2p = buildTouchstoneS2P(pts, { mode: 'PC SOLT', calStatus: 'CAL: EXACT', date: fixedDate });
  const s2pLines = s2p.trim().split('\n');
  assert.ok(s2pLines.includes('# HZ S RI R 50'));
  const dataS2P = s2pLines.filter((l) => !l.startsWith('!') && !l.startsWith('#'));
  assert.equal(dataS2P.length, 3);
  assert.equal(
    dataS2P[0],
    '140000000 0.123457 0.000000 0.998123 -0.012346 0.000000 0.000000 0.000000 0.000000'
  );
}

/* ==================== 4. Pruebas protocol_v2.js (FIFO 0x30 crudo) ==================== */

{
  const rxQueue = [];
  let rxResolve = null;
  let closed = false;
  const txLog = [];
  let corruptChecksumNext = false;

  function pushBytes(bytes) {
    // Fragmentar en chunks pequeños para estresar readExact()
    for (let i = 0; i < bytes.length; i += 5) {
      rxQueue.push(bytes.slice(i, Math.min(bytes.length, i + 5)));
    }
    if (rxResolve && rxQueue.length > 0) {
      const fn = rxResolve;
      rxResolve = null;
      fn({ value: rxQueue.shift(), done: false });
    }
  }

  let pstate = 0, cmdOp = 0, cmdAddr = 0, cmdExpect = 0, cmdBuf = [];
  let sweepPoints = 101;
  let freqIdx = 0;
  const regs = { 0xf0: 0x02, 0xf1: 0x01, 0xf2: 0x02, 0xf3: 0x01, 0xf4: 0x02 };

  function handleTx(chunk) {
    txLog.push(Array.from(chunk));
    for (const b of chunk) {
      if (pstate === 0) {
        if (b === 0x00) continue;
        if (b === 0x0d) { pushBytes(new Uint8Array([0x32])); continue; }
        cmdOp = b;
        if (b === 0x20) cmdExpect = 1;
        else if (b === 0x21) cmdExpect = 2;
        else if (b === 0x22) cmdExpect = 4;
        else if (b === 0x23) cmdExpect = 8;
        pstate = 1;
      } else if (pstate === 1) {
        cmdAddr = b;
        if (cmdOp === 0x10) {
          pushBytes(new Uint8Array([regs[cmdAddr] ?? 0]));
          pstate = 0;
        } else if (cmdOp === 0x12) {
          const buf = new Uint8Array(4);
          const dv = new DataView(buf.buffer);
          if (cmdAddr === 0x80) dv.setUint32(0, 0x53504944, true);
          else if (cmdAddr === 0x8c) dv.setUint32(0, 0x3b, true);
          pushBytes(buf);
          pstate = 0;
        } else if (cmdOp === 0x18) {
          pstate = 2;
        } else {
          cmdBuf = [];
          pstate = 3;
        }
      } else if (pstate === 2) {
        assert.equal(cmdAddr, 0x30);
        const count = b === 0 ? sweepPoints : b;
        const out = new Uint8Array(count * RAW_SAMPLE_BYTES);
        const dv = new DataView(out.buffer);
        for (let k = 0; k < count; k++) {
          const off = k * RAW_SAMPLE_BYTES;
          // Punto 0 prueba protección fwd0 == 0; resto prueba rev0/fwd0 = 0.5 - j0.25 y rev1/fwd0 = 0.25 + j0.5
          if (freqIdx === 0) {
            dv.setInt32(off + 0, 0, true);
            dv.setInt32(off + 4, 0, true);
            dv.setInt32(off + 8, 1000, true);
            dv.setInt32(off + 12, 1000, true);
            dv.setInt32(off + 16, 1000, true);
            dv.setInt32(off + 20, 1000, true);
          } else {
            // fwd0 = 100000 + j0
            dv.setInt32(off + 0, 100000, true);
            dv.setInt32(off + 4, 0, true);
            dv.setInt32(off + 8, 50000, true);
            dv.setInt32(off + 12, -25000, true);
            dv.setInt32(off + 16, 25000, true);
            dv.setInt32(off + 20, 50000, true);
          }
          dv.setUint16(off + 24, freqIdx, true);
          const pktSlice = out.subarray(off, off + RAW_SAMPLE_BYTES);
          let csum = computeV2FifoChecksum(pktSlice);
          if (corruptChecksumNext) {
            csum ^= 0xff;
            corruptChecksumNext = false;
          }
          out[off + 31] = csum;
          freqIdx = (freqIdx + 1) % sweepPoints;
        }
        pushBytes(out);
        pstate = 0;
      } else if (pstate === 3) {
        cmdBuf.push(b);
        if (cmdBuf.length >= cmdExpect) {
          if (cmdAddr === 0x20) sweepPoints = cmdBuf[0] | (cmdBuf[1] << 8);
          if (cmdAddr === 0x30) freqIdx = 0;
          pstate = 0;
        }
      }
    }
  }

  const mockPort = {
    async open() {},
    async setSignals() {},
    async close() { closed = true; },
    readable: {
      getReader() {
        return {
          read() {
            if (rxQueue.length > 0) return Promise.resolve({ value: rxQueue.shift(), done: false });
            if (closed) return Promise.resolve({ value: undefined, done: true });
            return new Promise((res) => { rxResolve = res; });
          },
          async cancel() {
            closed = true;
            if (rxResolve) { const fn = rxResolve; rxResolve = null; fn({ value: undefined, done: true }); }
          },
          releaseLock() {},
        };
      },
    },
    writable: {
      getWriter() {
        return { async write(d) { handleTx(d); }, releaseLock() {} };
      },
    },
  };

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      serial: {
        async requestPort() { return mockPort; },
        addEventListener() {},
        removeEventListener() {},
      },
    },
  });

  const client = new SAA2Protocol();
  await client.connect();

  // Barrido crudo 101 pts
  const rawRes = await client.sweepRaw(140e6, 150e6, 101);
  assert.equal(rawRes.aborted, false);
  assert.equal(rawRes.samples.length, 101);
  // Punto 0 (fwd0==0) protegido sin NaN/Infinity
  assert.equal(rawRes.samples[0].s11Re, 0);
  assert.equal(rawRes.samples[0].s11Im, 0);
  // Punto 1 -> S11 = 0.5 - j0.25, S21 = 0.25 + j0.5
  assertComplexClose(rawRes.samples[1].s11Re, rawRes.samples[1].s11Im, 0.5, -0.25, 1e-12, 'Raw S11');
  assertComplexClose(rawRes.samples[1].s21Re, rawRes.samples[1].s21Im, 0.25, 0.5, 1e-12, 'Raw S21');

  // Cancelación segura en sweepRaw (vaciando FIFO 0x30 al cerrar el bloque)
  let abortFlag = false;
  const abortedRaw = await client.sweepRaw(50e6, 500e6, 201, {
    shouldAbort: () => abortFlag,
    onProgress: ({ received }) => { if (received >= 30) abortFlag = true; },
  });
  assert.equal(abortedRaw.aborted, true);
  assert.equal(abortedRaw.samples.length, 50);
  assert.deepEqual(txLog[txLog.length - 1], [0x20, 0x30, 0x00]); // WRITE1(0x30, 0x00)

  // Detección de checksum corrupto
  corruptChecksumNext = true;
  await assert.rejects(() => client.sweepRaw(140e6, 150e6, 11), /Checksum inválido/);

  await client.disconnect();
}

console.log('ALL PHASE 3 UNIT TESTS PASSED');
