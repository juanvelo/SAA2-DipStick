/**
 * bands.js — Amateur radio band allocations by ITU Region (1, 2, 3) for SAA2-DipStick Web VNA.
 * Standard ITU / IARU / ARRL allocations covering 160m through 23cm.
 * Default ITU Region: 2 (Americas), persisted in localStorage under 'saa2_itu_region'.
 */

export const ITU_REGION_STORAGE_KEY = 'saa2_itu_region';
export const SHOW_BANDS_STORAGE_KEY = 'saa2_show_bands';
export const DEFAULT_ITU_REGION = 2;
export const SUPPORTED_ITU_REGIONS = Object.freeze([1, 2, 3]);

const MHz = 1_000_000;

/**
 * Amateur band tables by ITU Region (frequencies in Hz).
 */
export const AMATEUR_BANDS_BY_REGION = Object.freeze({
  1: Object.freeze([
    { name: '160m', startHz: 1.81 * MHz, stopHz: 2.0 * MHz },
    { name: '80m', startHz: 3.5 * MHz, stopHz: 3.8 * MHz },
    { name: '60m', startHz: 5.3515 * MHz, stopHz: 5.3665 * MHz },
    { name: '40m', startHz: 7.0 * MHz, stopHz: 7.2 * MHz },
    { name: '30m', startHz: 10.1 * MHz, stopHz: 10.15 * MHz },
    { name: '20m', startHz: 14.0 * MHz, stopHz: 14.35 * MHz },
    { name: '17m', startHz: 18.068 * MHz, stopHz: 18.168 * MHz },
    { name: '15m', startHz: 21.0 * MHz, stopHz: 21.45 * MHz },
    { name: '12m', startHz: 24.89 * MHz, stopHz: 24.99 * MHz },
    { name: '10m', startHz: 28.0 * MHz, stopHz: 29.7 * MHz },
    { name: '6m', startHz: 50.0 * MHz, stopHz: 52.0 * MHz },
    { name: '2m', startHz: 144.0 * MHz, stopHz: 146.0 * MHz },
    { name: '70cm', startHz: 430.0 * MHz, stopHz: 440.0 * MHz },
    { name: '23cm', startHz: 1240.0 * MHz, stopHz: 1300.0 * MHz },
  ]),
  2: Object.freeze([
    { name: '160m', startHz: 1.8 * MHz, stopHz: 2.0 * MHz },
    { name: '80m', startHz: 3.5 * MHz, stopHz: 4.0 * MHz },
    { name: '60m', startHz: 5.3305 * MHz, stopHz: 5.405 * MHz },
    { name: '40m', startHz: 7.0 * MHz, stopHz: 7.3 * MHz },
    { name: '30m', startHz: 10.1 * MHz, stopHz: 10.15 * MHz },
    { name: '20m', startHz: 14.0 * MHz, stopHz: 14.35 * MHz },
    { name: '17m', startHz: 18.068 * MHz, stopHz: 18.168 * MHz },
    { name: '15m', startHz: 21.0 * MHz, stopHz: 21.45 * MHz },
    { name: '12m', startHz: 24.89 * MHz, stopHz: 24.99 * MHz },
    { name: '10m', startHz: 28.0 * MHz, stopHz: 29.7 * MHz },
    { name: '6m', startHz: 50.0 * MHz, stopHz: 54.0 * MHz },
    { name: '2m', startHz: 144.0 * MHz, stopHz: 148.0 * MHz },
    { name: '1.25m', startHz: 222.0 * MHz, stopHz: 225.0 * MHz },
    { name: '70cm', startHz: 420.0 * MHz, stopHz: 450.0 * MHz },
    { name: '33cm', startHz: 902.0 * MHz, stopHz: 928.0 * MHz },
    { name: '23cm', startHz: 1240.0 * MHz, stopHz: 1300.0 * MHz },
  ]),
  3: Object.freeze([
    { name: '160m', startHz: 1.8 * MHz, stopHz: 2.0 * MHz },
    { name: '80m', startHz: 3.5 * MHz, stopHz: 3.9 * MHz },
    { name: '60m', startHz: 5.3515 * MHz, stopHz: 5.3665 * MHz },
    { name: '40m', startHz: 7.0 * MHz, stopHz: 7.3 * MHz },
    { name: '30m', startHz: 10.1 * MHz, stopHz: 10.15 * MHz },
    { name: '20m', startHz: 14.0 * MHz, stopHz: 14.35 * MHz },
    { name: '17m', startHz: 18.068 * MHz, stopHz: 18.168 * MHz },
    { name: '15m', startHz: 21.0 * MHz, stopHz: 21.45 * MHz },
    { name: '12m', startHz: 24.89 * MHz, stopHz: 24.99 * MHz },
    { name: '10m', startHz: 28.0 * MHz, stopHz: 29.7 * MHz },
    { name: '6m', startHz: 50.0 * MHz, stopHz: 54.0 * MHz },
    { name: '2m', startHz: 144.0 * MHz, stopHz: 148.0 * MHz },
    { name: '70cm', startHz: 430.0 * MHz, stopHz: 440.0 * MHz },
    { name: '23cm', startHz: 1240.0 * MHz, stopHz: 1300.0 * MHz },
  ]),
});

export function normalizeItuRegion(region) {
  const n = Number.parseInt(region, 10);
  return SUPPORTED_ITU_REGIONS.includes(n) ? n : DEFAULT_ITU_REGION;
}

export function getBandsForRegion(region = DEFAULT_ITU_REGION) {
  return AMATEUR_BANDS_BY_REGION[normalizeItuRegion(region)];
}

/**
 * Returns all amateur bands for `region` that intersect `[startHz, stopHz]`.
 */
export function getVisibleBands(startHz, stopHz, region = DEFAULT_ITU_REGION) {
  if (!Number.isFinite(startHz) || !Number.isFinite(stopHz) || stopHz <= startHz) {
    return [];
  }
  const bands = getBandsForRegion(region);
  const out = [];
  for (const b of bands) {
    if (b.stopHz > startHz && b.startHz < stopHz) {
      out.push(b);
    }
  }
  return out;
}

export function loadSavedItuRegion(storage = globalThis.localStorage) {
  try {
    if (storage) {
      return normalizeItuRegion(storage.getItem(ITU_REGION_STORAGE_KEY));
    }
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_ITU_REGION;
}

export function saveItuRegion(region, storage = globalThis.localStorage) {
  const norm = normalizeItuRegion(region);
  try {
    if (storage) {
      storage.setItem(ITU_REGION_STORAGE_KEY, String(norm));
    }
  } catch {
    // Ignore storage errors
  }
  return norm;
}

export function loadShowBands(storage = globalThis.localStorage) {
  try {
    if (storage) {
      const raw = storage.getItem(SHOW_BANDS_STORAGE_KEY);
      if (raw === 'false') return false;
      if (raw === 'true') return true;
    }
  } catch {
    // Ignore storage errors
  }
  return true;
}

export function saveShowBands(show, storage = globalThis.localStorage) {
  const val = Boolean(show);
  try {
    if (storage) {
      storage.setItem(SHOW_BANDS_STORAGE_KEY, String(val));
    }
  } catch {
    // Ignore storage errors
  }
  return val;
}
