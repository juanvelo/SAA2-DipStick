/**
 * mode_filter.js — Motor analítico de filtros S21 y gráfico dedicado HiDPI para SAA2-DipStick Web VNA.
 * Incluye:
 *  1) analyzeFilterS21(samples): función pura y testeable que clasifica automáticamente el filtro
 *     ('band-pass', 'low-pass', 'high-pass', 'band-stop', 'flat'), interpola cortes a -3.01 dB,
 *     y calcula Insertion Loss, BW, fCenter, Q, Stopband Rejection, Ripple y S11 en banda pasante.
 *  2) FilterChart: renderizador Canvas 2D HiDPI seguro dentro de .canvas-wrap, con temas Dark/Daylight,
 *     sombreado de banda pasante, línea -3 dB, marcadores fL/fH/fNotch, S11 opcional y cuadro flotante.
 */

import { getChartTheme } from './charts.js';
import {
  ChartZoomState,
  BOX_ZOOM_DRAG_THRESHOLD_PX,
  isBoxZoomDrag,
  placeFloatingBox,
} from './chart_zoom.js';
import { formatDb } from './rf_math.js';
import { t } from './i18n.js';

export const FILTER_DB_FLOOR = -100.0;
export const FILTER_CUTOFF_DROP_DB = 3.0103; // -20 * log10(sqrt(2))

const FONT_MONO = 'ui-monospace, "Cascadia Mono", "JetBrains Mono", Consolas, monospace';
const FONT_SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

function extractS21Db(pt) {
  if (pt && pt.s21 && Number.isFinite(pt.s21.re) && Number.isFinite(pt.s21.im)) {
    const mag = Math.hypot(pt.s21.re, pt.s21.im);
    return Math.max(FILTER_DB_FLOOR, 20 * Math.log10(Math.max(mag, 1e-5)));
  }
  if (pt && Number.isFinite(pt.s21Re) && Number.isFinite(pt.s21Im)) {
    const mag = Math.hypot(pt.s21Re, pt.s21Im);
    return Math.max(FILTER_DB_FLOOR, 20 * Math.log10(Math.max(mag, 1e-5)));
  }
  if (pt && pt.s21 && Number.isFinite(pt.s21.db)) {
    return Math.max(FILTER_DB_FLOOR, pt.s21.db);
  }
  return FILTER_DB_FLOOR;
}

function extractS11Db(pt) {
  if (pt && pt.s11 && Number.isFinite(pt.s11.s11Db)) {
    return Math.max(FILTER_DB_FLOOR, pt.s11.s11Db);
  }
  if (pt && pt.s11 && Number.isFinite(pt.s11.re) && Number.isFinite(pt.s11.im)) {
    const mag = Math.hypot(pt.s11.re, pt.s11.im);
    return Math.max(FILTER_DB_FLOOR, 20 * Math.log10(Math.max(mag, 1e-5)));
  }
  if (pt && Number.isFinite(pt.s11Re) && Number.isFinite(pt.s11Im)) {
    const mag = Math.hypot(pt.s11Re, pt.s11Im);
    return Math.max(FILTER_DB_FLOOR, 20 * Math.log10(Math.max(mag, 1e-5)));
  }
  return null;
}

/**
 * Interpola linealmente la frecuencia exacta donde la curva cruza targetDb entre (f1, y1) y (f2, y2).
 */
function interpCrossingHz(f1, y1, f2, y2, targetDb) {
  const dy = y2 - y1;
  if (Math.abs(dy) < 1e-12) return (f1 + f2) / 2;
  const frac = clamp((targetDb - y1) / dy, 0, 1);
  return f1 + frac * (f2 - f1);
}

/**
 * Calcula ripple (max - min) en un rango de frecuencias [lowHz, highHz], usando el tramo interior
 * indicado por innerFraction para no incluir la caída de -3 dB de las rodillas en filtros suaves.
 */
function computeInnerRipple(freqs, s21Db, lowHz, highHz, innerFraction = 0.6) {
  const span = highHz - lowHz;
  const margin = span * ((1 - innerFraction) / 2);
  const fA = lowHz + margin;
  const fB = highHz - margin;

  let minV = Infinity;
  let maxV = -Infinity;
  let count = 0;

  for (let i = 0; i < freqs.length; i++) {
    if (freqs[i] >= fA && freqs[i] <= fB) {
      if (s21Db[i] < minV) minV = s21Db[i];
      if (s21Db[i] > maxV) maxV = s21Db[i];
      count++;
    }
  }

  if (count >= 2) {
    return Math.max(0, maxV - minV);
  }

  // Fallback si la banda pasante tiene muy pocos puntos
  minV = Infinity;
  maxV = -Infinity;
  count = 0;
  for (let i = 0; i < freqs.length; i++) {
    if (freqs[i] >= lowHz && freqs[i] <= highHz) {
      if (s21Db[i] < minV) minV = s21Db[i];
      if (s21Db[i] > maxV) maxV = s21Db[i];
      count++;
    }
  }
  return count >= 2 ? Math.max(0, maxV - minV) : 0;
}

function worstS11InPredicate(s11Db, predicate) {
  let worst = -Infinity;
  let count = 0;
  for (let i = 0; i < s11Db.length; i++) {
    const v = s11Db[i];
    if (v !== null && Number.isFinite(v) && predicate(i)) {
      if (v > worst) worst = v;
      count++;
    }
  }
  return count > 0 ? worst : null;
}

/**
 * Analiza una respuesta S21/S11 de filtro de 2 puertos.
 *
 * @param {Array<object>} samples Muestras ordenadas por frecuencia (crudas o enriquecidas)
 * @returns {{
 *   type: 'band-pass'|'low-pass'|'high-pass'|'band-stop'|'flat',
 *   freqsHz: Float64Array,
 *   s21Db: Float64Array,
 *   s11Db: Array<number|null>,
 *   peakDb: number,
 *   peakFreqHz: number,
 *   peakIndex: number,
 *   meanDb: number,
 *   minDb: number,
 *   minFreqHz: number,
 *   thresholdDb: number,
 *   insertionLossDb: number,
 *   fLowHz: number|null,
 *   fHighHz: number|null,
 *   bwHz: number|null,
 *   centerFreqHz: number|null,
 *   qFactor: number|null,
 *   notchFreqHz: number|null,
 *   notchDepthDb: number|null,
 *   stopbandDb: number|null,
 *   stopbandFloorDb: number|null,
 *   passbandRippleDb: number,
 *   passbandS11Db: number|null,
 *   passbandReturnLossDb: number|null
 * } | null}
 */
export function analyzeFilterS21(samples) {
  if (!Array.isArray(samples) || samples.length < 3) {
    return null;
  }

  const n = samples.length;
  const freqsHz = new Float64Array(n);
  const s21Db = new Float64Array(n);
  const s11Db = new Array(n);

  let peakDb = -Infinity;
  let peakIndex = 0;
  let minDb = Infinity;
  let minIndex = 0;
  let sumDb = 0;

  for (let i = 0; i < n; i++) {
    const f = samples[i].freqHz;
    const db21 = extractS21Db(samples[i]);
    freqsHz[i] = f;
    s21Db[i] = db21;
    s11Db[i] = extractS11Db(samples[i]);
    sumDb += db21;

    if (db21 > peakDb) {
      peakDb = db21;
      peakIndex = i;
    }
    if (db21 < minDb) {
      minDb = db21;
      minIndex = i;
    }
  }

  const meanDb = sumDb / n;
  const totalSpanDb = peakDb - minDb;
  const thresholdDb = peakDb - FILTER_CUTOFF_DROP_DB;

  // 1) Respuesta plana (< 3 dB de variación total): cable thru o atenuador plano
  if (totalSpanDb < 3.0) {
    const passbandS11Db = worstS11InPredicate(s11Db, () => true);
    return {
      type: 'flat',
      freqsHz,
      s21Db,
      s11Db,
      peakDb,
      peakFreqHz: freqsHz[peakIndex],
      peakIndex,
      meanDb,
      minDb,
      minFreqHz: freqsHz[minIndex],
      thresholdDb,
      insertionLossDb: Math.max(0, -meanDb),
      fLowHz: null,
      fHighHz: null,
      bwHz: null,
      centerFreqHz: null,
      qFactor: null,
      notchFreqHz: null,
      notchDepthDb: null,
      stopbandDb: null,
      stopbandFloorDb: null,
      passbandRippleDb: totalSpanDb,
      passbandS11Db,
      passbandReturnLossDb: passbandS11Db !== null ? -passbandS11Db : null,
    };
  }

  const startAbove = s21Db[0] >= thresholdDb;
  const endAbove = s21Db[n - 1] >= thresholdDb;

  // 2) Band-Stop / Notch: ambos extremos en banda pasante y un valle interior por debajo de -3.01 dB
  if (startAbove && endAbove) {
    let leftIdx = minIndex;
    while (leftIdx > 0 && s21Db[leftIdx] < thresholdDb) {
      leftIdx--;
    }
    // Cruce izquierdo entre leftIdx (>= threshold) y leftIdx + 1 (< threshold)
    const fLowHz =
      leftIdx < minIndex
        ? interpCrossingHz(
            freqsHz[leftIdx],
            s21Db[leftIdx],
            freqsHz[leftIdx + 1],
            s21Db[leftIdx + 1],
            thresholdDb
          )
        : freqsHz[0];

    let rightIdx = minIndex;
    while (rightIdx < n - 1 && s21Db[rightIdx] < thresholdDb) {
      rightIdx++;
    }
    // Cruce derecho entre rightIdx - 1 (< threshold) y rightIdx (>= threshold)
    const fHighHz =
      rightIdx > minIndex
        ? interpCrossingHz(
            freqsHz[rightIdx - 1],
            s21Db[rightIdx - 1],
            freqsHz[rightIdx],
            s21Db[rightIdx],
            thresholdDb
          )
        : freqsHz[n - 1];

    const bwHz = Math.max(0, fHighHz - fLowHz);
    const centerFreqHz = fLowHz > 0 && fHighHz > 0 ? Math.sqrt(fLowHz * fHighHz) : (fLowHz + fHighHz) / 2;
    const qFactor = bwHz > 0 ? centerFreqHz / bwHz : null;
    const notchDepthDb = Math.max(0, peakDb - minDb);

    // Ripple en las bandas pasantes exteriores (evitando los bordes inmediatos al notch)
    let pbMin = Infinity;
    let pbMax = -Infinity;
    let pbCount = 0;
    const guardLow = fLowHz - bwHz * 0.25;
    const guardHigh = fHighHz + bwHz * 0.25;
    for (let i = 0; i < n; i++) {
      if (freqsHz[i] <= guardLow || freqsHz[i] >= guardHigh) {
        if (s21Db[i] < pbMin) pbMin = s21Db[i];
        if (s21Db[i] > pbMax) pbMax = s21Db[i];
        pbCount++;
      }
    }
    if (pbCount < 2) {
      pbMin = Infinity;
      pbMax = -Infinity;
      for (let i = 0; i < n; i++) {
        if (i <= leftIdx || i >= rightIdx) {
          if (s21Db[i] < pbMin) pbMin = s21Db[i];
          if (s21Db[i] > pbMax) pbMax = s21Db[i];
        }
      }
    }
    const passbandRippleDb = Number.isFinite(pbMin) && Number.isFinite(pbMax) ? Math.max(0, pbMax - pbMin) : 0;
    const passbandS11Db = worstS11InPredicate(s11Db, (i) => i <= leftIdx || i >= rightIdx);

    return {
      type: 'band-stop',
      freqsHz,
      s21Db,
      s11Db,
      peakDb,
      peakFreqHz: freqsHz[peakIndex],
      peakIndex,
      meanDb,
      minDb,
      minFreqHz: freqsHz[minIndex],
      thresholdDb,
      insertionLossDb: Math.max(0, -peakDb),
      fLowHz,
      fHighHz,
      bwHz,
      centerFreqHz,
      qFactor,
      notchFreqHz: freqsHz[minIndex],
      notchDepthDb,
      stopbandDb: notchDepthDb,
      stopbandFloorDb: minDb,
      passbandRippleDb,
      passbandS11Db,
      passbandReturnLossDb: passbandS11Db !== null ? -passbandS11Db : null,
    };
  }

  // 3) Low-Pass: banda pasante desde el inicio, cae por debajo de -3.01 dB hacia frecuencias altas
  if (startAbove && !endAbove) {
    let rightIdx = peakIndex;
    while (rightIdx < n - 1 && s21Db[rightIdx + 1] >= thresholdDb) {
      rightIdx++;
    }
    const fHighHz =
      rightIdx < n - 1
        ? interpCrossingHz(
            freqsHz[rightIdx],
            s21Db[rightIdx],
            freqsHz[rightIdx + 1],
            s21Db[rightIdx + 1],
            thresholdDb
          )
        : freqsHz[n - 1];

    let stopFloor = Infinity;
    for (let i = rightIdx + 1; i < n; i++) {
      if (s21Db[i] < stopFloor) stopFloor = s21Db[i];
    }
    if (!Number.isFinite(stopFloor)) stopFloor = minDb;

    const passbandRippleDb = computeInnerRipple(freqsHz, s21Db, freqsHz[0], fHighHz, 0.7);
    const passbandS11Db = worstS11InPredicate(s11Db, (i) => i <= rightIdx);

    return {
      type: 'low-pass',
      freqsHz,
      s21Db,
      s11Db,
      peakDb,
      peakFreqHz: freqsHz[peakIndex],
      peakIndex,
      meanDb,
      minDb,
      minFreqHz: freqsHz[minIndex],
      thresholdDb,
      insertionLossDb: Math.max(0, -peakDb),
      fLowHz: null,
      fHighHz,
      bwHz: null,
      centerFreqHz: null,
      qFactor: null,
      notchFreqHz: null,
      notchDepthDb: null,
      stopbandDb: Math.max(0, peakDb - stopFloor),
      stopbandFloorDb: stopFloor,
      passbandRippleDb,
      passbandS11Db,
      passbandReturnLossDb: passbandS11Db !== null ? -passbandS11Db : null,
    };
  }

  // 4) High-Pass: atenuado en frecuencias bajas, banda pasante hacia el extremo alto
  if (!startAbove && endAbove) {
    let leftIdx = peakIndex;
    while (leftIdx > 0 && s21Db[leftIdx - 1] >= thresholdDb) {
      leftIdx--;
    }
    const fLowHz =
      leftIdx > 0
        ? interpCrossingHz(
            freqsHz[leftIdx - 1],
            s21Db[leftIdx - 1],
            freqsHz[leftIdx],
            s21Db[leftIdx],
            thresholdDb
          )
        : freqsHz[0];

    let stopFloor = Infinity;
    for (let i = 0; i < leftIdx; i++) {
      if (s21Db[i] < stopFloor) stopFloor = s21Db[i];
    }
    if (!Number.isFinite(stopFloor)) stopFloor = minDb;

    const passbandRippleDb = computeInnerRipple(freqsHz, s21Db, fLowHz, freqsHz[n - 1], 0.7);
    const passbandS11Db = worstS11InPredicate(s11Db, (i) => i >= leftIdx);

    return {
      type: 'high-pass',
      freqsHz,
      s21Db,
      s11Db,
      peakDb,
      peakFreqHz: freqsHz[peakIndex],
      peakIndex,
      meanDb,
      minDb,
      minFreqHz: freqsHz[minIndex],
      thresholdDb,
      insertionLossDb: Math.max(0, -peakDb),
      fLowHz,
      fHighHz: null,
      bwHz: null,
      centerFreqHz: null,
      qFactor: null,
      notchFreqHz: null,
      notchDepthDb: null,
      stopbandDb: Math.max(0, peakDb - stopFloor),
      stopbandFloorDb: stopFloor,
      passbandRippleDb,
      passbandS11Db,
      passbandReturnLossDb: passbandS11Db !== null ? -passbandS11Db : null,
    };
  }

  // 5) Band-Pass: pico interior con dos cruces -3.01 dB (fLowHz y fHighHz)
  let leftIdx = peakIndex;
  while (leftIdx > 0 && s21Db[leftIdx - 1] >= thresholdDb) {
    leftIdx--;
  }
  const fLowHz =
    leftIdx > 0
      ? interpCrossingHz(
          freqsHz[leftIdx - 1],
          s21Db[leftIdx - 1],
          freqsHz[leftIdx],
          s21Db[leftIdx],
          thresholdDb
        )
      : freqsHz[0];

  let rightIdx = peakIndex;
  while (rightIdx < n - 1 && s21Db[rightIdx + 1] >= thresholdDb) {
    rightIdx++;
  }
  const fHighHz =
    rightIdx < n - 1
      ? interpCrossingHz(
          freqsHz[rightIdx],
          s21Db[rightIdx],
          freqsHz[rightIdx + 1],
          s21Db[rightIdx + 1],
          thresholdDb
        )
      : freqsHz[n - 1];

  const bwHz = Math.max(0, fHighHz - fLowHz);
  const centerFreqHz = fLowHz > 0 && fHighHz > 0 ? Math.sqrt(fLowHz * fHighHz) : (fLowHz + fHighHz) / 2;
  const qFactor = bwHz > 0 ? centerFreqHz / bwHz : null;

  let stopFloor = Infinity;
  for (let i = 0; i < n; i++) {
    if (i < leftIdx || i > rightIdx) {
      if (s21Db[i] < stopFloor) stopFloor = s21Db[i];
    }
  }
  if (!Number.isFinite(stopFloor)) stopFloor = minDb;

  const passbandRippleDb = computeInnerRipple(freqsHz, s21Db, fLowHz, fHighHz, 0.6);

  // Peor S11 dentro del núcleo de la banda pasante (60% central o banda completa si pocos puntos)
  const innerMargin = bwHz * 0.2;
  let passbandS11Db = worstS11InPredicate(
    s11Db,
    (i) => freqsHz[i] >= fLowHz + innerMargin && freqsHz[i] <= fHighHz - innerMargin
  );
  if (passbandS11Db === null) {
    passbandS11Db = worstS11InPredicate(s11Db, (i) => i >= leftIdx && i <= rightIdx);
  }

  return {
    type: 'band-pass',
    freqsHz,
    s21Db,
    s11Db,
    peakDb,
    peakFreqHz: freqsHz[peakIndex],
    peakIndex,
    meanDb,
    minDb,
    minFreqHz: freqsHz[minIndex],
    thresholdDb,
    insertionLossDb: Math.max(0, -peakDb),
    fLowHz,
    fHighHz,
    bwHz,
    centerFreqHz,
    qFactor,
    notchFreqHz: null,
    notchDepthDb: null,
    stopbandDb: Math.max(0, peakDb - stopFloor),
    stopbandFloorDb: stopFloor,
    passbandRippleDb,
    passbandS11Db,
    passbandReturnLossDb: passbandS11Db !== null ? -passbandS11Db : null,
  };
}

/* ==================== Gráfico Dedicado FilterChart (Canvas 2D HiDPI) ==================== */

function setupFilterHiDPI(canvas) {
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

export class FilterChart {
  constructor(canvas, { zoomState = null, onZoomChange = null } = {}) {
    this.canvas = canvas;
    this.onZoomChange = onZoomChange;
    this.points = [];
    this.analysis = null;
    this.showS11 = true;
    this.freqRange = { startHz: 13e6, stopHz: 15.4e6 };
    this.hoverIndex = null;
    this.pinnedIndex = null;

    this.zoom =
      zoomState instanceof ChartZoomState
        ? zoomState
        : new ChartZoomState({ startHz: 13e6, stopHz: 15.4e6, autoY: true });
    this.zoom.subscribe((z) => {
      if (typeof this.onZoomChange === 'function') this.onZoomChange(z);
      this.render();
    });

    this._drag = null;
    this._suppressNextClick = false;
    this._suppressContextUntil = 0;
    this._lastPinBoxRect = null;
    this._lastHoverBoxRect = null;
    this._plotRect = { x: 56, y: 36, w: 300, h: 200 };

    this._bindEvents();
    this._observeResize();
  }

  setData(points, analysis, freqRange = null, { preserveZoom = true } = {}) {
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

    const fullStart =
      this.points.length >= 2 ? this.points[0].freqHz : this.freqRange.startHz;
    const fullStop =
      this.points.length >= 2
        ? this.points[this.points.length - 1].freqHz
        : this.freqRange.stopHz;
    if (Number.isFinite(fullStart) && Number.isFinite(fullStop) && fullStop > fullStart) {
      this.zoom.setBounds(fullStart, fullStop, { preserveZoom });
    }

    if (this.pinnedIndex !== null && this.pinnedIndex >= this.points.length) {
      this.pinnedIndex = null;
    }
    this.render();
  }

  resetZoom() {
    this._drag = null;
    const changed = this.zoom.reset();
    if (!changed) this.render();
    return changed;
  }

  isZoomed() {
    return this.zoom.zoomed;
  }

  _getVisibleFreqRange() {
    const fullStart =
      this.points.length >= 2 ? this.points[0].freqHz : this.freqRange.startHz;
    const fullStop =
      this.points.length >= 2
        ? this.points[this.points.length - 1].freqHz
        : this.freqRange.stopHz;
    const zr = this.zoom.getRange();
    if (zr.zoomed && zr.stopHz > zr.startHz) {
      return { fStart: zr.startHz, fStop: zr.stopHz, fullStart, fullStop, zoomed: true };
    }
    return { fStart: fullStart, fStop: fullStop, fullStart, fullStop, zoomed: false };
  }

  setShowS11(show) {
    this.showS11 = Boolean(show);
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
    const getLocalPos = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };

    const clampPlotX = (x) => {
      const p = this._plotRect;
      return Math.min(p.x + p.w, Math.max(p.x, x));
    };

    const finishDrag = () => {
      const drag = this._drag;
      if (!drag) return;
      this._drag = null;
      this.canvas.style.cursor = 'crosshair';

      const p = this._plotRect;
      if (drag.kind === 'box' && drag.moved && p.w > 0) {
        this._suppressNextClick = true;
        const xA = clampPlotX(drag.startX);
        const xB = clampPlotX(drag.currX);
        const fracA = (xA - p.x) / p.w;
        const fracB = (xB - p.x) / p.w;
        this.zoom.zoomToBox(fracA, fracB);
      } else if (drag.kind === 'pan' && drag.moved) {
        this._suppressNextClick = true;
        if (drag.button === 2) {
          this._suppressContextUntil = Date.now() + 300;
        }
        this.render();
      }
    };

    this.canvas.addEventListener('mousedown', (e) => {
      // Fresh mouse press never inherits a stale click suppression from an earlier off-canvas drag
      this._suppressNextClick = false;

      const { x, y } = getLocalPos(e);
      const p = this._plotRect;
      if (x < p.x - 6 || x > p.x + p.w + 6 || y < p.y || y > p.y + p.h) return;

      const { fStart, fStop, fullStart, fullStop, zoomed } = this._getVisibleFreqRange();
      if (!Number.isFinite(fullStart) || !Number.isFinite(fullStop) || fullStop <= fullStart) {
        return;
      }

      const isPanGesture = e.button === 2 || e.button === 1 || (e.button === 0 && e.shiftKey);
      if (isPanGesture) {
        if (!zoomed) return;
        if (typeof e.preventDefault === 'function') e.preventDefault();
        this._drag = {
          kind: 'pan',
          button: e.button,
          startX: x,
          currX: x,
          moved: false,
          panStartHz: fStart,
          panStopHz: fStop,
          startSpanHz: fStop - fStart,
        };
        this.canvas.style.cursor = 'grabbing';
        this.hoverIndex = null;
        return;
      }

      if (e.button === 0) {
        this._drag = {
          kind: 'box',
          button: 0,
          startX: clampPlotX(x),
          currX: clampPlotX(x),
          moved: false,
        };
      }
    });

    const onWindowMouseMove = (e) => {
      const drag = this._drag;
      if (!drag) return;
      const { x } = getLocalPos(e);
      const p = this._plotRect;

      if (drag.kind === 'box') {
        const clampedX = clampPlotX(x);
        if (!drag.moved && isBoxZoomDrag(drag.startX, clampedX, BOX_ZOOM_DRAG_THRESHOLD_PX)) {
          drag.moved = true;
          this.canvas.style.cursor = 'col-resize';
          this.hoverIndex = null;
        }
        if (drag.moved) {
          drag.currX = clampedX;
          this.render();
        }
      } else if (drag.kind === 'pan' && p.w > 0) {
        const dx = x - drag.startX;
        if (!drag.moved && Math.abs(dx) > 2) {
          drag.moved = true;
        }
        if (drag.moved) {
          drag.currX = x;
          const shiftHz = -(dx / p.w) * drag.startSpanHz;
          const span = drag.startSpanHz;
          let nextStart = drag.panStartHz + shiftHz;
          let nextStop = nextStart + span;
          if (nextStart < this.zoom.fullStartHz) {
            nextStart = this.zoom.fullStartHz;
            nextStop = Math.min(this.zoom.fullStopHz, nextStart + span);
          } else if (nextStop > this.zoom.fullStopHz) {
            nextStop = this.zoom.fullStopHz;
            nextStart = Math.max(this.zoom.fullStartHz, nextStop - span);
          }
          this.zoom._applyRange(nextStart, nextStop);
        }
      }
    };

    const onWindowMouseUp = () => {
      if (this._drag) finishDrag();
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('mousemove', onWindowMouseMove);
      window.addEventListener('mouseup', onWindowMouseUp);
    }

    this.canvas.addEventListener('mousemove', (e) => {
      if (this._drag && this._drag.moved) return;
      if (e.shiftKey && this.zoom.zoomed) {
        this.canvas.style.cursor = 'grab';
      } else {
        this.canvas.style.cursor = 'crosshair';
      }
      if (this.points.length === 0) return;
      const idx = this._clientXToIndex(e.clientX);
      if (idx !== this.hoverIndex) {
        this.hoverIndex = idx;
        this.render();
      }
    });

    this.canvas.addEventListener('mouseleave', () => {
      if (this._drag && this._drag.moved) return;
      this.canvas.style.cursor = 'crosshair';
      if (this.hoverIndex !== null) {
        this.hoverIndex = null;
        this.render();
      }
    });

    this.canvas.addEventListener('click', (e) => {
      if (this._suppressNextClick) {
        this._suppressNextClick = false;
        return;
      }
      if (this.points.length === 0) return;
      const idx = this._clientXToIndex(e.clientX);
      if (idx === null || (this.pinnedIndex !== null && Math.abs(idx - this.pinnedIndex) <= 1)) {
        this.pinnedIndex = null;
      } else {
        this.pinnedIndex = idx;
      }
      this.render();
    });

    this.canvas.addEventListener('contextmenu', (e) => {
      if (Date.now() < this._suppressContextUntil || this.zoom.zoomed) {
        e.preventDefault();
      }
    });

    this.canvas.addEventListener('dblclick', (e) => {
      if (this.zoom.zoomed) {
        e.preventDefault();
        this.resetZoom();
        return;
      }
      this.pinnedIndex = null;
      this.render();
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        // Always prevent page scrolling while pointer is over the RF canvas
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const p = this._plotRect;
        if (x < p.x - 10 || x > p.x + p.w + 10) return;

        const { fullStart, fullStop } = this._getVisibleFreqRange();
        if (!Number.isFinite(fullStart) || !Number.isFinite(fullStop) || fullStop <= fullStart) {
          return;
        }
        if (this.zoom.fullStopHz <= this.zoom.fullStartHz) {
          this.zoom.setBounds(fullStart, fullStop, { preserveZoom: false });
        }

        const frac = clamp((x - p.x) / Math.max(1, p.w), 0, 1);
        const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        if (delta === 0) return;

        if (e.shiftKey) {
          this.zoom.panByFraction((delta > 0 ? 1 : -1) * 0.15);
        } else {
          const factor = delta < 0 ? 0.8 : 1.25;
          this.zoom.zoomAtFraction(frac, factor);
        }
      },
      { passive: false }
    );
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
    const { fStart, fStop } = this._getVisibleFreqRange();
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
    const { ctx, width, height } = setupFilterHiDPI(this.canvas);
    const pal = getChartTheme();

    ctx.fillStyle = pal.outerBg;
    ctx.fillRect(0, 0, width, height);

    const padLeft = 56;
    const padRight = 22;
    const padTop = 36;
    const padBottom = 46;
    const plotW = Math.max(40, width - padLeft - padRight);
    const plotH = Math.max(40, height - padTop - padBottom);
    this._plotRect = { x: padLeft, y: padTop, w: plotW, h: plotH };

    const { fStart, fStop, zoomed } = this._getVisibleFreqRange();
    const fSpan = Math.max(1, fStop - fStart);

    let dbTop = 5;
    let dbBottom = -80;
    if (this.analysis) {
      let maxVal = -Infinity;
      let minVal = Infinity;
      let visCount = 0;
      const freqs = this.analysis.freqsHz;
      for (let i = 0; i < freqs.length; i++) {
        if (zoomed && this.zoom.autoY && (freqs[i] < fStart || freqs[i] > fStop)) continue;
        const v21 = this.analysis.s21Db[i];
        if (v21 > maxVal) maxVal = v21;
        if (v21 < minVal) minVal = v21;
        if (this.showS11 && this.analysis.s11Db[i] !== null) {
          const v11 = this.analysis.s11Db[i];
          if (v11 > maxVal) maxVal = v11;
          if (v11 < minVal) minVal = v11;
        }
        visCount++;
      }
      if (visCount < 2) {
        maxVal = this.analysis.peakDb;
        minVal = this.analysis.minDb;
      }
      if (maxVal > 4.5) dbTop = 10;
      if (minVal < -75) dbBottom = -100;
      else if (minVal < -55) dbBottom = -80;
      else if (zoomed && minVal > -35) dbBottom = -40;
      else dbBottom = -60;
    }

    const freqToX = (hz) => padLeft + ((hz - fStart) / fSpan) * plotW;
    const dbToY = (db) => {
      const clamped = clamp(db, dbBottom, dbTop);
      const frac = (clamped - dbBottom) / (dbTop - dbBottom);
      return padTop + (1 - frac) * plotH;
    };

    // Fondo del plot
    ctx.fillStyle = pal.plotBg;
    ctx.fillRect(padLeft, padTop, plotW, plotH);

    // Sombreado de banda pasante (o notch)
    if (this.analysis) {
      this._drawPassbandShade(ctx, padLeft, padTop, plotW, plotH, freqToX, pal);
    }

    // Rejillas Y / X
    this._drawYGrid(ctx, padLeft, padTop, plotW, plotH, dbTop, dbBottom, dbToY, pal);
    this._drawXGrid(ctx, padLeft, padTop, plotW, plotH, fStart, fStop, freqToX, pal);

    ctx.strokeStyle = pal.plotBorder;
    ctx.lineWidth = 1;
    ctx.strokeRect(padLeft + 0.5, padTop + 0.5, plotW - 1, plotH - 1);

    // Leyenda superior
    this._drawLegend(ctx, padLeft, 18, pal);

    if (zoomed) {
      const zTxt = `ZOOM ${(fStart / 1e6).toFixed(2)}–${(fStop / 1e6).toFixed(2)} MHz`;
      ctx.save();
      ctx.font = `700 10px ${FONT_MONO}`;
      const zw = ctx.measureText(zTxt).width + 12;
      // Leave room on top-right for the compact Reset Zoom overlay pill
      const zx = Math.max(padLeft + 130, padLeft + plotW - zw - 118);
      const zy = 9;
      ctx.fillStyle = pal.zoomBadgeBg;
      ctx.strokeStyle = pal.zoomBadgeBorder;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(zx, zy, zw, 18, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = pal.zoomBadgeText;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(zTxt, zx + zw / 2, zy + 9.5);
      ctx.restore();
    }

    if (!this.analysis || this.points.length < 2) {
      ctx.fillStyle = pal.textMuted;
      ctx.font = `500 13px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(t('filter.emptyHint'), padLeft + plotW / 2, padTop + plotH / 2);
      return;
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(padLeft, padTop, plotW, plotH);
    ctx.clip();

    // Línea 0 dB de referencia
    const y0 = Math.round(dbToY(0)) + 0.5;
    ctx.save();
    ctx.strokeStyle = pal.dbZeroLine;
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padLeft, y0);
    ctx.lineTo(padLeft + plotW, y0);
    ctx.stroke();
    ctx.restore();

    // 1) Línea horizontal -3.01 dB (solo línea punteada, detrás de las trazas)
    let y3Line = null;
    if (this.analysis.type !== 'flat') {
      y3Line = Math.round(dbToY(this.analysis.thresholdDb)) + 0.5;
      ctx.save();
      ctx.strokeStyle = pal.vswrRefLine;
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(padLeft, y3Line);
      ctx.lineTo(padLeft + plotW, y3Line);
      ctx.stroke();
      ctx.restore();
    }

    // 2) Líneas verticales punteadas fL, fH y fNotch (detrás de las trazas)
    this._drawCutoffLines(ctx, padLeft, padTop, plotW, plotH, freqToX, pal);

    // 3) Traza S11 (dB) opcional
    if (this.showS11) {
      this._drawCurve(ctx, this.analysis.freqsHz, this.analysis.s11Db, freqToX, dbToY, pal.s11, 1.7);
    }

    // 4) Traza principal S21 (dB)
    this._drawCurve(ctx, this.analysis.freqsHz, this.analysis.s21Db, freqToX, dbToY, pal.s21, 2.3);

    // 5) Etiquetas opacas (-3 dB, fL, fH, fNotch) SIEMPRE por encima de las curvas
    if (y3Line !== null) {
      this._drawThresholdPill(ctx, padLeft, padTop, plotW, plotH, y3Line, pal);
    }
    this._drawCutoffPills(ctx, padLeft, padTop, plotW, plotH, freqToX, pal);

    // 6) Pinned marker + live hover tracking crosshair rendered independently in parallel
    const isDragging = Boolean(this._drag && this._drag.moved);
    const hasPin =
      this.pinnedIndex !== null && this.pinnedIndex >= 0 && this.pinnedIndex < this.points.length;
    const hasHover =
      !isDragging &&
      this.hoverIndex !== null &&
      this.hoverIndex >= 0 &&
      this.hoverIndex < this.points.length;

    const drawFilterDots = (x, db21Val, db11Val, pinnedStyle = false) => {
      const drawDot = (y, color) => {
        if (pinnedStyle) {
          ctx.beginPath();
          ctx.arc(x, y, 7, 0, Math.PI * 2);
          ctx.fillStyle = pal.pinHalo;
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = pinnedStyle ? 1.8 : 1.5;
        ctx.strokeStyle = pinnedStyle ? pal.pin : pal.dotStroke;
        ctx.stroke();
      };
      if (this.showS11 && db11Val !== null) drawDot(dbToY(db11Val), pal.s11);
      drawDot(dbToY(db21Val), pal.s21);
    };

    this._lastPinBoxRect = null;
    this._lastHoverBoxRect = null;

    const extractPhaseDeg = (idx) => {
      const pt = this.points[idx];
      if (pt && pt.s21 && Number.isFinite(pt.s21.phaseDeg)) return pt.s21.phaseDeg;
      if (pt && Number.isFinite(pt.s21Re) && Number.isFinite(pt.s21Im)) {
        return (Math.atan2(pt.s21Im, pt.s21Re) * 180) / Math.PI;
      }
      return null;
    };

    // Layer 1: Pinned marker — ALWAYS draws its full readout box (PIN badge, Freq, S21, S11, Phase)
    let pinBoxRect = null;
    if (hasPin) {
      const pfHz = this.analysis.freqsHz[this.pinnedIndex];
      const pdb21 = this.analysis.s21Db[this.pinnedIndex];
      const pdb11 = this.analysis.s11Db[this.pinnedIndex];
      const pPhase = extractPhaseDeg(this.pinnedIndex);
      const px = freqToX(pfHz);

      if (px >= padLeft && px <= padLeft + plotW) {
        ctx.save();
        ctx.strokeStyle = pal.pinLine;
        ctx.setLineDash([4, 3]);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(px, padTop);
        ctx.lineTo(px, padTop + plotH);
        ctx.stroke();
        ctx.restore();

        drawFilterDots(px, pdb21, pdb11, true);

        if (!isDragging) {
          pinBoxRect = this._drawFloatingReadout(
            ctx,
            pfHz,
            pdb21,
            pdb11,
            pPhase,
            px,
            true,
            [],
            pal
          );
          this._lastPinBoxRect = pinBoxRect;
        }
      }
    }

    // Layer 2: Live hover crosshair + full dynamic floating readout (auto-avoids PIN box)
    if (hasHover && (!hasPin || this.hoverIndex !== this.pinnedIndex)) {
      const fHz = this.analysis.freqsHz[this.hoverIndex];
      const db21 = this.analysis.s21Db[this.hoverIndex];
      const db11 = this.analysis.s11Db[this.hoverIndex];
      const hPhase = extractPhaseDeg(this.hoverIndex);
      const cx = freqToX(fHz);

      if (cx >= padLeft && cx <= padLeft + plotW) {
        ctx.save();
        ctx.strokeStyle = pal.cursorLine;
        ctx.setLineDash([4, 3]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx, padTop);
        ctx.lineTo(cx, padTop + plotH);
        ctx.stroke();
        ctx.restore();

        drawFilterDots(cx, db21, db11, false);
        const hoverAvoid = pinBoxRect ? [pinBoxRect] : [];
        this._lastHoverBoxRect = this._drawFloatingReadout(
          ctx,
          fHz,
          db21,
          db11,
          hPhase,
          cx,
          false,
          hoverAvoid,
          pal
        );
      }
    }

    // 7) Box Zoom semi-transparent selection overlay
    if (this._drag && this._drag.kind === 'box' && this._drag.moved) {
      const x1 = Math.min(this._drag.startX, this._drag.currX);
      const x2 = Math.max(this._drag.startX, this._drag.currX);
      const bw = Math.max(1, x2 - x1);
      ctx.save();
      ctx.fillStyle = pal.zoomBoxFill;
      ctx.fillRect(x1, padTop, bw, plotH);
      ctx.strokeStyle = pal.zoomBoxBorder;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(x1 + 0.5, padTop + 0.5, bw - 1, plotH - 1);

      const f1 = fStart + ((x1 - padLeft) / plotW) * fSpan;
      const f2 = fStart + ((x2 - padLeft) / plotW) * fSpan;
      const lbl = `${(f1 / 1e6).toFixed(3)} – ${(f2 / 1e6).toFixed(3)} MHz`;
      ctx.setLineDash([]);
      ctx.font = `700 10.5px ${FONT_MONO}`;
      const lw = ctx.measureText(lbl).width + 12;
      const lx = clamp((x1 + x2) / 2 - lw / 2, padLeft + 4, padLeft + plotW - lw - 4);
      const ly = padTop + 8;
      ctx.fillStyle = pal.tipBg;
      ctx.strokeStyle = pal.zoomBoxBorder;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(lx, ly, lw, 20, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = pal.tipHeader;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(lbl, lx + lw / 2, ly + 10.5);
      ctx.restore();
    }

    ctx.restore();
  }

  _drawPassbandShade(ctx, padLeft, padTop, plotW, plotH, freqToX, pal) {
    const a = this.analysis;
    if (!a || a.type === 'flat') return;

    let x1 = padLeft;
    let x2 = padLeft + plotW;
    let fill = pal.bwShade;

    if (a.type === 'band-pass' && a.fLowHz !== null && a.fHighHz !== null) {
      x1 = clamp(freqToX(a.fLowHz), padLeft, padLeft + plotW);
      x2 = clamp(freqToX(a.fHighHz), padLeft, padLeft + plotW);
    } else if (a.type === 'low-pass' && a.fHighHz !== null) {
      x1 = padLeft;
      x2 = clamp(freqToX(a.fHighHz), padLeft, padLeft + plotW);
    } else if (a.type === 'high-pass' && a.fLowHz !== null) {
      x1 = clamp(freqToX(a.fLowHz), padLeft, padLeft + plotW);
      x2 = padLeft + plotW;
    } else if (a.type === 'band-stop' && a.fLowHz !== null && a.fHighHz !== null) {
      x1 = clamp(freqToX(a.fLowHz), padLeft, padLeft + plotW);
      x2 = clamp(freqToX(a.fHighHz), padLeft, padLeft + plotW);
      fill = pal.name === 'daylight' ? 'rgba(180, 83, 9, 0.1)' : 'rgba(245, 158, 11, 0.1)';
    } else {
      return;
    }

    if (x2 > x1) {
      ctx.fillStyle = fill;
      ctx.fillRect(x1, padTop, x2 - x1, plotH);
    }
  }

  _opaquePillBg(pal) {
    return pal.name === 'daylight' ? 'rgba(255, 255, 255, 0.95)' : 'rgba(13, 17, 23, 0.94)';
  }

  _drawThresholdPill(ctx, padLeft, padTop, plotW, plotH, y3Line, pal) {
    const lbl = `−3 dB (${this.analysis.thresholdDb.toFixed(1)} dB)`;
    ctx.save();
    ctx.font = `600 10px ${FONT_MONO}`;
    const lw = ctx.measureText(lbl).width;
    const boxW = lw + 10;
    const boxH = 17;
    const bx = padLeft + 6;
    const by = clamp(y3Line + 4, padTop + 4, padTop + plotH - boxH - 4);

    ctx.fillStyle = this._opaquePillBg(pal);
    ctx.strokeStyle = pal.vswrRefLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, boxW, boxH, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = pal.vswrRefLabel;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(lbl, bx + 5, by + boxH / 2 + 0.5);
    ctx.restore();
  }

  _drawCutoffLines(ctx, padLeft, padTop, plotW, plotH, freqToX, pal) {
    const a = this.analysis;
    if (!a || a.type === 'flat') return;

    const lines = [];
    if (a.fLowHz !== null) lines.push({ hz: a.fLowHz, color: pal.res });
    if (a.fHighHz !== null) lines.push({ hz: a.fHighHz, color: pal.res });
    if (a.type === 'band-stop' && a.notchFreqHz !== null) {
      lines.push({ hz: a.notchFreqHz, color: pal.vswr });
    }

    for (const l of lines) {
      const x = freqToX(l.hz);
      if (x < padLeft || x > padLeft + plotW) continue;
      ctx.save();
      ctx.strokeStyle = l.color;
      ctx.globalAlpha = 0.65;
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, padTop + plotH);
      ctx.stroke();
      ctx.restore();
    }
  }

  _drawCutoffPills(ctx, padLeft, padTop, plotW, plotH, freqToX, pal) {
    const a = this.analysis;
    if (!a || a.type === 'flat') return;

    ctx.save();
    ctx.font = `600 10px ${FONT_MONO}`;
    const pillH = 18;
    const topRowY = padTop + 6;
    const pillBg = this._opaquePillBg(pal);
    const pills = [];

    const hasLow = a.fLowHz !== null;
    const hasHigh = a.fHighHz !== null;
    const xL = hasLow ? freqToX(a.fLowHz) : null;
    const xH = hasHigh ? freqToX(a.fHighHz) : null;
    const lblL = hasLow ? `fL ${(a.fLowHz / 1e6).toFixed(3)}` : '';
    const lblH = hasHigh ? `fH ${(a.fHighHz / 1e6).toFixed(3)}` : '';
    const wL = hasLow ? ctx.measureText(lblL).width + 10 : 0;
    const wH = hasHigh ? ctx.measureText(lblH).width + 10 : 0;

    if (hasLow && hasHigh && xL >= padLeft && xH <= padLeft + plotW) {
      const isNarrow = xH - xL < Math.max(wL, wH) + 14;
      let bxL;
      let bxH;
      let byL = topRowY;
      let byH = topRowY;

      if (isNarrow) {
        // Filtro estrecho: flanquea fL a la izquierda y fH a la derecha para no tapar la cresta
        bxL = clamp(xL - wL - 6, padLeft + 4, padLeft + plotW - wL - 4);
        bxH = clamp(xH + 6, padLeft + 4, padLeft + plotW - wH - 4);
        if (bxL + wL + 4 > bxH) {
          byH = topRowY + pillH + 4;
        }
      } else {
        bxL = clamp(xL - wL / 2, padLeft + 4, padLeft + plotW - wL - 4);
        bxH = clamp(xH - wH / 2, padLeft + 4, padLeft + plotW - wH - 4);
        if (bxL + wL + 4 > bxH) {
          byH = topRowY + pillH + 4;
        }
      }

      pills.push({ bx: bxL, by: byL, bw: wL, label: lblL, color: pal.res });
      pills.push({ bx: bxH, by: byH, bw: wH, label: lblH, color: pal.res });
    } else {
      if (hasLow && xL >= padLeft && xL <= padLeft + plotW) {
        const bx = clamp(xL - wL / 2, padLeft + 4, padLeft + plotW - wL - 4);
        pills.push({ bx, by: topRowY, bw: wL, label: lblL, color: pal.res });
      }
      if (hasHigh && xH >= padLeft && xH <= padLeft + plotW) {
        const bx = clamp(xH - wH / 2, padLeft + 4, padLeft + plotW - wH - 4);
        pills.push({ bx, by: topRowY, bw: wH, label: lblH, color: pal.res });
      }
    }

    if (a.type === 'band-stop' && a.notchFreqHz !== null) {
      const xN = freqToX(a.notchFreqHz);
      if (xN >= padLeft && xN <= padLeft + plotW) {
        const lblN = `fNotch ${(a.notchFreqHz / 1e6).toFixed(3)}`;
        const wN = ctx.measureText(lblN).width + 10;
        const bxN = clamp(xN - wN / 2, padLeft + 4, padLeft + plotW - wN - 4);
        let byN = topRowY;
        const hitsRow = (y) =>
          pills.some(
            (p) =>
              Math.abs(p.by - y) < pillH &&
              bxN < p.bx + p.bw + 4 &&
              bxN + wN + 4 > p.bx
          );
        while (hitsRow(byN) && byN + pillH + 4 < padTop + plotH - pillH) {
          byN += pillH + 4;
        }
        pills.push({ bx: bxN, by: byN, bw: wN, label: lblN, color: pal.vswr });
      }
    }

    for (const p of pills) {
      ctx.fillStyle = pillBg;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(p.bx, p.by, p.bw, pillH, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = p.color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.label, p.bx + p.bw / 2, p.by + pillH / 2 + 0.5);
    }

    ctx.restore();
  }

  _drawCurve(ctx, freqsHz, values, freqToX, dbToY, color, lineWidth) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < freqsHz.length; i++) {
      const v = values[i];
      if (v === null || !Number.isFinite(v)) {
        started = false;
        continue;
      }
      const x = freqToX(freqsHz[i]);
      const y = dbToY(v);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  _drawYGrid(ctx, padLeft, padTop, plotW, plotH, dbTop, dbBottom, dbToY, pal) {
    const dbStep = dbBottom <= -100 ? 20 : 10;
    const ticks = [];
    for (let db = dbBottom; db <= 0.001; db += dbStep) {
      ticks.push(db);
    }
    if (dbTop > 0 && Math.abs(dbToY(0) - dbToY(dbTop)) >= 13) {
      ticks.push(dbTop);
    }

    ctx.font = `500 11px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    for (const db of ticks) {
      const y = Math.round(dbToY(db)) + 0.5;
      ctx.strokeStyle = db === 0 ? pal.gridZeroDb : pal.gridLine;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.stroke();

      ctx.fillStyle = pal.dbAxis;
      ctx.fillText(db > 0 ? `+${db}` : `${db}`, padLeft - 8, y);
    }

    ctx.fillStyle = pal.dbAxis;
    ctx.font = `600 10px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText('dB', 14, padTop - 6);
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

  _drawLegend(ctx, xStart, yMid, pal) {
    const items = [{ label: 'S21 (dB)', color: pal.s21 }];
    if (this.showS11) items.push({ label: 'S11 (dB)', color: pal.s11 });

    let x = xStart;
    ctx.font = `600 11px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    for (const item of items) {
      ctx.fillStyle = item.color;
      ctx.fillRect(x, yMid - 2, 12, 3.5);
      x += 17;
      ctx.fillStyle = pal.textPrimary;
      ctx.fillText(item.label, x, yMid);
      x += ctx.measureText(item.label).width + 16;
    }
  }

  _drawFloatingReadout(ctx, freqHz, db21, db11, phaseDeg, cx, isPinned, avoidRects, pal) {
    const headerText = `${(freqHz / 1e6).toFixed(3)} MHz`;
    const pinBadge = isPinned ? 'PIN' : '';
    const rows = [{ label: 'S21', value: formatDb(db21), color: pal.s21 }];
    if (db11 !== null) {
      rows.push({ label: 'S11', value: formatDb(db11), color: pal.s11 });
    }
    if (phaseDeg !== null && Number.isFinite(phaseDeg)) {
      const sign = phaseDeg < 0 ? '−' : '+';
      rows.push({
        label: 'Phase',
        value: `${sign}${Math.abs(phaseDeg).toFixed(1)}°`,
        color: pal.textPrimary,
      });
    }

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

    const placed = placeFloatingBox(cx, boxW, boxH, this._plotRect, avoidRects, {
      margin: 6,
      offset: 12,
      preferredY: this._plotRect.y + 52,
      gap: 6,
    });
    const bx = placed.x;
    const by = placed.y;

    ctx.fillStyle = this._opaquePillBg(pal);
    ctx.strokeStyle = isPinned ? pal.tipPinBorder : pal.tipBorder;
    ctx.lineWidth = isPinned ? 1.4 : 1;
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
    return placed;
  }
}
