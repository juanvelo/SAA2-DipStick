/**
 * mode_multiband.js — Escáner secuencial de antenas multibanda y gráfico de barras HiDPI
 * para SAA2-DipStick Web VNA.
 *
 * Incluye:
 *  1) MULTIBAND_ALLOWED_NAMES & MULTIBAND_GROUP_PRESETS (HF All, EFHW, HF+6m, V/U).
 *  2) summarizeBandSweep(bandDef, samples): función pura y testeable que devuelve
 *     minVswr, resFreqHz, returnLossDb, R ± jX, bw15Hz, bw20Hz y estado
 *     ('EXCELLENT' <= 1.5, 'GOOD' <= 2.0, 'TUNER' <= 3.0, 'HIGH' > 3.0).
 *  3) MultiBandChart: gráfico de barras HiDPI en .canvas-wrap con líneas 1.5:1 / 2.0:1,
 *     tooltip interactivo, clic para abrir la banda en VNA y soporte Dark/Daylight.
 */

import { getChartTheme } from './charts.js';
import { getBandsForRegion, DEFAULT_ITU_REGION } from './bands.js';
import {
  enrichSample,
  analyzeSweep,
  computeVswrBandwidth,
  refineDipFrequency,
  formatVswr,
  formatDb,
  formatSpanHz,
} from './rf_math.js';
import { t } from './i18n.js';

export const MULTIBAND_ALLOWED_NAMES = Object.freeze([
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
  '70cm',
]);

export const MULTIBAND_GROUP_PRESETS = Object.freeze({
  hf_all: Object.freeze(['80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m']),
  efhw: Object.freeze(['40m', '20m', '15m', '10m']),
  hf_6m: Object.freeze(['80m', '40m', '30m', '20m', '17m', '15m', '12m', '10m', '6m']),
  vu: Object.freeze(['6m', '2m', '70cm']),
});

const FONT_MONO = 'ui-monospace, "Cascadia Mono", "JetBrains Mono", Consolas, monospace';
const FONT_SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

export function getMultiBandList(ituRegion = DEFAULT_ITU_REGION) {
  return getBandsForRegion(ituRegion).filter((b) => MULTIBAND_ALLOWED_NAMES.includes(b.name));
}

/**
 * Compara el conjunto actual de bandas seleccionadas contra todos los grupos preset.
 * Devuelve un mapa `{ [groupId]: boolean }` indicando cuál grupo coincide exactamente.
 */
export function resolveMultiBandPresetStates(
  selectedBands,
  presets = MULTIBAND_GROUP_PRESETS
) {
  const sel = selectedBands instanceof Set ? selectedBands : new Set(selectedBands || []);
  const states = {};
  for (const [groupId, bandList] of Object.entries(presets)) {
    states[groupId] =
      sel.size > 0 &&
      bandList.length === sel.size &&
      bandList.every((name) => sel.has(name));
  }
  return states;
}

/**
 * Aplica o desactiva (toggle) un grupo preset de bandas:
 * - Si el grupo ya coincide exactamente con la selección actual, vacía la selección (0 bandas).
 * - Si no coincide, selecciona exactamente las bandas de ese grupo.
 */
export function toggleMultiBandPreset(
  selectedBands,
  groupId,
  presets = MULTIBAND_GROUP_PRESETS
) {
  const preset = presets[groupId];
  const current = selectedBands instanceof Set ? selectedBands : new Set(selectedBands || []);
  if (!preset) return new Set(current);

  const states = resolveMultiBandPresetStates(current, presets);
  if (states[groupId]) {
    return new Set();
  }
  return new Set(preset);
}

/**
 * Comprueba si un par (startMHz, stopMHz) coincide con un preset de rango de frecuencia.
 */
export function matchesFreqPreset(startMHz, stopMHz, presetStartMHz, presetStopMHz) {
  return (
    Number.isFinite(startMHz) &&
    Number.isFinite(stopMHz) &&
    Number.isFinite(presetStartMHz) &&
    Number.isFinite(presetStopMHz) &&
    Math.abs(startMHz - presetStartMHz) < 1e-6 &&
    Math.abs(stopMHz - presetStopMHz) < 1e-6
  );
}

export function classifyBandVswr(minVswr) {
  if (!Number.isFinite(minVswr) || minVswr > 3.0) return 'HIGH';
  if (minVswr <= 1.5) return 'EXCELLENT';
  if (minVswr <= 2.0) return 'GOOD';
  return 'TUNER';
}

/**
 * Resume los resultados de un barrido S11 para una banda amateur concreta.
 *
 * @param {{ name: string, startHz: number, stopHz: number }} bandDef
 * @param {Array<object>} samples Muestras crudas o enriquecidas de la banda
 */
export function summarizeBandSweep(bandDef, samples) {
  if (!bandDef || !Array.isArray(samples) || samples.length < 2) {
    return null;
  }

  const enriched = samples.map((s) => (s && s.s11 ? s : enrichSample(s)));
  const analysis = analyzeSweep(enriched);
  if (!analysis || !analysis.minPoint) {
    return null;
  }

  const mp = analysis.minPoint;
  const refinedHz = refineDipFrequency(enriched, analysis.minIndex);
  const resFreqHz = Number.isFinite(refinedHz) ? refinedHz : mp.freqHz;

  const n = enriched.length;
  const freqsHz = new Float64Array(n);
  const vswrs = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    freqsHz[i] = enriched[i].freqHz;
    vswrs[i] = enriched[i].s11.vswr;
  }

  const bw15 = computeVswrBandwidth(freqsHz, vswrs, 1.5);
  const bw20 = computeVswrBandwidth(freqsHz, vswrs, 2.0);
  const minVswr = mp.s11.vswr;
  const status = classifyBandVswr(minVswr);

  return {
    bandName: bandDef.name,
    startHz: bandDef.startHz,
    stopHz: bandDef.stopHz,
    minVswr,
    resFreqHz,
    returnLossDb: mp.s11.returnLossDb,
    rOhm: mp.s11.r,
    xOhm: mp.s11.x,
    isOpen: mp.s11.isOpen,
    bw15Hz: bw15 ? bw15.bwHz : 0,
    bw20Hz: bw20 ? bw20.bwHz : 0,
    bw15Bounded: bw15 ? bw15.boundedLow && bw15.boundedHigh : false,
    bw20Bounded: bw20 ? bw20.boundedLow && bw20.boundedHigh : false,
    status,
    pointsCount: n,
  };
}

/* ==================== Gráfico de Barras MultiBandChart (Canvas 2D HiDPI) ==================== */

function setupMbHiDPI(canvas) {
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

export class MultiBandChart {
  constructor(canvas, { onSelectBand = null } = {}) {
    this.canvas = canvas;
    this.onSelectBand = onSelectBand;
    this.results = [];
    this.hoverIndex = null;
    this._bars = [];
    this._plotRect = { x: 48, y: 28, w: 300, h: 160 };

    this._bindEvents();
    this._observeResize();
  }

  setResults(results) {
    this.results = Array.isArray(results) ? results : [];
    if (this.hoverIndex !== null && this.hoverIndex >= this.results.length) {
      this.hoverIndex = null;
    }
    this.render();
  }

  resize() {
    this.render();
  }

  _bindEvents() {
    this.canvas.addEventListener('mousemove', (e) => {
      const idx = this._hitTestBar(e.clientX, e.clientY);
      this.canvas.style.cursor = idx !== null ? 'pointer' : 'default';
      if (idx !== this.hoverIndex) {
        this.hoverIndex = idx;
        this.render();
      }
    });

    this.canvas.addEventListener('mouseleave', () => {
      this.canvas.style.cursor = 'default';
      if (this.hoverIndex !== null) {
        this.hoverIndex = null;
        this.render();
      }
    });

    this.canvas.addEventListener('click', (e) => {
      const idx = this._hitTestBar(e.clientX, e.clientY);
      if (idx !== null && this.results[idx] && this.onSelectBand) {
        this.onSelectBand(this.results[idx]);
      }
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

  _hitTestBar(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    const p = this._plotRect;
    if (my < p.y || my > p.y + p.h + 20) return null;
    for (let i = 0; i < this._bars.length; i++) {
      const b = this._bars[i];
      if (mx >= b.hitX1 && mx <= b.hitX2) return i;
    }
    return null;
  }

  _statusColor(status, pal) {
    const isDaylight = pal.name === 'daylight';
    if (status === 'EXCELLENT') return isDaylight ? '#15803d' : '#22c55e';
    if (status === 'GOOD') return isDaylight ? '#0284c7' : '#38bdf8';
    if (status === 'TUNER') return isDaylight ? '#b45309' : '#f59e0b';
    return isDaylight ? '#dc2626' : '#ef4444';
  }

  render() {
    const { ctx, width, height } = setupMbHiDPI(this.canvas);
    const pal = getChartTheme();

    ctx.fillStyle = pal.outerBg;
    ctx.fillRect(0, 0, width, height);

    const padLeft = 48;
    const padRight = 18;
    const padTop = 30;
    const padBottom = 34;
    const plotW = Math.max(40, width - padLeft - padRight);
    const plotH = Math.max(40, height - padTop - padBottom);
    this._plotRect = { x: padLeft, y: padTop, w: plotW, h: plotH };
    this._bars = [];

    // Título superior
    ctx.fillStyle = pal.textPrimary;
    ctx.font = `600 11.5px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(t('mb.chartTitle'), padLeft, 15);

    ctx.fillStyle = pal.plotBg;
    ctx.fillRect(padLeft, padTop, plotW, plotH);

    // Escala Y: 1.0 a 5.0 (o 8.0 si hay barras moderadamente altas; barras > yMax se acotan)
    const yMin = 1.0;
    const yMax = 5.0;
    const yToPx = (v) => {
      const clamped = clamp(v, yMin, yMax);
      const frac = (clamped - yMin) / (yMax - yMin);
      return padTop + (1 - frac) * plotH;
    };

    // Rejilla horizontal
    const yTicks = [1, 1.5, 2, 3, 4, 5];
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
      ctx.fillText(v === 5 ? '5+' : v.toFixed(1), padLeft - 7, y);
    }

    ctx.strokeStyle = pal.plotBorder;
    ctx.lineWidth = 1;
    ctx.strokeRect(padLeft + 0.5, padTop + 0.5, plotW - 1, plotH - 1);

    // Líneas guía 1.5:1 y 2.0:1
    for (const ref of [
      { v: 1.5, label: '1.5:1', color: pal.resGuide, text: pal.res },
      { v: 2.0, label: '2.0:1', color: pal.vswrRefLine, text: pal.vswrRefLabel },
    ]) {
      const ry = Math.round(yToPx(ref.v)) + 0.5;
      ctx.save();
      ctx.strokeStyle = ref.color;
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(padLeft, ry);
      ctx.lineTo(padLeft + plotW, ry);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = ref.text;
      ctx.font = `600 9.5px ${FONT_MONO}`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(ref.label, padLeft + plotW - 5, ry - 2);
    }

    if (this.results.length === 0) {
      ctx.fillStyle = pal.textMuted;
      ctx.font = `500 13px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(t('mb.emptyHint'), padLeft + plotW / 2, padTop + plotH / 2);
      return;
    }

    const n = this.results.length;
    const slotW = plotW / n;
    const barW = Math.max(14, Math.min(48, Math.floor(slotW * 0.58)));
    const baseY = padTop + plotH;

    for (let i = 0; i < n; i++) {
      const r = this.results[i];
      const cx = padLeft + slotW * (i + 0.5);
      const bx = Math.round(cx - barW / 2);
      const topY = Math.round(yToPx(r.minVswr));
      const bh = Math.max(3, baseY - topY);
      const color = this._statusColor(r.status, pal);
      const isHover = this.hoverIndex === i;

      this._bars.push({
        cx,
        bx,
        topY,
        barW,
        hitX1: padLeft + slotW * i,
        hitX2: padLeft + slotW * (i + 1),
      });

      ctx.save();
      ctx.fillStyle = color;
      ctx.globalAlpha = isHover ? 1.0 : 0.85;
      ctx.beginPath();
      ctx.roundRect(bx, topY, barW, bh, [4, 4, 0, 0]);
      ctx.fill();

      if (isHover) {
        ctx.strokeStyle = pal.textPrimary;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.restore();

      // Etiqueta de VSWR encima de la barra
      const vTxt = r.minVswr >= 9.95 ? '>10' : r.minVswr.toFixed(2);
      ctx.font = `700 10px ${FONT_MONO}`;
      ctx.fillStyle = pal.textPrimary;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(vTxt, cx, Math.max(padTop + 12, topY - 3));

      // Nombre de la banda en el eje X
      ctx.font = `700 11px ${FONT_MONO}`;
      ctx.fillStyle = isHover ? pal.textPrimary : pal.textSecondary;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(r.bandName, cx, baseY + 8);
    }

    // Tooltip interactivo al pasar el cursor
    if (this.hoverIndex !== null && this.results[this.hoverIndex]) {
      this._drawTooltip(ctx, this.results[this.hoverIndex], this._bars[this.hoverIndex], pal);
    }
  }

  _drawTooltip(ctx, r, bar, pal) {
    const header = `${r.bandName} · ${(r.resFreqHz / 1e6).toFixed(3)} MHz`;
    const zTxt = r.isOpen
      ? t('metric.openImpedance')
      : `${r.rOhm.toFixed(1)} ${r.xOhm >= 0 ? '+' : '−'} j${Math.abs(r.xOhm).toFixed(1)} Ω`;

    const rows = [
      { label: 'VSWR', value: formatVswr(r.minVswr), color: this._statusColor(r.status, pal) },
      { label: 'RL', value: formatDb(r.returnLossDb, 1), color: pal.s11 },
      { label: 'Z', value: zTxt, color: pal.textPrimary },
      { label: 'BW 2:1', value: r.bw20Hz > 0 ? formatSpanHz(r.bw20Hz) : '--', color: pal.res },
    ];

    const padX = 9;
    const padY = 6;
    const headerH = 14;
    const dividerGap = 5;
    const rowH = 14;

    ctx.save();
    ctx.font = `700 10.5px ${FONT_MONO}`;
    const headerW = ctx.measureText(header).width;
    let maxL = 0;
    let maxV = 0;
    for (const row of rows) {
      ctx.font = `600 10px ${FONT_SANS}`;
      maxL = Math.max(maxL, ctx.measureText(row.label).width);
      ctx.font = `600 10px ${FONT_MONO}`;
      maxV = Math.max(maxV, ctx.measureText(row.value).width);
    }

    const boxW = Math.ceil(Math.max(headerW, maxL + 12 + maxV) + padX * 2);
    const boxH = Math.ceil(padY * 2 + headerH + dividerGap + rows.length * rowH);
    const { x: padLeft, y: padTop, w: plotW, h: plotH } = this._plotRect;

    let bx = bar.cx > padLeft + plotW / 2 ? bar.cx - boxW - 14 : bar.cx + 14;
    bx = clamp(bx, padLeft + 6, padLeft + plotW - boxW - 6);
    const by = clamp(padTop + 8, padTop + 4, padTop + plotH - boxH - 4);

    ctx.fillStyle = pal.tipBg;
    ctx.strokeStyle = pal.tipBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, boxW, boxH, 6);
    ctx.fill();
    ctx.stroke();

    ctx.font = `700 10.5px ${FONT_MONO}`;
    ctx.fillStyle = pal.tipHeader;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(header, bx + padX, by + padY + headerH / 2);

    const divY = Math.round(by + padY + headerH + dividerGap / 2) + 0.5;
    ctx.strokeStyle = pal.tipDivider;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(bx + padX, divY);
    ctx.lineTo(bx + boxW - padX, divY);
    ctx.stroke();

    let ry = by + padY + headerH + dividerGap + rowH / 2;
    for (const row of rows) {
      ctx.font = `600 10px ${FONT_SANS}`;
      ctx.fillStyle = pal.textSecondary;
      ctx.textAlign = 'left';
      ctx.fillText(row.label, bx + padX, ry);

      ctx.font = `600 10px ${FONT_MONO}`;
      ctx.fillStyle = row.color;
      ctx.textAlign = 'right';
      ctx.fillText(row.value, bx + boxW - padX, ry);
      ry += rowH;
    }

    ctx.restore();
  }
}
