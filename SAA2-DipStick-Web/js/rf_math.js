/**
 * rf_math.js — Cálculos RF puros y seguros para SAA2-DipStick Web VNA.
 * Sin dependencias externas. Todas las funciones protegen contra división por cero,
 * valores NaN/Infinity y |Γ| >= 1.
 */

export const Z0_DEFAULT = 50;
export const VSWR_MAX = 99.99;
export const DB_FLOOR = -120.0;
export const DB_CEIL = 20.0;
export const IMPEDANCE_MAX = 99999.9;

const RAD_TO_DEG = 180 / Math.PI;

function safeNum(val) {
  return Number.isFinite(val) ? val : 0;
}

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

/**
 * Convierte coeficiente de reflexión complejo Γ = re + j·im a métricas S11.
 *
 * @param {number} re  Parte real de S11 (Γ)
 * @param {number} im  Parte imaginaria de S11 (Γ)
 * @param {number} [z0=50] Impedancia característica de referencia (Ω)
 * @returns {{
 *   re: number,
 *   im: number,
 *   mag: number,
 *   phaseDeg: number,
 *   s11Db: number,
 *   returnLossDb: number,
 *   vswr: number,
 *   r: number,
 *   x: number,
 *   zMag: number,
 *   isOpen: boolean
 * }}
 */
export function gammaToMetrics(re, im, z0 = Z0_DEFAULT) {
  const gRe = safeNum(re);
  const gIm = safeNum(im);
  const mag = Math.hypot(gRe, gIm);
  const phaseDeg = Math.atan2(gIm, gRe) * RAD_TO_DEG;

  // S11 en dB = 20·log10(|Γ|); Return Loss = -20·log10(|Γ|)
  const safeMag = Math.max(mag, 1e-6);
  const s11Db = clamp(20 * Math.log10(safeMag), DB_FLOOR, DB_CEIL);
  const returnLossDb = -s11Db;

  // VSWR = (1 + |Γ|) / (1 - |Γ|), acotado a [1.00, 99.99]
  let vswr;
  if (mag >= 1 - 1e-6) {
    vswr = VSWR_MAX;
  } else {
    vswr = clamp((1 + mag) / (1 - mag), 1.0, VSWR_MAX);
  }

  // Impedancia compleja Z = Z0 * (1 + Γ) / (1 - Γ)
  // Denominador: |1 - Γ|^2 = (1 - re)^2 + im^2
  const denRe = 1 - gRe;
  const denIm = -gIm;
  const denom = denRe * denRe + denIm * denIm;

  let r;
  let x;
  let zMag;
  let isOpen = false;

  if (denom < 1e-10) {
    r = IMPEDANCE_MAX;
    x = 0;
    zMag = IMPEDANCE_MAX;
    isOpen = true;
  } else {
    const rRaw = (z0 * (1 - gRe * gRe - gIm * gIm)) / denom;
    const xRaw = (z0 * (2 * gIm)) / denom;
    r = clamp(rRaw, -IMPEDANCE_MAX, IMPEDANCE_MAX);
    x = clamp(xRaw, -IMPEDANCE_MAX, IMPEDANCE_MAX);
    zMag = Math.min(IMPEDANCE_MAX, Math.hypot(r, x));
  }

  return {
    re: gRe,
    im: gIm,
    mag,
    phaseDeg,
    s11Db,
    returnLossDb,
    vswr,
    r,
    x,
    zMag,
    isOpen,
  };
}

/**
 * Convierte transmisión compleja S21 = re + j·im a magnitud en dB y fase en grados.
 *
 * @param {number} re Parte real de S21
 * @param {number} im Parte imaginaria de S21
 * @returns {{ re: number, im: number, mag: number, db: number, phaseDeg: number }}
 */
export function s21ToMetrics(re, im) {
  const sRe = safeNum(re);
  const sIm = safeNum(im);
  const mag = Math.hypot(sRe, sIm);
  const db = clamp(20 * Math.log10(Math.max(mag, 1e-6)), DB_FLOOR, DB_CEIL);
  const phaseDeg = Math.atan2(sIm, sRe) * RAD_TO_DEG;

  return {
    re: sRe,
    im: sIm,
    mag,
    db,
    phaseDeg,
  };
}

/**
 * Enriquece una muestra cruda calibrada (de protocol_v2.js) con métricas RF completas.
 */
export function enrichSample(sample, z0 = Z0_DEFAULT) {
  const s11 = gammaToMetrics(sample.s11Re, sample.s11Im, z0);
  const s21 = s21ToMetrics(sample.s21Re, sample.s21Im);
  return {
    ...sample,
    s11,
    s21,
  };
}

/**
 * Busca el mínimo VSWR (dip de resonancia) y calcula el ancho de banda
 * contiguo alrededor de la resonancia donde VSWR < threshold (por defecto 2.0:1).
 * Utiliza interpolación lineal en los cruces para mayor precisión entre puntos.
 *
 * @param {Array} points Lista de muestras enriquecidas (ordenadas por frecuencia)
 * @param {number} [vswrThreshold=2.0] Umbral de VSWR para ancho de banda
 * @returns {{
 *   minIndex: number,
 *   minPoint: object | null,
 *   bw2: {
 *     valid: boolean,
 *     lowHz: number,
 *     highHz: number,
 *     spanHz: number,
 *     percent: number,
 *     leftBounded: boolean,
 *     rightBounded: boolean
 *   }
 * }}
 */
export function analyzeSweep(points, vswrThreshold = 2.0) {
  if (!points || points.length === 0) {
    return {
      minIndex: -1,
      minPoint: null,
      bw2: {
        valid: false,
        lowHz: 0,
        highHz: 0,
        spanHz: 0,
        percent: 0,
        leftBounded: false,
        rightBounded: false,
      },
    };
  }

  let minIndex = 0;
  let minVswr = points[0].s11.vswr;

  for (let i = 1; i < points.length; i++) {
    const v = points[i].s11.vswr;
    if (v < minVswr) {
      minVswr = v;
      minIndex = i;
    }
  }

  const minPoint = points[minIndex];

  if (minVswr >= vswrThreshold) {
    return {
      minIndex,
      minPoint,
      bw2: {
        valid: false,
        lowHz: 0,
        highHz: 0,
        spanHz: 0,
        percent: 0,
        leftBounded: false,
        rightBounded: false,
      },
    };
  }

  // Expandir hacia la izquierda mientras VSWR < umbral
  let leftIdx = minIndex;
  while (leftIdx > 0 && points[leftIdx - 1].s11.vswr < vswrThreshold) {
    leftIdx--;
  }

  let lowHz = points[leftIdx].freqHz;
  let leftBounded = false;
  if (leftIdx > 0) {
    const pOut = points[leftIdx - 1];
    const pIn = points[leftIdx];
    const dv = pOut.s11.vswr - pIn.s11.vswr;
    if (Math.abs(dv) > 1e-9) {
      const t = clamp((vswrThreshold - pIn.s11.vswr) / dv, 0, 1);
      lowHz = pIn.freqHz - t * (pIn.freqHz - pOut.freqHz);
    }
    leftBounded = true;
  }

  // Expandir hacia la derecha mientras VSWR < umbral
  let rightIdx = minIndex;
  while (rightIdx < points.length - 1 && points[rightIdx + 1].s11.vswr < vswrThreshold) {
    rightIdx++;
  }

  let highHz = points[rightIdx].freqHz;
  let rightBounded = false;
  if (rightIdx < points.length - 1) {
    const pIn = points[rightIdx];
    const pOut = points[rightIdx + 1];
    const dv = pOut.s11.vswr - pIn.s11.vswr;
    if (Math.abs(dv) > 1e-9) {
      const t = clamp((vswrThreshold - pIn.s11.vswr) / dv, 0, 1);
      highHz = pIn.freqHz + t * (pOut.freqHz - pIn.freqHz);
    }
    rightBounded = true;
  }

  const spanHz = Math.max(0, highHz - lowHz);
  const centerHz = minPoint.freqHz > 0 ? minPoint.freqHz : 1;
  const percent = (spanHz / centerHz) * 100;

  return {
    minIndex,
    minPoint,
    bw2: {
      valid: true,
      lowHz,
      highHz,
      spanHz,
      percent,
      leftBounded,
      rightBounded,
    },
  };
}

/**
 * Calcula el ancho de banda útil alrededor del mínimo global de VSWR (dip de resonancia)
 * buscando el cruce izquierdo y derecho por interpolación lineal del umbral dado (ej. 1.5 o 2.0).
 * Función puramente aditiva que no modifica el contrato de analyzeSweep().
 *
 * @param {ArrayLike<number>} freqsHz   Frecuencias en Hz (ordenadas ascendentemente)
 * @param {ArrayLike<number>} vswrArray Valores de VSWR correspondientes
 * @param {number} threshold            Umbral de VSWR (ej. 1.5 o 2.0)
 * @returns {{
 *   fLowHz: number,
 *   fHighHz: number,
 *   bwHz: number,
 *   fMinHz: number,
 *   vswrMin: number,
 *   boundedLow: boolean,
 *   boundedHigh: boolean
 * } | null}
 */
export function computeVswrBandwidth(freqsHz, vswrArray, threshold) {
  if (
    !freqsHz ||
    !vswrArray ||
    freqsHz.length === 0 ||
    freqsHz.length !== vswrArray.length ||
    !Number.isFinite(threshold) ||
    threshold <= 1.0
  ) {
    return null;
  }

  const n = freqsHz.length;
  let minIdx = -1;
  let vswrMin = Infinity;

  for (let i = 0; i < n; i++) {
    const v = vswrArray[i];
    if (Number.isFinite(v) && v < vswrMin) {
      vswrMin = v;
      minIdx = i;
    }
  }

  if (minIdx < 0 || vswrMin >= threshold) {
    return null;
  }

  let leftIdx = minIdx;
  while (leftIdx > 0 && vswrArray[leftIdx - 1] < threshold) {
    leftIdx--;
  }

  let fLowHz = freqsHz[leftIdx];
  let boundedLow = false;
  if (leftIdx > 0) {
    const vOut = vswrArray[leftIdx - 1];
    const vIn = vswrArray[leftIdx];
    const dv = vOut - vIn;
    if (Math.abs(dv) > 1e-12) {
      const t = clamp((threshold - vIn) / dv, 0, 1);
      fLowHz = freqsHz[leftIdx] - t * (freqsHz[leftIdx] - freqsHz[leftIdx - 1]);
    }
    boundedLow = true;
  }

  let rightIdx = minIdx;
  while (rightIdx < n - 1 && vswrArray[rightIdx + 1] < threshold) {
    rightIdx++;
  }

  let fHighHz = freqsHz[rightIdx];
  let boundedHigh = false;
  if (rightIdx < n - 1) {
    const vIn = vswrArray[rightIdx];
    const vOut = vswrArray[rightIdx + 1];
    const dv = vOut - vIn;
    if (Math.abs(dv) > 1e-12) {
      const t = clamp((threshold - vIn) / dv, 0, 1);
      fHighHz = freqsHz[rightIdx] + t * (freqsHz[rightIdx + 1] - freqsHz[rightIdx]);
    }
    boundedHigh = true;
  }

  const bwHz = Math.max(0, fHighHz - fLowHz);

  return {
    fLowHz,
    fHighHz,
    bwHz,
    fMinHz: freqsHz[minIdx],
    vswrMin,
    boundedLow,
    boundedHigh,
  };
}

/* ==================== Formateadores de lectura ==================== */

export function formatFreqMHz(hz, decimals = 3) {
  if (!Number.isFinite(hz)) return '—';
  return `${(hz / 1e6).toFixed(decimals)} MHz`;
}

export function formatSpanHz(hz) {
  if (!Number.isFinite(hz) || hz < 0) return '—';
  if (hz >= 1e6) return `${(hz / 1e6).toFixed(3)} MHz`;
  if (hz >= 1e3) return `${(hz / 1e3).toFixed(1)} kHz`;
  return `${Math.round(hz)} Hz`;
}

export function formatVswr(vswr) {
  if (!Number.isFinite(vswr)) return '—';
  if (vswr >= VSWR_MAX - 0.005) return `>${VSWR_MAX.toFixed(2)}:1`;
  return `${vswr.toFixed(2)}:1`;
}

export function formatDb(db, decimals = 2) {
  if (!Number.isFinite(db)) return '—';
  return `${db.toFixed(decimals)} dB`;
}

export function formatImpedance(r, x, isOpen = false) {
  if (isOpen || !Number.isFinite(r) || !Number.isFinite(x)) {
    return 'Abierto (>100 kΩ)';
  }
  const absR = Math.abs(r);
  const absX = Math.abs(x);
  const rStr = absR >= 1000 ? `${(r / 1000).toFixed(2)}k` : r.toFixed(1);
  const xStr = absX >= 1000 ? `${(absX / 1000).toFixed(2)}k` : absX.toFixed(1);
  const sign = x >= 0 ? '+' : '−';
  return `${rStr} ${sign} j${xStr} Ω`;
}

/* ==================== Utilidades RF v1.3 (aditivas) ==================== */

/**
 * Formatea un valor de inductancia en Henries a unidades RF legibles (pH, nH, µH, mH).
 */
function formatInductance(lHenries) {
  const abs = Math.abs(lHenries);
  if (abs >= 1e-3) return `${(lHenries * 1e3).toFixed(2)} mH`;
  if (abs >= 1e-6) return `${(lHenries * 1e6).toFixed(2)} µH`;
  if (abs >= 1e-9) {
    const nh = lHenries * 1e9;
    return `${nh >= 100 ? nh.toFixed(0) : nh.toFixed(1)} nH`;
  }
  return `${(lHenries * 1e12).toFixed(1)} pH`;
}

/**
 * Formatea un valor de capacitancia en Faradios a unidades RF legibles (fF, pF, nF, µF).
 */
function formatCapacitance(cFarads) {
  const abs = Math.abs(cFarads);
  if (abs >= 1e-6) return `${(cFarads * 1e6).toFixed(2)} µF`;
  if (abs >= 1e-9) return `${(cFarads * 1e9).toFixed(2)} nF`;
  if (abs >= 1e-12) {
    const pf = cFarads * 1e12;
    return `${pf >= 100 ? pf.toFixed(1) : pf.toFixed(2)} pF`;
  }
  return `${(cFarads * 1e15).toFixed(1)} fF`;
}

/**
 * Calcula métricas derivadas de impedancia compleja Z = R + jX a la frecuencia freqHz:
 *  - magZ: |Z| en ohmios
 *  - q: factor de calidad Q = |X| / R (null si R <= 0.01 Ω)
 *  - kind: 'resonant' (|X| < 0.5 Ω) | 'inductive' (X > 0) | 'capacitive' (X < 0)
 *  - lHenries / cFarads y formatted ('43.0 nH', '3.78 pF', 'Resonant')
 */
export function impedanceExtras(r, x, freqHz) {
  if (!Number.isFinite(r) || !Number.isFinite(x) || !Number.isFinite(freqHz) || freqHz <= 0) {
    return {
      magZ: NaN,
      q: null,
      kind: 'invalid',
      lHenries: null,
      cFarads: null,
      formatted: '—',
    };
  }

  const magZ = Math.min(IMPEDANCE_MAX, Math.hypot(r, x));
  const q = r > 0.01 ? Math.abs(x) / r : null;
  const omega = 2 * Math.PI * freqHz;

  if (Math.abs(x) < 0.5) {
    return {
      magZ,
      q,
      kind: 'resonant',
      lHenries: null,
      cFarads: null,
      formatted: 'Resonant',
    };
  }

  if (x > 0) {
    const lHenries = x / omega;
    return {
      magZ,
      q,
      kind: 'inductive',
      lHenries,
      cFarads: null,
      formatted: formatInductance(lHenries),
    };
  }

  const cFarads = -1 / (omega * x);
  return {
    magZ,
    q,
    kind: 'capacitive',
    lHenries: null,
    cFarads,
    formatted: formatCapacitance(cFarads),
  };
}

/**
 * Refina la frecuencia del mínimo de VSWR mediante interpolación parabólica de 3 puntos
 * (minIndex - 1, minIndex, minIndex + 1). Devuelve la frecuencia refinada en Hz sin alterar
 * el arreglo de muestras ni el índice discreto.
 */
export function refineDipFrequency(samples, minIndex) {
  if (!samples || !Number.isInteger(minIndex) || minIndex < 0 || minIndex >= samples.length) {
    return NaN;
  }

  const f1 = samples[minIndex].freqHz;
  if (minIndex === 0 || minIndex === samples.length - 1) {
    return f1;
  }

  const getVswr = (s) => (s && s.s11 && Number.isFinite(s.s11.vswr) ? s.s11.vswr : s?.vswr);
  const f0 = samples[minIndex - 1].freqHz;
  const f2 = samples[minIndex + 1].freqHz;
  const y0 = getVswr(samples[minIndex - 1]);
  const y1 = getVswr(samples[minIndex]);
  const y2 = getVswr(samples[minIndex + 1]);

  if (
    !Number.isFinite(f0) ||
    !Number.isFinite(f1) ||
    !Number.isFinite(f2) ||
    !Number.isFinite(y0) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(y2) ||
    y0 >= VSWR_MAX - 0.01 ||
    y1 >= VSWR_MAX - 0.01 ||
    y2 >= VSWR_MAX - 0.01
  ) {
    return f1;
  }

  const x0 = f0 - f1;
  const x2 = f2 - f1;
  if (x0 >= 0 || x2 <= 0) {
    return f1;
  }

  const dy0 = y0 - y1;
  const dy2 = y2 - y1;
  const denom = 2 * (x2 * dy0 - x0 * dy2);

  // Requiere curvatura convexa hacia arriba (verdadero mínimo)
  if (!Number.isFinite(denom) || denom <= 1e-12) {
    return f1;
  }

  const numer = x2 * x2 * dy0 - x0 * x0 * dy2;
  const dx = clamp(numer / denom, x0 * 0.5, x2 * 0.5);
  return f1 + dx;
}

export function formatMagZ(magZ, isOpen = false) {
  if (isOpen || !Number.isFinite(magZ) || magZ >= IMPEDANCE_MAX - 1) {
    return '>100 kΩ';
  }
  if (magZ >= 1000) return `${(magZ / 1000).toFixed(2)} kΩ`;
  return `${magZ.toFixed(1)} Ω`;
}

export function formatQ(q) {
  if (!Number.isFinite(q)) return '—';
  if (q >= 1000) return '>999';
  return q >= 10 ? q.toFixed(1) : q.toFixed(2);
}

/**
 * Promediado complejo vectorial (re, im de S11 y S21) sobre una lista de barridos.
 * Nunca promedia dB ni VSWR escalares; promedia los fasores complejos y luego recalcula
 * métricas si las muestras de entrada estaban enriquecidas con .s11/.s21.
 *
 * @param {Array<Array<object>>} sweeps Lista de barridos (cada uno con muestras de igual longitud)
 * @returns {Array<object>} Barrido promediado vectorialmente
 */
export function averageSweeps(sweeps) {
  if (!Array.isArray(sweeps) || sweeps.length === 0) {
    return [];
  }

  const nonEmpty = sweeps.filter((sw) => Array.isArray(sw) && sw.length > 0);
  if (nonEmpty.length === 0) {
    return [];
  }

  const latest = nonEmpty[nonEmpty.length - 1];
  const len = latest.length;
  const matching = nonEmpty.filter((sw) => sw.length === len);
  const count = matching.length;

  const isEnriched = Boolean(latest[0] && latest[0].s11);

  if (count === 1) {
    return latest.map((pt) => (isEnriched ? enrichSample({ ...pt }) : { ...pt }));
  }

  const out = new Array(len);
  for (let i = 0; i < len; i++) {
    let sumS11Re = 0;
    let sumS11Im = 0;
    let sumS21Re = 0;
    let sumS21Im = 0;

    for (let k = 0; k < count; k++) {
      const pt = matching[k][i];
      const s11Re = Number.isFinite(pt.s11Re) ? pt.s11Re : pt.s11 ? pt.s11.re : 0;
      const s11Im = Number.isFinite(pt.s11Im) ? pt.s11Im : pt.s11 ? pt.s11.im : 0;
      const s21Re = Number.isFinite(pt.s21Re) ? pt.s21Re : pt.s21 ? pt.s21.re : 0;
      const s21Im = Number.isFinite(pt.s21Im) ? pt.s21Im : pt.s21 ? pt.s21.im : 0;

      sumS11Re += s11Re;
      sumS11Im += s11Im;
      sumS21Re += s21Re;
      sumS21Im += s21Im;
    }

    const base = {
      ...latest[i],
      s11Re: sumS11Re / count,
      s11Im: sumS11Im / count,
      s21Re: sumS21Re / count,
      s21Im: sumS21Im / count,
    };

    out[i] = isEnriched ? enrichSample(base) : base;
  }

  return out;
}

/**
 * Calcula una guía práctica de recorte/alargamiento de antena (Trim Hint) comparando
 * la frecuencia del dip de resonancia contra una frecuencia objetivo opcional.
 *
 * Estados devueltos:
 *  - 'no_load': VSWR mínimo >= 10.0 (abierto/corto/sin antena)
 *  - 'flat': variación de VSWR < 0.05 en todo el barrido (ej. carga fantasma 50 Ω)
 *  - 'no_target': sin frecuencia objetivo válida
 *  - 'on_target': |diff%| < 0.25%
 *  - 'shorten': dip < target (antena eléctricamente larga -> acortar)
 *  - 'lengthen': dip > target (antena eléctricamente corta -> alargar)
 *
 * @param {number} dipFreqHz
 * @param {number} targetFreqHz
 * @param {Array<object>} samples
 */
export function computeTrimHint(dipFreqHz, targetFreqHz, samples) {
  if (!Array.isArray(samples) || samples.length === 0) {
    return { status: 'no_target', percent: 0, absPercent: 0, diffHz: 0, diffKHz: 0 };
  }

  let vswrMin = Infinity;
  let vswrMax = -Infinity;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const v = s && s.s11 && Number.isFinite(s.s11.vswr) ? s.s11.vswr : s?.vswr;
    if (Number.isFinite(v)) {
      if (v < vswrMin) vswrMin = v;
      if (v > vswrMax) vswrMax = v;
    }
  }

  if (!Number.isFinite(vswrMin)) {
    return { status: 'no_load', percent: 0, absPercent: 0, diffHz: 0, diffKHz: 0, vswrMin: VSWR_MAX, vswrSpan: 0 };
  }

  const vswrSpan = Math.max(0, vswrMax - vswrMin);

  if (vswrMin >= 10.0) {
    return { status: 'no_load', percent: 0, absPercent: 0, diffHz: 0, diffKHz: 0, vswrMin, vswrSpan };
  }

  if (vswrSpan < 0.05) {
    return { status: 'flat', percent: 0, absPercent: 0, diffHz: 0, diffKHz: 0, vswrMin, vswrSpan };
  }

  if (!Number.isFinite(targetFreqHz) || targetFreqHz <= 0 || !Number.isFinite(dipFreqHz) || dipFreqHz <= 0) {
    return { status: 'no_target', percent: 0, absPercent: 0, diffHz: 0, diffKHz: 0, vswrMin, vswrSpan };
  }

  const diffHz = targetFreqHz - dipFreqHz;
  const diffKHz = diffHz / 1e3;
  const percent = (diffHz / targetFreqHz) * 100;
  const absPercent = Math.abs(percent);

  let status;
  if (absPercent < 0.25) {
    status = 'on_target';
  } else if (dipFreqHz < targetFreqHz) {
    status = 'shorten';
  } else {
    status = 'lengthen';
  }

  return {
    status,
    percent,
    absPercent,
    diffHz,
    diffKHz,
    dipFreqHz,
    targetFreqHz,
    vswrMin,
    vswrSpan,
  };
}
