/**
 * capture.js — Composite PNG screenshot (download + clipboard) and short video clip
 * recorder (MediaRecorder + offscreen composite canvas, max 60 s) for SAA2-DipStick Web VNA.
 * Zero external dependencies; 100% offline. Reads active Dark/Daylight chart theme palette.
 */

import { getChartTheme } from './charts.js';

export const SNAPSHOT_WIDTH = 1600;
export const SNAPSHOT_HEIGHT = 900;
export const CLIP_WIDTH = 1280;
export const CLIP_HEIGHT = 720;
export const CLIP_FPS = 15;
export const MAX_CLIP_SECONDS = 60;

const FONT_SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const FONT_MONO = 'ui-monospace, "Cascadia Mono", "JetBrains Mono", Consolas, monospace';

const MIME_CANDIDATES = Object.freeze([
  { mimeType: 'video/webm;codecs=vp9', ext: 'webm' },
  { mimeType: 'video/webm;codecs=vp8', ext: 'webm' },
  { mimeType: 'video/webm', ext: 'webm' },
  { mimeType: 'video/mp4', ext: 'mp4' },
]);

function pad2(n) {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function fmtMHzToken(hz) {
  if (!Number.isFinite(hz) || hz < 0) return '0';
  const mhz = hz / 1e6;
  return Number.isInteger(mhz) ? String(mhz) : String(Number(mhz.toFixed(2)));
}

/**
 * Formats seconds as `MM:SS` (e.g. `00:12`, `01:00`).
 */
export function formatRecordingTime(totalSeconds) {
  const s = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${pad2(mins)}:${pad2(secs)}`;
}

/**
 * Generates a descriptive, filesystem-safe filename for PNG screenshots or video clips:
 *  - PNG:  `SAA2_140-150MHz_20261223_173015.png`
 *  - Clip: `SAA2_clip_140-150MHz_20261223_173015.webm`
 */
export function buildCaptureFilename({
  startHz = 0,
  stopHz = 0,
  prefix = 'SAA2',
  ext = 'png',
  date = new Date(),
} = {}) {
  const safePrefix = String(prefix || 'SAA2')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'SAA2';
  const safeExt = String(ext || 'png')
    .replace(/^\.+/, '')
    .replace(/[^a-zA-Z0-9]+/g, '')
    .toLowerCase() || 'png';

  const startStr = fmtMHzToken(startHz);
  const stopStr = fmtMHzToken(stopHz);
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const stamp =
    `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}_` +
    `${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;

  const freqPart =
    Number.isFinite(startHz) && Number.isFinite(stopHz) && startHz > 0 && startHz === stopHz
      ? `${startStr}MHz`
      : `${startStr}-${stopStr}MHz`;

  return `${safePrefix}_${freqPart}_${stamp}.${safeExt}`;
}

/**
 * Resolves composite canvas layout and filename prefixes for the active tab ('vna' | 'tune' | 'filter').
 * Pure helper exported for unit testing and shared by PNG snapshots and video clip recording.
 */
export function resolveCaptureLayout(opts = {}) {
  const validTabs = ['vna', 'tune', 'filter', 'cable', 'choke', 'multiband'];
  const tab = validTabs.includes(opts.tab) ? opts.tab : 'vna';
  const isDual =
    tab === 'vna' && !opts.primaryCanvas && Boolean(opts.cartesianCanvas || opts.smithCanvas);

  const prefixMap = {
    vna: { file: 'SAA2', clip: 'SAA2_clip', sub: 'Web VNA · Z₀ = 50 Ω' },
    tune: { file: 'SAA2_tune', clip: 'SAA2_tune_clip', sub: 'Tune Mode · Z₀ = 50 Ω' },
    filter: { file: 'SAA2_filter', clip: 'SAA2_filter_clip', sub: 'Filter / S21 · Z₀ = 50 Ω' },
    cable: { file: 'SAA2_cable', clip: 'SAA2_cable_clip', sub: 'Cable / Coax · Z₀ = 50 Ω' },
    choke: { file: 'SAA2_choke', clip: 'SAA2_choke_clip', sub: 'Choke Check (S21) · Z₀ = 50 Ω' },
    multiband: {
      file: 'SAA2_multiband',
      clip: 'SAA2_multiband_clip',
      sub: 'Multi-Band Scan · Z₀ = 50 Ω',
    },
  };
  const cfg = prefixMap[tab];

  const canvases = isDual
    ? [opts.cartesianCanvas || null, opts.smithCanvas || null]
    : [opts.primaryCanvas || opts.cartesianCanvas || null];

  return {
    tab,
    layout: isDual ? 'dual' : 'single',
    canvases,
    filenamePrefix: opts.filenamePrefix || cfg.file,
    clipPrefix: opts.clipPrefix || cfg.clip,
    subtitleRight: opts.subtitleRight || cfg.sub,
  };
}

/**
 * Selects the best supported MediaRecorder MIME type & file extension.
 * Returns `null` if MediaRecorder is unavailable or supports none of the candidate types.
 */
export function selectSupportedVideoMime(mediaRecorderClass = globalThis.MediaRecorder) {
  if (typeof mediaRecorderClass !== 'function') {
    return null;
  }

  if (typeof mediaRecorderClass.isTypeSupported !== 'function') {
    return { mimeType: '', ext: 'webm' };
  }

  for (const cand of MIME_CANDIDATES) {
    try {
      if (mediaRecorderClass.isTypeSupported(cand.mimeType)) {
        return { ...cand };
      }
    } catch {
      // Ignore browser-specific probe errors
    }
  }

  return null;
}

/**
 * Returns true if the current browser supports offscreen canvas video recording.
 */
export function isClipRecordingSupported() {
  const hasStream =
    typeof HTMLCanvasElement !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.captureStream === 'function';
  return hasStream && selectSupportedVideoMime() !== null;
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function drawContainedCanvas(ctx, srcCanvas, boxX, boxY, boxW, boxH, pal) {
  // Panel frame
  ctx.fillStyle = pal.outerBg;
  ctx.strokeStyle = pal.snapFrameBorder;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(boxX, boxY, boxW, boxH, 10);
  ctx.fill();
  ctx.stroke();

  if (!srcCanvas || !srcCanvas.width || !srcCanvas.height) {
    return;
  }

  const innerPad = 6;
  const availW = Math.max(1, boxW - innerPad * 2);
  const availH = Math.max(1, boxH - innerPad * 2);
  const srcAspect = srcCanvas.width / srcCanvas.height;
  const boxAspect = availW / availH;

  let drawW = availW;
  let drawH = availH;
  if (srcAspect > boxAspect) {
    drawH = availW / srcAspect;
  } else {
    drawW = availH * srcAspect;
  }

  const dx = boxX + innerPad + (availW - drawW) / 2;
  const dy = boxY + innerPad + (availH - drawH) / 2;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(boxX + 1, boxY + 1, boxW - 2, boxH - 2, 9);
  ctx.clip();
  ctx.drawImage(srcCanvas, dx, dy, drawW, drawH);
  ctx.restore();
}

function formatLocalTimestamp(date) {
  const d = date instanceof Date ? date : new Date();
  return (
    `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ` +
    `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
  );
}

/* ==================== 1. Composite Snapshot Renderer ==================== */

/**
 * Draws the technical header + side-by-side Cartesian & Smith charts onto an offscreen canvas.
 *
 * @param {{
 *   width?: number,
 *   height?: number,
 *   cartesianCanvas: HTMLCanvasElement,
 *   smithCanvas: HTMLCanvasElement,
 *   deviceLabel?: string,
 *   modeLabel?: string,
 *   calLabel?: string,
 *   startHz?: number,
 *   stopHz?: number,
 *   pointsCount?: number,
 *   dipSummary?: string,
 *   refActive?: boolean,
 *   date?: Date
 * }} opts
 * @param {HTMLCanvasElement | null} [targetCanvas=null]
 */
export function renderCompositeSnapshot(opts, targetCanvas = null) {
  const width = opts.width || SNAPSHOT_WIDTH;
  const height = opts.height || SNAPSHOT_HEIGHT;

  const canvas = targetCanvas || document.createElement('canvas');
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  const ctx = canvas.getContext('2d');
  const pal = getChartTheme();
  const scale = width / SNAPSHOT_WIDTH;
  const pad = Math.round(22 * scale);
  const headerH = Math.round(92 * scale);
  const gap = Math.round(16 * scale);

  // Theme-aware RF lab background
  ctx.fillStyle = pal.snapRootBg;
  ctx.fillRect(0, 0, width, height);

  // Header panel
  const hdrX = pad;
  const hdrY = pad;
  const hdrW = width - pad * 2;

  ctx.fillStyle = pal.snapHdrBg;
  ctx.strokeStyle = pal.snapHdrBorder;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(hdrX, hdrY, hdrW, headerH, 10);
  ctx.fill();
  ctx.stroke();

  // Accent bar on left edge of header
  ctx.fillStyle = pal.snapHdrAccent;
  ctx.fillRect(hdrX + 1, hdrY + 8, Math.max(3, Math.round(4 * scale)), headerH - 16);

  const leftX = hdrX + Math.round(18 * scale);
  const rightX = hdrX + hdrW - Math.round(18 * scale);
  const row1Y = hdrY + Math.round(31 * scale);
  const row2Y = hdrY + Math.round(66 * scale);

  // Row 1 Left: Title + Device + Mode/Cal
  ctx.fillStyle = pal.snapHdrTitle;
  ctx.font = `700 ${Math.round(22 * scale)}px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('SAA2-DipStick', leftX, row1Y);

  const titleW = ctx.measureText('SAA2-DipStick').width;
  const metaParts = [opts.deviceLabel, opts.modeLabel, opts.calLabel].filter(Boolean);
  if (opts.refActive) metaParts.push('REF ON');
  if (metaParts.length > 0) {
    ctx.fillStyle = pal.snapHdrMeta;
    ctx.font = `600 ${Math.round(14 * scale)}px ${FONT_MONO}`;
    ctx.fillText(`·  ${metaParts.join('  |  ')}`, leftX + titleW + Math.round(14 * scale), row1Y + 1);
  }

  const resolved = resolveCaptureLayout(opts);

  // Row 1 Right: Local date/time + Sweep range & points (or custom tab rangeLabel)
  let rightRange = opts.rangeLabel;
  if (!rightRange) {
    const rangeStr =
      Number.isFinite(opts.startHz) && Number.isFinite(opts.stopHz) && opts.stopHz > opts.startHz
        ? `${(opts.startHz / 1e6).toFixed(2)}–${(opts.stopHz / 1e6).toFixed(2)} MHz`
        : Number.isFinite(opts.startHz) && opts.startHz > 0
        ? `${(opts.startHz / 1e6).toFixed(3)} MHz`
        : '—';
    const ptsStr = opts.pointsCount > 0 ? `${opts.pointsCount} pts` : '0 pts';
    rightRange = `${rangeStr}  ·  ${ptsStr}`;
  }
  const rightTop = `${rightRange}  ·  ${formatLocalTimestamp(opts.date)}`;
  ctx.fillStyle = pal.snapHdrRight;
  ctx.font = `600 ${Math.round(13.5 * scale)}px ${FONT_MONO}`;
  ctx.textAlign = 'right';
  ctx.fillText(rightTop, rightX, row1Y + 1);

  // Subtle horizontal divider inside header
  ctx.strokeStyle = pal.snapHdrDivider;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(hdrX + Math.round(14 * scale), hdrY + Math.round(48 * scale));
  ctx.lineTo(hdrX + hdrW - Math.round(14 * scale), hdrY + Math.round(48 * scale));
  ctx.stroke();

  // Row 2: Telemetry summary
  ctx.textAlign = 'left';
  ctx.fillStyle = pal.snapHdrDip;
  ctx.font = `600 ${Math.round(14 * scale)}px ${FONT_MONO}`;
  ctx.fillText(opts.dipSummary || '—', leftX, row2Y);

  ctx.textAlign = 'right';
  ctx.fillStyle = pal.textMuted;
  ctx.font = `500 ${Math.round(12 * scale)}px ${FONT_SANS}`;
  ctx.fillText(resolved.subtitleRight, rightX, row2Y);

  // Body area: dual (Cartesian ~62% + Smith ~38%) for VNA, or full-width single canvas for Tune / Filter
  const bodyY = hdrY + headerH + gap;
  const bodyH = height - bodyY - pad;
  const bodyW = width - pad * 2;

  if (resolved.layout === 'dual') {
    const smithW = Math.min(bodyH, Math.round(bodyW * 0.39));
    const cartW = bodyW - smithW - gap;
    drawContainedCanvas(ctx, resolved.canvases[0], pad, bodyY, cartW, bodyH, pal);
    drawContainedCanvas(ctx, resolved.canvases[1], pad + cartW + gap, bodyY, smithW, bodyH, pal);
  } else {
    drawContainedCanvas(ctx, resolved.canvases[0], pad, bodyY, bodyW, bodyH, pal);
  }

  return canvas;
}

/* ==================== 2. PNG Screenshot + Clipboard ==================== */

/**
 * Renders a 1600×900 composite PNG, downloads it, and attempts to copy it to the clipboard.
 */
export async function captureScreenshot(opts) {
  const now = opts.date instanceof Date ? opts.date : new Date();
  const resolved = resolveCaptureLayout(opts);
  const canvas = renderCompositeSnapshot({
    ...opts,
    width: SNAPSHOT_WIDTH,
    height: SNAPSHOT_HEIGHT,
    date: now,
  });

  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('Failed to encode PNG snapshot.'));
    }, 'image/png');
  });

  const filename = buildCaptureFilename({
    startHz: opts.startHz,
    stopHz: opts.stopHz,
    prefix: resolved.filenamePrefix,
    ext: 'png',
    date: now,
  });

  triggerBlobDownload(blob, filename);

  let copied = false;
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.write === 'function' &&
      typeof ClipboardItem !== 'undefined'
    ) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      copied = true;
    }
  } catch {
    // Graceful fallback when browser blocks clipboard write; download still succeeded
    copied = false;
  }

  return { filename, copied, size: blob.size };
}

/* ==================== 3. Short Video Clip Recorder (max 60 s) ==================== */

/**
 * Creates a controller for recording a short composite video clip (1280×720 @ 15 fps, max 60 s).
 *
 * @param {() => object} getRenderOpts  Callback returning current renderCompositeSnapshot() options
 * @param {{
 *   onTick?: (elapsedSec: number, maxSec: number) => void,
 *   onStop?: (info: { filename: string, durationSec: number, size: number, autoStopped: boolean }) => void,
 *   onError?: (err: Error) => void
 * }} [callbacks]
 */
export function createClipRecorder(getRenderOpts, callbacks = {}) {
  let recording = false;
  let recorder = null;
  let stream = null;
  let canvas = null;
  let frameTimer = null;
  let tickTimer = null;
  let startTimeMs = 0;
  let chunks = [];
  let chosenMime = null;
  let autoStopped = false;
  let metaAtStart = { startHz: 0, stopHz: 0 };

  function cleanupTimersAndStream() {
    if (frameTimer) {
      clearInterval(frameTimer);
      frameTimer = null;
    }
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    if (stream) {
      for (const track of stream.getTracks()) {
        try { track.stop(); } catch { /* ignore */ }
      }
      stream = null;
    }
    recorder = null;
    canvas = null;
    recording = false;
  }

  function renderFrame() {
    if (!canvas) return;
    const opts = getRenderOpts();
    renderCompositeSnapshot(
      {
        ...opts,
        width: CLIP_WIDTH,
        height: CLIP_HEIGHT,
        date: new Date(),
      },
      canvas
    );
  }

  function start() {
    if (recording) return;
    if (!isClipRecordingSupported()) {
      throw new Error('Video clip recording (MediaRecorder / captureStream) is not supported.');
    }

    chosenMime = selectSupportedVideoMime();
    if (!chosenMime) {
      throw new Error('No supported MediaRecorder video codec found in this browser.');
    }

    canvas = document.createElement('canvas');
    canvas.width = CLIP_WIDTH;
    canvas.height = CLIP_HEIGHT;

    const initialOpts = getRenderOpts();
    const initialResolved = resolveCaptureLayout(initialOpts);
    metaAtStart = {
      startHz: initialOpts.startHz || 0,
      stopHz: initialOpts.stopHz || 0,
      clipPrefix: initialResolved.clipPrefix,
    };

    renderFrame();
    stream = canvas.captureStream(CLIP_FPS);
    chunks = [];
    autoStopped = false;

    const recOptions = { videoBitsPerSecond: 2_500_000 };
    if (chosenMime.mimeType) {
      recOptions.mimeType = chosenMime.mimeType;
    }

    recorder = new MediaRecorder(stream, recOptions);

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
      }
    };

    recorder.onerror = (ev) => {
      const err = ev?.error || new Error('MediaRecorder error.');
      cleanupTimersAndStream();
      if (typeof callbacks.onError === 'function') {
        callbacks.onError(err);
      }
    };

    recorder.onstop = () => {
      const durationSec = Math.min(
        MAX_CLIP_SECONDS,
        Math.max(1, Math.round((Date.now() - startTimeMs) / 1000))
      );
      const blobType = chosenMime.mimeType || 'video/webm';
      const blob = new Blob(chunks, { type: blobType });
      chunks = [];

      const latestOpts = getRenderOpts();
      const latestResolved = resolveCaptureLayout(latestOpts);
      const filename = buildCaptureFilename({
        startHz: latestOpts.startHz || metaAtStart.startHz,
        stopHz: latestOpts.stopHz || metaAtStart.stopHz,
        prefix: metaAtStart.clipPrefix || latestResolved.clipPrefix,
        ext: chosenMime.ext,
        date: new Date(),
      });

      const wasAuto = autoStopped;
      cleanupTimersAndStream();

      if (blob.size > 0) {
        triggerBlobDownload(blob, filename);
      }

      if (typeof callbacks.onStop === 'function') {
        callbacks.onStop({ filename, durationSec, size: blob.size, autoStopped: wasAuto });
      }
    };

    startTimeMs = Date.now();
    recording = true;
    recorder.start(500);

    frameTimer = setInterval(renderFrame, Math.round(1000 / CLIP_FPS));
    if (typeof callbacks.onTick === 'function') {
      callbacks.onTick(0, MAX_CLIP_SECONDS);
    }

    tickTimer = setInterval(() => {
      if (!recording) return;
      const elapsedSec = Math.floor((Date.now() - startTimeMs) / 1000);
      if (typeof callbacks.onTick === 'function') {
        callbacks.onTick(Math.min(elapsedSec, MAX_CLIP_SECONDS), MAX_CLIP_SECONDS);
      }
      if (elapsedSec >= MAX_CLIP_SECONDS) {
        autoStopped = true;
        stop();
      }
    }, 250);
  }

  function stop() {
    if (!recording) return;
    if (frameTimer) {
      clearInterval(frameTimer);
      frameTimer = null;
    }
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch (err) {
        cleanupTimersAndStream();
        if (typeof callbacks.onError === 'function') {
          callbacks.onError(err);
        }
      }
    } else {
      cleanupTimersAndStream();
    }
  }

  return {
    start,
    stop,
    isRecording: () => recording,
  };
}
