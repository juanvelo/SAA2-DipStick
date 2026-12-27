/**
 * cal_solt.js — Motor de calibración SOLT (1-Puerto OSL + 2-Puertos S21 Respuesta/Aislamiento)
 * en doble precisión (Float64Array) para Modo PC (Raw FIFO 0x30).
 *
 * Características:
 *  - Estándares ideales: Open (Γ=+1), Short (Γ=-1), Load (Γ=0), Isoln (S21=0, opc.), Thru (S21=1).
 *  - Almacenamiento compacto en Float64Array para todos los términos de error.
 *  - Interpolación lineal por frecuencia respetando estrictamente la frontera de hardware
 *    de 140 MHz (Si5351 < 140 MHz vs ADF4350 >= 140 MHz; nunca interpola cruzando 140 MHz).
 *  - Serialización JSON y gestión de perfiles persistentes en localStorage.
 */

export const HW_BAND_SPLIT_HZ = 140_000_000;
export const SOLT_PROFILES_STORAGE_KEY = 'saa2_dipstick_solt_profiles_v1';

const EPS_DENOM = 1e-18;
const EXACT_FREQ_TOL_HZ = 1.0;

/* ==================== Aritmética Compleja Float64 ==================== */

function cAdd(ar, ai, br, bi) {
  return [ar + br, ai + bi];
}

function cSub(ar, ai, br, bi) {
  return [ar - br, ai - bi];
}

function cMul(ar, ai, br, bi) {
  return [ar * br - ai * bi, ar * bi + ai * br];
}

function cDiv(ar, ai, br, bi) {
  const denom = br * br + bi * bi;
  if (denom < EPS_DENOM) {
    return [0, 0, false];
  }
  return [(ar * br + ai * bi) / denom, (ai * br - ar * bi) / denom, true];
}

/* ==================== Motor SOLT ==================== */

export class SOLTCalibration {
  constructor() {
    this.reset();
  }

  reset() {
    this.name = '';
    this.createdAt = null;
    this.points = 0;
    this.startHz = 0;
    this.stopHz = 0;

    this.hasOsl = false;
    this.hasS21 = false;
    this.hasIsoln = false;

    this.freqs = new Float64Array(0);
    // Índice de la primera frecuencia >= 140 MHz (divide banda Si5351 y banda ADF4350)
    this._splitIndex = 0;

    // Términos de error 1-Puerto OSL
    this.e00Re = new Float64Array(0);
    this.e00Im = new Float64Array(0);
    this.e11Re = new Float64Array(0);
    this.e11Im = new Float64Array(0);
    this.e10e01Re = new Float64Array(0);
    this.e10e01Im = new Float64Array(0);

    // Términos de error 2-Puertos S21
    this.e30Re = new Float64Array(0);
    this.e30Im = new Float64Array(0);
    this.e10e32Re = new Float64Array(0);
    this.e10e32Im = new Float64Array(0);
  }

  get isActive() {
    return this.points > 0 && (this.hasOsl || this.hasS21);
  }

  /**
   * Calcula los términos de error SOLT a partir de los barridos crudos capturados.
   * Todos los barridos suministrados deben compartir longitud y malla de frecuencias.
   *
   * @param {{
   *   open?: Array<{freqHz: number, s11Re: number, s11Im: number}> | null,
   *   short?: Array<{freqHz: number, s11Re: number, s11Im: number}> | null,
   *   load?: Array<{freqHz: number, s11Re: number, s11Im: number}> | null,
   *   isoln?: Array<{freqHz: number, s21Re: number, s21Im: number}> | null,
   *   thru?: Array<{freqHz: number, s21Re: number, s21Im: number}> | null,
   *   name?: string
   * }} standards
   */
  computeFromStandards(standards) {
    const { open = null, short = null, load = null, isoln = null, thru = null, name = '' } =
      standards || {};

    const hasOsl = Boolean(open && short && load);
    const hasS21 = Boolean(thru);
    const hasIsoln = Boolean(hasS21 && isoln);

    if (!hasOsl && !hasS21) {
      throw new Error(
        'Se requiere capturar al menos OSL completo (Open, Short y Load) o Thru para calibrar.'
      );
    }

    const refTrace = hasOsl ? load : thru;
    const n = refTrace.length;
    if (n < 2) {
      throw new Error('Los barridos de calibración deben contener al menos 2 puntos.');
    }

    const activeTraces = [open, short, load, isoln, thru].filter(Boolean);
    for (const tr of activeTraces) {
      if (tr.length !== n) {
        throw new Error(
          'Todos los estándares capturados deben tener la misma cantidad de puntos.'
        );
      }
      for (let i = 0; i < n; i++) {
        if (Math.abs(tr[i].freqHz - refTrace[i].freqHz) > 2.0) {
          throw new Error(
            'Los estándares capturados no coinciden en rango/frecuencia. Recaptura con el mismo Start/Stop/Points.'
          );
        }
      }
    }

    // Ordenar índices por frecuencia ascendente por seguridad
    const order = Array.from({ length: n }, (_, i) => i).sort(
      (a, b) => refTrace[a].freqHz - refTrace[b].freqHz
    );

    const freqs = new Float64Array(n);
    const e00Re = new Float64Array(n);
    const e00Im = new Float64Array(n);
    const e11Re = new Float64Array(n);
    const e11Im = new Float64Array(n);
    const e10e01Re = new Float64Array(n);
    const e10e01Im = new Float64Array(n);
    const e30Re = new Float64Array(n);
    const e30Im = new Float64Array(n);
    const e10e32Re = new Float64Array(n);
    const e10e32Im = new Float64Array(n);

    for (let k = 0; k < n; k++) {
      const idx = order[k];
      freqs[k] = refTrace[idx].freqHz;

      if (hasOsl) {
        const mOr = open[idx].s11Re;
        const mOi = open[idx].s11Im;
        const mSr = short[idx].s11Re;
        const mSi = short[idx].s11Im;
        const mLr = load[idx].s11Re;
        const mLi = load[idx].s11Im;

        // e00 = m_L
        e00Re[k] = mLr;
        e00Im[k] = mLi;

        // denom = m_O - m_S
        const [dRe, dIm] = cSub(mOr, mOi, mSr, mSi);

        // e11 = (m_O + m_S - 2*m_L) / (m_O - m_S)
        const num11Re = mOr + mSr - 2 * mLr;
        const num11Im = mOi + mSi - 2 * mLi;
        const [e11r, e11i, ok11] = cDiv(num11Re, num11Im, dRe, dIm);

        // e10e01 = 2 * (m_O - m_L) * (m_L - m_S) / (m_O - m_S)
        const [olRe, olIm] = cSub(mOr, mOi, mLr, mLi);
        const [lsRe, lsIm] = cSub(mLr, mLi, mSr, mSi);
        const [prodRe, prodIm] = cMul(olRe, olIm, lsRe, lsIm);
        const [trRe, trIm, okTr] = cDiv(2 * prodRe, 2 * prodIm, dRe, dIm);

        if (ok11 && okTr) {
          e11Re[k] = e11r;
          e11Im[k] = e11i;
          e10e01Re[k] = trRe;
          e10e01Im[k] = trIm;
        } else {
          // Respaldo seguro (identidad) si m_O == m_S
          e11Re[k] = 0;
          e11Im[k] = 0;
          e10e01Re[k] = 1;
          e10e01Im[k] = 0;
        }
      } else {
        e10e01Re[k] = 1;
      }

      if (hasS21) {
        const iRe = hasIsoln ? isoln[idx].s21Re : 0;
        const iIm = hasIsoln ? isoln[idx].s21Im : 0;
        const tRe = thru[idx].s21Re;
        const tIm = thru[idx].s21Im;

        // e30 = m_isoln (o 0), e10e32 = m_thru - e30
        e30Re[k] = iRe;
        e30Im[k] = iIm;
        e10e32Re[k] = tRe - iRe;
        e10e32Im[k] = tIm - iIm;
      } else {
        e10e32Re[k] = 1;
      }
    }

    this.name = name || '';
    this.createdAt = new Date().toISOString();
    this.points = n;
    this.startHz = freqs[0];
    this.stopHz = freqs[n - 1];
    this.hasOsl = hasOsl;
    this.hasS21 = hasS21;
    this.hasIsoln = hasIsoln;

    this.freqs = freqs;
    this.e00Re = e00Re;
    this.e00Im = e00Im;
    this.e11Re = e11Re;
    this.e11Im = e11Im;
    this.e10e01Re = e10e01Re;
    this.e10e01Im = e10e01Im;
    this.e30Re = e30Re;
    this.e30Im = e30Im;
    this.e10e32Re = e10e32Re;
    this.e10e32Im = e10e32Im;
    this._updateSplitIndex();
  }

  _updateSplitIndex() {
    let split = 0;
    while (split < this.points && this.freqs[split] < HW_BAND_SPLIT_HZ) {
      split++;
    }
    this._splitIndex = split;
  }

  /**
   * Obtiene los términos de error en `freqHz`, interpolando linealmente SOLO dentro
   * de la misma banda de hardware (< 140 MHz o >= 140 MHz).
   *
   * @param {number} freqHz
   * @returns {{ valid: boolean, exact: boolean, terms?: object }}
   */
  getTermsAtFreq(freqHz) {
    if (!this.isActive) {
      return { valid: false, exact: false };
    }

    const isHigh = freqHz >= HW_BAND_SPLIT_HZ;
    const loBound = isHigh ? this._splitIndex : 0;
    const hiBound = isHigh ? this.points - 1 : this._splitIndex - 1;

    // Si no existen puntos calibrados en la banda de hardware solicitada, NO cruzar 140 MHz
    if (loBound > hiBound) {
      return { valid: false, exact: false };
    }

    const fFirst = this.freqs[loBound];
    const fLast = this.freqs[hiBound];

    // Extremo inferior de la banda
    if (freqHz <= fFirst) {
      const exact = Math.abs(freqHz - fFirst) <= EXACT_FREQ_TOL_HZ;
      return { valid: true, exact, terms: this._termsAtIndex(loBound) };
    }

    // Extremo superior de la banda
    if (freqHz >= fLast) {
      const exact = Math.abs(freqHz - fLast) <= EXACT_FREQ_TOL_HZ;
      return { valid: true, exact, terms: this._termsAtIndex(hiBound) };
    }

    // Búsqueda binaria dentro de [loBound, hiBound]
    let lo = loBound;
    let hi = hiBound;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const fm = this.freqs[mid];
      if (Math.abs(fm - freqHz) <= EXACT_FREQ_TOL_HZ) {
        return { valid: true, exact: true, terms: this._termsAtIndex(mid) };
      }
      if (fm < freqHz) lo = mid + 1;
      else hi = mid - 1;
    }

    // Ahora hi < lo y ambos pertenecen estrictamente a la misma banda de hardware
    const idx0 = hi;
    const idx1 = lo;
    const f0 = this.freqs[idx0];
    const f1 = this.freqs[idx1];
    const t = f1 > f0 ? (freqHz - f0) / (f1 - f0) : 0;

    return {
      valid: true,
      exact: false,
      terms: this._interpTerms(idx0, idx1, t),
    };
  }

  _termsAtIndex(i) {
    return {
      e00Re: this.e00Re[i],
      e00Im: this.e00Im[i],
      e11Re: this.e11Re[i],
      e11Im: this.e11Im[i],
      e10e01Re: this.e10e01Re[i],
      e10e01Im: this.e10e01Im[i],
      e30Re: this.e30Re[i],
      e30Im: this.e30Im[i],
      e10e32Re: this.e10e32Re[i],
      e10e32Im: this.e10e32Im[i],
    };
  }

  _interpTerms(i0, i1, t) {
    const lerp = (arr) => arr[i0] + t * (arr[i1] - arr[i0]);
    return {
      e00Re: lerp(this.e00Re),
      e00Im: lerp(this.e00Im),
      e11Re: lerp(this.e11Re),
      e11Im: lerp(this.e11Im),
      e10e01Re: lerp(this.e10e01Re),
      e10e01Im: lerp(this.e10e01Im),
      e30Re: lerp(this.e30Re),
      e30Im: lerp(this.e30Im),
      e10e32Re: lerp(this.e10e32Re),
      e10e32Im: lerp(this.e10e32Im),
    };
  }

  /**
   * Aplica la calibración SOLT sobre una muestra cruda individual.
   * Devuelve una copia con s11Re/s11Im/s21Re/s21Im corregidos y flags compatibles con DIPS_CAL_FLAG.
   */
  applySample(sample) {
    if (!this.isActive) {
      return {
        sample: { ...sample, flags: 0 },
        applied: false,
        exact: false,
      };
    }

    const lookup = this.getTermsAtFreq(sample.freqHz);
    if (!lookup.valid) {
      return {
        sample: { ...sample, flags: 0 },
        applied: false,
        exact: false,
      };
    }

    const t = lookup.terms;
    let s11Re = sample.s11Re;
    let s11Im = sample.s11Im;
    let s21Re = sample.s21Re;
    let s21Im = sample.s21Im;
    let flags = 0;

    if (this.hasOsl) {
      // delta = m11 - e00
      const [delRe, delIm] = cSub(sample.s11Re, sample.s11Im, t.e00Re, t.e00Im);
      // denom = e10e01 + e11 * (m11 - e00)
      const [e11DelRe, e11DelIm] = cMul(t.e11Re, t.e11Im, delRe, delIm);
      const [denRe, denIm] = cAdd(t.e10e01Re, t.e10e01Im, e11DelRe, e11DelIm);
      const [calRe, calIm, ok] = cDiv(delRe, delIm, denRe, denIm);
      if (ok) {
        s11Re = calRe;
        s11Im = calIm;
        flags |= 0x01; // OSL_VALID
      }
    }

    if (this.hasS21) {
      // S21_cal = (m21 - e30) / e10e32
      const [numRe, numIm] = cSub(sample.s21Re, sample.s21Im, t.e30Re, t.e30Im);
      const [calRe, calIm, ok] = cDiv(numRe, numIm, t.e10e32Re, t.e10e32Im);
      if (ok) {
        s21Re = calRe;
        s21Im = calIm;
        flags |= 0x02; // S21_VALID
        if (this.hasIsoln) {
          flags |= 0x04; // S21_ISOLN
        }
      }
    }

    return {
      sample: {
        ...sample,
        s11Re,
        s11Im,
        s21Re,
        s21Im,
        flags,
      },
      applied: flags !== 0,
      exact: lookup.exact,
    };
  }

  /**
   * Aplica la calibración SOLT sobre un barrido crudo completo y determina
   * el estado de calibración: 'EXACT' | 'INTERP' | 'RAW'.
   */
  applySweep(rawSamples) {
    if (!rawSamples || rawSamples.length === 0) {
      return { samples: [], status: this.isActive ? 'EXACT' : 'RAW', flagsUnion: 0 };
    }

    if (!this.isActive) {
      return {
        samples: rawSamples.map((s) => ({ ...s, flags: 0 })),
        status: 'RAW',
        flagsUnion: 0,
      };
    }

    const out = new Array(rawSamples.length);
    let appliedCount = 0;
    let exactCount = 0;
    let flagsUnion = 0;

    for (let i = 0; i < rawSamples.length; i++) {
      const res = this.applySample(rawSamples[i]);
      out[i] = res.sample;
      flagsUnion |= res.sample.flags;
      if (res.applied) appliedCount++;
      if (res.applied && res.exact) exactCount++;
    }

    let status = 'RAW';
    if (appliedCount === 0) {
      status = 'RAW';
    } else if (exactCount === rawSamples.length) {
      status = 'EXACT';
    } else {
      status = 'INTERP';
    }

    return { samples: out, status, flagsUnion };
  }

  /* ==================== Serialización JSON ==================== */

  toJSON() {
    return {
      version: 1,
      type: 'SAA2-DipStick-SOLT',
      name: this.name,
      createdAt: this.createdAt || new Date().toISOString(),
      points: this.points,
      startHz: this.startHz,
      stopHz: this.stopHz,
      hasOsl: this.hasOsl,
      hasS21: this.hasS21,
      hasIsoln: this.hasIsoln,
      freqs: Array.from(this.freqs),
      e00Re: Array.from(this.e00Re),
      e00Im: Array.from(this.e00Im),
      e11Re: Array.from(this.e11Re),
      e11Im: Array.from(this.e11Im),
      e10e01Re: Array.from(this.e10e01Re),
      e10e01Im: Array.from(this.e10e01Im),
      e30Re: Array.from(this.e30Re),
      e30Im: Array.from(this.e30Im),
      e10e32Re: Array.from(this.e10e32Re),
      e10e32Im: Array.from(this.e10e32Im),
    };
  }

  static fromJSON(obj) {
    if (!obj || obj.type !== 'SAA2-DipStick-SOLT' || !Array.isArray(obj.freqs)) {
      throw new Error('Archivo o perfil JSON de calibración SOLT inválido.');
    }
    const n = obj.freqs.length;
    if (n < 2) {
      throw new Error('El perfil SOLT debe contener al menos 2 frecuencias.');
    }

    const checkArr = (name) => {
      if (!Array.isArray(obj[name]) || obj[name].length !== n) {
        throw new Error(`Campo "${name}" faltante o con longitud inválida en el perfil SOLT.`);
      }
      return Float64Array.from(obj[name]);
    };

    const cal = new SOLTCalibration();
    cal.name = typeof obj.name === 'string' ? obj.name : 'Perfil importado';
    cal.createdAt = typeof obj.createdAt === 'string' ? obj.createdAt : new Date().toISOString();
    cal.points = n;
    cal.hasOsl = Boolean(obj.hasOsl);
    cal.hasS21 = Boolean(obj.hasS21);
    cal.hasIsoln = Boolean(obj.hasIsoln);

    cal.freqs = Float64Array.from(obj.freqs);
    cal.startHz = cal.freqs[0];
    cal.stopHz = cal.freqs[n - 1];

    cal.e00Re = checkArr('e00Re');
    cal.e00Im = checkArr('e00Im');
    cal.e11Re = checkArr('e11Re');
    cal.e11Im = checkArr('e11Im');
    cal.e10e01Re = checkArr('e10e01Re');
    cal.e10e01Im = checkArr('e10e01Im');
    cal.e30Re = checkArr('e30Re');
    cal.e30Im = checkArr('e30Im');
    cal.e10e32Re = checkArr('e10e32Re');
    cal.e10e32Im = checkArr('e10e32Im');
    cal._updateSplitIndex();

    return cal;
  }
}

/* ==================== Gestión de Perfiles en localStorage ==================== */

export function listSoltProfiles(storage = globalThis.localStorage) {
  if (!storage) return [];
  try {
    const raw = storage.getItem(SOLT_PROFILES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveSoltProfile(cal, name, storage = globalThis.localStorage) {
  if (!storage) {
    throw new Error('localStorage no está disponible en este navegador.');
  }
  const cleanName = String(name || '').trim();
  if (!cleanName) {
    throw new Error('Escribe un nombre para guardar el perfil de calibración.');
  }
  if (!cal || !cal.isActive) {
    throw new Error('No hay una calibración SOLT activa para guardar.');
  }

  cal.name = cleanName;
  const serialized = cal.toJSON();
  const profiles = listSoltProfiles(storage);
  const existingIdx = profiles.findIndex((p) => p.name === cleanName);
  if (existingIdx >= 0) {
    profiles[existingIdx] = serialized;
  } else {
    profiles.push(serialized);
  }
  storage.setItem(SOLT_PROFILES_STORAGE_KEY, JSON.stringify(profiles));
  return serialized;
}

export function loadSoltProfile(name, storage = globalThis.localStorage) {
  const profiles = listSoltProfiles(storage);
  const found = profiles.find((p) => p.name === name);
  if (!found) {
    throw new Error(`No se encontró el perfil "${name}".`);
  }
  return SOLTCalibration.fromJSON(found);
}

export function deleteSoltProfile(name, storage = globalThis.localStorage) {
  if (!storage) return;
  const profiles = listSoltProfiles(storage).filter((p) => p.name !== name);
  storage.setItem(SOLT_PROFILES_STORAGE_KEY, JSON.stringify(profiles));
}

/* ==================== Validación no bloqueante de estándares SOLT (aditiva) ==================== */

function meanComplexMag(samples, reKey, imKey) {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < samples.length; i++) {
    const re = samples[i]?.[reKey];
    const im = samples[i]?.[imKey];
    if (Number.isFinite(re) && Number.isFinite(im)) {
      sum += Math.hypot(re, im);
      count++;
    }
  }
  return count > 0 ? sum / count : 0;
}

function meanPhaseDiffDeg(samplesA, samplesB) {
  const n = Math.min(samplesA.length, samplesB.length);
  let sumDeg = 0;
  let count = 0;

  for (let i = 0; i < n; i++) {
    const ar = samplesA[i].s11Re;
    const ai = samplesA[i].s11Im;
    const br = samplesB[i].s11Re;
    const bi = samplesB[i].s11Im;
    const magA = Math.hypot(ar, ai);
    const magB = Math.hypot(br, bi);
    if (magA < 1e-6 || magB < 1e-6) continue;

    // Ángulo entre A y B mediante A * conj(B)
    const dot = ar * br + ai * bi;
    const cross = ai * br - ar * bi;
    const deg = Math.abs(Math.atan2(cross, dot) * (180 / Math.PI));
    sumDeg += deg;
    count++;
  }

  return count > 0 ? sumDeg / count : NaN;
}

/**
 * Valida heurísticamente la calidad de un estándar SOLT capturado (OPEN, SHORT, LOAD, ISOLN, THRU).
 * Puramente aditiva y no bloqueante: devuelve advertencias claras si detecta posible pieza incorrecta
 * o conector flojo, sin alterar ni rechazar los datos de calibración.
 *
 * @param {'open'|'short'|'load'|'isoln'|'thru'} step
 * @param {Array<{s11Re: number, s11Im: number, s21Re: number, s21Im: number}>} samples
 * @param {{ open?: Array, short?: Array, load?: Array, isoln?: Array, thru?: Array } | null} [otherStandards=null]
 * @returns {{ ok: boolean, warnings: Array<{ code: string, detail?: object }> }}
 */
export function validateSoltStandard(step, samples, otherStandards = null) {
  const key = String(step || '').toLowerCase();
  const warnings = [];

  if (!Array.isArray(samples) || samples.length === 0) {
    return { ok: false, warnings: [{ code: 'EMPTY_SAMPLES' }] };
  }

  if (key === 'load') {
    const loadMag = meanComplexMag(samples, 's11Re', 's11Im');
    const refTrace = otherStandards?.open || otherStandards?.short || null;
    if (refTrace && refTrace.length === samples.length) {
      const refMag = meanComplexMag(refTrace, 's11Re', 's11Im');
      if (refMag > 0.05 && loadMag / refMag > 0.65) {
        warnings.push({
          code: 'LOAD_HIGH_REFLECTION',
          detail: { ratio: Number((loadMag / refMag).toFixed(2)), loadMag: Number(loadMag.toFixed(3)) },
        });
      }
    } else if (loadMag > 0.55) {
      warnings.push({
        code: 'LOAD_HIGH_REFLECTION',
        detail: { loadMag: Number(loadMag.toFixed(3)) },
      });
    }
  } else if (key === 'open' || key === 'short') {
    const mag = meanComplexMag(samples, 's11Re', 's11Im');
    if (mag < 0.03) {
      warnings.push({
        code: 'LOW_REFLECTION_SIGNAL',
        detail: { step: key, mag: Number(mag.toFixed(4)) },
      });
    }

    const counterpart = key === 'open' ? otherStandards?.short : otherStandards?.open;
    if (counterpart && counterpart.length === samples.length) {
      const phaseDiff = meanPhaseDiffDeg(samples, counterpart);
      if (Number.isFinite(phaseDiff) && phaseDiff < 35) {
        warnings.push({
          code: 'OPEN_SHORT_PHASE_TOO_CLOSE',
          detail: { phaseDeg: Number(phaseDiff.toFixed(1)) },
        });
      }
    }
  } else if (key === 'thru') {
    const s21Mag = meanComplexMag(samples, 's21Re', 's21Im');
    const meanDb = 20 * Math.log10(Math.max(s21Mag, 1e-6));
    if (meanDb < -35) {
      warnings.push({
        code: 'THRU_SEVERE_ATTENUATION',
        detail: { meanDb: Number(meanDb.toFixed(1)) },
      });
    }
  } else if (key === 'isoln') {
    const s21Mag = meanComplexMag(samples, 's21Re', 's21Im');
    const meanDb = 20 * Math.log10(Math.max(s21Mag, 1e-6));
    if (meanDb > -25) {
      warnings.push({
        code: 'ISOLN_HIGH_LEAKAGE',
        detail: { meanDb: Number(meanDb.toFixed(1)) },
      });
    }
  }

  return { ok: warnings.length === 0, warnings };
}
