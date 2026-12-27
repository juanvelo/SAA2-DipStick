/**
 * mode_choke.js — Evaluador de choques de modo común (S21) y gráfico dedicado HiDPI
 * para SAA2-DipStick Web VNA (método estándar serie G3TXQ / K9YC).
 *
 * Incluye:
 *  1) analyzeChokeS21(samples, z0 = 50, ituRegion = 2): calcula atenuación de modo común
 *     (-S21 dB), impedancia compleja serie Zcm = 2*Z0 * (1 - S21) / S21 (|Zcm|, Rcm, Xcm),
 *     pico de supresión y evaluación detallada por banda amateur (160m a 2m).
 *  2) ChokeChart: gráfico Canvas 2D HiDPI en .canvas-wrap con vistas 'atten' (dB) y
 *     'zcm' (|Zcm|/R/X en Ω), bandas ITU, líneas guía, cuadro flotante y Dark/Daylight.
 */

import { getChartTheme } from './charts.js';
import { getBandsForRegion, getVisibleBands, DEFAULT_ITU_REGION } from './bands.js';
import { t } from './i18n.js';

export const CHOKE_ATTEN_MAX_DB = 100.0;
export const CHOKE_Z_MAX_OHM = 200000.0;
export const CHOKE_EVAL_BANDS = Object.freeze([
  '160m',
  '80m',
  '60m',
  '40m',
  '30m',
  '20m',
  '17m',
  '15m',
  '12m',
  '10m',
  '6m',
  '2m',
]);

const FONT_MONO = 'ui-monospace, "Cascadia Mono", "JetBrains Mono", Consolas, monospace';
const FONT_SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

function extractS21Complex(pt) {
  if (pt && pt.s21 && Number.isFinite(pt.s21.re) && Number.isFinite(pt.s21.im)) {
    return { re: pt.s21.re, im: pt.s21.im };
  }
  if (pt && Number.isFinite(pt.s21Re) && Number.isFinite(pt.s21Im)) {
    return { re: pt.s21Re, im: pt.s21Im };
  }
  return { re: 0, im: 0 };
}

export function formatChokeOhm(ohm) {
  if (!Number.isFinite(ohm)) return '—';
  const abs = Math.abs(ohm);
  if (abs >= 1000) return `${(ohm / 1000).toFixed(2)} kΩ`;
  return `${ohm.toFixed(0)} Ω`;
}

/**
 * Clasifica la atenuación de un choque en una banda amateur:
 *  - GOOD     : >= 25 dB
 *  - MARGINAL : 15 .. < 25 dB
 *  - WEAK     : < 15 dB
 */
export function rateChokeAttenuation(attenDb) {
  if (!Number.isFinite(attenDb) || attenDb < 15) return 'WEAK';
  if (attenDb >= 25) return 'GOOD';
  return 'MARGINAL';
}

/**
 * Analiza un barrido S21 de un choque de modo común conectado en serie (Puerto 1 -> Choque -> Puerto 2).
 *
 * @param {Array<object>} samples Muestras ordenadas por frecuencia (crudas o enriquecidas)
 * @param {number} [z0=50] Impedancia característica del sistema (Ω)
 * @param {number} [ituRegion=2] Región ITU para límites de bandas amateur
 */
export function analyzeChokeS21(samples, z0 = 50, ituRegion = DEFAULT_ITU_REGION) {
  if (!Array.isArray(samples) || samples.length < 2) {
    return null;
  }

  const safeZ0 = Number.isFinite(z0) && z0 > 0 ? z0 : 50;
  const twoZ0 = 2 * safeZ0;
  const n = samples.length;

  const freqsHz = new Float64Array(n);
  const attenDb = new Float64Array(n);
  const zcmMag = new Float64Array(n);
  const rcmOhm = new Float64Array(n);
  const xcmOhm = new Float64Array(n);

  let peakIndex = 0;
  let peakAttenDb = -Infinity;

  for (let i = 0; i < n; i++) {
    const f = samples[i].freqHz;
    const { re, im } = extractS21Complex(samples[i]);
    const mag21 = Math.hypot(re, im);
    const s21Db = Math.max(-CHOKE_ATTEN_MAX_DB, 20 * Math.log10(Math.max(mag21, 1e-5)));
    const atten = clamp(-s21Db, 0, CHOKE_ATTEN_MAX_DB);

    // Zcm = 2 * Z0 * (1 - S21) / S21
    const denSq = re * re + im * im;
    let r;
    let x;
    let zMag;
    if (denSq < 1e-10) {
      r = CHOKE_Z_MAX_OHM;
      x = 0;
      zMag = CHOKE_Z_MAX_OHM;
    } else {
      const numRe = 1 - re;
      const numIm = -im;
      const rRaw = (twoZ0 * (numRe * re + numIm * im)) / denSq;
      const xRaw = (twoZ0 * (numIm * re - numRe * im)) / denSq;
      r = clamp(rRaw, -CHOKE_Z_MAX_OHM, CHOKE_Z_MAX_OHM);
      x = clamp(xRaw, -CHOKE_Z_MAX_OHM, CHOKE_Z_MAX_OHM);
      zMag = Math.min(CHOKE_Z_MAX_OHM, Math.hypot(r, x));
    }

    freqsHz[i] = f;
    attenDb[i] = atten;
    zcmMag[i] = zMag;
    rcmOhm[i] = r;
    xcmOhm[i] = x;

    if (atten > peakAttenDb) {
      peakAttenDb = atten;
      peakIndex = i;
    }
  }

  const peakFreqHz = freqsHz[peakIndex];
  const peakZcmOhm = zcmMag[peakIndex];
  const peakRcmOhm = rcmOhm[peakIndex];
  const peakXcmOhm = xcmOhm[peakIndex];
  const peakCharacter = Math.abs(peakRcmOhm) >= Math.abs(peakXcmOhm) ? 'Resistive' : 'Reactive';

  // Evaluación por banda amateur (160m a 2m) dentro del rango barrido
  const fStart = freqsHz[0];
  const fStop = freqsHz[n - 1];
  const regionBands = getBandsForRegion(ituRegion).filter((b) =>
    CHOKE_EVAL_BANDS.includes(b.name)
  );

  const bandResults = [];
  for (const band of regionBands) {
    if (band.stopHz < fStart || band.startHz > fStop) continue;

    let minAtten = Infinity;
    let sumAtten = 0;
    let sumZ = 0;
    let sumR = 0;
    let sumAbsX = 0;
    let count = 0;

    for (let i = 0; i < n; i++) {
      if (freqsHz[i] >= band.startHz && freqsHz[i] <= band.stopHz) {
        if (attenDb[i] < minAtten) minAtten = attenDb[i];
        sumAtten += attenDb[i];
        sumZ += zcmMag[i];
        sumR += rcmOhm[i];
        sumAbsX += Math.abs(xcmOhm[i]);
        count++;
      }
    }

    // Si la banda es estrecha y cayó entre dos puntos de muestreo, toma el punto más cercano al centro
    if (count === 0) {
      const midHz = (band.startHz + band.stopHz) / 2;
      if (midHz >= fStart && midHz <= fStop) {
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < n; i++) {
          const d = Math.abs(freqsHz[i] - midHz);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = i;
          }
        }
        minAtten = attenDb[bestIdx];
        sumAtten = attenDb[bestIdx];
        sumZ = zcmMag[bestIdx];
        sumR = rcmOhm[bestIdx];
        sumAbsX = Math.abs(xcmOhm[bestIdx]);
        count = 1;
      }
    }

    if (count === 0) continue;

    const meanAttenDb = sumAtten / count;
    const meanZcmOhm = sumZ / count;
    const meanRcmOhm = sumR / count;
    const meanAbsXcmOhm = sumAbsX / count;
    const character = meanRcmOhm >= meanAbsXcmOhm ? 'Resistive' : 'Reactive';
    const rating = rateChokeAttenuation(minAtten);

    bandResults.push({
      band: band.name,
      startHz: band.startHz,
      stopHz: band.stopHz,
      minAttenDb: minAtten,
      meanAttenDb,
      meanZcmOhm,
      meanRcmOhm,
      meanAbsXcmOhm,
      character,
      rating,
      sampleCount: count,
    });
  }

  const bandsPassing = bandResults.filter((b) => b.rating === 'GOOD').length;

  return {
    z0: safeZ0,
    freqsHz,
    attenDb,
    zcmMag,
    rcmOhm,
    xcmOhm,
    peakIndex,
    peakFreqHz,
    peakAttenDb,
    peakZcmOhm,
    peakRcmOhm,
    peakXcmOhm,
    peakCharacter,
    bandResults,
    bandsPassing,
    bandsTotal: bandResults.length,
  };
}

/* ==================== Gráfico Dedicado ChokeChart (Canvas 2D HiDPI) ==================== */

function setupChokeHiDPI(canvas) {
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

export class ChokeChart {
  constructor(canvas) {
    this.canvas = canvas;
    this.points = [];
    this.analysis = null;
    this.viewMode = 'atten'; // 'atten' | 'zcm'
    this.ituRegion = DEFAULT_ITU_REGION;
    this.freqRange = { startHz: 1e6, stopHz: 30e6 };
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
    this.viewMode = mode === 'zcm' ? 'zcm' : 'atten';
    this.render();
  }

  setItuRegion(region) {
    this.ituRegion = region;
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
    const { ctx, width, height } = setupChokeHiDPI(this.canvas);
    const pal = getChartTheme();

    ctx.fillStyle = pal.outerBg;
    ctx.fillRect(0, 0, width, height);

    const padLeft = 60;
    const padRight = 22;
    const padTop = 34;
    const padBottom = 44;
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

    // Sombreado de bandas amateur ITU
    this._drawAmateurBands(ctx, padLeft, padTop, plotW, plotH, fStart, fStop, freqToX, pal);

    const isZcm = this.viewMode === 'zcm';
    let yMin = 0;
    let yMax = isZcm ? 5000 : 45;

    if (this.analysis && this.points.length >= 2) {
      if (isZcm) {
        let maxZ = 0;
        for (const z of this.analysis.zcmMag) {
          if (Number.isFinite(z) && z < 100000 && z > maxZ) maxZ = z;
        }
        if (maxZ <= 2500) yMax = 3000;
        else if (maxZ <= 5000) yMax = 6000;
        else if (maxZ <= 8500) yMax = 10000;
        else yMax = Math.ceil(maxZ / 2000) * 2000;
      } else {
        let maxA = 0;
        for (const a of this.analysis.attenDb) {
          if (Number.isFinite(a) && a > maxA) maxA = a;
        }
        if (maxA <= 38) yMax = 45;
        else if (maxA <= 55) yMax = 60;
        else yMax = 80;
      }
    }

    const valToY = (v) => {
      const clamped = clamp(v, yMin, yMax);
      const frac = (clamped - yMin) / Math.max(1e-6, yMax - yMin);
      return padTop + (1 - frac) * plotH;
    };

    this._drawYGrid(ctx, padLeft, padTop, plotW, plotH, yMin, yMax, isZcm, valToY, pal);
    this._drawXGrid(ctx, padLeft, padTop, plotW, plotH, fStart, fStop, freqToX, pal);

    ctx.strokeStyle = pal.plotBorder;
    ctx.lineWidth = 1;
    ctx.strokeRect(padLeft + 0.5, padTop + 0.5, plotW - 1, plotH - 1);

    this._drawLegend(ctx, padLeft, 17, isZcm, pal);

    if (!this.analysis || this.points.length < 2) {
      ctx.fillStyle = pal.textMuted;
      ctx.font = `500 13px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(t('choke.emptyHint'), padLeft + plotW / 2, padTop + plotH / 2);
      return;
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(padLeft, padTop, plotW, plotH);
    ctx.clip();

    // Líneas guía de referencia (20 dB / 30 dB o 1 kΩ / 3 kΩ)
    const guides = isZcm
      ? [
          { v: 1000, label: '1 kΩ', color: pal.vswrRefLine, text: pal.vswrRefLabel },
          { v: 3000, label: '3 kΩ', color: pal.resGuide, text: pal.res },
        ]
      : [
          { v: 20, label: '20 dB', color: pal.vswrRefLine, text: pal.vswrRefLabel },
          { v: 30, label: '30 dB', color: pal.resGuide, text: pal.res },
        ];

    for (const g of guides) {
      if (g.v >= yMax) continue;
      const gy = Math.round(valToY(g.v)) + 0.5;
      ctx.save();
      ctx.strokeStyle = g.color;
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(padLeft, gy);
      ctx.lineTo(padLeft + plotW, gy);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = g.text;
      ctx.font = `600 10px ${FONT_MONO}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(g.label, padLeft + 6, gy - 2);
    }

    if (isZcm) {
      const absX = Float64Array.from(this.analysis.xcmOhm, (v) => Math.abs(v));
      const posR = Float64Array.from(this.analysis.rcmOhm, (v) => Math.max(0, v));
      this._drawCurve(ctx, this.analysis.freqsHz, absX, freqToX, valToY, pal.s11, 1.5, [5, 4]);
      this._drawCurve(ctx, this.analysis.freqsHz, posR, freqToX, valToY, pal.res, 1.8);
      this._drawCurve(ctx, this.analysis.freqsHz, this.analysis.zcmMag, freqToX, valToY, pal.vswr, 2.3);
    } else {
      this._drawCurve(ctx, this.analysis.freqsHz, this.analysis.attenDb, freqToX, valToY, pal.s21, 2.3);
    }

    // Cursor + cuadro flotante (pin bloqueado ignora mousemove)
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

      const yVal = isZcm
        ? valToY(this.analysis.zcmMag[displayIdx])
        : valToY(this.analysis.attenDb[displayIdx]);

      ctx.beginPath();
      ctx.arc(cx, yVal, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = isZcm ? pal.vswr : pal.s21;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = pal.dotStroke;
      ctx.stroke();

      this._drawFloatingReadout(ctx, displayIdx, cx, isPinned, pal);
    }

    ctx.restore();
  }

  _drawAmateurBands(ctx, padLeft, padTop, plotW, plotH, fStart, fStop, freqToX, pal) {
    const visibleBands = getVisibleBands(fStart, fStop, this.ituRegion);
    if (visibleBands.length === 0) return;

    ctx.save();
    ctx.beginPath();
    ctx.rect(padLeft, padTop, plotW, plotH);
    ctx.clip();

    ctx.font = `600 9.5px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    for (const band of visibleBands) {
      const x1 = Math.max(padLeft, freqToX(band.startHz));
      const x2 = Math.min(padLeft + plotW, freqToX(band.stopHz));
      const bw = x2 - x1;
      if (bw < 1.5) continue;

      ctx.fillStyle = pal.bandFill;
      ctx.fillRect(x1, padTop, bw, plotH);
      ctx.strokeStyle = pal.bandEdge;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x1) + 0.5, padTop);
      ctx.lineTo(Math.round(x1) + 0.5, padTop + plotH);
      ctx.moveTo(Math.round(x2) + 0.5, padTop);
      ctx.lineTo(Math.round(x2) + 0.5, padTop + plotH);
      ctx.stroke();

      if (bw >= 20) {
        ctx.fillStyle = pal.bandText;
        ctx.fillText(band.name, (x1 + x2) / 2, padTop + 4);
      }
    }

    ctx.restore();
  }

  _drawCurve(ctx, freqsHz, values, freqToX, valToY, color, lineWidth, dash = null) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (dash) ctx.setLineDash(dash);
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

  _drawYGrid(ctx, padLeft, padTop, plotW, plotH, yMin, yMax, isZcm, valToY, pal) {
    const step = niceStep(yMax - yMin, 6);
    ctx.font = `500 10.5px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    for (let v = yMin; v <= yMax + step * 1e-4; v += step) {
      const y = Math.round(valToY(v)) + 0.5;
      ctx.strokeStyle = pal.gridLine;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.stroke();

      ctx.fillStyle = isZcm ? pal.vswrAxis : pal.dbAxis;
      const lbl = isZcm ? (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}`) : `${Math.round(v)}`;
      ctx.fillText(lbl, padLeft - 7, y);
    }

    ctx.fillStyle = isZcm ? pal.vswrAxis : pal.dbAxis;
    ctx.font = `600 10px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(isZcm ? 'Ω' : 'dB', 12, padTop - 5);
  }

  _drawXGrid(ctx, padLeft, padTop, plotW, plotH, fStart, fStop, freqToX, pal) {
    const startMHz = fStart / 1e6;
    const stopMHz = fStop / 1e6;
    const spanMHz = Math.max(1e-6, stopMHz - startMHz);
    const targetTicks = Math.max(4, Math.min(8, Math.floor(plotW / 90)));
    const stepMHz = niceStep(spanMHz, targetTicks);
    const firstTick = Math.ceil(startMHz / stepMHz) * stepMHz;
    const decimals = stepMHz < 0.1 ? 3 : stepMHz < 1 ? 2 : stepMHz < 10 ? 1 : 0;

    ctx.font = `500 10.5px ${FONT_MONO}`;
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
      ctx.fillText(f.toFixed(decimals), x, padTop + plotH + 6);
    }

    ctx.fillStyle = pal.textMuted;
    ctx.font = `600 10px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.fillText(t('chart.freqAxis'), padLeft + plotW / 2, padTop + plotH + 23);
  }

  _drawLegend(ctx, xStart, yMid, isZcm, pal) {
    const items = isZcm
      ? [
          { label: '|Zcm| (Ω)', color: pal.vswr },
          { label: 'R (Ω)', color: pal.res },
          { label: '|X| (Ω)', color: pal.s11 },
        ]
      : [{ label: t('choke.legendAtten'), color: pal.s21 }];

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
      x += ctx.measureText(item.label).width + 15;
    }
  }

  _drawFloatingReadout(ctx, idx, cx, isPinned, pal) {
    const a = this.analysis;
    const fHz = a.freqsHz[idx];
    const headerText = `${(fHz / 1e6).toFixed(3)} MHz`;
    const pinBadge = isPinned ? 'PINNED' : '';
    const xVal = a.xcmOhm[idx];
    const xSign = xVal >= 0 ? '+' : '−';

    const rows = [
      { label: 'Atten', value: `${a.attenDb[idx].toFixed(2)} dB`, color: pal.s21 },
      { label: '|Zcm|', value: formatChokeOhm(a.zcmMag[idx]), color: pal.vswr },
      { label: 'R', value: formatChokeOhm(a.rcmOhm[idx]), color: pal.res },
      { label: 'X', value: `${xSign}${formatChokeOhm(Math.abs(xVal))}`, color: pal.s11 },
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
    const by = clamp(padTop + 20, padTop + 6, padTop + plotH - boxH - 6);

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
