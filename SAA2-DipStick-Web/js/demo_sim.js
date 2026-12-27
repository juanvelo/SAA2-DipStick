/**
 * demo_sim.js — Simulador RF puro (sin hardware) para el Modo Demo de SAA2-DipStick Web VNA.
 * Genera barridos complejos S11 / S21 realistas compatibles con el formato exacto de protocol_v2.js:
 *   { freqHz, freqIndex, s11Re, s11Im, s21Re, s21Im, flags }
 *
 * Perfiles soportados:
 *  - 'antenna' : Antena multibanda (resonancias en 7.10, 14.20, 146.0 y 435.0 MHz)
 *  - 'filter'  : Filtro pasa-banda 20m centrado en 14.20 MHz (BW ~400 kHz, IL ~1.2 dB, rechazo >50 dB)
 *  - 'coax'    : Cable coaxial abierto de 12 m (VF 0.66, 50 Ω) con rotación de fase y pérdida por frecuencia
 *  - 'choke'     : Choque de modo común en ferrita FT240-43 (pico ~33 dB / |Zcm| ~4.5 kΩ en 14–21 MHz, resistivo en HF)
 *  - 'multiband' : Antena EFHW multibanda (resonancias limpias en 40m, 20m, 15m y 10m)
 */

export const DEMO_PROFILES = Object.freeze(['antenna', 'filter', 'coax', 'choke', 'multiband']);
export const DEFAULT_DEMO_PROFILE = 'antenna';

const Z0 = 50.0;
const C_LIGHT = 299792458.0;

/**
 * Resonancias de la antena multibanda de demostración (40m, 20m, 2m, 70cm).
 */
export const ANTENNA_RESONANCES = Object.freeze([
  Object.freeze({ name: '40m', freqHz: 7.10e6, rOhm: 52.0, q: 18.0 }),
  Object.freeze({ name: '20m', freqHz: 14.20e6, rOhm: 48.0, q: 22.0 }),
  Object.freeze({ name: '2m', freqHz: 146.0e6, rOhm: 53.0, q: 20.0 }),
  Object.freeze({ name: '70cm', freqHz: 435.0e6, rOhm: 47.0, q: 16.0 }),
]);

/**
 * Resonancias de la antena EFHW multibanda de demostración (40m, 20m, 15m, 10m).
 */
export const MULTIBAND_RESONANCES = Object.freeze([
  Object.freeze({ name: '40m', freqHz: 7.12e6, rOhm: 52.0, q: 26.0 }),
  Object.freeze({ name: '20m', freqHz: 14.20e6, rOhm: 56.0, q: 28.0 }),
  Object.freeze({ name: '15m', freqHz: 21.25e6, rOhm: 62.0, q: 30.0 }),
  Object.freeze({ name: '10m', freqHz: 28.45e6, rOhm: 72.0, q: 22.0 }),
]);

/**
 * Rango sugerido al cambiar explícitamente de perfil en el selector Demo.
 */
export const DEMO_PROFILE_SUGGESTED_RANGE_MHZ = Object.freeze({
  antenna: Object.freeze({ startMHz: 50, stopMHz: 500 }),
  filter: Object.freeze({ startMHz: 13.0, stopMHz: 15.4 }),
  coax: Object.freeze({ startMHz: 1, stopMHz: 50 }),
  choke: Object.freeze({ startMHz: 1, stopMHz: 30 }),
  multiband: Object.freeze({ startMHz: 3.5, stopMHz: 30 }),
});

/**
 * Convierte impedancia compleja Z = R + jX a coeficiente de reflexión Γ = (Z - Z0) / (Z + Z0).
 */
function zToGamma(r, x, z0 = Z0) {
  const numRe = r - z0;
  const numIm = x;
  const denRe = r + z0;
  const denIm = x;
  const denom = denRe * denRe + denIm * denIm;
  if (denom < 1e-18) return { re: 1, im: 0 };
  return {
    re: (numRe * denRe + numIm * denIm) / denom,
    im: (numIm * denRe - numRe * denIm) / denom,
  };
}

/**
 * Genera ruido gaussiano ligero aproximado (suma de 2 uniformes centrados en 0).
 */
function jitter(rng, sigma) {
  if (!sigma || sigma <= 0) return 0;
  return (rng() + rng() - 1.0) * sigma;
}

function clampGamma(re, im, maxMag = 0.996) {
  const mag = Math.hypot(re, im);
  if (mag > maxMag && mag > 0) {
    const k = maxMag / mag;
    return { re: re * k, im: im * k };
  }
  return { re, im };
}

/**
 * 1) Perfil 'antenna': antena multibanda tipo dipolo abanico (4 ramas RLC serie en paralelo).
 */
function simAntenna(freqHz) {
  let yRe = 0;
  let yIm = 0;

  for (const res of ANTENNA_RESONANCES) {
    const ratio = freqHz / res.freqHz;
    const detune = res.q * (ratio - 1 / ratio);
    const zRe = res.rOhm;
    const zIm = res.rOhm * detune;
    const zMagSq = zRe * zRe + zIm * zIm;
    yRe += zRe / zMagSq;
    yIm += -zIm / zMagSq;
  }

  // Pequeña conductancia de radiación/pérdida parásita para evitar |Z| infinito
  yRe += 1 / 4500;

  const yMagSq = yRe * yRe + yIm * yIm;
  const zRe = yRe / yMagSq;
  const zIm = -yIm / yMagSq;
  const s11 = zToGamma(zRe, zIm, Z0);

  // Puerto 2 abierto (piso de ruido típico ~ -78 dB)
  const phase21 = (freqHz / 1e6) * 0.73;
  const floor21 = 1.25e-4;
  return {
    s11Re: s11.re,
    s11Im: s11.im,
    s21Re: floor21 * Math.cos(phase21),
    s21Im: floor21 * Math.sin(phase21),
  };
}

/**
 * 2) Perfil 'filter': filtro pasa-banda 20m centrado en 14.20 MHz, BW ~400 kHz, IL ~1.2 dB,
 *    rechazo >50 dB fuera de banda.
 */
function simFilter(freqHz) {
  const f0 = 14.20e6;
  const halfBw = 200e3; // BW -3 dB = 400 kHz
  const passLossLinear = Math.pow(10, -1.2 / 20); // ~0.871 (-1.2 dB)
  const stopFloor = 1.6e-4; // ~ -76 dB

  const u = (freqHz - f0) / halfBw;
  const u2 = u * u;
  const u8 = u2 * u2 * u2 * u2; // Respuesta tipo Butterworth orden 4

  const s21Mag = passLossLinear / Math.sqrt(1 + u8) + stopFloor;
  const s21Phase = -2.0 * Math.atan(u);

  // S11 adaptado en banda pasante (~ -21 dB, VSWR ~1.2) y reflectivo fuera de banda
  const passBlend = 1 / Math.sqrt(1 + u8);
  const s11Mag = Math.min(0.95, 0.09 * passBlend + 0.93 * (1 - passBlend));
  const s11Phase = -Math.atan(u) * 1.4 + 0.15;

  return {
    s11Re: s11Mag * Math.cos(s11Phase),
    s11Im: s11Mag * Math.sin(s11Phase),
    s21Re: s21Mag * Math.cos(s21Phase),
    s21Im: s21Mag * Math.sin(s21Phase),
  };
}

/**
 * 3) Perfil 'coax': cable coaxial abierto de 12 m (VF 0.66, 50 Ω) con atenuación realista.
 */
function simCoax(freqHz) {
  const lengthM = 12.0;
  const vf = 0.66;
  const vp = C_LIGHT * vf;
  const roundTripSec = (2 * lengthM) / vp;

  const fMHz = Math.max(0.05, freqHz / 1e6);
  // Atenuación realista tipo RG-58 (dB/m): efecto pelicular + pérdidas dieléctricas
  const alphaDbPerM = 0.015 * Math.sqrt(fMHz) + 0.00018 * fMHz;
  const roundTripLossDb = alphaDbPerM * (2 * lengthM);
  const gammaMag = Math.pow(10, -roundTripLossDb / 20);

  // Extremo abierto => Γ_load = +1, rotado por -2π f τ
  const phase = -2 * Math.PI * freqHz * roundTripSec;
  const floor21 = 1.0e-4;

  return {
    s11Re: gammaMag * Math.cos(phase),
    s11Im: gammaMag * Math.sin(phase),
    s21Re: floor21 * Math.cos(phase * 0.5),
    s21Im: floor21 * Math.sin(phase * 0.5),
  };
}

/**
 * 4) Perfil 'choke': choque de modo común en ferrita tipo FT240-43 (en serie entre Puerto 1 y Puerto 2).
 *    Modelo paralelo R_p || L || C centrado en ~14.1 MHz:
 *      - Pico de atenuación ~33.3 dB / |Zcm| ~4.5 kΩ en 14–21 MHz, predominantemente resistivo en HF (40m–10m)
 *      - Atenuación >32 dB en 40m–10m y menor (~22.4 dB) en 2m (146 MHz) por capacitancia parásita.
 */
function simChoke(freqHz) {
  const rp = 4500.0;
  const lH = 150e-6;
  const cF = 0.85e-12;
  const omega = 2 * Math.PI * Math.max(1e3, freqHz);

  const g = 1 / rp;
  const b = omega * cF - 1 / (omega * lH);
  const yMagSq = g * g + b * b;

  // Impedancia del choque Zc = 1 / (g + jb)
  const zcRe = g / yMagSq;
  const zcIm = -b / yMagSq;

  // En montaje serie 2 puertos (sistema 50 Ω):
  //   S21 = 2*Z0 / (2*Z0 + Zc)
  //   S11 = Zc / (2*Z0 + Zc)
  const twoZ0 = 2 * Z0;
  const denRe = twoZ0 + zcRe;
  const denIm = zcIm;
  const denSq = denRe * denRe + denIm * denIm;

  const s21Re = (twoZ0 * denRe) / denSq;
  const s21Im = (-twoZ0 * denIm) / denSq;
  const s11Re = (zcRe * denRe + zcIm * denIm) / denSq;
  const s11Im = (zcIm * denRe - zcRe * denIm) / denSq;

  return { s11Re, s11Im, s21Re, s21Im };
}

/**
 * 5) Perfil 'multiband': antena EFHW multibanda con resonancias limpias en 40m, 20m, 15m y 10m
 *    y ROE alta fuera de esas bandas.
 */
function simMultiband(freqHz) {
  let yRe = 0;
  let yIm = 0;

  for (const res of MULTIBAND_RESONANCES) {
    const ratio = freqHz / res.freqHz;
    const detune = res.q * (ratio - 1 / ratio);
    const zRe = res.rOhm;
    const zIm = res.rOhm * detune;
    const zMagSq = zRe * zRe + zIm * zIm;
    yRe += zRe / zMagSq;
    yIm += -zIm / zMagSq;
  }

  yRe += 1 / 5000;

  const yMagSq = yRe * yRe + yIm * yIm;
  const zRe = yRe / yMagSq;
  const zIm = -yIm / yMagSq;
  const s11 = zToGamma(zRe, zIm, Z0);

  const phase21 = (freqHz / 1e6) * 0.51;
  const floor21 = 1.1e-4;
  return {
    s11Re: s11.re,
    s11Im: s11.im,
    s21Re: floor21 * Math.cos(phase21),
    s21Im: floor21 * Math.sin(phase21),
  };
}

/**
 * Simula una muestra RF compleja (S11 y S21) a la frecuencia indicada para el perfil dado.
 *
 * @param {number} freqHz
 * @param {'antenna'|'filter'|'coax'|'choke'} [profile='antenna']
 * @param {{ noiseLevel?: number, rng?: () => number, freqIndex?: number, driftHz?: number }} [options]
 */
export function simulateSample(freqHz, profile = DEFAULT_DEMO_PROFILE, options = {}) {
  const {
    noiseLevel = 0.0025,
    rng = Math.random,
    freqIndex = 0,
    driftHz = 0,
  } = options;

  const evalHz = Math.max(50e3, freqHz + driftHz);
  let res;
  switch (profile) {
    case 'filter':
      res = simFilter(evalHz);
      break;
    case 'coax':
      res = simCoax(evalHz);
      break;
    case 'choke':
      res = simChoke(evalHz);
      break;
    case 'multiband':
      res = simMultiband(evalHz);
      break;
    case 'antenna':
    default:
      res = simAntenna(evalHz);
      break;
  }

  const s11Noisy = clampGamma(
    res.s11Re + jitter(rng, noiseLevel),
    res.s11Im + jitter(rng, noiseLevel)
  );
  const s21Noisy = clampGamma(
    res.s21Re + jitter(rng, noiseLevel * 0.12),
    res.s21Im + jitter(rng, noiseLevel * 0.12),
    1.0
  );

  return {
    freqHz,
    freqIndex,
    s11Re: s11Noisy.re,
    s11Im: s11Noisy.im,
    s21Re: s21Noisy.re,
    s21Im: s21Noisy.im,
    flags: 0x03, // OSL_VALID | S21_VALID
  };
}

/**
 * Genera un barrido completo simulado compatible con SAA2Protocol.sweepCalibrated / sweepRaw.
 *
 * @param {number} startHz
 * @param {number} stopHz
 * @param {number} points
 * @param {'antenna'|'filter'|'coax'|'choke'} [profile='antenna']
 * @param {{ noiseLevel?: number, rng?: () => number, driftHz?: number, onProgress?: Function }} [options]
 */
export function simulateSweep(
  startHz,
  stopHz,
  points,
  profile = DEFAULT_DEMO_PROFILE,
  options = {}
) {
  const pts = Math.max(2, Math.min(1024, Math.round(points || 101)));
  const fStart = Math.max(50e3, startHz);
  const fStop = Math.max(fStart, stopHz);
  const stepHz = pts > 1 ? (fStop - fStart) / (pts - 1) : 0;

  const samples = new Array(pts);
  for (let i = 0; i < pts; i++) {
    const freqHz = i === pts - 1 ? fStop : fStart + stepHz * i;
    const sample = simulateSample(freqHz, profile, {
      noiseLevel: options.noiseLevel,
      rng: options.rng,
      driftHz: options.driftHz,
      freqIndex: i,
    });
    samples[i] = sample;

    if (typeof options.onProgress === 'function') {
      options.onProgress({
        received: i + 1,
        total: pts,
        sample,
        blockDone: i === pts - 1,
      });
    }
  }

  return {
    samples,
    flagsUnion: 0x03,
    aborted: false,
  };
}
