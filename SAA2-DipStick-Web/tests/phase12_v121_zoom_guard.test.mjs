import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ChartZoomState,
  BOX_ZOOM_DRAG_THRESHOLD_PX,
  clampZoomRange,
  isBoxZoomDrag,
  placeFloatingBox,
  rectOverlapArea,
} from '../js/chart_zoom.js';
import { CartesianChart } from '../js/charts.js';
import { FilterChart, analyzeFilterS21 } from '../js/mode_filter.js';
import { enrichSample } from '../js/rf_math.js';
import { simulateSweep } from '../js/demo_sim.js';
import {
  DFU_SCREEN_MODELS,
  GITHUB_RELEASES_URL,
  checkFirmwareScreenMatch,
} from '../js/flasher_v2.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, '..');

/* ==================== 1. ChartZoomState Tests ==================== */

assert.equal(BOX_ZOOM_DRAG_THRESHOLD_PX, 6, 'Box zoom threshold must be strictly 6 px');

{
  let notifyCount = 0;
  const z = new ChartZoomState({
    startHz: 140e6,
    stopHz: 150e6,
    onChange: () => {
      notifyCount++;
    },
  });

  assert.equal(z.zoomed, false);
  assert.equal(z.viewStartHz, 140e6);
  assert.equal(z.viewStopHz, 150e6);

  // Wheel zoom in centered at anchor fraction 0.3 (143 MHz)
  const changed = z.zoomAtFraction(0.3, 0.5);
  assert.equal(changed, true);
  assert.equal(z.zoomed, true);
  assert.ok(notifyCount >= 1);
  // Span halved from 10 MHz to 5 MHz; 143 MHz must remain at fraction 0.3
  const r1 = z.getRange();
  assert.ok(Math.abs((r1.stopHz - r1.startHz) - 5e6) < 10, 'Span should be 5 MHz');
  const anchorAfter = r1.startHz + 0.3 * (r1.stopHz - r1.startHz);
  assert.ok(Math.abs(anchorAfter - 143e6) < 10, 'Anchor frequency must stay pinned under cursor');

  // Box zoom to [0.2, 0.6] of current [141.5, 146.5] MHz -> [142.5, 144.5] MHz
  z.zoomToBox(0.2, 0.6);
  const rBox = z.getRange();
  assert.equal(rBox.zoomed, true);
  assert.ok(Math.abs(rBox.startHz - 142.5e6) < 10);
  assert.ok(Math.abs(rBox.stopHz - 144.5e6) < 10);

  // Pan left past fullStartHz -> clamps cleanly at 140 MHz preserving 2 MHz span
  z.panByFraction(-2.0);
  const rPanL = z.getRange();
  assert.equal(rPanL.startHz, 140e6);
  assert.ok(Math.abs((rPanL.stopHz - rPanL.startHz) - 2e6) < 10);

  // Pan right past fullStopHz -> clamps cleanly at 150 MHz preserving 2 MHz span
  z.panByFraction(10.0);
  const rPanR = z.getRange();
  assert.equal(rPanR.stopHz, 150e6);
  assert.ok(Math.abs((rPanR.stopHz - rPanR.startHz) - 2e6) < 10);

  // Live sweep on same bounds preserves zoom
  z.setBounds(140e6, 150e6, { preserveZoom: true });
  assert.equal(z.zoomed, true);
  assert.equal(z.viewStopHz, 150e6);

  // Changing sweep bounds resets zoom automatically
  z.setBounds(1e6, 30e6, { preserveZoom: true });
  assert.equal(z.zoomed, false);
  assert.equal(z.viewStartHz, 1e6);
  assert.equal(z.viewStopHz, 30e6);

  // Zooming out back to full range snaps zoomed -> false
  z.zoomAtFraction(0.5, 0.5);
  assert.equal(z.zoomed, true);
  z.zoomAtFraction(0.5, 3.0);
  assert.equal(z.zoomed, false);
  assert.equal(z.viewStartHz, 1e6);
  assert.equal(z.viewStopHz, 30e6);

  // Explicit reset()
  z.zoomToBox(0.3, 0.5);
  assert.equal(z.zoomed, true);
  assert.equal(z.reset(), true);
  assert.equal(z.zoomed, false);
  assert.equal(z.reset(), false);
}

{
  // clampZoomRange protects minimum span and swapped inputs
  const c = clampZoomRange(145e6, 145e6 + 1, 140e6, 150e6);
  assert.equal(c.zoomed, true);
  assert.ok(c.stopHz - c.startHz >= 1000, 'Minimum zoom span must be enforced');
}

console.log('✓ ChartZoomState box zoom, wheel anchor zoom, clamped pan, live preserve & reset');

/* ==================== 2. DFU Screen Hardware Guard Tests ==================== */

assert.ok(
  GITHUB_RELEASES_URL.startsWith('https://github.com/'),
  'GITHUB_RELEASES_URL must point to GitHub Releases'
);

// Unselected screen model must fail mandatory guard
{
  const res = checkFirmwareScreenMatch(null, 'firmware.bin');
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'NO_SCREEN_SELECTED');
}

// 4.0 in (SAA-2N) matching filenames
for (const name of [
  'firmware_saa2n.bin',
  'SAA2N-DipStick-v1.2.0.bin',
  'saa-2n_fw.bin',
  'dipstick_4.0_v1.2.1.bin',
]) {
  const res = checkFirmwareScreenMatch(DFU_SCREEN_MODELS.SAA2N_40, name);
  assert.equal(res.ok, true, `Expected ${name} to match 4.0" SAA-2N`);
  assert.equal(res.mismatch, false);
}

// 4.0 in (SAA-2N) mismatched filenames
for (const name of ['firmware.bin', 'SAA2-DipStick-v1.2.0.bin', 'dipstick_2.8.bin']) {
  const res = checkFirmwareScreenMatch(DFU_SCREEN_MODELS.SAA2N_40, name);
  assert.equal(res.ok, false, `Expected ${name} to warn on 4.0" SAA-2N`);
  assert.equal(res.mismatch, true);
  assert.equal(res.reason, 'EXPECTED_SAA2N');
}

// 2.8 in (SAA-2) matching filenames
for (const name of ['firmware.bin', 'SAA2-DipStick-v1.2.0.bin', 'saa2_2.8_fw.bin']) {
  const res = checkFirmwareScreenMatch(DFU_SCREEN_MODELS.SAA2_28, name);
  assert.equal(res.ok, true, `Expected ${name} to match 2.8" SAA-2`);
  assert.equal(res.mismatch, false);
}

// 2.8 in (SAA-2) mismatched filenames
for (const name of [
  'firmware_saa2n.bin',
  'SAA2N-DipStick-v1.2.0.bin',
  'saa2_4.0.bin',
  'st7796_v1.2.bin',
]) {
  const res = checkFirmwareScreenMatch(DFU_SCREEN_MODELS.SAA2_28, name);
  assert.equal(res.ok, false, `Expected ${name} to warn on 2.8" SAA-2`);
  assert.equal(res.mismatch, true);
  assert.equal(res.reason, 'UNEXPECTED_SAA2N');
}

console.log('✓ checkFirmwareScreenMatch() mandatory 2.8" vs 4.0" hardware guard');

/* ==================== 3. Versioning & Service Worker Cache Check ==================== */

const swText = fs.readFileSync(path.join(WEB_ROOT, 'sw.js'), 'utf8');
assert.match(swText, /saa2-dipstick-web-v18/, 'sw.js cache version must be bumped to v18');
assert.match(swText, /\.\/js\/chart_zoom\.js/, 'sw.js must precache ./js/chart_zoom.js');

const htmlText = fs.readFileSync(path.join(WEB_ROOT, 'index.html'), 'utf8');
assert.match(htmlText, /v1\.2\.1/, 'index.html must show Web App version v1.2.1');
assert.match(htmlText, /github\.com\/Juanvelo\/SAA2-DipStick\/releases/, 'Flash FW modal must include GitHub Releases link');

console.log('✓ v1.2.1 version label, Releases link & sw.js v18 precache verified');

/* ==================== 4. Short-Click Pin (<= 6 px) vs Box Zoom (> 6 px) Tests ==================== */

assert.equal(isBoxZoomDrag(100, 100), false);
assert.equal(isBoxZoomDrag(100, 106), false, '6 px drift must remain a short click');
assert.equal(isBoxZoomDrag(100, 107), true, '7 px drift must activate Box Zoom');

function createMockEventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, event = {}) {
      const fns = listeners.get(type) || [];
      for (const fn of fns) fn(event);
    },
  };
}

function createMockCtx() {
  const noop = () => {};
  return {
    setTransform: noop,
    fillRect: noop,
    strokeRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    rect: noop,
    roundRect: noop,
    clip: noop,
    fill: noop,
    stroke: noop,
    save: noop,
    restore: noop,
    setLineDash: noop,
    fillText: noop,
    measureText: (txt) => ({ width: String(txt || '').length * 6 }),
  };
}

function createMockCanvas(width = 600, height = 320) {
  const target = createMockEventTarget();
  const ctx = createMockCtx();
  const parent = { clientWidth: width, clientHeight: height };
  return {
    width,
    height,
    clientWidth: width,
    clientHeight: height,
    parentElement: parent,
    style: { cursor: 'crosshair' },
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
    addEventListener: target.addEventListener,
    dispatch: target.dispatch,
  };
}

// Install lightweight mock window for drag listeners
const prevWindow = globalThis.window;
const mockWindowTarget = createMockEventTarget();
globalThis.window = {
  devicePixelRatio: 1,
  addEventListener: mockWindowTarget.addEventListener,
};

try {
  // 4A. CartesianChart (VNA): short click pins, drag > 6 px zooms without pinning, zoomed click pins
  const vnaCanvas = createMockCanvas(600, 320);
  const vnaZoom = new ChartZoomState({ startHz: 140e6, stopHz: 150e6 });
  const pinCalls = [];
  const hoverCalls = [];

  const vnaChart = new CartesianChart(vnaCanvas, {
    zoomState: vnaZoom,
    onHoverIndex: (idx) => {
      hoverCalls.push(idx);
      vnaChart.setCursor(idx, vnaChart.pinnedIndex);
    },
    onPinIndex: (idx) => {
      pinCalls.push(idx);
      vnaChart.setCursor(vnaChart.activeIndex, idx);
    },
  });

  const vnaRaw = simulateSweep(140e6, 150e6, 101, 'antenna', { noiseLevel: 0 }).samples;
  const vnaPts = vnaRaw.map((s) => enrichSample(s));
  vnaChart.setData(vnaPts, null, { startHz: 140e6, stopHz: 150e6 });

  const simulateGesture = (canvas, xStart, xEnd, { button = 0, shiftKey = false, y = 140 } = {}) => {
    canvas.dispatch('mousedown', { clientX: xStart, clientY: y, button, shiftKey, preventDefault() {} });
    mockWindowTarget.dispatch('mousemove', { clientX: xEnd, clientY: y, button, shiftKey });
    mockWindowTarget.dispatch('mouseup', { clientX: xEnd, clientY: y, button, shiftKey });
    if (button === 0) {
      canvas.dispatch('click', { clientX: xEnd, clientY: y, button, shiftKey });
    }
  };

  // Short click (5 px drift <= 6 px) while unzoomed -> MUST pin, MUST NOT zoom
  simulateGesture(vnaCanvas, 300, 305);
  assert.equal(vnaChart.isZoomed(), false, 'Short click <= 6 px must not trigger Box Zoom');
  assert.equal(pinCalls.length, 1, 'Short click <= 6 px must fire onPinIndex');
  const vnaPinnedIdx = pinCalls[0];
  assert.ok(vnaPinnedIdx !== null && vnaPinnedIdx >= 0, 'Pinned index must be valid');

  // While pinned, mousemove MUST still update live hover tracking while preserving pinnedIndex
  // AND both full floating readout boxes must be rendered without overlapping!
  const hoverBefore = hoverCalls.length;
  vnaCanvas.dispatch('mousemove', { clientX: 290, clientY: 140, shiftKey: false });
  assert.ok(hoverCalls.length > hoverBefore, 'mousemove must still fire onHoverIndex when a marker is pinned');
  assert.notEqual(vnaChart.activeIndex, vnaPinnedIdx, 'Live hover index must track pointer independently of pin');
  assert.equal(vnaChart.pinnedIndex, vnaPinnedIdx, 'Pinned marker must remain intact while hovering');
  assert.ok(vnaChart._lastPinBoxRect !== null, 'Full PIN readout box must stay rendered during hover');
  assert.ok(vnaChart._lastHoverBoxRect !== null, 'Full hover readout box must render alongside PIN box');
  assert.equal(
    rectOverlapArea(vnaChart._lastPinBoxRect, vnaChart._lastHoverBoxRect, 2),
    0,
    'VNA PIN and hover floating readout boxes must not overlap'
  );

  // Pure placeFloatingBox collision test: adjacent anchors force flip/shift with 0 overlap
  const testPlot = { x: 56, y: 36, w: 500, h: 240 };
  const pinRect = placeFloatingBox(260, 150, 96, testPlot, []);
  const hoverRect = placeFloatingBox(275, 150, 96, testPlot, [pinRect]);
  assert.equal(
    rectOverlapArea(pinRect, hoverRect, 2),
    0,
    'placeFloatingBox() must separate nearby PIN and hover boxes without overlap'
  );

  // mouseleave clears ONLY live hover and preserves pinnedIndex
  vnaCanvas.dispatch('mouseleave', {});
  assert.equal(vnaChart.activeIndex, null, 'mouseleave must clear live hover');
  assert.equal(vnaChart.pinnedIndex, vnaPinnedIdx, 'mouseleave must keep pinned marker intact');

  // Box Zoom drag (80 px > 6 px) -> MUST zoom, MUST NOT fire onPinIndex
  const pinsBeforeDrag = pinCalls.length;
  simulateGesture(vnaCanvas, 200, 280);
  assert.equal(vnaChart.isZoomed(), true, 'Drag > 6 px must activate Box Zoom');
  assert.equal(pinCalls.length, pinsBeforeDrag, 'Box Zoom drag must not fire onPinIndex');

  // Live hover while BOTH zoomed AND pinned must still track pointer
  const zoomedHoverBefore = hoverCalls.length;
  vnaCanvas.dispatch('mousemove', { clientX: 230, clientY: 140, shiftKey: false });
  assert.ok(hoverCalls.length > zoomedHoverBefore, 'mousemove must update hover while zoomed + pinned');
  assert.equal(vnaChart.pinnedIndex, vnaPinnedIdx, 'Pinned marker stays preserved while zoomed + hovering');

  // Immediate short click right after Box Zoom (0 px drift) -> MUST pin at zoomed X
  simulateGesture(vnaCanvas, 260, 260);
  assert.equal(pinCalls.length, pinsBeforeDrag + 1, 'Immediate short click after Box Zoom must pin');

  // Shift + drag pan while zoomed -> shifts window, MUST NOT fire onPinIndex
  const zoomedBeforePan = vnaZoom.getRange();
  simulateGesture(vnaCanvas, 300, 240, { shiftKey: true });
  const zoomedAfterPan = vnaZoom.getRange();
  assert.ok(zoomedAfterPan.startHz > zoomedBeforePan.startHz, 'Shift+drag must pan frequency window');
  assert.equal(pinCalls.length, pinsBeforeDrag + 1, 'Pan drag must not fire onPinIndex');

  // Double-click while zoomed -> restores full view
  vnaCanvas.dispatch('dblclick', { preventDefault() {} });
  assert.equal(vnaChart.isZoomed(), false, 'Double-click must reset zoom');

  // 4B. FilterChart (Filter S21): short click pins, live hover tracks alongside pin, drag > 6 px zooms
  const filterCanvas = createMockCanvas(600, 320);
  const filterZoom = new ChartZoomState({ startHz: 13e6, stopHz: 15.4e6 });
  const filterChart = new FilterChart(filterCanvas, { zoomState: filterZoom });

  const filterRaw = simulateSweep(13e6, 15.4e6, 101, 'filter', { noiseLevel: 0 }).samples;
  const filterPts = filterRaw.map((s) => enrichSample(s));
  filterChart.setData(filterPts, analyzeFilterS21(filterPts), { startHz: 13e6, stopHz: 15.4e6 });

  // Short click (<= 6 px) -> pins marker without zooming
  simulateGesture(filterCanvas, 280, 284);
  assert.equal(filterChart.isZoomed(), false, 'Filter short click <= 6 px must not zoom');
  assert.ok(filterChart.pinnedIndex !== null, 'Filter short click must pin marker');
  const filterPinnedBeforeDrag = filterChart.pinnedIndex;

  // Live hover on FilterChart while pinned updates hoverIndex without altering pinnedIndex
  // AND renders both full PIN + hover readout boxes without overlapping
  filterCanvas.dispatch('mousemove', { clientX: 260, clientY: 140, shiftKey: false });
  assert.ok(filterChart.hoverIndex !== null, 'Filter mousemove must update hoverIndex even when pinned');
  assert.notEqual(filterChart.hoverIndex, filterPinnedBeforeDrag);
  assert.equal(filterChart.pinnedIndex, filterPinnedBeforeDrag, 'Filter pinnedIndex stays intact on hover');
  assert.ok(filterChart._lastPinBoxRect !== null, 'Filter full PIN readout box must stay rendered during hover');
  assert.ok(filterChart._lastHoverBoxRect !== null, 'Filter full hover readout box must render alongside PIN box');
  assert.equal(
    rectOverlapArea(filterChart._lastPinBoxRect, filterChart._lastHoverBoxRect, 2),
    0,
    'Filter PIN and hover floating readout boxes must not overlap'
  );

  // mouseleave clears only hoverIndex
  filterCanvas.dispatch('mouseleave', {});
  assert.equal(filterChart.hoverIndex, null, 'Filter mouseleave must clear hoverIndex');
  assert.equal(filterChart.pinnedIndex, filterPinnedBeforeDrag, 'Filter mouseleave must keep pinnedIndex');

  // Box Zoom drag (> 6 px) -> zooms without changing pin
  simulateGesture(filterCanvas, 220, 340);
  assert.equal(filterChart.isZoomed(), true, 'Filter drag > 6 px must trigger Box Zoom');
  assert.equal(
    filterChart.pinnedIndex,
    filterPinnedBeforeDrag,
    'Filter Box Zoom drag must not alter pinned marker'
  );

  // Double-click restores zoom
  filterCanvas.dispatch('dblclick', { preventDefault() {} });
  assert.equal(filterChart.isZoomed(), false, 'Filter double-click must reset zoom');

  console.log('✓ Dual-layer live hover + pinned marker, Box Zoom (> 6 px) & Pan verified in VNA and Filter');
} finally {
  if (prevWindow === undefined) delete globalThis.window;
  else globalThis.window = prevWindow;
}

console.log('\nALL PHASE 12 (v1.2.1) ZOOM & DFU GUARD TESTS PASSED');
