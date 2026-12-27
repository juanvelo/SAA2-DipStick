/**
 * export_touchstone.js — Generador y descargador estándar Touchstone v1.1 (.s1p y .s2p).
 * Formato: `# HZ S RI R 50` (Frecuencia en Hz, Parámetros S en Real/Imaginario, Z0 = 50 Ω).
 * Cero dependencias externas; 100% compatible con SimSmith, QUCS, NanoVNA-Saver, scikit-rf y MATLAB.
 */

function fmtNum(val) {
  const n = Number.isFinite(val) ? val : 0;
  // Evitar "-0.000000"
  const clean = Math.abs(n) < 5e-10 ? 0 : n;
  return clean.toFixed(6);
}

function fmtFreqHz(hz) {
  return Number.isFinite(hz) ? String(Math.round(hz)) : '0';
}

function fmtMHzForFile(hz) {
  const mhz = hz / 1e6;
  return Number.isInteger(mhz) ? String(mhz) : String(Number(mhz.toFixed(2)));
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * Genera nombre de archivo descriptivo:
 * ej. `saa2_140-150MHz_101pts_20261220_193012.s1p`
 */
export function buildTouchstoneFilename(points, ext = 's1p', date = new Date()) {
  const cleanExt = ext.replace(/^\./, '').toLowerCase();
  const count = points ? points.length : 0;
  const startStr = count > 0 ? fmtMHzForFile(points[0].freqHz) : '0';
  const stopStr = count > 0 ? fmtMHzForFile(points[count - 1].freqHz) : '0';

  const stamp =
    `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}_` +
    `${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`;

  return `saa2_${startStr}-${stopStr}MHz_${count}pts_${stamp}.${cleanExt}`;
}

function buildHeaderLines(points, meta = {}) {
  const nowIso = meta.date instanceof Date ? meta.date.toISOString() : new Date().toISOString();
  const modeLabel = meta.mode || 'Flash 0x88';
  const deviceLabel = meta.device || 'SAA2-DipStick';
  const calLabel = meta.calStatus || '';

  const n = points.length;
  const fStartMHz = (points[0].freqHz / 1e6).toFixed(3);
  const fStopMHz = (points[n - 1].freqHz / 1e6).toFixed(3);

  const lines = [
    '! SAA2-DipStick Web',
    `! Date: ${nowIso}`,
    `! Mode: ${modeLabel}${calLabel ? ` (${calLabel})` : ''}`,
    `! Device: ${deviceLabel}`,
    `! Sweep: ${fStartMHz} MHz - ${fStopMHz} MHz, ${n} points`,
    '# HZ S RI R 50',
  ];
  return lines;
}

/**
 * Construye contenido Touchstone v1.1 de 1 puerto (.s1p).
 *
 * @param {Array<{freqHz: number, s11Re?: number, s11Im?: number, s11?: {re: number, im: number}}>} points
 * @param {{ mode?: string, device?: string, calStatus?: string, date?: Date }} [meta]
 */
export function buildTouchstoneS1P(points, meta = {}) {
  if (!points || points.length === 0) {
    throw new Error('No hay datos de barrido para exportar a .s1p.');
  }

  const lines = buildHeaderLines(points, meta);
  for (const pt of points) {
    const s11Re = pt.s11 ? pt.s11.re : pt.s11Re;
    const s11Im = pt.s11 ? pt.s11.im : pt.s11Im;
    lines.push(`${fmtFreqHz(pt.freqHz)} ${fmtNum(s11Re)} ${fmtNum(s11Im)}`);
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Construye contenido Touchstone v1.1 de 2 puertos (.s2p).
 * Como el SAA-2 es VNA de 1 camino (S11 y S21), S12 y S22 se rellenan con 0.000000.
 *
 * @param {Array<{
 *   freqHz: number,
 *   s11Re?: number, s11Im?: number, s21Re?: number, s21Im?: number,
 *   s11?: {re: number, im: number}, s21?: {re: number, im: number}
 * }>} points
 * @param {{ mode?: string, device?: string, calStatus?: string, date?: Date }} [meta]
 */
export function buildTouchstoneS2P(points, meta = {}) {
  if (!points || points.length === 0) {
    throw new Error('No hay datos de barrido para exportar a .s2p.');
  }

  const lines = buildHeaderLines(points, meta);
  for (const pt of points) {
    const s11Re = pt.s11 ? pt.s11.re : pt.s11Re;
    const s11Im = pt.s11 ? pt.s11.im : pt.s11Im;
    const s21Re = pt.s21 ? pt.s21.re : pt.s21Re;
    const s21Im = pt.s21 ? pt.s21.im : pt.s21Im;

    lines.push(
      `${fmtFreqHz(pt.freqHz)} ${fmtNum(s11Re)} ${fmtNum(s11Im)} ${fmtNum(s21Re)} ${fmtNum(s21Im)} 0.000000 0.000000 0.000000 0.000000`
    );
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Dispara la descarga local de un archivo de texto en el navegador sin red.
 */
export function downloadTextFile(filename, content, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
