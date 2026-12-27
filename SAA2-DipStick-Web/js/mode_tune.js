/**
 * mode_tune.js — Modo de sintonización en una sola frecuencia (Tune Mode) para SAA2-DipStick Web VNA.
 * Incluye lógica pura testeable (clasificación de SWR, pasos de frecuencia, seguimiento de Best SWR,
 * buffer circular de historial) y el gráfico Canvas 2D HiDPI de historial en vivo.
 */

import { getChartTheme } from './charts.js';
import { t } from './i18n.js';

export const TUNE_HISTORY_MAX = 120;
export const TUNE_MIN_FREQ_HZ = 50e3;
export const TUNE_MAX_FREQ_HZ = 3000e6;
export const TUNE_METER_MIN_SWR = 1.0;
export const TUNE_METER_MAX_SWR = 5.0;

export const TUNE_STEPS_HZ = Object.freeze([10e3, 50e3, 100e3, 500e3, 1e6]);

const FONT_MONO = 'ui-monospace, "Cascadia Mono", "JetBrains Mono", Consolas, monospace';
const FONT_SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/**
 * Clasifica un valor de VSWR en tres estados visuales:
 *  - 'good' : VSWR <= 1.5
 *  - 'ok'   : 1.5 < VSWR <= 2.0
 *  - 'high' : VSWR > 2.0 (o no finito)
 */
export function classifySwr(vswr) {
  if (!Number.isFinite(vswr) || vswr > 2.0) return 'high';
  if (vswr <= 1.5) return 'good';
  return 'ok';
}

/**
 * Avanza o retrocede una frecuencia en Hz según el paso elegido, acotada al rango del SAA-2.
 */
export function stepFrequencyHz(
  currentHz,
  stepHz,
  direction,
  minHz = TUNE_MIN_FREQ_HZ,
  maxHz = TUNE_MAX_FREQ_HZ
) {
  const base = Number.isFinite(currentHz) ? currentHz : 146e6;
  const step = Number.isFinite(stepHz) && stepHz > 0 ? stepHz : 100e3;
  const dir = direction >= 0 ? 1 : -1;
  const next = Math.round(base + dir * step);
  return Math.max(minHz, Math.min(maxHz, next));
}

/**
 * Convierte VSWR al porcentaje horizontal del medidor (1.0 -> 0%, 5.0+ -> 100%).
 */
export function swrToMeterPercent(
  vswr,
  minSwr = TUNE_METER_MIN_SWR,
  maxSwr = TUNE_METER_MAX_SWR
) {
  if (!Number.isFinite(vswr)) return 100;
  const clamped = Math.min(maxSwr, Math.max(minSwr, vswr));
  return ((clamped - minSwr) / (maxSwr - minSwr)) * 100;
}

/**
 * Estado puro de Tune Mode: gestiona frecuencia objetivo, paso, mejor SWR alcanzado (Best)
 * y buffer circular de las últimas N lecturas.
 */
export class TuneTracker {
  constructor({
    freqHz = 146e6,
    stepHz = 100e3,
    maxHistory = TUNE_HISTORY_MAX,
  } = {}) {
    this.freqHz = Math.max(TUNE_MIN_FREQ_HZ, Math.min(TUNE_MAX_FREQ_HZ, Math.round(freqHz)));
    this.stepHz = Number.isFinite(stepHz) && stepHz > 0 ? stepHz : 100e3;
    this.maxHistory = Math.max(10, Math.round(maxHistory));
    this.bestSwr = Infinity;
    this.lastSample = null;
    this.history = [];
  }

  /**
   * Cambia la frecuencia objetivo. Reinicia el mejor SWR y limpia el historial.
   */
  setFrequency(nextHz) {
    if (!Number.isFinite(nextHz)) return this.freqHz;
    const clamped = Math.max(TUNE_MIN_FREQ_HZ, Math.min(TUNE_MAX_FREQ_HZ, Math.round(nextHz)));
    if (clamped !== this.freqHz) {
      this.freqHz = clamped;
      this.bestSwr = Infinity;
      this.history = [];
      this.lastSample = null;
    }
    return this.freqHz;
  }

  setStep(stepHz) {
    if (Number.isFinite(stepHz) && stepHz > 0) {
      this.stepHz = stepHz;
    }
    return this.stepHz;
  }

  step(direction) {
    const next = stepFrequencyHz(this.freqHz, this.stepHz, direction);
    return this.setFrequency(next);
  }

  /**
   * Reinicia la marca de mejor SWR alcanzado (sin borrar el historial de muestras).
   */
  resetBest() {
    if (this.lastSample && this.lastSample.s11 && Number.isFinite(this.lastSample.s11.vswr)) {
      this.bestSwr = this.lastSample.s11.vswr;
    } else {
      this.bestSwr = Infinity;
    }
    return this.bestSwr;
  }

  clearAll() {
    this.bestSwr = Infinity;
    this.history = [];
    this.lastSample = null;
  }

  /**
   * Registra una muestra enriquecida (con .s11.vswr) y actualiza Best y buffer circular.
   */
  recordSample(sample, timestamp = Date.now()) {
    if (!sample || !sample.s11) return null;
    const vswr = sample.s11.vswr;
    if (!Number.isFinite(vswr)) return null;

    this.lastSample = sample;
    if (vswr < this.bestSwr) {
      this.bestSwr = vswr;
    }

    this.history.push({
      ts: timestamp,
      vswr,
      s11Db: sample.s11.s11Db,
    });
    while (this.history.length > this.maxHistory) {
      this.history.shift();
    }

    return {
      vswr,
      status: classifySwr(vswr),
      bestSwr: this.bestSwr,
      meterPct: swrToMeterPercent(vswr),
      bestMeterPct: swrToMeterPercent(this.bestSwr),
      historyLength: this.history.length,
    };
  }
}

/* ==================== Gráfico de Historial SWR en Vivo (Canvas 2D HiDPI) ==================== */

function setupTuneHiDPI(canvas) {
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

export class TuneHistoryChart {
  constructor(canvas, { maxPoints = TUNE_HISTORY_MAX } = {}) {
    this.canvas = canvas;
    this.maxPoints = maxPoints;
    this.history = [];
    this.bestSwr = Infinity;
    this.freqHz = 146e6;
    this._observeResize();
  }

  setData({ history = [], bestSwr = Infinity, freqHz = this.freqHz } = {}) {
    this.history = history;
    this.bestSwr = bestSwr;
    this.freqHz = freqHz;
    this.render();
  }

  resize() {
    this.render();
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

  render() {
    const { ctx, width, height } = setupTuneHiDPI(this.canvas);
    const pal = getChartTheme();

    ctx.fillStyle = pal.outerBg;
    ctx.fillRect(0, 0, width, height);

    const padLeft = 48;
    const padRight = 18;
    const padTop = 30;
    const padBottom = 26;
    const plotW = Math.max(40, width - padLeft - padRight);
    const plotH = Math.max(40, height - padTop - padBottom);

    // Escala Y dinámica: 1.0–5.0 por defecto, sube a 10.0 si el historial reciente supera 4.8
    let maxVal = 0;
    for (const pt of this.history) {
      if (Number.isFinite(pt.vswr) && pt.vswr > maxVal) maxVal = pt.vswr;
    }
    const yMin = 1.0;
    const yMax = maxVal > 4.8 ? 10.0 : 5.0;
    const yToPx = (v) => {
      const clamped = Math.min(yMax, Math.max(yMin, v));
      const frac = (clamped - yMin) / (yMax - yMin);
      return padTop + (1 - frac) * plotH;
    };

    // Título superior
    ctx.fillStyle = pal.textPrimary;
    ctx.font = `600 11.5px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      `${t('tune.historyTitle')} · ${(this.freqHz / 1e6).toFixed(3)} MHz`,
      padLeft,
      15
    );

    if (Number.isFinite(this.bestSwr)) {
      ctx.fillStyle = pal.res;
      ctx.font = `600 11px ${FONT_MONO}`;
      ctx.textAlign = 'right';
      ctx.fillText(
        `${t('tune.bestShort')} ${this.bestSwr >= 99.99 ? '>99.99' : this.bestSwr.toFixed(2)}:1`,
        padLeft + plotW,
        15
      );
    }

    // Fondo del área de trazado
    ctx.fillStyle = pal.plotBg;
    ctx.fillRect(padLeft, padTop, plotW, plotH);

    // Rejilla horizontal
    const yTicks = yMax > 5 ? [1, 2, 4, 6, 8, 10] : [1, 1.5, 2, 3, 4, 5];
    ctx.font = `500 10.5px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    for (const v of yTicks) {
      const y = Math.round(yToPx(v)) + 0.5;
      ctx.strokeStyle = pal.gridLine;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.stroke();

      ctx.fillStyle = pal.textSecondary;
      ctx.fillText(v.toFixed(1), padLeft - 7, y);
    }

    // Rejilla vertical suave (4 divisiones)
    for (let i = 1; i < 4; i++) {
      const x = Math.round(padLeft + (plotW * i) / 4) + 0.5;
      ctx.strokeStyle = pal.gridLine;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, padTop + plotH);
      ctx.stroke();
    }

    // Borde del área de trazado
    ctx.strokeStyle = pal.plotBorder;
    ctx.lineWidth = 1;
    ctx.strokeRect(padLeft + 0.5, padTop + 0.5, plotW - 1, plotH - 1);

    // Etiqueta del eje X
    ctx.fillStyle = pal.textMuted;
    ctx.font = `600 10px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(
      t('tune.historyAxis', { count: this.history.length, max: this.maxPoints }),
      padLeft + plotW / 2,
      padTop + plotH + 7
    );

    ctx.save();
    ctx.beginPath();
    ctx.rect(padLeft, padTop, plotW, plotH);
    ctx.clip();

    // Línea de referencia VSWR 2.0:1
    const y2 = yToPx(2.0);
    ctx.save();
    ctx.strokeStyle = pal.vswrRefLine;
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(padLeft, y2);
    ctx.lineTo(padLeft + plotW, y2);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = pal.vswrRefLabel;
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText('VSWR 2.0:1', padLeft + 6, y2 - 3);

    // Línea de referencia del mejor SWR (Best)
    if (Number.isFinite(this.bestSwr) && this.bestSwr <= yMax) {
      const yBest = yToPx(this.bestSwr);
      ctx.save();
      ctx.strokeStyle = pal.res;
      ctx.globalAlpha = 0.65;
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(padLeft, yBest);
      ctx.lineTo(padLeft + plotW, yBest);
      ctx.stroke();
      ctx.restore();
    }

    if (this.history.length === 0) {
      ctx.fillStyle = pal.textMuted;
      ctx.font = `500 13px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(t('tune.emptyHint'), padLeft + plotW / 2, padTop + plotH / 2);
      ctx.restore();
      return;
    }

    // Curva de historial alineada a la derecha (scroll en vivo de derecha a izquierda)
    const n = this.history.length;
    const denom = Math.max(1, this.maxPoints - 1);
    const xForIdx = (idx) => {
      const slot = this.maxPoints - n + idx;
      return padLeft + (slot / denom) * plotW;
    };

    ctx.strokeStyle = pal.vswr;
    ctx.lineWidth = 2.2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = xForIdx(i);
      const y = yToPx(this.history[i].vswr);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Punto activo en la lectura más reciente con color según estado (GOOD/OK/HIGH)
    const last = this.history[n - 1];
    const lx = xForIdx(n - 1);
    const ly = yToPx(last.vswr);
    const st = classifySwr(last.vswr);
    const dotColor = st === 'good' ? pal.res : st === 'ok' ? pal.vswr : '#ef4444';

    ctx.beginPath();
    ctx.arc(lx, ly, 5, 0, Math.PI * 2);
    ctx.fillStyle = dotColor;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = pal.dotStroke;
    ctx.stroke();

    ctx.restore();
  }
}
