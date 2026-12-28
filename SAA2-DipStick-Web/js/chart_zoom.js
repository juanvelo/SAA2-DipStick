/**
 * chart_zoom.js — Shared pure X-axis (frequency) zoom & pan state controller for linear RF charts
 * (VNA CartesianChart and Filter S21 FilterChart).
 *
 * Zero DOM dependencies; 100% unit-testable in Node.
 * - Box Zoom threshold: drag > 6 px zooms to the selected frequency interval; <= 6 px stays click-to-pin.
 * - Wheel Zoom: zooms centered on the frequency under the cursor, clamped to sweep bounds.
 * - Pan: Shift + drag or right/middle-button drag shifts the zoomed window inside sweep bounds.
 * - Reset: double-click or Reset Zoom button restores full sweep bounds.
 */

export const BOX_ZOOM_DRAG_THRESHOLD_PX = 6;
export const MIN_ZOOM_SPAN_FRACTION = 0.005; // 0.5% of full sweep span
export const MIN_ZOOM_SPAN_HZ = 1000;        // Never collapse below 1 kHz (when full span > 1 kHz)
const FULL_SNAP_FRACTION = 0.995;

/**
 * Pure helper: returns true strictly when horizontal pointer movement exceeds the
 * Box Zoom threshold (> 6 px). Movements <= 6 px remain short clicks for marker pinning.
 */
export function isBoxZoomDrag(startX, currX, thresholdPx = BOX_ZOOM_DRAG_THRESHOLD_PX) {
  if (!Number.isFinite(startX) || !Number.isFinite(currX)) return false;
  return Math.abs(currX - startX) > thresholdPx;
}

/**
 * Computes intersection area between two rectangles expanded by `gap` pixels.
 */
export function rectOverlapArea(a, b, gap = 4) {
  if (!a || !b) return 0;
  const x1 = Math.max(a.x - gap / 2, b.x - gap / 2);
  const y1 = Math.max(a.y - gap / 2, b.y - gap / 2);
  const x2 = Math.min(a.x + a.w + gap / 2, b.x + b.w + gap / 2);
  const y2 = Math.min(a.y + a.h + gap / 2, b.y + b.h + gap / 2);
  if (x2 <= x1 || y2 <= y1) return 0;
  return (x2 - x1) * (y2 - y1);
}

/**
 * Places a floating readout box `(boxW × boxH)` next to `anchorX` inside `plotRect`,
 * avoiding overlap with any rectangle in `avoidRects` (e.g. a pinned box or resonance box).
 * Priority: natural side -> opposite side of vertical line -> Y-shifted below/above -> bottom/edges.
 *
 * @param {number} anchorX
 * @param {number} boxW
 * @param {number} boxH
 * @param {{ x: number, y: number, w: number, h: number }} plotRect
 * @param {Array<{ x: number, y: number, w: number, h: number }>} [avoidRects=[]]
 * @param {{ margin?: number, offset?: number, preferredY?: number, gap?: number }} [opts]
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
export function placeFloatingBox(anchorX, boxW, boxH, plotRect, avoidRects = [], opts = {}) {
  const margin = opts.margin ?? 6;
  const offset = opts.offset ?? 12;
  const gap = opts.gap ?? 6;
  const padLeft = plotRect.x;
  const padTop = plotRect.y;
  const minX = padLeft + margin;
  const maxX = Math.max(minX, padLeft + plotRect.w - boxW - margin);
  const minY = padTop + margin;
  const maxY = Math.max(minY, padTop + plotRect.h - boxH - margin);
  const yTop = clamp(opts.preferredY ?? padTop + 10, minY, maxY);
  const yBottom = maxY;

  const preferRight = anchorX <= padLeft + plotRect.w / 2;
  const xPrimary = clamp(preferRight ? anchorX + offset : anchorX - boxW - offset, minX, maxX);
  const xOpposite = clamp(preferRight ? anchorX - boxW - offset : anchorX + offset, minX, maxX);

  const obstacles = (avoidRects || []).filter(
    (r) => r && Number.isFinite(r.x) && Number.isFinite(r.y) && r.w > 0 && r.h > 0
  );

  const candidates = [
    { x: xPrimary, y: yTop },
    { x: xOpposite, y: yTop },
  ];

  // Vertical adjustments below/above obstacles on primary then opposite side
  for (const r of obstacles) {
    candidates.push({ x: xPrimary, y: clamp(r.y + r.h + gap + 2, minY, maxY) });
    candidates.push({ x: xOpposite, y: clamp(r.y + r.h + gap + 2, minY, maxY) });
    candidates.push({ x: xPrimary, y: clamp(r.y - boxH - gap - 2, minY, maxY) });
    candidates.push({ x: xOpposite, y: clamp(r.y - boxH - gap - 2, minY, maxY) });
  }

  // Bottom corners & outer horizontal edges as fallbacks
  candidates.push(
    { x: xPrimary, y: yBottom },
    { x: xOpposite, y: yBottom },
    { x: minX, y: yTop },
    { x: maxX, y: yTop },
    { x: minX, y: yBottom },
    { x: maxX, y: yBottom }
  );

  let best = { x: xPrimary, y: yTop, w: boxW, h: boxH };
  let bestScore = Infinity;

  for (const c of candidates) {
    const rect = { x: Math.round(c.x), y: Math.round(c.y), w: boxW, h: boxH };
    let overlap = 0;
    for (const obs of obstacles) {
      overlap += rectOverlapArea(rect, obs, gap);
    }
    if (overlap === 0) {
      return rect;
    }
    if (overlap < bestScore) {
      bestScore = overlap;
      best = rect;
    }
  }

  return best;
}

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

/**
 * Computes minimum allowed zoom span in Hz for a given full sweep span.
 */
export function computeMinZoomSpanHz(fullSpanHz) {
  if (!Number.isFinite(fullSpanHz) || fullSpanHz <= 0) return 1;
  return Math.min(fullSpanHz, Math.max(MIN_ZOOM_SPAN_HZ, fullSpanHz * MIN_ZOOM_SPAN_FRACTION));
}

/**
 * Pure helper: clamps [startHz, stopHz] strictly inside [fullStartHz, fullStopHz],
 * preserving width when possible and enforcing minimum span.
 */
export function clampZoomRange(startHz, stopHz, fullStartHz, fullStopHz) {
  if (!Number.isFinite(fullStartHz) || !Number.isFinite(fullStopHz) || fullStopHz <= fullStartHz) {
    return { startHz: 0, stopHz: 0, zoomed: false };
  }

  const fullSpan = fullStopHz - fullStartHz;
  const minSpan = computeMinZoomSpanHz(fullSpan);

  let s = Number.isFinite(startHz) ? startHz : fullStartHz;
  let e = Number.isFinite(stopHz) ? stopHz : fullStopHz;
  if (e < s) [s, e] = [e, s];

  let span = e - s;
  if (span >= fullSpan * FULL_SNAP_FRACTION) {
    return { startHz: fullStartHz, stopHz: fullStopHz, zoomed: false };
  }

  if (span < minSpan) {
    const center = (s + e) / 2;
    span = minSpan;
    s = center - span / 2;
    e = center + span / 2;
  }

  if (s < fullStartHz) {
    s = fullStartHz;
    e = Math.min(fullStopHz, s + span);
  }
  if (e > fullStopHz) {
    e = fullStopHz;
    s = Math.max(fullStartHz, e - span);
  }

  const finalSpan = e - s;
  const zoomed = finalSpan < fullSpan * FULL_SNAP_FRACTION;
  return {
    startHz: zoomed ? s : fullStartHz,
    stopHz: zoomed ? e : fullStopHz,
    zoomed,
  };
}

/**
 * Shared X-axis frequency zoom & pan state for a single RF chart tab.
 */
export class ChartZoomState {
  constructor({ startHz = 0, stopHz = 0, autoY = true, onChange = null } = {}) {
    this.fullStartHz = Number.isFinite(startHz) ? startHz : 0;
    this.fullStopHz = Number.isFinite(stopHz) ? stopHz : 0;
    this.viewStartHz = this.fullStartHz;
    this.viewStopHz = this.fullStopHz;
    this.zoomed = false;
    this.autoY = Boolean(autoY);
    this._listeners = new Set();
    if (typeof onChange === 'function') {
      this._listeners.add(onChange);
    }
  }

  subscribe(fn) {
    if (typeof fn === 'function') {
      this._listeners.add(fn);
    }
    return () => this._listeners.delete(fn);
  }

  _emit() {
    const snapshot = this.getRange();
    for (const fn of this._listeners) {
      try {
        fn(snapshot);
      } catch {
        // Isolate listener errors
      }
    }
  }

  /**
   * Updates the full sweep bounds. If bounds changed (e.g. user changed Start/Stop or preset)
   * or `preserveZoom` is false, zoom resets cleanly to full span.
   * During Live Sweep on the same range, zoom is preserved seamlessly.
   */
  setBounds(startHz, stopHz, { preserveZoom = true } = {}) {
    if (!Number.isFinite(startHz) || !Number.isFinite(stopHz) || stopHz <= startHz) {
      return false;
    }

    const prevFullStart = this.fullStartHz;
    const prevFullStop = this.fullStopHz;
    const boundsChanged =
      !Number.isFinite(prevFullStart) ||
      !Number.isFinite(prevFullStop) ||
      prevFullStop <= prevFullStart ||
      Math.abs(startHz - prevFullStart) > 2.0 ||
      Math.abs(stopHz - prevFullStop) > 2.0;

    this.fullStartHz = startHz;
    this.fullStopHz = stopHz;

    const prevZoomed = this.zoomed;
    const prevViewStart = this.viewStartHz;
    const prevViewStop = this.viewStopHz;

    if (!preserveZoom || !this.zoomed || boundsChanged) {
      this.viewStartHz = startHz;
      this.viewStopHz = stopHz;
      this.zoomed = false;
    } else {
      const clamped = clampZoomRange(this.viewStartHz, this.viewStopHz, startHz, stopHz);
      this.viewStartHz = clamped.startHz;
      this.viewStopHz = clamped.stopHz;
      this.zoomed = clamped.zoomed;
    }

    const changed =
      prevZoomed !== this.zoomed ||
      Math.abs(prevViewStart - this.viewStartHz) > 1e-3 ||
      Math.abs(prevViewStop - this.viewStopHz) > 1e-3;
    if (changed) {
      this._emit();
    }
    return changed;
  }

  /**
   * Zooms in (`factor < 1`) or out (`factor > 1`) keeping the frequency at `anchorFraction`
   * (0..1 within current view) stationary under the cursor.
   */
  zoomAtFraction(anchorFraction, factor) {
    if (this.fullStopHz <= this.fullStartHz || !Number.isFinite(factor) || factor <= 0) {
      return false;
    }

    const frac = clamp(Number.isFinite(anchorFraction) ? anchorFraction : 0.5, 0, 1);
    const curSpan = Math.max(1, this.viewStopHz - this.viewStartHz);
    const anchorHz = this.viewStartHz + frac * curSpan;
    const fullSpan = this.fullStopHz - this.fullStartHz;
    const minSpan = computeMinZoomSpanHz(fullSpan);

    const targetSpan = clamp(curSpan * factor, minSpan, fullSpan);
    const nextStart = anchorHz - frac * targetSpan;
    const nextStop = nextStart + targetSpan;

    return this._applyRange(nextStart, nextStop);
  }

  /**
   * Box Zoom: zooms into the interval between two normalized X positions [0..1] in current view.
   */
  zoomToBox(fracA, fracB) {
    if (this.fullStopHz <= this.fullStartHz) return false;
    const f1 = clamp(Math.min(fracA, fracB), 0, 1);
    const f2 = clamp(Math.max(fracA, fracB), 0, 1);
    if (f2 - f1 < 1e-4) return false;

    const curSpan = Math.max(1, this.viewStopHz - this.viewStartHz);
    const nextStart = this.viewStartHz + f1 * curSpan;
    const nextStop = this.viewStartHz + f2 * curSpan;

    return this._applyRange(nextStart, nextStop);
  }

  /**
   * Pans the zoomed frequency window by `deltaFraction` of the current visible span.
   * Positive shifts window toward higher frequencies; negative toward lower frequencies.
   * Strictly clamped inside [fullStartHz, fullStopHz] without changing zoom width.
   */
  panByFraction(deltaFraction) {
    if (!this.zoomed || this.fullStopHz <= this.fullStartHz || !Number.isFinite(deltaFraction)) {
      return false;
    }

    const curSpan = this.viewStopHz - this.viewStartHz;
    const shiftHz = deltaFraction * curSpan;
    return this.panByHz(shiftHz);
  }

  /**
   * Pans the zoomed frequency window by `deltaHz`, preserving window span inside full bounds.
   */
  panByHz(deltaHz) {
    if (!this.zoomed || this.fullStopHz <= this.fullStartHz || !Number.isFinite(deltaHz)) {
      return false;
    }

    const curSpan = this.viewStopHz - this.viewStartHz;
    let nextStart = this.viewStartHz + deltaHz;
    let nextStop = nextStart + curSpan;

    if (nextStart < this.fullStartHz) {
      nextStart = this.fullStartHz;
      nextStop = Math.min(this.fullStopHz, nextStart + curSpan);
    } else if (nextStop > this.fullStopHz) {
      nextStop = this.fullStopHz;
      nextStart = Math.max(this.fullStartHz, nextStop - curSpan);
    }

    return this._applyRange(nextStart, nextStop);
  }

  /**
   * Resets zoom cleanly back to full sweep bounds.
   */
  reset() {
    if (!this.zoomed && this.viewStartHz === this.fullStartHz && this.viewStopHz === this.fullStopHz) {
      return false;
    }
    this.viewStartHz = this.fullStartHz;
    this.viewStopHz = this.fullStopHz;
    this.zoomed = false;
    this._emit();
    return true;
  }

  _applyRange(startHz, stopHz) {
    const prevZoomed = this.zoomed;
    const prevStart = this.viewStartHz;
    const prevStop = this.viewStopHz;

    const clamped = clampZoomRange(startHz, stopHz, this.fullStartHz, this.fullStopHz);
    this.viewStartHz = clamped.startHz;
    this.viewStopHz = clamped.stopHz;
    this.zoomed = clamped.zoomed;

    const changed =
      prevZoomed !== this.zoomed ||
      Math.abs(prevStart - this.viewStartHz) > 1e-3 ||
      Math.abs(prevStop - this.viewStopHz) > 1e-3;
    if (changed) {
      this._emit();
    }
    return changed;
  }

  getRange() {
    return {
      startHz: this.viewStartHz,
      stopHz: this.viewStopHz,
      fullStartHz: this.fullStartHz,
      fullStopHz: this.fullStopHz,
      zoomed: this.zoomed,
      autoY: this.autoY,
    };
  }
}
