/**
 * charts.js — Renderizadores Canvas 2D HiDPI (devicePixelRatio) sin dependencias:
 *   1) CartesianChart: VSWR, S11 dB y S21 dB con doble eje Y, bandas ITU, banda VSWR<2:1,
 *      marcador de resonancia, traza de referencia, zoom/pan con rueda y cursor interactivo.
 *   2) SmithChart: Carta de Smith completa con círculos de resistencia constante,
 *      arcos de reactancia, círculo VSWR 2:1, trayectoria S11, etiquetas intuitivas y referencia.
 *   Soporta paletas Dark y Daylight (alto contraste bajo luz solar).
 */

import { formatVswr, formatDb } from './rf_math.js';
import { getVisibleBands, DEFAULT_ITU_REGION } from './bands.js';
import {
  ChartZoomState,
  BOX_ZOOM_DRAG_THRESHOLD_PX,
  isBoxZoomDrag,
  placeFloatingBox,
} from './chart_zoom.js';
import { t } from './i18n.js';

export const CHART_THEMES = Object.freeze({
  dark: Object.freeze({
    name: 'dark',
    outerBg: '#0b1017',
    plotBg: '#0e1520',
    plotBorder: '#253347',
    gridLine: '#1b2636',
    gridZeroDb: '#243449',
    textPrimary: '#cbd5e1',
    textSecondary: '#94a3b8',
    textMuted: '#64748b',
    vswr: '#f59e0b',
    vswrAxis: '#fbbf24',
    vswrRefLine: 'rgba(245, 158, 11, 0.42)',
    vswrRefLabel: 'rgba(245, 158, 11, 0.85)',
    s11: '#38bdf8',
    s21: '#34d399',
    dbAxis: '#7dd3fc',
    dbZeroLine: 'rgba(52, 211, 153, 0.34)',
    res: '#22c55e',
    resGuide: 'rgba(34, 197, 94, 0.38)',
    resBoxBg: 'rgba(11, 16, 23, 0.88)',
    resBoxBorder: 'rgba(34, 197, 94, 0.75)',
    resBoxText: '#86efac',
    bwShade: 'rgba(34, 197, 94, 0.08)',
    bandFill: 'rgba(56, 189, 248, 0.065)',
    bandEdge: 'rgba(56, 189, 248, 0.16)',
    bandText: 'rgba(125, 211, 252, 0.58)',
    cursor: '#f8fafc',
    cursorLine: 'rgba(248, 250, 252, 0.65)',
    cursorHalo: 'rgba(248, 250, 252, 0.2)',
    pin: '#a78bfa',
    pinLine: 'rgba(167, 139, 250, 0.75)',
    pinHalo: 'rgba(167, 139, 250, 0.22)',
    tipBg: 'rgba(11, 16, 23, 0.88)',
    tipBorder: 'rgba(56, 189, 248, 0.55)',
    tipPinBorder: 'rgba(167, 139, 250, 0.78)',
    tipHeader: '#f8fafc',
    tipDivider: 'rgba(148, 163, 184, 0.22)',
    dotStroke: '#0b1017',
    smithR1: 'rgba(56, 189, 248, 0.36)',
    smithGrid: '#1e2c40',
    smithX1: '#283950',
    smithXGrid: '#1b2738',
    smithAxis: '#2d4059',
    smithRim: '#334863',
    smithVswr2: 'rgba(245, 158, 11, 0.35)',
    smithCenter: 'rgba(56, 189, 248, 0.7)',
    smithReactLabel: '#7b8da6',
    smithStartStroke: '#93c5fd',
    smithHint: 'rgba(148, 163, 184, 0.72)',
    smithInductive: 'rgba(125, 211, 252, 0.62)',
    smithCapacitive: 'rgba(245, 158, 11, 0.62)',
    // Composite PNG/video snapshot header colors
    snapRootBg: '#070b10',
    snapHdrBg: '#0e141d',
    snapHdrBorder: '#25354b',
    snapHdrAccent: '#0ea5e9',
    snapHdrTitle: '#e6edf5',
    snapHdrMeta: '#7dd3fc',
    snapHdrRight: '#94a3b8',
    snapHdrDivider: '#1b2636',
    snapHdrDip: '#86efac',
    snapFrameBorder: '#1e2a3b',
    zoomBoxFill: 'rgba(56, 189, 248, 0.16)',
    zoomBoxBorder: 'rgba(56, 189, 248, 0.85)',
    zoomBadgeBg: 'rgba(14, 165, 233, 0.18)',
    zoomBadgeBorder: 'rgba(56, 189, 248, 0.72)',
    zoomBadgeText: '#bae6fd',
  }),
  daylight: Object.freeze({
    name: 'daylight',
    outerBg: '#ffffff',
    plotBg: '#f8fafc',
    plotBorder: '#94a3b8',
    gridLine: '#cbd5e1',
    gridZeroDb: '#94a3b8',
    textPrimary: '#0f172a',
    textSecondary: '#334155',
    textMuted: '#475569',
    vswr: '#b45309',
    vswrAxis: '#92400e',
    vswrRefLine: 'rgba(180, 83, 9, 0.55)',
    vswrRefLabel: '#92400e',
    s11: '#0369a1',
    s21: '#047857',
    dbAxis: '#0369a1',
    dbZeroLine: 'rgba(4, 120, 87, 0.45)',
    res: '#15803d',
    resGuide: 'rgba(21, 128, 61, 0.45)',
    resBoxBg: 'rgba(255, 255, 255, 0.94)',
    resBoxBorder: '#15803d',
    resBoxText: '#14532d',
    bwShade: 'rgba(21, 128, 61, 0.1)',
    bandFill: 'rgba(2, 132, 199, 0.08)',
    bandEdge: 'rgba(2, 132, 199, 0.24)',
    bandText: '#0369a1',
    cursor: '#0f172a',
    cursorLine: 'rgba(15, 23, 42, 0.65)',
    cursorHalo: 'rgba(15, 23, 42, 0.16)',
    pin: '#6d28d9',
    pinLine: 'rgba(109, 40, 217, 0.8)',
    pinHalo: 'rgba(109, 40, 217, 0.18)',
    tipBg: 'rgba(255, 255, 255, 0.93)',
    tipBorder: 'rgba(2, 132, 199, 0.65)',
    tipPinBorder: 'rgba(109, 40, 217, 0.78)',
    tipHeader: '#0f172a',
    tipDivider: 'rgba(100, 116, 139, 0.28)',
    dotStroke: '#ffffff',
    smithR1: 'rgba(3, 105, 161, 0.5)',
    smithGrid: '#cbd5e1',
    smithX1: '#94a3b8',
    smithXGrid: '#cbd5e1',
    smithAxis: '#64748b',
    smithRim: '#475569',
    smithVswr2: 'rgba(180, 83, 9, 0.5)',
    smithCenter: '#0369a1',
    smithReactLabel: '#334155',
    smithStartStroke: '#0369a1',
    smithHint: '#334155',
    smithInductive: '#0369a1',
    smithCapacitive: '#b45309',
    // Composite PNG/video snapshot header colors
    snapRootBg: '#eef2f6',
    snapHdrBg: '#ffffff',
    snapHdrBorder: '#94a3b8',
    snapHdrAccent: '#0284c7',
    snapHdrTitle: '#0f172a',
    snapHdrMeta: '#0369a1',
    snapHdrRight: '#334155',
    snapHdrDivider: '#cbd5e1',
    snapHdrDip: '#15803d',
    snapFrameBorder: '#94a3b8',
    zoomBoxFill: 'rgba(2, 132, 199, 0.16)',
    zoomBoxBorder: 'rgba(3, 105, 161, 0.9)',
    zoomBadgeBg: 'rgba(2, 132, 199, 0.12)',
    zoomBadgeBorder: '#0284c7',
    zoomBadgeText: '#0369a1',
  }),
});

export function getChartTheme() {
  const isDaylight =
    typeof document !== 'undefined' &&
    document.documentElement &&
    document.documentElement.dataset.theme === 'daylight';
  return isDaylight ? CHART_THEMES.daylight : CHART_THEMES.dark;
}

export const TRACE_COLORS = Object.freeze({
  vswr: CHART_THEMES.dark.vswr,
  s11: CHART_THEMES.dark.s11,
  s21: CHART_THEMES.dark.s21,
  res: CHART_THEMES.dark.res,
  cursor: CHART_THEMES.dark.cursor,
  pin: CHART_THEMES.dark.pin,
});

const FONT_MONO = 'ui-monospace, "Cascadia Mono", "JetBrains Mono", Consolas, monospace';
const FONT_SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

function setupHiDPI(canvas) {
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

/* ==================== 1. Gráfico Cartesiano (VSWR / S11 dB / S21 dB) ==================== */

export class CartesianChart {
  constructor(
    canvas,
    { onHoverIndex = null, onPinIndex = null, zoomState = null, onZoomChange = null } = {}
  ) {
    this.canvas = canvas;
    this.onHoverIndex = onHoverIndex;
    this.onPinIndex = onPinIndex;
    this.onZoomChange = onZoomChange;

    this.points = [];
    this.refPoints = null;
    this.analysis = null;
    this.visible = { vswr: true, s11: true, s21: true };
    this.activeIndex = null;
    this.pinnedIndex = null;
    this.freqRange = { startHz: 50e6, stopHz: 500e6 };
    this.showBands = true;
    this.ituRegion = DEFAULT_ITU_REGION;

    this.zoom =
      zoomState instanceof ChartZoomState
        ? zoomState
        : new ChartZoomState({ startHz: 50e6, stopHz: 500e6, autoY: true });
    this.zoom.subscribe((z) => {
      if (typeof this.onZoomChange === 'function') this.onZoomChange(z);
      this.render();
    });

    this._drag = null;
    this._suppressNextClick = false;
    this._suppressContextUntil = 0;
    this._lastPinBoxRect = null;
    this._lastHoverBoxRect = null;

    this._plotRect = { x: 56, y: 34, w: 300, h: 200 };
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

  setVisibleTraces(visible) {
    this.visible = { ...this.visible, ...visible };
    this.render();
  }

  setCursor(activeIndex, pinnedIndex = this.pinnedIndex) {
    this.activeIndex = activeIndex;
    this.pinnedIndex = pinnedIndex;
    this.render();
  }

  setReference(refPoints) {
    this.refPoints = refPoints && refPoints.length > 0 ? refPoints : null;
    this.render();
  }

  setBandOptions({ showBands = this.showBands, ituRegion = this.ituRegion } = {}) {
    this.showBands = Boolean(showBands);
    this.ituRegion = ituRegion;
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
        if (this.onHoverIndex) this.onHoverIndex(null);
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
          if (this.onHoverIndex) this.onHoverIndex(null);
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
      if (this.onHoverIndex) this.onHoverIndex(idx);
    });

    this.canvas.addEventListener('mouseleave', () => {
      if (this._drag && this._drag.moved) return;
      this.canvas.style.cursor = 'crosshair';
      if (this.onHoverIndex) this.onHoverIndex(null);
    });

    this.canvas.addEventListener('click', (e) => {
      if (this._suppressNextClick) {
        this._suppressNextClick = false;
        return;
      }
      if (this.points.length === 0) return;
      const idx = this._clientXToIndex(e.clientX);
      if (this.onPinIndex) this.onPinIndex(idx);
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
      if (this.onPinIndex) this.onPinIndex(null);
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

        const frac = Math.min(1, Math.max(0, (x - p.x) / Math.max(1, p.w)));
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

  _clientXToIndex(clientX) {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const p = this._plotRect;
    if (x < p.x - 10 || x > p.x + p.w + 10 || this.points.length === 0) {
      return null;
    }
    const frac = Math.min(1, Math.max(0, (x - p.x) / Math.max(1, p.w)));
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

  _computeScales(viewStartHz = null, viewStopHz = null) {
    const showVswr = this.visible.vswr;
    const showDb = this.visible.s11 || this.visible.s21;

    // Select visible slice for auto-Y adjustment when zoomed in
    let sampleSlice = this.points;
    if (
      this.zoom.autoY &&
      this.zoom.zoomed &&
      this.points.length >= 2 &&
      Number.isFinite(viewStartHz) &&
      Number.isFinite(viewStopHz) &&
      viewStopHz > viewStartHz
    ) {
      const vis = [];
      for (let i = 0; i < this.points.length; i++) {
        const f = this.points[i].freqHz;
        if (f >= viewStartHz && f <= viewStopHz) {
          vis.push(this.points[i]);
        }
      }
      if (vis.length >= 2) sampleSlice = vis;
    }

    let vswrMax = 6.0;
    if (this.zoom.zoomed && sampleSlice.length >= 2 && showVswr) {
      let minV = Infinity;
      let maxV = 1.0;
      for (const pt of sampleSlice) {
        const v = pt.s11.vswr;
        if (Number.isFinite(v)) {
          if (v < minV) minV = v;
          if (v < 25 && v > maxV) maxV = v;
        }
      }
      if (minV > 3.5) vswrMax = 10.0;
      else if (maxV <= 2.6) vswrMax = 3.0;
      else if (maxV <= 4.5) vswrMax = 5.0;
      else vswrMax = 6.0;
    } else if (this.analysis && this.analysis.minPoint && this.analysis.minPoint.s11.vswr > 3.5) {
      vswrMax = 10.0;
    }

    let dbTop = 5;
    let dbBottom = -60;
    if (showDb && sampleSlice.length > 0) {
      let minDb = 0;
      let maxDb = -120;
      for (const pt of sampleSlice) {
        if (this.visible.s11) {
          if (pt.s11.s11Db < minDb) minDb = pt.s11.s11Db;
          if (pt.s11.s11Db > maxDb) maxDb = pt.s11.s11Db;
        }
        if (this.visible.s21) {
          if (pt.s21.db < minDb) minDb = pt.s21.db;
          if (pt.s21.db > maxDb) maxDb = pt.s21.db;
        }
      }
      if (maxDb > 4.5) dbTop = 10;
      if (minDb < -75) dbBottom = -100;
      else if (minDb < -55) dbBottom = -80;
      else if (this.zoom.zoomed && minDb > -35) dbBottom = -40;
      else dbBottom = -60;
    }

    return { showVswr, showDb, vswrMin: 1.0, vswrMax, dbTop, dbBottom };
  }

  render() {
    const { ctx, width, height } = setupHiDPI(this.canvas);
    const { fStart, fStop, zoomed } = this._getVisibleFreqRange();
    const scales = this._computeScales(fStart, fStop);
    const pal = getChartTheme();

    ctx.fillStyle = pal.outerBg;
    ctx.fillRect(0, 0, width, height);

    const padLeft = 56;
    const padRight = scales.showVswr && scales.showDb ? 58 : 22;
    const padTop = 36;
    const padBottom = 48;
    const plotW = Math.max(40, width - padLeft - padRight);
    const plotH = Math.max(40, height - padTop - padBottom);
    this._plotRect = { x: padLeft, y: padTop, w: plotW, h: plotH };

    const fSpan = Math.max(1, fStop - fStart);

    const freqToX = (hz) => padLeft + ((hz - fStart) / fSpan) * plotW;
    const vswrToY = (v) => {
      const clamped = Math.min(scales.vswrMax, Math.max(scales.vswrMin, v));
      const frac = (clamped - scales.vswrMin) / (scales.vswrMax - scales.vswrMin);
      return padTop + (1 - frac) * plotH;
    };
    const dbToY = (db) => {
      const clamped = Math.min(scales.dbTop, Math.max(scales.dbBottom, db));
      const frac = (clamped - scales.dbBottom) / (scales.dbTop - scales.dbBottom);
      return padTop + (1 - frac) * plotH;
    };

    ctx.fillStyle = pal.plotBg;
    ctx.fillRect(padLeft, padTop, plotW, plotH);

    if (this.showBands) {
      this._drawAmateurBands(ctx, padLeft, padTop, plotW, plotH, fStart, fStop, freqToX, pal);
    }

    if (
      scales.showVswr &&
      this.analysis &&
      this.analysis.bw2 &&
      this.analysis.bw2.valid
    ) {
      const x1 = Math.max(padLeft, freqToX(this.analysis.bw2.lowHz));
      const x2 = Math.min(padLeft + plotW, freqToX(this.analysis.bw2.highHz));
      if (x2 > x1) {
        ctx.fillStyle = pal.bwShade;
        ctx.fillRect(x1, padTop, x2 - x1, plotH);
      }
    }

    this._drawYGrid(ctx, padLeft, padTop, plotW, plotH, scales, vswrToY, dbToY, pal);
    this._drawXGrid(ctx, padLeft, padTop, plotW, plotH, fStart, fStop, freqToX, pal);

    ctx.strokeStyle = pal.plotBorder;
    ctx.lineWidth = 1;
    ctx.strokeRect(padLeft + 0.5, padTop + 0.5, plotW - 1, plotH - 1);

    this._drawLegend(ctx, padLeft, 18, pal);

    if (zoomed) {
      const zTxt = `ZOOM ${(fStart / 1e6).toFixed(2)}–${(fStop / 1e6).toFixed(2)} MHz`;
      ctx.save();
      ctx.font = `700 10px ${FONT_MONO}`;
      const zw = ctx.measureText(zTxt).width + 12;
      const zx = padLeft + plotW - zw;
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

    if (this.points.length === 0 && !this.refPoints) {
      ctx.fillStyle = pal.textMuted;
      ctx.font = `500 13px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(t('chart.emptyHint'), padLeft + plotW / 2, padTop + plotH / 2);
      return;
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(padLeft, padTop, plotW, plotH);
    ctx.clip();

    if (scales.showDb && scales.dbTop > 0) {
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
    }

    if (scales.showVswr) {
      const y2 = vswrToY(2.0);
      ctx.save();
      ctx.strokeStyle = pal.vswrRefLine;
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1;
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
    }

    if (this.refPoints && this.refPoints.length >= 2) {
      const refStyle = { dash: [5, 5], alpha: 0.45 };
      if (this.visible.s21) {
        this._drawTrace(ctx, this.refPoints, (pt) => freqToX(pt.freqHz), (pt) => dbToY(pt.s21.db), pal.s21, 1.4, refStyle);
      }
      if (this.visible.s11) {
        this._drawTrace(ctx, this.refPoints, (pt) => freqToX(pt.freqHz), (pt) => dbToY(pt.s11.s11Db), pal.s11, 1.4, refStyle);
      }
      if (this.visible.vswr) {
        this._drawTrace(ctx, this.refPoints, (pt) => freqToX(pt.freqHz), (pt) => vswrToY(pt.s11.vswr), pal.vswr, 1.5, refStyle);
      }
    }

    if (this.visible.s21) {
      this._drawTrace(ctx, this.points, (pt) => freqToX(pt.freqHz), (pt) => dbToY(pt.s21.db), pal.s21, 1.8);
    }
    if (this.visible.s11) {
      this._drawTrace(ctx, this.points, (pt) => freqToX(pt.freqHz), (pt) => dbToY(pt.s11.s11Db), pal.s11, 1.9);
    }
    if (this.visible.vswr) {
      this._drawTrace(ctx, this.points, (pt) => freqToX(pt.freqHz), (pt) => vswrToY(pt.s11.vswr), pal.vswr, 2.2);
    }

    let resBoxRect = null;
    if (this.analysis && this.analysis.minPoint) {
      const rp = this.analysis.minPoint;
      const rx = freqToX(rp.freqHz);
      if (rx >= padLeft && rx <= padLeft + plotW) {
        const ry = scales.showVswr
          ? vswrToY(rp.s11.vswr)
          : this.visible.s11
          ? dbToY(rp.s11.s11Db)
          : dbToY(rp.s21.db);

        ctx.save();
        ctx.strokeStyle = pal.resGuide;
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(rx, padTop);
        ctx.lineTo(rx, padTop + plotH);
        ctx.stroke();
        ctx.restore();

        ctx.save();
        ctx.fillStyle = pal.res;
        ctx.strokeStyle = pal.dotStroke;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(rx, ry - 6);
        ctx.lineTo(rx + 6, ry);
        ctx.lineTo(rx, ry + 6);
        ctx.lineTo(rx - 6, ry);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();

        const label = `Min ${formatVswr(rp.s11.vswr)} @ ${(rp.freqHz / 1e6).toFixed(2)} MHz`;
        ctx.font = `600 10.5px ${FONT_MONO}`;
        const tw = ctx.measureText(label).width;
        const boxW = tw + 12;
        const boxH = 20;
        let bx = rx + 10;
        if (bx + boxW > padLeft + plotW - 4) bx = rx - boxW - 10;
        let by = ry - boxH - 8;
        if (by < padTop + 4) by = ry + 10;
        resBoxRect = { x: bx, y: by, w: boxW, h: boxH };

        ctx.fillStyle = pal.resBoxBg;
        ctx.strokeStyle = pal.resBoxBorder;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, boxH, 4);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = pal.resBoxText;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, bx + 6, by + boxH / 2 + 0.5);
      }
    }

    const isDragging = Boolean(this._drag && this._drag.moved);
    const hasPin =
      this.pinnedIndex !== null && this.pinnedIndex >= 0 && this.pinnedIndex < this.points.length;
    const hasHover =
      !isDragging &&
      this.activeIndex !== null &&
      this.activeIndex >= 0 &&
      this.activeIndex < this.points.length;

    const drawMarkerDots = (x, pt, pinnedStyle = false) => {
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
      if (this.visible.s21) drawDot(dbToY(pt.s21.db), pal.s21);
      if (this.visible.s11) drawDot(dbToY(pt.s11.s11Db), pal.s11);
      if (this.visible.vswr) drawDot(vswrToY(pt.s11.vswr), pal.vswr);
    };

    this._lastPinBoxRect = null;
    this._lastHoverBoxRect = null;

    // Layer 1: Pinned marker — ALWAYS draws its full readout box (PIN badge, Freq, VSWR, S11, S21, Z)
    let pinBoxRect = null;
    if (hasPin) {
      const pp = this.points[this.pinnedIndex];
      const px = freqToX(pp.freqHz);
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

        drawMarkerDots(px, pp, true);

        if (!isDragging) {
          const pinAvoid = resBoxRect ? [resBoxRect] : [];
          pinBoxRect = this._drawFloatingReadout(ctx, pp, px, true, this._plotRect, pinAvoid, pal);
          this._lastPinBoxRect = pinBoxRect;
        }
      }
    }

    // Layer 2: Live hover tracking crosshair + full dynamic floating readout (auto-avoids PIN box)
    if (hasHover && (!hasPin || this.activeIndex !== this.pinnedIndex)) {
      const cp = this.points[this.activeIndex];
      const cx = freqToX(cp.freqHz);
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

        drawMarkerDots(cx, cp, false);
        const hoverAvoid = [resBoxRect, pinBoxRect].filter(Boolean);
        this._lastHoverBoxRect = this._drawFloatingReadout(
          ctx,
          cp,
          cx,
          false,
          this._plotRect,
          hoverAvoid,
          pal
        );
      }
    }

    // Box Zoom semi-transparent selection overlay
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
      const lx = Math.min(padLeft + plotW - lw - 4, Math.max(padLeft + 4, (x1 + x2) / 2 - lw / 2));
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

  _drawFloatingReadout(ctx, cp, cx, isPinned, plotRect, avoidRects, pal) {
    const headerText = `${(cp.freqHz / 1e6).toFixed(3)} MHz`;

    let zStr;
    if (cp.s11.isOpen || !Number.isFinite(cp.s11.r) || !Number.isFinite(cp.s11.x)) {
      zStr = t('metric.openImpedance');
    } else {
      const r = cp.s11.r;
      const x = cp.s11.x;
      const rTxt = Math.abs(r) >= 1000 ? `${(r / 1000).toFixed(2)}k` : r.toFixed(1);
      const xTxt = Math.abs(x) >= 1000 ? `${(Math.abs(x) / 1000).toFixed(2)}k` : Math.abs(x).toFixed(1);
      zStr = `${rTxt} ${x >= 0 ? '+' : '−'} j${xTxt} Ω`;
    }

    const rows = [];
    if (this.visible.vswr) {
      rows.push({ label: 'VSWR', value: formatVswr(cp.s11.vswr), color: pal.vswr });
    }
    if (this.visible.s11) {
      rows.push({ label: 'S11', value: formatDb(cp.s11.s11Db), color: pal.s11 });
    }
    if (this.visible.s21) {
      rows.push({ label: 'S21', value: formatDb(cp.s21.db), color: pal.s21 });
    }
    rows.push({ label: 'Z', value: zStr, color: pal.textPrimary });

    const padX = 9;
    const padY = 7;
    const headerH = 15;
    const dividerGap = 6;
    const rowH = 15;
    const swatchGap = 10;

    ctx.save();
    const pinBadge = isPinned ? 'PIN' : '';
    ctx.font = `700 11px ${FONT_MONO}`;
    const freqW = ctx.measureText(headerText).width;
    ctx.font = `700 8.5px ${FONT_MONO}`;
    const pinW = isPinned ? ctx.measureText(pinBadge).width + 14 : 0;
    const headerW = freqW + pinW;

    let maxLabelW = 0;
    let maxValW = 0;
    for (const row of rows) {
      ctx.font = `600 10.5px ${FONT_SANS}`;
      const lw = ctx.measureText(row.label).width;
      if (lw > maxLabelW) maxLabelW = lw;

      ctx.font = `600 10.5px ${FONT_MONO}`;
      const vw = ctx.measureText(row.value).width;
      if (vw > maxValW) maxValW = vw;
    }

    const boxW = Math.ceil(Math.max(headerW, swatchGap + maxLabelW + 12 + maxValW) + padX * 2);
    const boxH = Math.ceil(padY * 2 + headerH + dividerGap + rows.length * rowH);

    const placed = placeFloatingBox(cx, boxW, boxH, plotRect, avoidRects, {
      margin: 6,
      offset: 12,
      preferredY: plotRect.y + 10,
      gap: 6,
    });
    const bx = placed.x;
    const by = placed.y;

    ctx.fillStyle =
      pal.name === 'daylight' ? 'rgba(255, 255, 255, 0.96)' : 'rgba(13, 17, 23, 0.95)';
    ctx.strokeStyle = isPinned ? pal.tipPinBorder : pal.tipBorder;
    ctx.lineWidth = isPinned ? 1.4 : 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, boxW, boxH, 6);
    ctx.fill();
    ctx.stroke();

    // Header: frecuencia en MHz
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

    // Separador sutil
    const divY = Math.round(by + padY + headerH + dividerGap / 2) + 0.5;
    ctx.strokeStyle = pal.tipDivider;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(bx + padX, divY);
    ctx.lineTo(bx + boxW - padX, divY);
    ctx.stroke();

    // Filas alineadas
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

      if (bw >= 24) {
        ctx.fillStyle = pal.bandText;
        ctx.fillText(band.name, (x1 + x2) / 2, padTop + 5);
      }
    }

    ctx.restore();
  }

  _drawTrace(ctx, points, getX, getY, color, lineWidth, { dash = null, alpha = 1 } = {}) {
    if (!points || points.length < 2) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    for (let i = 0; i < points.length; i++) {
      const x = getX(points[i]);
      const y = getY(points[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  _drawYGrid(ctx, padLeft, padTop, plotW, plotH, scales, vswrToY, dbToY, pal) {
    ctx.font = `500 11px ${FONT_MONO}`;
    ctx.textBaseline = 'middle';

    if (scales.showVswr) {
      const step = scales.vswrMax <= 6 ? 1 : 2;
      for (let v = scales.vswrMin; v <= scales.vswrMax + 0.001; v += step) {
        const y = Math.round(vswrToY(v)) + 0.5;
        ctx.strokeStyle = pal.gridLine;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(padLeft + plotW, y);
        ctx.stroke();

        ctx.fillStyle = pal.vswrAxis;
        ctx.textAlign = 'right';
        ctx.fillText(v.toFixed(1), padLeft - 8, y);
      }

      ctx.save();
      ctx.fillStyle = pal.vswrAxis;
      ctx.font = `600 10px ${FONT_SANS}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText('VSWR', 8, padTop - 6);
      ctx.restore();
    }

    if (scales.showDb) {
      const dbStep = scales.dbBottom <= -100 ? 20 : 10;
      const onLeft = !scales.showVswr;

      const dbTicks = [];
      for (let db = scales.dbBottom; db <= 0.001; db += dbStep) {
        dbTicks.push(db);
      }
      if (scales.dbTop > 0 && Math.abs(dbToY(0) - dbToY(scales.dbTop)) >= 13) {
        dbTicks.push(scales.dbTop);
      }

      for (const db of dbTicks) {
        const y = Math.round(dbToY(db)) + 0.5;
        const txt = db > 0 ? `+${db}` : `${db}`;
        if (onLeft) {
          ctx.strokeStyle = db === 0 ? pal.gridZeroDb : pal.gridLine;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(padLeft, y);
          ctx.lineTo(padLeft + plotW, y);
          ctx.stroke();

          ctx.fillStyle = pal.dbAxis;
          ctx.textAlign = 'right';
          ctx.fillText(txt, padLeft - 8, y);
        } else {
          ctx.fillStyle = pal.dbAxis;
          ctx.textAlign = 'left';
          ctx.fillText(`${txt} dB`, padLeft + plotW + 6, y);
        }
      }

      ctx.save();
      ctx.fillStyle = pal.dbAxis;
      ctx.font = `600 10px ${FONT_SANS}`;
      ctx.textBaseline = 'bottom';
      if (onLeft) {
        ctx.textAlign = 'left';
        ctx.fillText('dB', 14, padTop - 6);
      } else {
        ctx.textAlign = 'right';
        ctx.fillText('dB', padLeft + plotW + 50, padTop - 6);
      }
      ctx.restore();
    }
  }

  _drawXGrid(ctx, padLeft, padTop, plotW, plotH, fStart, fStop, freqToX, pal) {
    const startMHz = fStart / 1e6;
    const stopMHz = fStop / 1e6;
    const spanMHz = Math.max(1e-6, stopMHz - startMHz);
    const targetTicks = Math.max(4, Math.min(8, Math.floor(plotW / 85)));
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
    ctx.fillText(t('chart.freqAxis'), padLeft + plotW / 2, padTop + plotH + 26);
  }

  _drawLegend(ctx, xStart, yMid, pal) {
    const items = [];
    if (this.visible.vswr) items.push({ label: 'VSWR', color: pal.vswr });
    if (this.visible.s11) items.push({ label: 'S11 (dB)', color: pal.s11 });
    if (this.visible.s21) items.push({ label: 'S21 (dB)', color: pal.s21 });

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

    if (items.length === 0) {
      ctx.fillStyle = pal.textMuted;
      ctx.fillText(t('chart.noTraces'), x, yMid);
    } else if (this.refPoints && this.refPoints.length >= 2) {
      ctx.save();
      ctx.strokeStyle = pal.textSecondary;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(x, yMid);
      ctx.lineTo(x + 14, yMid);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = pal.textSecondary;
      ctx.fillText('REF', x + 19, yMid);
    }
  }
}

/* ==================== 2. Carta de Smith Interactiva ==================== */

export class SmithChart {
  constructor(canvas, { onHoverIndex = null, onPinIndex = null } = {}) {
    this.canvas = canvas;
    this.onHoverIndex = onHoverIndex;
    this.onPinIndex = onPinIndex;

    this.points = [];
    this.refPoints = null;
    this.analysis = null;
    this.activeIndex = null;
    this.pinnedIndex = null;

    this._geom = { cx: 150, cy: 150, r: 110 };
    this._bindEvents();
    this._observeResize();
  }

  setData(points, analysis) {
    this.points = points || [];
    this.analysis = analysis || null;
    this.render();
  }

  setCursor(activeIndex, pinnedIndex = this.pinnedIndex) {
    this.activeIndex = activeIndex;
    this.pinnedIndex = pinnedIndex;
    this.render();
  }

  setReference(refPoints) {
    this.refPoints = refPoints && refPoints.length > 0 ? refPoints : null;
    this.render();
  }

  _bindEvents() {
    this.canvas.addEventListener('mousemove', (e) => {
      if (this.points.length === 0) return;
      const idx = this._nearestPointIndex(e.clientX, e.clientY);
      if (this.onHoverIndex) this.onHoverIndex(idx);
    });

    this.canvas.addEventListener('mouseleave', () => {
      if (this.onHoverIndex) this.onHoverIndex(null);
    });

    this.canvas.addEventListener('click', (e) => {
      if (this.points.length === 0) return;
      const idx = this._nearestPointIndex(e.clientX, e.clientY);
      if (this.onPinIndex) this.onPinIndex(idx);
    });

    this.canvas.addEventListener('dblclick', () => {
      if (this.onPinIndex) this.onPinIndex(null);
    });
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

  _nearestPointIndex(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    const { cx, cy, r } = this._geom;

    let bestIdx = null;
    let bestDistSq = 28 * 28;

    for (let i = 0; i < this.points.length; i++) {
      const pt = this.points[i];
      const px = cx + pt.s11.re * r;
      const py = cy - pt.s11.im * r;
      const dx = px - mx;
      const dy = py - my;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  render() {
    const { ctx, width, height } = setupHiDPI(this.canvas);
    const pal = getChartTheme();

    ctx.fillStyle = pal.outerBg;
    ctx.fillRect(0, 0, width, height);

    const topReserve = 26;
    const padX = 36;
    const padTop = 22;
    const padBottom = 26;
    const topLimit = topReserve + padTop;
    const availW = Math.max(72, width - padX * 2);
    const availH = Math.max(72, height - topLimit - padBottom);
    const radius = Math.max(36, Math.floor(Math.min(availW, availH) / 2));
    const cx = Math.floor(width / 2);
    const cy = Math.floor(topLimit + availH / 2);
    this._geom = { cx, cy, r: radius };

    const gToX = (re) => cx + re * radius;
    const gToY = (im) => cy - im * radius;

    ctx.fillStyle = pal.textPrimary;
    ctx.font = `600 11.5px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(t('chart.smithTitle'), 14, 16);

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = pal.plotBg;
    ctx.fill();
    ctx.clip();

    const rValues = [0.2, 0.5, 1, 2, 5];
    for (const rNorm of rValues) {
      const centerRe = rNorm / (rNorm + 1);
      const rad = (1 / (rNorm + 1)) * radius;
      ctx.beginPath();
      ctx.arc(gToX(centerRe), cy, rad, 0, Math.PI * 2);
      ctx.strokeStyle = rNorm === 1 ? pal.smithR1 : pal.smithGrid;
      ctx.lineWidth = rNorm === 1 ? 1.3 : 1;
      ctx.stroke();
    }

    const xValues = [0.5, 1, 2, -0.5, -1, -2];
    for (const xNorm of xValues) {
      const centerIm = 1 / xNorm;
      const rad = Math.abs(1 / xNorm) * radius;
      ctx.beginPath();
      ctx.arc(gToX(1), gToY(centerIm), rad, 0, Math.PI * 2);
      ctx.strokeStyle = Math.abs(xNorm) === 1 ? pal.smithX1 : pal.smithXGrid;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.moveTo(cx - radius, cy);
    ctx.lineTo(cx + radius, cy);
    ctx.strokeStyle = pal.smithAxis;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius / 3, 0, Math.PI * 2);
    ctx.strokeStyle = pal.smithVswr2;
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    ctx.beginPath();
    ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
    ctx.fillStyle = pal.smithCenter;
    ctx.fill();

    ctx.font = `500 9.5px ${FONT_MONO}`;
    ctx.fillStyle = pal.textMuted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const rNorm of rValues) {
      const reEdge = (rNorm - 1) / (rNorm + 1);
      ctx.fillText(String(rNorm), gToX(reEdge) + 2, cy + 4);
    }

    ctx.restore();

    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = pal.smithRim;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    this._drawReactanceLabels(ctx, cx, cy, radius, width, height, topReserve, pal);

    if (this.points.length === 0 && !this.refPoints) return;

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 1.08, 0, Math.PI * 2);
    ctx.clip();

    if (this.refPoints && this.refPoints.length >= 2) {
      ctx.save();
      ctx.globalAlpha = 0.45;
      ctx.strokeStyle = pal.s11;
      ctx.lineWidth = 1.5;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      for (let i = 0; i < this.refPoints.length; i++) {
        const pt = this.refPoints[i];
        const px = gToX(pt.s11.re);
        const py = gToY(pt.s11.im);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.restore();
    }

    if (this.points.length === 0) {
      ctx.restore();
      return;
    }

    ctx.strokeStyle = pal.s11;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < this.points.length; i++) {
      const pt = this.points[i];
      const px = gToX(pt.s11.re);
      const py = gToY(pt.s11.im);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    const p0 = this.points[0];
    ctx.beginPath();
    ctx.arc(gToX(p0.s11.re), gToY(p0.s11.im), 3.5, 0, Math.PI * 2);
    ctx.fillStyle = pal.outerBg;
    ctx.fill();
    ctx.strokeStyle = pal.smithStartStroke;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    if (this.analysis && this.analysis.minPoint) {
      const rp = this.analysis.minPoint;
      const rx = gToX(rp.s11.re);
      const ry = gToY(rp.s11.im);
      ctx.fillStyle = pal.res;
      ctx.strokeStyle = pal.dotStroke;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(rx, ry - 6);
      ctx.lineTo(rx + 6, ry);
      ctx.lineTo(rx, ry + 6);
      ctx.lineTo(rx - 6, ry);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    const hasPin =
      this.pinnedIndex !== null && this.pinnedIndex >= 0 && this.pinnedIndex < this.points.length;
    const hasHover =
      this.activeIndex !== null && this.activeIndex >= 0 && this.activeIndex < this.points.length;

    // Layer 1: Pinned marker on Smith Chart (stays visible while hovering elsewhere)
    if (hasPin) {
      const pp = this.points[this.pinnedIndex];
      const px = gToX(pp.s11.re);
      const py = gToY(pp.s11.im);

      ctx.beginPath();
      ctx.arc(px, py, 8.5, 0, Math.PI * 2);
      ctx.fillStyle = pal.pinHalo;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(px, py, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = pal.pin;
      ctx.fill();
      ctx.strokeStyle = pal.dotStroke;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Layer 2: Live hover cursor dot on Smith Chart
    if (hasHover && (!hasPin || this.activeIndex !== this.pinnedIndex)) {
      const cp = this.points[this.activeIndex];
      const mx = gToX(cp.s11.re);
      const my = gToY(cp.s11.im);

      ctx.beginPath();
      ctx.arc(mx, my, 8.5, 0, Math.PI * 2);
      ctx.fillStyle = pal.cursorHalo;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(mx, my, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = pal.cursor;
      ctx.fill();
      ctx.strokeStyle = pal.dotStroke;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    ctx.restore();
  }

  _drawReactanceLabels(ctx, cx, cy, radius, width, height, topReserve, pal) {
    const labels = [
      { x: 0.5, text: '+j0.5' },
      { x: 1, text: '+j1' },
      { x: 2, text: '+j2' },
      { x: -0.5, text: '−j0.5' },
      { x: -1, text: '−j1' },
      { x: -2, text: '−j2' },
    ];

    ctx.font = `500 9.5px ${FONT_MONO}`;
    ctx.fillStyle = pal.smithReactLabel;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const item of labels) {
      const x2 = item.x * item.x;
      const re = (x2 - 1) / (x2 + 1);
      const im = (2 * item.x) / (x2 + 1);
      const lx = cx + re * (radius + 16);
      const ly = cy - im * (radius + 14);
      ctx.fillText(item.text, lx, ly);
    }

    ctx.fillStyle = pal.textMuted;
    ctx.fillText('0', cx - radius - 10, cy);
    ctx.fillText('∞', cx + radius + 11, cy);

    ctx.font = `600 9.5px ${FONT_SANS}`;
    ctx.fillStyle = pal.smithHint;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('short', Math.max(20, cx - radius - 10), cy + 9);
    ctx.fillText('open', Math.min(width - 20, cx + radius + 10), cy + 9);

    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillStyle = pal.smithInductive;
    ctx.fillText('inductive', width - 12, Math.max(topReserve + 4, cy - radius - 8));

    ctx.textBaseline = 'bottom';
    ctx.fillStyle = pal.smithCapacitive;
    ctx.fillText('capacitive', width - 12, Math.min(height - 6, cy + radius + 8));
  }
}
