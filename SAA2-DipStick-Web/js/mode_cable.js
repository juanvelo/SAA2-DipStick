/**
 * mode_cable.js — Motor analítico puro de cables coaxiales (S11) y gráfico dedicado HiDPI
 * para SAA2-DipStick Web VNA.
 *
 * Incluye:
 *  1) VF_PRESETS + persistencia de Factor de Velocidad (localStorage).
 *  2) analyzeCableS11(samples, vf): desenrollado de fase, regresión lineal (R²),
 *     longitud física (m/ft) y eléctrica, detección de terminación (OPEN / SHORT / LOADED),
 *     pérdida en un sentido (dB, dB/100m, dB/100ft) y tabla por frecuencias de referencia.
 *  3) computeUnknownZ0(openSamples, shortSamples): cálculo robusto de Z0 mediante mediana
 *     de sqrt(|Z_open| * |Z_short|) rechazando singularidades de cuarto de onda.
 *  4) CableChart: gráfico Canvas 2D HiDPI dentro de .canvas-wrap con vistas 'loss' y 'phase',
 *     cuadro flotante de lectura y soporte Dark / Daylight.
 */

import { getChartTheme } from './charts.js';
import { gammaToMetrics, formatDb } from './rf_math.js';
import { t } from './i18n.js';

export const C_LIGHT = 299792458.0;
export const METERS_TO_FEET = 3.280839895;
export const CABLE_VF_STORAGE_KEY = 'saa2_cable_vf';
export const REFERENCE_FREQS_HZ = Object.freeze([10e6, 30e6, 50e6, 145e6, 435e6]);

export const VF_PRESETS = Object.freeze([
  Object.freeze({ id: 'rg58', label: 'RG-58', vf: 0.66 }),
  Object.freeze({ id: 'rg174', label: 'RG-174', vf: 0.66 }),
  Object.freeze({ id: 'rg213', label: 'RG-213', vf: 0.66 }),
  Object.freeze({ id: 'rg316', label: 'RG-316 PTFE', vf: 0.70 }),
  Object.freeze({ id: 'rg8x', label: 'RG-8X', vf: 0.82 }),
  Object.freeze({ id: 'rg6', label: 'RG-6 75Ω', vf: 0.82 }),
  Object.freeze({ id: 'lmr240', label: 'LMR-240 / KMR-240', vf: 0.84 }),
  Object.freeze({ id: 'lmr400', label: 'LMR-400 / KMR-400', vf: 0.85 }),
  Object.freeze({ id: 'custom', label: 'Custom', vf: 0.66, custom: true }),
]);

const FONT_MONO = 'ui-monospace, "Cascadia Mono", "JetBrains Mono", Consolas, monospace';
const FONT_SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

export function clampVf(vf) {
  if (!Number.isFinite(vf)) return 0.66;
  return clamp(vf, 0.30, 0.99);
}

/**
 * Calcula el Factor de Velocidad (VF) a partir de una longitud física conocida en metros
 * y la longitud eléctrica medida por el barrido S11 (OPEN o SHORT).
 * Valida que ambos valores sean > 0 y que el VF resultante esté en el rango físico [0.30, 0.99].
 *
 * @param {number} knownLengthMeters
 * @param {number} electricalLengthMeters
 * @returns {{ ok: boolean, vf: number | null, reason?: string }}
 */
export function calibrateVelocityFactor(knownLengthMeters, electricalLengthMeters) {
  if (!Number.isFinite(knownLengthMeters) || knownLengthMeters <= 0) {
    return { ok: false, vf: null, reason: 'INVALID_KNOWN_LENGTH' };
  }
  if (!Number.isFinite(electricalLengthMeters) || electricalLengthMeters <= 0.01) {
    return { ok: false, vf: null, reason: 'INVALID_SWEEP' };
  }
  const vf = knownLengthMeters / electricalLengthMeters;
  if (!Number.isFinite(vf) || vf < 0.30 || vf > 0.99) {
    return { ok: false, vf, reason: 'VF_OUT_OF_RANGE' };
  }
  return { ok: true, vf };
}

export function loadSavedCableVf(storage = globalThis.localStorage) {
  try {
    if (!storage) return { presetId: 'rg58', customVf: 0.66 };
    const raw = storage.getItem(CABLE_VF_STORAGE_KEY);
    if (!raw) return { presetId: 'rg58', customVf: 0.66 };
    const parsed = JSON.parse(raw);
    const validPreset = VF_PRESETS.some((p) => p.id === parsed?.presetId)
      ? parsed.presetId
      : 'rg58';
    const customVf = clampVf(Number(parsed?.customVf));
    return { presetId: validPreset, customVf };
  } catch {
    return { presetId: 'rg58', customVf: 0.66 };
  }
}

export function saveCableVf(presetId, customVf, storage = globalThis.localStorage) {
  const safePreset = VF_PRESETS.some((p) => p.id === presetId) ? presetId : 'rg58';
  const safeVf = clampVf(Number(customVf));
  try {
    if (storage) {
      storage.setItem(
        CABLE_VF_STORAGE_KEY,
        JSON.stringify({ presetId: safePreset, customVf: safeVf })
      );
    }
  } catch {
    // Ignore private browsing / non-browser contexts
  }
  return { presetId: safePreset, customVf: safeVf };
}

function extractS11Complex(pt) {
  if (pt && pt.s11 && Number.isFinite(pt.s11.re) && Number.isFinite(pt.s11.im)) {
    return { re: pt.s11.re, im: pt.s11.im };
  }
  if (pt && Number.isFinite(pt.s11Re) && Number.isFinite(pt.s11Im)) {
    return { re: pt.s11Re, im: pt.s11Im };
  }
  return { re: 0, im: 0 };
}

function wrapToPi(rad) {
  let x = rad;
  while (x > Math.PI) x -= 2 * Math.PI;
  while (x <= -Math.PI) x += 2 * Math.PI;
  return x;
}

function median3(a, b, c) {
  if (a > b) [a, b] = [b, a];
  if (b > c) [b, c] = [c, b];
  if (a > b) [a, b] = [b, a];
  return b;
}

function smoothSeries(arr) {
  const n = arr.length;
  const out = new Float64Array(n);
  if (n < 3) {
    for (let i = 0; i < n; i++) out[i] = arr[i];
    return out;
  }
  out[0] = (arr[0] * 2 + arr[1]) / 3;
  for (let i = 1; i < n - 1; i++) {
    out[i] = median3(arr[i - 1], arr[i], arr[i + 1]);
  }
  out[n - 1] = (arr[n - 2] + arr[n - 1] * 2) / 3;
  return out;
}

function interpAtFreq(freqsHz, values, targetHz) {
  const n = freqsHz.length;
  if (n === 0 || targetHz < freqsHz[0] || targetHz > freqsHz[n - 1]) return null;
  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (freqsHz[mid] <= targetHz) lo = mid;
    else hi = mid;
  }
  const f0 = freqsHz[lo];
  const f1 = freqsHz[hi];
  if (Math.abs(f1 - f0) < 1e-6) return values[lo];
  const frac = clamp((targetHz - f0) / (f1 - f0), 0, 1);
  return values[lo] + frac * (values[hi] - values[lo]);
}

/**
 * Analiza un barrido S11 de cable coaxial para estimar longitud física/eléctrica,
 * terminación del extremo lejano (OPEN / SHORT / LOADED) y pérdida en un sentido.
 *
 * @param {Array<object>} samples Muestras ordenadas por frecuencia (crudas o enriquecidas)
 * @param {number} [vf=0.66] Factor de velocidad del cable (0.30..0.99)
 */
export function analyzeCableS11(samples, vf = 0.66) {
  if (!Array.isArray(samples) || samples.length < 3) {
    return null;
  }

  const safeVf = clampVf(vf);
  const n = samples.length;
  const freqsHz = new Float64Array(n);
  const magS11 = new Float64Array(n);
  const s11Db = new Float64Array(n);
  const wrappedPhaseRad = new Float64Array(n);
  const unwrappedPhaseRad = new Float64Array(n);
  const unwrappedPhaseDeg = new Float64Array(n);
  const rawOneWayLossDb = new Float64Array(n);

  let sumMagAll = 0;
  const lowCount = Math.max(3, Math.ceil(n * 0.25));
  let sumMagLow = 0;

  for (let i = 0; i < n; i++) {
    const f = samples[i].freqHz;
    const { re, im } = extractS11Complex(samples[i]);
    const mag = Math.hypot(re, im);
    const db = Math.max(-100, 20 * Math.log10(Math.max(mag, 1e-5)));

    freqsHz[i] = f;
    magS11[i] = mag;
    s11Db[i] = db;
    wrappedPhaseRad[i] = Math.atan2(im, re);
    rawOneWayLossDb[i] = Math.max(0, -db / 2);

    sumMagAll += mag;
    if (i < lowCount) sumMagLow += mag;
  }

  const meanMagAll = sumMagAll / n;
  const meanMagLow = sumMagLow / lowCount;
  const effectiveMag = Math.max(meanMagAll, meanMagLow);

  // Desenrollado secuencial de fase
  unwrappedPhaseRad[0] = wrappedPhaseRad[0];
  unwrappedPhaseDeg[0] = (unwrappedPhaseRad[0] * 180) / Math.PI;
  for (let i = 1; i < n; i++) {
    const delta = wrapToPi(wrappedPhaseRad[i] - wrappedPhaseRad[i - 1]);
    unwrappedPhaseRad[i] = unwrappedPhaseRad[i - 1] + delta;
    unwrappedPhaseDeg[i] = (unwrappedPhaseRad[i] * 180) / Math.PI;
  }

  // Regresión lineal φ(f) = intercept + slope * f sobre puntos con reflexión válida
  const regIndices = [];
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(freqsHz[i]) && magS11[i] > 0.08) {
      regIndices.push(i);
    }
  }
  const useIndices = regIndices.length >= 3 ? regIndices : Array.from({ length: n }, (_, i) => i);

  let sumX = 0;
  let sumY = 0;
  const m = useIndices.length;
  for (const idx of useIndices) {
    sumX += freqsHz[idx];
    sumY += unwrappedPhaseRad[idx];
  }
  const meanX = sumX / m;
  const meanY = sumY / m;

  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const idx of useIndices) {
    const dx = freqsHz[idx] - meanX;
    const dy = unwrappedPhaseRad[idx] - meanY;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  const slope = sxx > 0 ? sxy / sxx : 0; // rad / Hz
  const intercept = meanY - slope * meanX; // rad @ f = 0 Hz

  let ssRes = 0;
  for (const idx of useIndices) {
    const pred = intercept + slope * freqsHz[idx];
    const err = unwrappedPhaseRad[idx] - pred;
    ssRes += err * err;
  }
  const rSquared = syy > 1e-12 ? clamp(1 - ssRes / syy, 0, 1) : 0;

  const roundTripDelaySec = Math.max(0, -slope / (2 * Math.PI));
  const electricalLengthMeters = (C_LIGHT * roundTripDelaySec) / 2;
  const lengthMeters = electricalLengthMeters * safeVf;
  const lengthFeet = lengthMeters * METERS_TO_FEET;

  // Detección automática de terminación en el extremo lejano
  let termination = 'OPEN';
  const phaseAtZeroRad = wrapToPi(intercept);
  const phaseAtZeroDeg = (phaseAtZeroRad * 180) / Math.PI;

  if (effectiveMag <= 0.30) {
    termination = 'LOADED';
  } else {
    termination = Math.abs(phaseAtZeroDeg) <= 90 ? 'OPEN' : 'SHORT';
  }

  // Pérdida en un sentido suavizada y normalizada por 100 m / 100 ft
  const oneWayLossDb = smoothSeries(rawOneWayLossDb);
  const lossPer100m = new Float64Array(n);
  const lossPer100ft = new Float64Array(n);
  const hasNormLength = lengthMeters > 0.05 && termination !== 'LOADED';

  for (let i = 0; i < n; i++) {
    lossPer100m[i] = hasNormLength ? (oneWayLossDb[i] / lengthMeters) * 100 : NaN;
    lossPer100ft[i] = hasNormLength ? (oneWayLossDb[i] / lengthFeet) * 100 : NaN;
  }

  // Resumen de pérdida por frecuencias estándar de radioafición dentro del rango barrido
  const refLosses = [];
  for (const rfHz of REFERENCE_FREQS_HZ) {
    const lossDb = interpAtFreq(freqsHz, oneWayLossDb, rfHz);
    if (lossDb !== null) {
      refLosses.push({
        freqHz: rfHz,
        freqMHz: rfHz / 1e6,
        lossDb,
        dbPer100m: hasNormLength ? (lossDb / lengthMeters) * 100 : null,
        dbPer100ft: hasNormLength ? (lossDb / lengthFeet) * 100 : null,
      });
    }
  }

  // Punto titular para la tarjeta resumen (frecuencia de referencia más alta o punto medio)
  let summaryLoss;
  if (refLosses.length > 0) {
    summaryLoss = refLosses[refLosses.length - 1];
  } else {
    const midIdx = Math.floor(n / 2);
    const midLoss = oneWayLossDb[midIdx];
    summaryLoss = {
      freqHz: freqsHz[midIdx],
      freqMHz: freqsHz[midIdx] / 1e6,
      lossDb: midLoss,
      dbPer100m: hasNormLength ? (midLoss / lengthMeters) * 100 : null,
      dbPer100ft: hasNormLength ? (midLoss / lengthFeet) * 100 : null,
    };
  }

  return {
    vf: safeVf,
    freqsHz,
    magS11,
    s11Db,
    unwrappedPhaseRad,
    unwrappedPhaseDeg,
    phaseSlopeRadPerHz: slope,
    phaseInterceptRad: intercept,
    phaseAtZeroDeg,
    rSquared,
    roundTripDelaySec,
    electricalLengthMeters,
    lengthMeters,
    lengthFeet,
    termination,
    meanMag: effectiveMag,
    oneWayLossDb,
    rawOneWayLossDb,
    lossPer100m,
    lossPer100ft,
    refLosses,
    summaryLoss,
  };
}

/**
 * Calcula la impedancia característica desconocida Z0 de un cable coaxial a partir de
 * dos capturas del mismo tramo: extremo abierto (openSamples) y extremo en corto (shortSamples).
 *
 * Usa Z0(f) = sqrt(|Z_open(f)| * |Z_short(f)|), filtrando puntos cercanos a resonancias
 * de cuarto/media onda donde |Z| < 1 Ω o |Z| > 2000 Ω, y devuelve la mediana robusta.
 *
 * @param {Array<object>} openSamples
 * @param {Array<object>} shortSamples
 */
export function computeUnknownZ0(openSamples, shortSamples) {
  if (
    !Array.isArray(openSamples) ||
    !Array.isArray(shortSamples) ||
    openSamples.length === 0 ||
    shortSamples.length === 0
  ) {
    return {
      valid: false,
      reason: 'MISSING_CAPTURE',
      z0Ohm: null,
      label: '—',
      validPoints: 0,
      totalPoints: 0,
    };
  }

  const n = Math.min(openSamples.length, shortSamples.length);
  const candidates = [];

  const getZMag = (pt) => {
    if (pt && pt.s11 && Number.isFinite(pt.s11.zMag) && !pt.s11.isOpen) {
      return pt.s11.zMag;
    }
    const { re, im } = extractS11Complex(pt);
    const m = gammaToMetrics(re, im, 50);
    return m.isOpen ? Infinity : m.zMag;
  };

  for (let i = 0; i < n; i++) {
    const fOpen = openSamples[i].freqHz;
    const fShort = shortSamples[i].freqHz;
    if (Number.isFinite(fOpen) && Number.isFinite(fShort) && Math.abs(fOpen - fShort) > 5e3) {
      continue;
    }

    const zOpen = getZMag(openSamples[i]);
    const zShort = getZMag(shortSamples[i]);

    // Filtrar singularidades cercanas a λ/4 y λ/2 (donde |Z| se dispara o cae a ~0 Ω)
    if (
      !Number.isFinite(zOpen) ||
      !Number.isFinite(zShort) ||
      zOpen < 1.0 ||
      zOpen > 2000.0 ||
      zShort < 1.0 ||
      zShort > 2000.0
    ) {
      continue;
    }

    const z0 = Math.sqrt(zOpen * zShort);
    if (Number.isFinite(z0) && z0 >= 5 && z0 <= 600) {
      candidates.push(z0);
    }
  }

  if (candidates.length === 0) {
    return {
      valid: false,
      reason: 'NO_VALID_POINTS',
      z0Ohm: null,
      label: '—',
      validPoints: 0,
      totalPoints: n,
    };
  }

  candidates.sort((a, b) => a - b);
  const mid = Math.floor(candidates.length / 2);
  const z0Ohm =
    candidates.length % 2 === 1
      ? candidates[mid]
      : (candidates[mid - 1] + candidates[mid]) / 2;

  let label;
  if (z0Ohm >= 45 && z0Ohm <= 55) {
    label = '~50 Ω';
  } else if (z0Ohm >= 67.5 && z0Ohm <= 82.5) {
    label = '~75 Ω';
  } else if (z0Ohm >= 84 && z0Ohm <= 102) {
    label = '~93 Ω';
  } else {
    label = `${z0Ohm.toFixed(1)} Ω`;
  }

  return {
    valid: true,
    z0Ohm,
    label,
    validPoints: candidates.length,
    totalPoints: n,
    minOhm: candidates[0],
    maxOhm: candidates[candidates.length - 1],
  };
}

/* ==================== Gráfico Dedicado CableChart (Canvas 2D HiDPI) ==================== */

function setupCableHiDPI(canvas) {
  const container = canvas.parentElement || canvas;
  const cssW = Math.max(1, Math.floor(container.clientWidth || canvas.clientWidth || 1));
  const cssH = Math.max(1, Math.floor(container.clientHeight || canvas.clientHeight || 1));
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const targetW = Math.max(1, Math.round(cssW * dpr));
  const targetH = Math.max(1, Math.round(cssH * dpr));

  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, width: cssW, height: cssH };
}

function niceStep(range, targetTicks) {
  if (range <= 0 || !Number.isFinite(range)) return 1;
  const rough = range / Math.max(1, targetTicks);
  const pow10 = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / pow10;
  let step;
  if (norm <= 1.2) step = 1;
  else if (norm <= 2.5) step = 2;
  else if (norm <= 5.5) step = 5;
  else step = 10;
  return step * pow10;
}

export class CableChart {
  constructor(canvas) {
    this.canvas = canvas;
    this.points = [];
    this.analysis = null;
    this.viewMode = 'loss'; // 'loss' | 'phase'
    this.freqRange = { startHz: 1e6, stopHz: 50e6 };
    this.hoverIndex = null;
    this.pinnedIndex = null;
    this._plotRect = { x: 60, y: 36, w: 300, h: 200 };

    this._bindEvents();
    this._observeResize();
  }

  setData(points, analysis, freqRange = null) {
    this.points = points || [];
    this.analysis = analysis || null;
    if (freqRange) {
      this.freqRange = freqRange;
    } else if (this.points.length >= 2) {
      this.freqRange = {
        startHz: this.points[0].freqHz,
        stopHz: this.points[this.points.length - 1].freqHz,
      };
    }
    if (this.pinnedIndex !== null && this.pinnedIndex >= this.points.length) {
      this.pinnedIndex = null;
    }
    this.render();
  }

  setViewMode(mode) {
    this.viewMode = mode === 'phase' ? 'phase' : 'loss';
    this.render();
  }

  clearPin() {
    this.pinnedIndex = null;
    this.render();
  }

  resize() {
    this.render();
  }

  _bindEvents() {
    this.canvas.addEventListener('mousemove', (e) => {
      if (this.points.length === 0 || this.pinnedIndex !== null) return;
      const idx = this._clientXToIndex(e.clientX);
      if (idx !== this.hoverIndex) {
        this.hoverIndex = idx;
        this.render();
      }
    });

    this.canvas.addEventListener('mouseleave', () => {
      if (this.hoverIndex !== null) {
        this.hoverIndex = null;
        if (this.pinnedIndex === null) this.render();
      }
    });

    this.canvas.addEventListener('click', (e) => {
      if (this.points.length === 0) return;
      const idx = this._clientXToIndex(e.clientX);
      if (idx === null || (this.pinnedIndex !== null && Math.abs(idx - this.pinnedIndex) <= 1)) {
        this.pinnedIndex = null;
      } else {
        this.pinnedIndex = idx;
        this.hoverIndex = null;
      }
      this.render();
    });

    this.canvas.addEventListener('dblclick', () => {
      this.pinnedIndex = null;
      this.render();
    });
  }

  _observeResize() {
    const target = this.canvas.parentElement || this.canvas;
    let rafId = null;
    const scheduleRender = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        this.render();
      });
    };

    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(scheduleRender);
      this._ro.observe(target);
    }
    if (typeof window !== 'undefined') {
      this._onWindowResize = scheduleRender;
      window.addEventListener('resize', this._onWindowResize);
    }
  }

  _clientXToIndex(clientX) {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const p = this._plotRect;
    if (x < p.x - 10 || x > p.x + p.w + 10 || this.points.length === 0) {
      return null;
    }
    const frac = clamp((x - p.x) / Math.max(1, p.w), 0, 1);
    const fStart = this.points[0].freqHz;
    const fStop = this.points[this.points.length - 1].freqHz;
    const targetHz = fStart + frac * (fStop - fStart);

    let lo = 0;
    let hi = this.points.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.points[mid].freqHz < targetHz) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) {
      const dPrev = Math.abs(this.points[lo - 1].freqHz - targetHz);
      const dCurr = Math.abs(this.points[lo].freqHz - targetHz);
      if (dPrev < dCurr) return lo - 1;
    }
    return lo;
  }

  render() {
    const { ctx, width, height } = setupCableHiDPI(this.canvas);
    const pal = getChartTheme();

    ctx.fillStyle = pal.outerBg;
    ctx.fillRect(0, 0, width, height);

    const padLeft = 62;
    const padRight = 22;
    const padTop = 36;
    const padBottom = 46;
    const plotW = Math.max(40, width - padLeft - padRight);
    const plotH = Math.max(40, height - padTop - padBottom);
    this._plotRect = { x: padLeft, y: padTop, w: plotW, h: plotH };

    const fStart = this.points.length >= 2 ? this.points[0].freqHz : this.freqRange.startHz;
    const fStop =
      this.points.length >= 2
        ? this.points[this.points.length - 1].freqHz
        : this.freqRange.stopHz;
    const fSpan = Math.max(1, fStop - fStart);
    const freqToX = (hz) => padLeft + ((hz - fStart) / fSpan) * plotW;

    ctx.fillStyle = pal.plotBg;
    ctx.fillRect(padLeft, padTop, plotW, plotH);

    // Determinar rango Y según vista ('loss' o 'phase')
    const isPhase = this.viewMode === 'phase';
    let yMin = 0;
    let yMax = 5;

    if (this.analysis && this.points.length >= 2) {
      if (isPhase) {
        let lo = Infinity;
        let hi = -Infinity;
        for (const v of this.analysis.unwrappedPhaseDeg) {
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        const span = Math.max(90, hi - lo);
        const padVal = span * 0.08;
        yMin = lo - padVal;
        yMax = hi + padVal;
      } else {
        let maxLoss = 0;
        for (const v of this.analysis.oneWayLossDb) {
          if (Number.isFinite(v) && v > maxLoss) maxLoss = v;
        }
        if (maxLoss <= 1.8) yMax = 2;
        else if (maxLoss <= 4.5) yMax = 5;
        else if (maxLoss <= 9.5) yMax = 10;
        else if (maxLoss <= 18) yMax = 20;
        else yMax = Math.ceil(maxLoss / 5) * 5 + 5;
        yMin = 0;
      }
    } else if (isPhase) {
      yMin = -720;
      yMax = 180;
    }

    const valToY = (v) => {
      const clamped = clamp(v, yMin, yMax);
      const frac = (clamped - yMin) / Math.max(1e-6, yMax - yMin);
      return padTop + (1 - frac) * plotH;
    };

    this._drawYGrid(ctx, padLeft, padTop, plotW, plotH, yMin, yMax, isPhase, valToY, pal);
    this._drawXGrid(ctx, padLeft, padTop, plotW, plotH, fStart, fStop, freqToX, pal);

    ctx.strokeStyle = pal.plotBorder;
    ctx.lineWidth = 1;
    ctx.strokeRect(padLeft + 0.5, padTop + 0.5, plotW - 1, plotH - 1);

    this._drawLegend(ctx, padLeft, 18, isPhase, pal);

    if (!this.analysis || this.points.length < 2) {
      ctx.fillStyle = pal.textMuted;
      ctx.font = `500 13px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(t('cable.emptyHint'), padLeft + plotW / 2, padTop + plotH / 2);
      return;
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(padLeft, padTop, plotW, plotH);
    ctx.clip();

    if (isPhase) {
      // Línea de ajuste lineal (regresión) detrás de la curva desenrollada
      const f0 = this.analysis.freqsHz[0];
      const f1 = this.analysis.freqsHz[this.analysis.freqsHz.length - 1];
      const fitDeg0 =
        ((this.analysis.phaseInterceptRad + this.analysis.phaseSlopeRadPerHz * f0) * 180) / Math.PI;
      const fitDeg1 =
        ((this.analysis.phaseInterceptRad + this.analysis.phaseSlopeRadPerHz * f1) * 180) / Math.PI;

      ctx.save();
      ctx.strokeStyle = pal.vswrRefLine;
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(freqToX(f0), valToY(fitDeg0));
      ctx.lineTo(freqToX(f1), valToY(fitDeg1));
      ctx.stroke();
      ctx.restore();

      this._drawCurve(
        ctx,
        this.analysis.freqsHz,
        this.analysis.unwrappedPhaseDeg,
        freqToX,
        valToY,
        pal.s11,
        2.2
      );
    } else {
      // Curva cruda tenue + curva suavizada de pérdida en un sentido
      this._drawCurve(
        ctx,
        this.analysis.freqsHz,
        this.analysis.rawOneWayLossDb,
        freqToX,
        valToY,
        pal.vswr,
        1.0,
        0.28
      );
      this._drawCurve(
        ctx,
        this.analysis.freqsHz,
        this.analysis.oneWayLossDb,
        freqToX,
        valToY,
        pal.vswr,
        2.3,
        1.0
      );

      // Marcadores en frecuencias de referencia (10, 30, 50, 145, 435 MHz)
      this._drawRefLossMarkers(ctx, padLeft, padTop, plotW, plotH, freqToX, valToY, pal);
    }

    // Aviso discreto dentro del gráfico si el extremo parece terminado con carga 50 Ω
    if (this.analysis.termination === 'LOADED') {
      const warn = t('cable.loadedChartWarn');
      ctx.font = `600 11px ${FONT_SANS}`;
      const tw = ctx.measureText(warn).width;
      const bw = Math.min(plotW - 16, tw + 18);
      const bh = 24;
      const bx = padLeft + (plotW - bw) / 2;
      const by = padTop + 8;

      ctx.fillStyle = pal.tipBg;
      ctx.strokeStyle = pal.vswr;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = pal.vswrAxis;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(warn, bx + bw / 2, by + bh / 2 + 0.5);
    }

    // Cursor interactivo + cuadro flotante (pin bloqueado ignora mousemove)
    const isPinned =
      this.pinnedIndex !== null && this.pinnedIndex >= 0 && this.pinnedIndex < this.points.length;
    const displayIdx = isPinned ? this.pinnedIndex : this.hoverIndex;
    if (displayIdx !== null && displayIdx >= 0 && displayIdx < this.points.length) {
      const fHz = this.analysis.freqsHz[displayIdx];
      const cx = freqToX(fHz);

      ctx.save();
      ctx.strokeStyle = isPinned ? pal.pinLine : pal.cursorLine;
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = isPinned ? 1.3 : 1;
      ctx.beginPath();
      ctx.moveTo(cx, padTop);
      ctx.lineTo(cx, padTop + plotH);
      ctx.stroke();
      ctx.restore();

      const yVal = isPhase
        ? valToY(this.analysis.unwrappedPhaseDeg[displayIdx])
        : valToY(this.analysis.oneWayLossDb[displayIdx]);

      ctx.beginPath();
      ctx.arc(cx, yVal, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = isPhase ? pal.s11 : pal.vswr;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = pal.dotStroke;
      ctx.stroke();

      this._drawFloatingReadout(ctx, displayIdx, cx, isPinned, pal);
    }

    ctx.restore();
  }

  _drawRefLossMarkers(ctx, padLeft, padTop, plotW, plotH, freqToX, valToY, pal) {
    const refs = this.analysis.refLosses;
    if (!refs || refs.length === 0) return;

    ctx.font = `600 10px ${FONT_MONO}`;
    let lastBoxRight = -Infinity;

    for (const ref of refs) {
      const x = freqToX(ref.freqHz);
      const y = valToY(ref.lossDb);
      if (x < padLeft + 6 || x > padLeft + plotW - 6) continue;

      ctx.save();
      ctx.strokeStyle = pal.s21;
      ctx.globalAlpha = 0.35;
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, padTop + plotH);
      ctx.stroke();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fillStyle = pal.s21;
      ctx.fill();
      ctx.strokeStyle = pal.dotStroke;
      ctx.lineWidth = 1.3;
      ctx.stroke();

      const lbl = `${ref.freqMHz}M: ${ref.lossDb.toFixed(2)} dB`;
      const tw = ctx.measureText(lbl).width;
      const bw = tw + 10;
      const bh = 17;
      let bx = clamp(x - bw / 2, padLeft + 4, padLeft + plotW - bw - 4);
      const by = bx < lastBoxRight + 4 ? padTop + 26 : padTop + 6;
      lastBoxRight = bx + bw;

      ctx.fillStyle = pal.resBoxBg;
      ctx.strokeStyle = pal.s21;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = pal.s21;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(lbl, bx + bw / 2, by + bh / 2 + 0.5);
    }
  }

  _drawCurve(ctx, freqsHz, values, freqToX, valToY, color, lineWidth, alpha = 1) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < freqsHz.length; i++) {
      const x = freqToX(freqsHz[i]);
      const y = valToY(values[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  _drawYGrid(ctx, padLeft, padTop, plotW, plotH, yMin, yMax, isPhase, valToY, pal) {
    const step = niceStep(yMax - yMin, 6);
    const firstTick = Math.ceil(yMin / step) * step;
    const decimals = isPhase ? 0 : step < 0.5 ? 2 : step < 2 ? 1 : 0;

    ctx.font = `500 11px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    for (let v = firstTick; v <= yMax + step * 1e-4; v += step) {
      const y = Math.round(valToY(v)) + 0.5;
      ctx.strokeStyle = pal.gridLine;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.stroke();

      ctx.fillStyle = isPhase ? pal.dbAxis : pal.vswrAxis;
      ctx.fillText(isPhase ? `${Math.round(v)}°` : v.toFixed(decimals), padLeft - 8, y);
    }

    ctx.fillStyle = isPhase ? pal.dbAxis : pal.vswrAxis;
    ctx.font = `600 10px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(isPhase ? 'deg' : 'dB', 12, padTop - 6);
  }

  _drawXGrid(ctx, padLeft, padTop, plotW, plotH, fStart, fStop, freqToX, pal) {
    const startMHz = fStart / 1e6;
    const stopMHz = fStop / 1e6;
    const spanMHz = Math.max(1e-6, stopMHz - startMHz);
    const targetTicks = Math.max(4, Math.min(8, Math.floor(plotW / 90)));
    const stepMHz = niceStep(spanMHz, targetTicks);
    const firstTick = Math.ceil(startMHz / stepMHz) * stepMHz;
    const decimals = stepMHz < 0.1 ? 3 : stepMHz < 1 ? 2 : stepMHz < 10 ? 1 : 0;

    ctx.font = `500 11px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    for (let f = firstTick; f <= stopMHz + stepMHz * 1e-4; f += stepMHz) {
      const x = Math.round(freqToX(f * 1e6)) + 0.5;
      if (x < padLeft - 1 || x > padLeft + plotW + 1) continue;

      ctx.strokeStyle = pal.gridLine;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, padTop + plotH);
      ctx.stroke();

      ctx.fillStyle = pal.textSecondary;
      ctx.fillText(f.toFixed(decimals), x, padTop + plotH + 7);
    }

    ctx.fillStyle = pal.textMuted;
    ctx.font = `600 10.5px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.fillText(t('chart.freqAxis'), padLeft + plotW / 2, padTop + plotH + 25);
  }

  _drawLegend(ctx, xStart, yMid, isPhase, pal) {
    let x = xStart;
    ctx.font = `600 11px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    if (isPhase) {
      ctx.fillStyle = pal.s11;
      ctx.fillRect(x, yMid - 2, 12, 3.5);
      x += 17;
      ctx.fillStyle = pal.textPrimary;
      const lbl = t('cable.legendPhase');
      ctx.fillText(lbl, x, yMid);
      x += ctx.measureText(lbl).width + 16;

      ctx.save();
      ctx.strokeStyle = pal.vswrRefLine;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(x, yMid);
      ctx.lineTo(x + 14, yMid);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = pal.textSecondary;
      const r2Txt = this.analysis ? `Fit (R² = ${this.analysis.rSquared.toFixed(4)})` : 'Linear Fit';
      ctx.fillText(r2Txt, x + 19, yMid);
    } else {
      ctx.fillStyle = pal.vswr;
      ctx.fillRect(x, yMid - 2, 12, 3.5);
      x += 17;
      ctx.fillStyle = pal.textPrimary;
      ctx.fillText(t('cable.legendLoss'), x, yMid);
    }
  }

  _drawFloatingReadout(ctx, idx, cx, isPinned, pal) {
    const a = this.analysis;
    const fHz = a.freqsHz[idx];
    const headerText = `${(fHz / 1e6).toFixed(3)} MHz`;
    const pinBadge = isPinned ? 'PINNED' : '';
    const per100m = a.lossPer100m[idx];

    const rows = [
      { label: 'Loss', value: `${a.oneWayLossDb[idx].toFixed(2)} dB`, color: pal.vswr },
      {
        label: 'dB/100m',
        value: Number.isFinite(per100m) ? `${per100m.toFixed(1)} dB` : '—',
        color: pal.s21,
      },
      { label: 'S11', value: formatDb(a.s11Db[idx], 2), color: pal.s11 },
      {
        label: 'Phase',
        value: `${a.unwrappedPhaseDeg[idx].toFixed(1)}°`,
        color: pal.textPrimary,
      },
    ];

    const padX = 9;
    const padY = 7;
    const headerH = 15;
    const dividerGap = 6;
    const rowH = 15;
    const swatchGap = 10;

    ctx.save();
    ctx.font = `700 11px ${FONT_MONO}`;
    const freqW = ctx.measureText(headerText).width;
    ctx.font = `700 8.5px ${FONT_MONO}`;
    const pinW = isPinned ? ctx.measureText(pinBadge).width + 14 : 0;
    const headerW = freqW + pinW;

    let maxLabelW = 0;
    let maxValW = 0;
    for (const row of rows) {
      ctx.font = `600 10.5px ${FONT_SANS}`;
      maxLabelW = Math.max(maxLabelW, ctx.measureText(row.label).width);
      ctx.font = `600 10.5px ${FONT_MONO}`;
      maxValW = Math.max(maxValW, ctx.measureText(row.value).width);
    }

    const boxW = Math.ceil(Math.max(headerW, swatchGap + maxLabelW + 12 + maxValW) + padX * 2);
    const boxH = Math.ceil(padY * 2 + headerH + dividerGap + rows.length * rowH);

    const { x: padLeft, y: padTop, w: plotW, h: plotH } = this._plotRect;
    let bx = cx > padLeft + plotW / 2 ? cx - boxW - 12 : cx + 12;
    bx = clamp(bx, padLeft + 6, padLeft + plotW - boxW - 6);
    const by = clamp(padTop + 48, padTop + 6, padTop + plotH - boxH - 6);

    ctx.fillStyle =
      pal.name === 'daylight' ? 'rgba(255, 255, 255, 0.96)' : 'rgba(13, 17, 23, 0.95)';
    ctx.strokeStyle = isPinned ? pal.tipPinBorder : pal.tipBorder;
    ctx.lineWidth = isPinned ? 1.3 : 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, boxW, boxH, 6);
    ctx.fill();
    ctx.stroke();

    ctx.font = `700 11px ${FONT_MONO}`;
    ctx.fillStyle = pal.tipHeader;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const headerY = by + padY + headerH / 2;
    ctx.fillText(headerText, bx + padX, headerY);

    if (isPinned) {
      ctx.font = `700 8.5px ${FONT_MONO}`;
      const badgeW = ctx.measureText(pinBadge).width + 8;
      const badgeX = bx + boxW - padX - badgeW;
      ctx.fillStyle = pal.pinHalo;
      ctx.strokeStyle = pal.pin;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(badgeX, headerY - 6.5, badgeW, 13, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = pal.pin;
      ctx.textAlign = 'center';
      ctx.fillText(pinBadge, badgeX + badgeW / 2, headerY + 0.5);
    }

    const divY = Math.round(by + padY + headerH + dividerGap / 2) + 0.5;
    ctx.strokeStyle = pal.tipDivider;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(bx + padX, divY);
    ctx.lineTo(bx + boxW - padX, divY);
    ctx.stroke();

    let rowY = by + padY + headerH + dividerGap + rowH / 2;
    for (const row of rows) {
      ctx.fillStyle = row.color;
      ctx.fillRect(bx + padX, rowY - 2.5, 5, 5);

      ctx.font = `600 10.5px ${FONT_SANS}`;
      ctx.fillStyle = pal.textSecondary;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(row.label, bx + padX + swatchGap, rowY);

      ctx.font = `600 10.5px ${FONT_MONO}`;
      ctx.fillStyle = row.color;
      ctx.textAlign = 'right';
      ctx.fillText(row.value, bx + boxW - padX, rowY);

      rowY += rowH;
    }

    ctx.restore();
  }
}
