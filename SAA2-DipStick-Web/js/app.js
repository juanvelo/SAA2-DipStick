/**
 * app.js — UI orchestrator for SAA2-DipStick Web VNA (Phase 2 + Phase 3 + Bilingual EN/ES).
 * Connects WebSerial (protocol_v2.js), Float64 SOLT calibration (cal_solt.js),
 * RF math (rf_math.js), Touchstone export (export_touchstone.js), i18n (i18n.js),
 * and HiDPI charts (charts.js).
 */

import {
  SAA2Protocol,
  DIPS_CAL_FLAG,
  FREQ_MIN_HZ,
  FREQ_MAX_HZ,
  SWEEP_POINTS_MAX,
} from './protocol_v2.js';
import {
  enrichSample,
  analyzeSweep,
  computeVswrBandwidth,
  impedanceExtras,
  refineDipFrequency,
  averageSweeps,
  computeTrimHint,
  formatFreqMHz,
  formatSpanHz,
  formatVswr,
  formatDb,
  formatImpedance,
  formatMagZ,
  formatQ,
} from './rf_math.js';
import {
  loadSavedItuRegion,
  saveItuRegion,
  loadShowBands,
  saveShowBands,
} from './bands.js';
import {
  SOLTCalibration,
  listSoltProfiles,
  saveSoltProfile,
  loadSoltProfile,
  deleteSoltProfile,
  validateSoltStandard,
} from './cal_solt.js';
import {
  buildTouchstoneS1P,
  buildTouchstoneS2P,
  buildTouchstoneFilename,
  downloadTextFile,
} from './export_touchstone.js';
import {
  captureScreenshot,
  createClipRecorder,
  isClipRecordingSupported,
  formatRecordingTime,
  MAX_CLIP_SECONDS,
} from './capture.js';
import {
  validateFirmwareImage,
  checkFirmwareScreenMatch,
  DFU_SCREEN_MODELS,
  requestDfuPort,
  probeBootloader,
  flashFirmware,
  closeDfuPort,
} from './flasher_v2.js';
import { ChartZoomState } from './chart_zoom.js';
import {
  t,
  getLang,
  setLang,
  applyTranslations,
  onLangChange,
} from './i18n.js';
import {
  simulateSample,
  simulateSweep,
  DEFAULT_DEMO_PROFILE,
  DEMO_PROFILE_SUGGESTED_RANGE_MHZ,
} from './demo_sim.js';
import {
  TuneTracker,
  TuneHistoryChart,
  classifySwr,
  swrToMeterPercent,
} from './mode_tune.js';
import { analyzeFilterS21, FilterChart } from './mode_filter.js';
import {
  VF_PRESETS,
  METERS_TO_FEET,
  loadSavedCableVf,
  saveCableVf,
  clampVf,
  calibrateVelocityFactor,
  analyzeCableS11,
  computeUnknownZ0,
  CableChart,
} from './mode_cable.js';
import {
  analyzeChokeS21,
  formatChokeOhm,
  ChokeChart,
} from './mode_choke.js';
import {
  MULTIBAND_GROUP_PRESETS,
  getMultiBandList,
  resolveMultiBandPresetStates,
  toggleMultiBandPreset,
  matchesFreqPreset,
  summarizeBandSweep,
  MultiBandChart,
} from './mode_multiband.js';
import { CartesianChart, SmithChart } from './charts.js';

const $ = (id) => document.getElementById(id);

const ui = {
  btnConnect: $('btn-connect'),
  btnConnectLabel: $('btn-connect-label'),
  btnDemo: $('btn-demo'),
  selectDemoProfile: $('select-demo-profile'),
  connDot: $('conn-dot'),
  deviceModel: $('device-model'),
  deviceFw: $('device-fw'),
  btnModeFlash: $('mode-flash'),
  btnModePc: $('mode-pc'),
  badgePcStatus: $('badge-pc-status'),
  badgeOsl: $('badge-osl'),
  badgeS21: $('badge-s21'),
  badgeIsoln: $('badge-isoln'),
  progressText: $('sweep-progress-text'),
  progressBar: $('sweep-progress-bar'),
  btnFlashFw: $('btn-flash-fw'),
  btnLang: $('btn-lang'),
  btnHelp: $('btn-help'),
  modalHelp: $('modal-help'),
  btnHelpClose: $('btn-help-close'),
  linkHelpManual: $('link-help-manual'),

  tabVna: $('tab-vna'),
  tabTune: $('tab-tune'),
  tabFilter: $('tab-filter'),
  tabCable: $('tab-cable'),
  tabChoke: $('tab-choke'),
  tabMultiband: $('tab-multiband'),
  tabsHint: $('tabs-hint'),
  viewVna: $('view-vna'),
  viewTune: $('view-tune'),
  viewFilter: $('view-filter'),
  viewCable: $('view-cable'),
  viewChoke: $('view-choke'),
  viewMultiband: $('view-multiband'),

  chokeInputStart: $('choke-input-start'),
  chokeInputStop: $('choke-input-stop'),
  chokePresetBtns: Array.from(document.querySelectorAll('.choke-preset-btn')),
  chokeSelectPoints: $('choke-select-points'),
  chokeSelectAvg: $('choke-select-avg'),
  chokeBtnSingle: $('choke-btn-single'),
  chokeBtnLive: $('choke-btn-live'),
  chokeBtnLiveLabel: $('choke-btn-live-label'),
  chokeBtnStop: $('choke-btn-stop'),
  chokeViewAtten: $('choke-view-atten'),
  chokeViewZcm: $('choke-view-zcm'),
  chokeBtnExportS2P: $('choke-btn-export-s2p'),
  chokeBtnExportCsv: $('choke-btn-export-csv'),
  chokeDemoHint: $('choke-demo-hint'),
  chokeBtnDemoSwitch: $('choke-btn-demo-switch'),
  chokeCalNotice: $('choke-cal-notice'),
  chokeValAtten: $('choke-val-atten'),
  chokeValPeakFreq: $('choke-val-peakfreq'),
  chokeValZcm: $('choke-val-zcm'),
  chokeValRcm: $('choke-val-rcm'),
  chokeValChar: $('choke-val-char'),
  chokeValRx: $('choke-val-rx'),
  chokeValPassing: $('choke-val-passing'),
  chokeValPassingSub: $('choke-val-passing-sub'),
  chokeBandTbody: $('choke-band-tbody'),
  canvasChoke: $('canvas-choke'),

  mbGroupBtns: Array.from(document.querySelectorAll('.mb-group-btn')),
  mbBtnClearBands: $('mb-btn-clear-bands'),
  mbBandChecks: $('mb-band-checks'),
  mbSelectPoints: $('mb-select-points'),
  mbBtnScan: $('mb-btn-scan'),
  mbBtnStop: $('mb-btn-stop'),
  mbProgressLabel: $('mb-progress-label'),
  mbProgressFill: $('mb-progress-fill'),
  mbBtnExportCsv: $('mb-btn-export-csv'),
  mbBtnClearResults: $('mb-btn-clear-results'),
  mbDemoHint: $('mb-demo-hint'),
  mbBtnDemoSwitch: $('mb-btn-demo-switch'),
  mbResultsTbody: $('mb-results-tbody'),
  canvasMultiband: $('canvas-multiband'),

  cableInputStart: $('cable-input-start'),
  cableInputStop: $('cable-input-stop'),
  cablePresetBtns: Array.from(document.querySelectorAll('.cable-preset-btn')),
  cableSelectVf: $('cable-select-vf'),
  cableCustomVfRow: $('cable-custom-vf-row'),
  cableInputCustomVf: $('cable-input-custom-vf'),
  cableInputKnownLen: $('cable-input-known-len'),
  cableSelectKnownUnit: $('cable-select-known-unit'),
  cableBtnCalcVf: $('cable-btn-calc-vf'),
  cableSelectPoints: $('cable-select-points'),
  cableSelectAvg: $('cable-select-avg'),
  cableBtnSingle: $('cable-btn-single'),
  cableBtnLive: $('cable-btn-live'),
  cableBtnLiveLabel: $('cable-btn-live-label'),
  cableBtnStop: $('cable-btn-stop'),
  cableBtnZ0Open: $('cable-btn-z0-open'),
  cableBtnZ0Short: $('cable-btn-z0-short'),
  cableBtnZ0Reset: $('cable-btn-z0-reset'),
  cableZ0Status: $('cable-z0-status'),
  cableBtnExportS1P: $('cable-btn-export-s1p'),
  cableBtnExportCsv: $('cable-btn-export-csv'),
  cableDemoHint: $('cable-demo-hint'),
  cableBtnDemoSwitch: $('cable-btn-demo-switch'),
  cableValLength: $('cable-val-length'),
  cableValElec: $('cable-val-elec'),
  cableValTerm: $('cable-val-term'),
  cableValR2: $('cable-val-r2'),
  cableValLoss: $('cable-val-loss'),
  cableValLoss100: $('cable-val-loss100'),
  cableValZ0: $('cable-val-z0'),
  cableValZ0Sub: $('cable-val-z0-sub'),
  cableViewLoss: $('cable-view-loss'),
  cableViewPhase: $('cable-view-phase'),
  cableRefStrip: $('cable-ref-strip'),
  canvasCable: $('canvas-cable'),

  filterInputStart: $('filter-input-start'),
  filterInputStop: $('filter-input-stop'),
  filterPresetBtns: Array.from(document.querySelectorAll('.filter-preset-btn')),
  filterSelectPoints: $('filter-select-points'),
  filterSelectAvg: $('filter-select-avg'),
  filterBtnSingle: $('filter-btn-single'),
  filterBtnLive: $('filter-btn-live'),
  filterBtnLiveLabel: $('filter-btn-live-label'),
  filterBtnStop: $('filter-btn-stop'),
  filterShowS11: $('filter-show-s11'),
  filterBtnExportS2P: $('filter-btn-export-s2p'),
  filterBtnExportCsv: $('filter-btn-export-csv'),
  filterDemoHint: $('filter-demo-hint'),
  filterBtnDemoSwitch: $('filter-btn-demo-switch'),
  filterCalNotice: $('filter-cal-notice'),
  filterValType: $('filter-val-type'),
  filterValPeak: $('filter-val-peak'),
  filterValIl: $('filter-val-il'),
  filterValRipple: $('filter-val-ripple'),
  filterValBw: $('filter-val-bw'),
  filterValCutoffs: $('filter-val-cutoffs'),
  filterValCenter: $('filter-val-center'),
  filterValQ: $('filter-val-q'),
  filterValStopband: $('filter-val-stopband'),
  filterValS11: $('filter-val-s11'),
  btnFilterResetZoom: $('btn-filter-reset-zoom'),
  canvasFilter: $('canvas-filter'),

  tuneInputMHz: $('tune-input-mhz'),
  tuneBtnDown: $('tune-btn-down'),
  tuneBtnUp: $('tune-btn-up'),
  tuneSelectStep: $('tune-select-step'),
  tuneBtnUseDip: $('tune-btn-use-dip'),
  tuneBtnToggle: $('tune-btn-toggle'),
  tuneBtnToggleLabel: $('tune-btn-toggle-label'),
  tuneBtnResetBest: $('tune-btn-reset-best'),
  tuneBtnClearHistory: $('tune-btn-clear-history'),
  tuneVswrBig: $('tune-vswr-big'),
  tuneStatusBadge: $('tune-status-badge'),
  tuneFreqDisplay: $('tune-freq-display'),
  tuneBestValue: $('tune-best-value'),
  tuneMeterFill: $('tune-meter-fill'),
  tuneMeterBestMark: $('tune-meter-best-mark'),
  tuneMeterNeedle: $('tune-meter-needle'),
  tuneValZ: $('tune-val-z'),
  tuneValMagZ: $('tune-val-magz'),
  tuneValRl: $('tune-val-rl'),
  tuneValLc: $('tune-val-lc'),
  tuneValQ: $('tune-val-q'),
  canvasTuneHistory: $('canvas-tune-history'),

  modalFlash: $('modal-flash'),
  btnDfuClose: $('btn-dfu-close'),
  btnDfuScreen28: $('btn-dfu-screen-28'),
  btnDfuScreen40: $('btn-dfu-screen-40'),
  dfuScreenHint: $('dfu-screen-hint'),
  btnDfuConnect: $('btn-dfu-connect'),
  dfuStatusBadge: $('dfu-status-badge'),
  dfuDeviceInfo: $('dfu-device-info'),
  dfuDropzone: $('dfu-dropzone'),
  dfuFileInput: $('dfu-file-input'),
  dfuFileCard: $('dfu-file-card'),
  dfuFileName: $('dfu-file-name'),
  dfuFileValid: $('dfu-file-valid'),
  dfuFileSize: $('dfu-file-size'),
  dfuFileSha: $('dfu-file-sha'),
  dfuFileSp: $('dfu-file-sp'),
  dfuFileReset: $('dfu-file-reset'),
  dfuHwWarning: $('dfu-hw-warning'),
  dfuHwWarningText: $('dfu-hw-warning-text'),
  dfuHwConfirm: $('dfu-hw-confirm'),
  btnDfuFlash: $('btn-dfu-flash'),
  dfuProgressText: $('dfu-progress-text'),
  dfuProgressBar: $('dfu-progress-bar'),
  dfuLog: $('dfu-log'),

  alertBanner: $('alert-banner'),
  alertMessage: $('alert-message'),
  alertClose: $('alert-close'),

  inputStart: $('input-start'),
  inputStop: $('input-stop'),
  btnSpanNarrow: $('btn-span-narrow'),
  btnSpanWide: $('btn-span-wide'),
  selectPoints: $('select-points'),
  selectAvg: $('select-avg'),
  presetBtns: Array.from(document.querySelectorAll('#view-vna .preset-btn')),
  btnSingle: $('btn-single'),
  btnLive: $('btn-live'),
  btnLiveLabel: $('btn-live-label'),
  btnStop: $('btn-stop'),

  panelSolt: $('panel-solt'),
  soltSummaryTag: $('solt-summary-tag'),
  soltInfoLine: $('solt-info-line'),
  soltWarning: $('solt-warning'),
  soltStepBtns: {
    open: $('btn-cal-open'),
    short: $('btn-cal-short'),
    load: $('btn-cal-load'),
    isoln: $('btn-cal-isoln'),
    thru: $('btn-cal-thru'),
  },
  btnCalApply: $('btn-cal-apply'),
  btnCalReset: $('btn-cal-reset'),
  selectCalProfile: $('select-cal-profile'),
  inputCalName: $('input-cal-name'),
  btnCalSave: $('btn-cal-save'),
  btnCalDelete: $('btn-cal-delete'),
  btnCalExport: $('btn-cal-export'),
  btnCalImport: $('btn-cal-import'),
  inputCalFile: $('input-cal-file'),

  traceVswr: $('trace-vswr'),
  traceS11: $('trace-s11'),
  traceS21: $('trace-s21'),
  btnExportS1P: $('btn-export-s1p'),
  btnExportS2P: $('btn-export-s2p'),
  btnExportCsv: $('btn-export-csv'),

  resFreq: $('res-freq'),
  resVswr: $('res-vswr'),
  resRl: $('res-rl'),
  resS21: $('res-s21'),
  resZ: $('res-z'),
  resMagZ: $('res-magz'),
  resLc: $('res-lc'),
  resQ: $('res-q'),
  resBw15: $('res-bw15'),
  resBw20: $('res-bw20'),
  inputTargetMHz: $('input-target-mhz'),
  resTrimHint: $('res-trim-hint'),

  btnHoldRef: $('btn-hold-ref'),
  btnClearRef: $('btn-clear-ref'),
  refStatusPill: $('ref-status-pill'),
  btnToggleBands: $('btn-toggle-bands'),
  selectItuRegion: $('select-itu-region'),
  btnVnaResetZoom: $('btn-vna-reset-zoom'),
  captureToast: $('capture-toast'),
  btnTheme: $('btn-theme'),
  btnCapturePng: $('btn-capture-png'),
  btnCaptureRec: $('btn-capture-rec'),
  btnCaptureRecLabel: $('btn-capture-rec-label'),

  btnUnpin: $('btn-unpin'),
  curFreq: $('cur-freq'),
  curVswr: $('cur-vswr'),
  curRl: $('cur-rl'),
  curS21: $('cur-s21'),
  curZ: $('cur-z'),
  curMagZ: $('cur-magz'),
  curLc: $('cur-lc'),
  curQ: $('cur-q'),

  canvasCartesian: $('canvas-cartesian'),
  canvasSmith: $('canvas-smith'),
};

const SOLT_STEP_LABELS = Object.freeze({
  open: 'Open',
  short: 'Short',
  load: 'Load (50 Ω)',
  isoln: 'Isoln',
  thru: 'Thru',
});

const savedCableVf = loadSavedCableVf();

const state = {
  protocol: new SAA2Protocol(),
  activeTab: 'vna', // 'vna' | 'tune' | 'filter' | 'cable'
  demoMode: false,
  demoProfile: DEFAULT_DEMO_PROFILE,
  measureMode: 'flash', // 'flash' (0x88) | 'pc' (0x30 + SOLT)
  isSweeping: false,
  liveMode: false,
  abortSweep: false,
  sweepAbort: null,
  activeSweepPromise: null,
  restartLivePending: false,

  tuneRunning: false,
  tuneAbort: null,
  tuneLoopPromise: null,
  tuneTracker: new TuneTracker({ freqHz: 146e6, stepHz: 100e3 }),

  filterPoints: [],
  filterRawPoints: [],
  filterAvgRing: [],
  filterAnalysis: null,
  filterLastRange: { startHz: 13e6, stopHz: 15.4e6 },
  filterLastFlags: 0,
  filterIsSweeping: false,
  filterLiveMode: false,
  filterAbortSweep: false,
  filterSweepAbort: null,
  filterActivePromise: null,
  filterRestartLive: false,

  cablePoints: [],
  cableRawPoints: [],
  cableAvgRing: [],
  cableAnalysis: null,
  cableLastRange: { startHz: 1e6, stopHz: 50e6 },
  cableLastFlags: 0,
  cableIsSweeping: false,
  cableLiveMode: false,
  cableAbortSweep: false,
  cableSweepAbort: null,
  cableActivePromise: null,
  cableRestartLive: false,
  cableVfPresetId: savedCableVf.presetId,
  cableCustomVf: savedCableVf.customVf,
  cableViewMode: 'loss',
  cableZ0Open: null,
  cableZ0Short: null,
  cableZ0Result: null,

  chokePoints: [],
  chokeRawPoints: [],
  chokeAvgRing: [],
  chokeAnalysis: null,
  chokeLastRange: { startHz: 1e6, stopHz: 30e6 },
  chokeLastFlags: 0,
  chokeIsSweeping: false,
  chokeLiveMode: false,
  chokeAbortSweep: false,
  chokeSweepAbort: null,
  chokeActivePromise: null,
  chokeRestartLive: false,
  chokeViewMode: 'atten',

  mbSelectedBands: new Set(MULTIBAND_GROUP_PRESETS.efhw),
  mbResults: [],
  mbScanning: false,
  mbAbortFlag: false,
  mbAbortCtrl: null,
  mbActivePromise: null,
  mbLastFlags: 0,

  points: [],
  rawPoints: [],
  refPoints: null,
  avgRing: [],
  lastSweepRange: null,
  lastFlashFlags: 0,
  pcCalStatus: 'RAW', // 'RAW' | 'EXACT' | 'INTERP'
  isRecording: false,
  recElapsedSec: 0,
  captureToastTimer: null,
  wheelDebounceTimer: null,
  soltWarningData: null,
  theme: 'dark',
  ituRegion: loadSavedItuRegion(),
  showBands: loadShowBands(),

  soltCal: new SOLTCalibration(),
  soltDraft: {
    open: null,
    short: null,
    load: null,
    isoln: null,
    thru: null,
  },
  soltDraftMeta: null, // { startHz, stopHz, points }

  analysis: null,
  hoverIndex: null,
  pinnedIndex: null,
  vnaZoom: new ChartZoomState({ startHz: 50e6, stopHz: 500e6, autoY: true }),
  filterZoom: new ChartZoomState({ startHz: 13e6, stopHz: 15.4e6, autoY: true }),

  // Track last localized progress & alert so switching EN/ES updates them immediately
  lastProgress: { received: 0, total: 0, key: 'status.ready', params: null, mode: 'idle' },
  lastAlert: null,
};

/* ==================== Charts Initialization ==================== */

function updateVnaZoomUI(z = state.vnaZoom.getRange()) {
  if (ui.btnVnaResetZoom) {
    ui.btnVnaResetZoom.classList.toggle('hidden', !z.zoomed);
  }
}

function updateFilterZoomUI(z = state.filterZoom.getRange()) {
  if (ui.btnFilterResetZoom) {
    ui.btnFilterResetZoom.classList.toggle('hidden', !z.zoomed);
  }
}

const cartesianChart = new CartesianChart(ui.canvasCartesian, {
  onHoverIndex: handleHoverIndex,
  onPinIndex: handlePinIndex,
  zoomState: state.vnaZoom,
  onZoomChange: updateVnaZoomUI,
});

const smithChart = new SmithChart(ui.canvasSmith, {
  onHoverIndex: handleHoverIndex,
  onPinIndex: handlePinIndex,
});

const tuneHistoryChart = new TuneHistoryChart(ui.canvasTuneHistory);
const filterChart = new FilterChart(ui.canvasFilter, {
  zoomState: state.filterZoom,
  onZoomChange: updateFilterZoomUI,
});
const cableChart = new CableChart(ui.canvasCable);
const chokeChart = new ChokeChart(ui.canvasChoke);
const multiBandChart = new MultiBandChart(ui.canvasMultiband, {
  onSelectBand: (res) => openBandInVna(res),
});

function isSourceReady() {
  return state.protocol.connected || state.demoMode;
}

function handleHoverIndex(index) {
  if (state.hoverIndex === index) return;
  state.hoverIndex = index;
  syncCursorViews();
}

function handlePinIndex(index) {
  if (index === null) {
    state.pinnedIndex = null;
  } else if (state.pinnedIndex !== null && Math.abs(state.pinnedIndex - index) <= 1) {
    state.pinnedIndex = null;
  } else {
    state.pinnedIndex = index;
  }
  syncCursorViews();
}

function syncCursorViews() {
  cartesianChart.setCursor(state.hoverIndex, state.pinnedIndex);
  smithChart.setCursor(state.hoverIndex, state.pinnedIndex);

  const isPinned = state.pinnedIndex !== null;
  ui.btnUnpin.classList.toggle('hidden', !isPinned);

  // Live hover always drives the dynamic readout while over a chart; leaving reverts to the pinned point
  const displayIdx = state.hoverIndex !== null ? state.hoverIndex : state.pinnedIndex;
  if (displayIdx !== null && displayIdx >= 0 && displayIdx < state.points.length) {
    updateCursorCard(state.points[displayIdx]);
  } else {
    clearCursorCard();
  }
}

/* ==================== Alerts & Visual Status ==================== */

function showAlert(message, type = 'error', i18nRef = null) {
  state.lastAlert = i18nRef ? { ...i18nRef, type } : null;
  ui.alertMessage.textContent = message;
  ui.alertBanner.classList.toggle('info', type === 'info');
  ui.alertBanner.classList.remove('hidden');
}

function showAlertKey(key, params = null, type = 'error') {
  showAlert(t(key, params), type, { key, params });
}

function hideAlert() {
  state.lastAlert = null;
  ui.alertBanner.classList.add('hidden');
}

function setProgress(received, total, keyOrNull = null, mode = 'idle', params = null) {
  const pct = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0;
  ui.progressBar.style.width = `${pct}%`;
  ui.progressText.classList.toggle('sweeping', mode === 'sweeping');
  ui.progressText.classList.toggle('stopped', mode === 'stopped');

  const effectiveKey = keyOrNull !== null ? keyOrNull : total > 0 ? 'status.ptsProgress' : null;
  const effectiveParams =
    keyOrNull !== null ? params : total > 0 ? { received, total } : null;

  state.lastProgress = {
    received,
    total,
    key: effectiveKey,
    params: effectiveParams,
    mode,
  };

  if (effectiveKey) {
    ui.progressText.textContent = t(effectiveKey, effectiveParams);
  }
}

function setCalBadges(flags) {
  ui.badgeOsl.dataset.active = String((flags & DIPS_CAL_FLAG.OSL_VALID) !== 0);
  ui.badgeS21.dataset.active = String((flags & DIPS_CAL_FLAG.S21_VALID) !== 0);
  ui.badgeIsoln.dataset.active = String((flags & DIPS_CAL_FLAG.S21_ISOLN) !== 0);
}

function updatePcStatusBadge(status) {
  state.pcCalStatus = status;
  ui.badgePcStatus.dataset.status = status;
  ui.badgePcStatus.textContent = `CAL: ${status}`;

  ui.soltSummaryTag.textContent = status;
  ui.soltSummaryTag.classList.remove('tag-raw', 'tag-exact', 'tag-interp');
  if (status === 'EXACT') ui.soltSummaryTag.classList.add('tag-exact');
  else if (status === 'INTERP') ui.soltSummaryTag.classList.add('tag-interp');
  else ui.soltSummaryTag.classList.add('tag-raw');
}

function updateExportButtons() {
  const hasData = state.points.length > 0;
  ui.btnExportS1P.disabled = !hasData;
  ui.btnExportS2P.disabled = !hasData;
  ui.btnExportCsv.disabled = !hasData;
  ui.btnHoldRef.disabled = state.points.length < 2;
}

function updateConnectionUI(connected, deviceInfo = null, updateProgress = true) {
  ui.btnConnect.classList.toggle('connected', connected);
  ui.connDot.classList.toggle('connected', connected);
  ui.btnConnectLabel.textContent = connected ? t('topbar.disconnect') : t('topbar.connect');

  // Demo button is visible only when no physical SAA-2 is connected
  ui.btnDemo.classList.toggle('hidden', connected);
  ui.btnDemo.classList.toggle('active', !connected && state.demoMode);
  ui.btnDemo.setAttribute('aria-pressed', String(!connected && state.demoMode));
  ui.selectDemoProfile.classList.toggle('hidden', connected || !state.demoMode);

  if (connected && deviceInfo) {
    delete ui.deviceModel.dataset.demo;
    ui.deviceModel.textContent = deviceInfo.modelName;
    ui.deviceModel.classList.add('connected');
    ui.deviceFw.textContent = `FW ${deviceInfo.fwString}`;
    ui.deviceFw.classList.remove('hidden');
  } else if (state.demoMode) {
    ui.deviceModel.dataset.demo = 'true';
    ui.deviceModel.textContent = t('demo.badge');
    ui.deviceModel.classList.remove('connected');
    ui.deviceFw.textContent = '—';
    ui.deviceFw.classList.add('hidden');
  } else {
    delete ui.deviceModel.dataset.demo;
    ui.deviceModel.textContent = t('topbar.notConnected');
    ui.deviceModel.classList.remove('connected');
    ui.deviceFw.textContent = '—';
    ui.deviceFw.classList.add('hidden');
    if (state.measureMode === 'flash') {
      setCalBadges(0);
    }
    if (updateProgress) {
      setProgress(0, 0, 'status.disconnected');
    }
  }
  updateControlsAvailability();
}

function updateControlsAvailability() {
  const ready = isSourceReady();
  const activeRun = state.isSweeping || state.liveMode;

  ui.btnLive.classList.toggle('active', state.liveMode);
  ui.btnLive.setAttribute('aria-pressed', String(state.liveMode));
  ui.btnLiveLabel.textContent = state.liveMode ? t('sweep.liveOn') : t('sweep.liveSweep');

  ui.btnSingle.disabled = !ready || activeRun;
  ui.btnLive.disabled = !ready || (state.isSweeping && !state.liveMode);
  ui.btnStop.disabled = !ready || !activeRun || state.abortSweep;

  for (const key of Object.keys(ui.soltStepBtns)) {
    ui.soltStepBtns[key].disabled = !ready || activeRun;
  }

  const filterActiveRun = state.filterIsSweeping || state.filterLiveMode;
  const cableActiveRun = state.cableIsSweeping || state.cableLiveMode;
  const chokeActiveRun = state.chokeIsSweeping || state.chokeLiveMode;
  const mbActiveRun = state.mbScanning;
  const anyOtherBusy = activeRun || filterActiveRun || cableActiveRun || chokeActiveRun || mbActiveRun;

  ui.tuneBtnToggle.classList.toggle('active', state.tuneRunning);
  ui.tuneBtnToggle.setAttribute('aria-pressed', String(state.tuneRunning));
  ui.tuneBtnToggleLabel.textContent = state.tuneRunning ? t('tune.pause') : t('tune.start');
  ui.tuneBtnToggle.disabled = !ready || anyOtherBusy;

  ui.filterBtnLive.classList.toggle('active', state.filterLiveMode);
  ui.filterBtnLive.setAttribute('aria-pressed', String(state.filterLiveMode));
  ui.filterBtnLiveLabel.textContent = state.filterLiveMode ? t('sweep.liveOn') : t('sweep.liveSweep');
  ui.filterBtnSingle.disabled = !ready || anyOtherBusy;
  ui.filterBtnLive.disabled = !ready || (state.filterIsSweeping && !state.filterLiveMode) || activeRun || cableActiveRun || chokeActiveRun || mbActiveRun;
  ui.filterBtnStop.disabled = !ready || !filterActiveRun || state.filterAbortSweep;

  const hasFilterData = state.filterPoints.length > 0;
  ui.filterBtnExportS2P.disabled = !hasFilterData;
  ui.filterBtnExportCsv.disabled = !hasFilterData;

  ui.cableBtnLive.classList.toggle('active', state.cableLiveMode);
  ui.cableBtnLive.setAttribute('aria-pressed', String(state.cableLiveMode));
  ui.cableBtnLiveLabel.textContent = state.cableLiveMode ? t('sweep.liveOn') : t('sweep.liveSweep');
  ui.cableBtnSingle.disabled = !ready || anyOtherBusy;
  ui.cableBtnLive.disabled = !ready || (state.cableIsSweeping && !state.cableLiveMode) || activeRun || filterActiveRun || chokeActiveRun || mbActiveRun;
  ui.cableBtnStop.disabled = !ready || !cableActiveRun || state.cableAbortSweep;
  ui.cableBtnZ0Open.disabled = !ready || anyOtherBusy;
  ui.cableBtnZ0Short.disabled = !ready || anyOtherBusy;

  const hasCableData = state.cablePoints.length > 0;
  ui.cableBtnExportS1P.disabled = !hasCableData;
  ui.cableBtnExportCsv.disabled = !hasCableData;

  ui.chokeBtnLive.classList.toggle('active', state.chokeLiveMode);
  ui.chokeBtnLive.setAttribute('aria-pressed', String(state.chokeLiveMode));
  ui.chokeBtnLiveLabel.textContent = state.chokeLiveMode ? t('sweep.liveOn') : t('sweep.liveSweep');
  ui.chokeBtnSingle.disabled = !ready || anyOtherBusy;
  ui.chokeBtnLive.disabled = !ready || (state.chokeIsSweeping && !state.chokeLiveMode) || activeRun || filterActiveRun || cableActiveRun || mbActiveRun;
  ui.chokeBtnStop.disabled = !ready || !chokeActiveRun || state.chokeAbortSweep;

  const hasChokeData = state.chokePoints.length > 0;
  ui.chokeBtnExportS2P.disabled = !hasChokeData;
  ui.chokeBtnExportCsv.disabled = !hasChokeData;

  const hasMbSelected = state.mbSelectedBands.size > 0;
  ui.mbBtnScan.disabled = !ready || anyOtherBusy || !hasMbSelected;
  ui.mbBtnStop.disabled = !ready || !mbActiveRun || state.mbAbortFlag;
  ui.mbBtnClearBands.disabled = !hasMbSelected || mbActiveRun;
  ui.mbBtnExportCsv.disabled = state.mbResults.length === 0;
  ui.mbBtnClearResults.disabled = state.mbResults.length === 0 || mbActiveRun;

  if (!mbActiveRun && state.mbResults.length === 0) {
    ui.mbProgressLabel.textContent = hasMbSelected
      ? t('mb.idleStatus')
      : t('mb.zeroSelectedStatus');
  } else if (!mbActiveRun && !hasMbSelected) {
    ui.mbProgressLabel.textContent = t('mb.zeroSelectedStatus');
  }

  ui.tuneBtnClearHistory.disabled =
    state.tuneTracker.history.length === 0 && !Number.isFinite(state.tuneTracker.bestSwr);
  ui.cableBtnZ0Reset.disabled = !state.cableZ0Open && !state.cableZ0Short;

  updateFilterNoticesUI();
  updateCableNoticesUI();
  updateChokeNoticesUI();
  updateMbNoticesUI();
  updateSoltPanelUI();
}

function updateSoltPanelUI() {
  const d = state.soltDraft;
  for (const key of Object.keys(ui.soltStepBtns)) {
    const btn = ui.soltStepBtns[key];
    const done = Boolean(d[key]);
    btn.dataset.done = String(done);
    const mark = btn.querySelector('.step-mark');
    if (mark) mark.textContent = done ? '✓' : '○';
  }

  const canApply = Boolean((d.open && d.short && d.load) || d.thru);
  ui.btnCalApply.disabled = !canApply || state.isSweeping;

  const cal = state.soltCal;
  ui.btnCalSave.disabled = !cal.isActive;
  ui.btnCalExport.disabled = !cal.isActive;
  ui.btnCalDelete.disabled = !ui.selectCalProfile.value;

  if (cal.isActive) {
    const parts = [];
    if (cal.hasOsl) parts.push('OSL');
    if (cal.hasS21) parts.push(cal.hasIsoln ? 'S21+ISOLN' : 'S21');
    const title = cal.name ? `${cal.name} · ` : '';
    ui.soltInfoLine.textContent = `${title}${(cal.startHz / 1e6).toFixed(2)}–${(
      cal.stopHz / 1e6
    ).toFixed(2)} MHz · ${cal.points} pts · ${parts.join(' + ')}`;
  } else {
    ui.soltInfoLine.textContent = t('solt.noneActive');
  }

  if (state.measureMode === 'pc') {
    let flags = 0;
    if (cal.isActive && state.pcCalStatus !== 'RAW') {
      if (cal.hasOsl) flags |= DIPS_CAL_FLAG.OSL_VALID;
      if (cal.hasS21) flags |= DIPS_CAL_FLAG.S21_VALID;
      if (cal.hasIsoln) flags |= DIPS_CAL_FLAG.S21_ISOLN;
    }
    setCalBadges(flags);
  }
}

function updateModeUI() {
  const isPc = state.measureMode === 'pc';
  ui.btnModeFlash.classList.toggle('active', !isPc);
  ui.btnModePc.classList.toggle('active', isPc);
  ui.panelSolt.classList.toggle('hidden', !isPc);

  // Header badge toggle: show only PC SOLT badge in PC mode, or only Flash badges in Flash mode
  ui.badgePcStatus.classList.toggle('hidden', !isPc);
  ui.badgeOsl.classList.toggle('hidden', isPc);
  ui.badgeS21.classList.toggle('hidden', isPc);
  ui.badgeIsoln.classList.toggle('hidden', isPc);

  if (isPc) {
    if (state.rawPoints.length > 0) {
      reapplySoltToRawSweep();
    } else {
      updatePcStatusBadge(state.soltCal.isActive ? 'EXACT' : 'RAW');
      updateSoltPanelUI();
    }
  } else {
    setCalBadges(state.lastFlashFlags);
  }
}

/* ==================== RF Readout Cards ==================== */

function formatImpedanceLocalized(s11) {
  if (s11.isOpen || !Number.isFinite(s11.r) || !Number.isFinite(s11.x)) {
    return t('metric.openImpedance');
  }
  return formatImpedance(s11.r, s11.x, false);
}

function formatBwSpanCompact(hz) {
  if (!Number.isFinite(hz) || hz < 0) return '--';
  if (hz >= 1e6) return `${(hz / 1e6).toFixed(2)} MHz`;
  if (hz >= 1e3) return `${(hz / 1e3).toFixed(1)} kHz`;
  return `${Math.round(hz)} Hz`;
}

function formatBandwidthDisplay(bw) {
  if (!bw) return '--';
  if (!bw.boundedLow && !bw.boundedHigh) {
    return `>${formatBwSpanCompact(bw.bwHz)} (${t('metric.fullSpan')})`;
  }
  const fLow = (bw.fLowHz / 1e6).toFixed(2);
  const fHigh = (bw.fHighHz / 1e6).toFixed(2);
  const lowMark = bw.boundedLow ? '' : '≤';
  const highMark = bw.boundedHigh ? '' : '≥';
  const spanPrefix = !bw.boundedLow || !bw.boundedHigh ? '≥' : '';
  return `${spanPrefix}${formatBwSpanCompact(bw.bwHz)} (${lowMark}${fLow}–${highMark}${fHigh} MHz)`;
}

function renderBandwidthValue(el, bw) {
  if (!bw) {
    el.textContent = '--';
    return;
  }

  const mainSpan = document.createElement('span');
  mainSpan.className = 'bw-main';

  const subSpan = document.createElement('span');
  subSpan.className = 'bw-sub';

  if (!bw.boundedLow && !bw.boundedHigh) {
    mainSpan.textContent = `>${formatBwSpanCompact(bw.bwHz)}`;
    subSpan.textContent = t('metric.fullSpan');
  } else {
    const partial = !bw.boundedLow || !bw.boundedHigh;
    const fLow = (bw.fLowHz / 1e6).toFixed(2);
    const fHigh = (bw.fHighHz / 1e6).toFixed(2);
    const lowMark = bw.boundedLow ? '' : '≤';
    const highMark = bw.boundedHigh ? '' : '≥';
    mainSpan.textContent = `${partial ? '≥' : ''}${formatBwSpanCompact(bw.bwHz)}`;
    subSpan.textContent = `${lowMark}${fLow}–${highMark}${fHigh} MHz`;
  }

  el.replaceChildren(mainSpan, subSpan);
}

function computeSweepBandwidths(points) {
  if (!points || points.length === 0) {
    return { bw15: null, bw20: null };
  }
  const n = points.length;
  const freqsHz = new Float64Array(n);
  const vswrs = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    freqsHz[i] = points[i].freqHz;
    vswrs[i] = points[i].s11.vswr;
  }
  return {
    bw15: computeVswrBandwidth(freqsHz, vswrs, 1.5),
    bw20: computeVswrBandwidth(freqsHz, vswrs, 2.0),
  };
}

function formatSeriesLcLocalized(extras, isOpen) {
  if (isOpen || !extras || extras.kind === 'invalid') return '—';
  if (extras.kind === 'resonant') return t('metric.resonant');
  return extras.formatted;
}

function updateTrimHintUI(dipFreqHz, points = state.points) {
  const rawVal = ui.inputTargetMHz.value.trim();
  if (!rawVal || !points || points.length === 0) {
    ui.resTrimHint.classList.add('hidden');
    return;
  }

  const targetMHz = Number.parseFloat(rawVal);
  if (!Number.isFinite(targetMHz) || targetMHz <= 0) {
    ui.resTrimHint.classList.add('hidden');
    return;
  }

  const hint = computeTrimHint(dipFreqHz, targetMHz * 1e6, points);
  ui.resTrimHint.dataset.status = hint.status;

  if (hint.status === 'no_target') {
    ui.resTrimHint.classList.add('hidden');
    return;
  }

  const sign = hint.diffKHz >= 0 ? '+' : '−';
  const diffStr = `${sign}${Math.abs(hint.diffKHz).toFixed(0)}`;

  if (hint.status === 'on_target') {
    ui.resTrimHint.textContent = t('trim.onTarget', { diff: diffStr });
  } else if (hint.status === 'shorten') {
    ui.resTrimHint.textContent = t('trim.shorten', { pct: hint.absPercent.toFixed(1), diff: diffStr });
  } else if (hint.status === 'lengthen') {
    ui.resTrimHint.textContent = t('trim.lengthen', { pct: hint.absPercent.toFixed(1), diff: diffStr });
  } else if (hint.status === 'flat') {
    ui.resTrimHint.textContent = t('trim.flat');
  } else if (hint.status === 'no_load') {
    ui.resTrimHint.textContent = t('trim.noLoad');
  }

  ui.resTrimHint.classList.remove('hidden');
}

function updateResonanceCard(analysis, points = state.points) {
  if (!analysis || !analysis.minPoint) {
    ui.resFreq.textContent = '—';
    ui.resVswr.textContent = '—';
    ui.resRl.textContent = '—';
    ui.resS21.textContent = '—';
    ui.resZ.textContent = '—';
    ui.resMagZ.textContent = '—';
    ui.resLc.textContent = '—';
    ui.resQ.textContent = '—';
    ui.resBw15.textContent = '--';
    ui.resBw20.textContent = '--';
    updateTrimHintUI(NaN, []);
    return;
  }

  const p = analysis.minPoint;
  const refinedHz = refineDipFrequency(points, analysis.minIndex);
  const displayHz = Number.isFinite(refinedHz) ? refinedHz : p.freqHz;
  const extras = impedanceExtras(p.s11.r, p.s11.x, displayHz);
  const { bw15, bw20 } = computeSweepBandwidths(points);

  ui.resFreq.textContent = formatFreqMHz(displayHz, 3);
  ui.resVswr.textContent = formatVswr(p.s11.vswr);
  ui.resRl.textContent = formatDb(p.s11.returnLossDb, 2);
  ui.resS21.textContent = formatDb(p.s21.db, 2);
  ui.resZ.textContent = formatImpedanceLocalized(p.s11);
  ui.resMagZ.textContent = formatMagZ(extras.magZ, p.s11.isOpen);
  ui.resLc.textContent = formatSeriesLcLocalized(extras, p.s11.isOpen);
  ui.resQ.textContent = p.s11.isOpen ? '—' : formatQ(extras.q);
  renderBandwidthValue(ui.resBw15, bw15);
  renderBandwidthValue(ui.resBw20, bw20);
  updateTrimHintUI(displayHz, points);
}

function updateCursorCard(point) {
  const extras = impedanceExtras(point.s11.r, point.s11.x, point.freqHz);
  ui.curFreq.textContent = formatFreqMHz(point.freqHz, 3);
  ui.curVswr.textContent = formatVswr(point.s11.vswr);
  ui.curRl.textContent = formatDb(point.s11.returnLossDb, 2);
  ui.curS21.textContent = `${formatDb(point.s21.db, 2)} (${point.s21.phaseDeg.toFixed(0)}°)`;
  ui.curZ.textContent = formatImpedanceLocalized(point.s11);
  ui.curMagZ.textContent = formatMagZ(extras.magZ, point.s11.isOpen);
  ui.curLc.textContent = formatSeriesLcLocalized(extras, point.s11.isOpen);
  ui.curQ.textContent = point.s11.isOpen ? '—' : formatQ(extras.q);
}

function clearCursorCard() {
  ui.curFreq.textContent = '—';
  ui.curVswr.textContent = '—';
  ui.curRl.textContent = '—';
  ui.curS21.textContent = '—';
  ui.curZ.textContent = '—';
  ui.curMagZ.textContent = '—';
  ui.curLc.textContent = '—';
  ui.curQ.textContent = '—';
}

/* ==================== Dynamic Locale Refresh ==================== */

function refreshDynamicLocale() {
  updateConnectionUI(state.protocol.connected, state.protocol.deviceInfo, false);
  refreshProfileDropdown(ui.selectCalProfile.value);
  updateResonanceCard(state.analysis);
  syncCursorViews();

  if (state.lastProgress && state.lastProgress.key) {
    ui.progressText.textContent = t(state.lastProgress.key, state.lastProgress.params);
  }

  if (state.lastAlert && !ui.alertBanner.classList.contains('hidden')) {
    ui.alertMessage.textContent = t(state.lastAlert.key, state.lastAlert.params);
  }

  cartesianChart.render();
  smithChart.render();
  renderTuneUI();
  renderFilterMetricsUI();
  filterChart.render();
  renderCableMetricsUI();
  cableChart.render();
  renderChokeMetricsUI();
  chokeChart.render();
  renderMbTableUI();
  multiBandChart.render();
  updateTabsHintUI();
  updateDfuUI();
  updateHelpManualLink();
  updateRefUI();
  updateRecButtonUI();
  updateThemeButtonUI();
  renderSoltWarningUI();
}

/* ==================== Sweep Parameter Validation ==================== */

function readSweepParams() {
  const startMHz = Number.parseFloat(ui.inputStart.value);
  const stopMHz = Number.parseFloat(ui.inputStop.value);
  const points = Number.parseInt(ui.selectPoints.value, 10);

  if (!Number.isFinite(startMHz) || !Number.isFinite(stopMHz)) {
    throw new Error(t('alert.invalidFreq'));
  }

  const startHz = Math.round(startMHz * 1e6);
  const stopHz = Math.round(stopMHz * 1e6);

  if (startHz < FREQ_MIN_HZ || stopHz > FREQ_MAX_HZ) {
    throw new Error(
      t('alert.freqOutOfRange', {
        min: (FREQ_MIN_HZ / 1e6).toFixed(2),
        max: (FREQ_MAX_HZ / 1e6).toFixed(0),
      })
    );
  }
  if (stopHz <= startHz) {
    throw new Error(t('alert.stopGtStart'));
  }
  if (!Number.isFinite(points) || points < 2 || points > SWEEP_POINTS_MAX) {
    throw new Error(t('alert.invalidPoints', { max: SWEEP_POINTS_MAX }));
  }

  return { startHz, stopHz, points };
}

/* ==================== Render / SOLT Re-application ==================== */

function commitSweepPoints(enrichedPoints, freqRange, calFlags = 0) {
  state.points = enrichedPoints;
  state.lastSweepRange = freqRange;
  state.analysis = analyzeSweep(enrichedPoints);

  if (state.pinnedIndex !== null && state.pinnedIndex >= state.points.length) {
    state.pinnedIndex = state.points.length - 1;
  }

  if (state.measureMode === 'flash') {
    state.lastFlashFlags = calFlags;
    setCalBadges(calFlags);
  }

  updateResonanceCard(state.analysis);
  cartesianChart.setData(state.points, state.analysis, freqRange);
  smithChart.setData(state.points, state.analysis);
  syncCursorViews();
  updateExportButtons();
}

function reapplySoltToRawSweep() {
  if (state.rawPoints.length === 0) {
    updatePcStatusBadge(state.soltCal.isActive ? 'EXACT' : 'RAW');
    updateSoltPanelUI();
    return;
  }

  const applied = state.soltCal.applySweep(state.rawPoints);
  const enriched = applied.samples.map((s) => enrichSample(s));
  const range = state.lastSweepRange || {
    startHz: enriched[0].freqHz,
    stopHz: enriched[enriched.length - 1].freqHz,
  };

  updatePcStatusBadge(applied.status);
  setCalBadges(applied.flagsUnion);
  commitSweepPoints(enriched, range, applied.flagsUnion);
  updateSoltPanelUI();
}

/* ==================== Connection & Sweep Logic ==================== */

async function toggleConnect() {
  hideAlert();

  if (state.protocol.connected) {
    ui.btnConnect.disabled = true;
    try {
      await stopAnySweep();
      await stopTuneLoop();
      await stopFilterSweep();
      await stopCableSweep();
      await stopChokeSweep();
      await stopMbScan();
      await state.protocol.disconnect();
    } finally {
      ui.btnConnect.disabled = false;
      updateConnectionUI(false);
    }
    return;
  }

  // Automatically disable Demo Mode before opening a physical WebSerial port
  if (state.demoMode) {
    await setDemoMode(false, { silent: true });
  }

  ui.btnConnect.disabled = true;
  setProgress(0, 0, 'status.connecting');

  try {
    const info = await state.protocol.connect();
    updateConnectionUI(true, info);
    setProgress(0, 0, 'status.connected');
    showAlertKey(
      'alert.connected',
      { model: info.modelName, fw: info.fwString },
      'info'
    );
  } catch (err) {
    updateConnectionUI(false);
    if (err && err.code === 'USER_CANCELLED') {
      setProgress(0, 0, 'status.ready');
    } else if (err?.message) {
      showAlert(err.message);
    } else {
      showAlertKey('alert.connectError');
    }
  } finally {
    ui.btnConnect.disabled = false;
  }
}

function getAvgCount() {
  const n = Number.parseInt(ui.selectAvg.value, 10);
  return [1, 2, 4, 8].includes(n) ? n : 1;
}

function resetAvgRing() {
  state.avgRing = [];
}

async function executeOneSweep({
  progressive = true,
  avgPass = null,
  avgTotal = 1,
  pushToAvgRing = false,
} = {}) {
  const { startHz, stopHz, points } = readSweepParams();
  const modeAtStart = state.measureMode;
  const controller = new AbortController();
  state.abortSweep = false;
  state.sweepAbort = controller;
  state.isSweeping = true;
  updateControlsAvailability();

  const tempPoints = [];
  const tempRaw = [];
  let lastDrawTs = 0;

  const progressKey = avgTotal > 1 ? 'status.avgProgress' : 'status.ptsProgress';
  setProgress(0, points, progressKey, 'sweeping', {
    pass: avgPass || 1,
    avg: avgTotal,
    received: 0,
    total: points,
  });

  const runPromise = (async () => {
    try {
      let result;

      if (state.demoMode) {
        await new Promise((r) => setTimeout(r, 40));
        if (state.abortSweep) {
          result = { samples: [], flagsUnion: 0x03, aborted: true };
        } else {
          result = simulateSweep(startHz, stopHz, points, state.demoProfile, {
            onProgress: ({ received, total, sample }) => {
              if (modeAtStart === 'pc') {
                tempRaw.push(sample);
                const calRes = state.soltCal.applySample(sample);
                tempPoints.push(enrichSample(calRes.sample));
              } else {
                tempPoints.push(enrichSample(sample));
              }
              if (received === total) {
                setProgress(received, total, progressKey, 'sweeping', {
                  pass: avgPass || 1,
                  avg: avgTotal,
                  received,
                  total,
                });
                if (modeAtStart !== 'pc') setCalBadges(sample.flags);
              }
            },
          });
        }
      } else if (modeAtStart === 'pc') {
        result = await state.protocol.sweepRaw(startHz, stopHz, points, {
          signal: controller.signal,
          shouldAbort: () => state.abortSweep,
          onProgress: ({ received, total, sample, blockDone }) => {
            tempRaw.push(sample);
            const calRes = state.soltCal.applySample(sample);
            const enriched = enrichSample(calRes.sample);
            tempPoints.push(enriched);

            setProgress(
              received,
              total,
              state.abortSweep ? 'status.stopping' : progressKey,
              state.abortSweep ? 'stopped' : 'sweeping',
              { pass: avgPass || 1, avg: avgTotal, received, total }
            );

            if (progressive) {
              const now = performance.now();
              if (blockDone || now - lastDrawTs > 90 || received === total) {
                lastDrawTs = now;
                const partialAnalysis = analyzeSweep(tempPoints);
                cartesianChart.setData(tempPoints, partialAnalysis, { startHz, stopHz });
                smithChart.setData(tempPoints, partialAnalysis);
              }
            }
          },
        });
      } else {
        result = await state.protocol.sweepCalibrated(
          startHz,
          stopHz,
          points,
          ({ received, total, sample, blockDone }) => {
            const enriched = enrichSample(sample);
            tempPoints.push(enriched);

            setProgress(
              received,
              total,
              state.abortSweep ? 'status.stopping' : progressKey,
              state.abortSweep ? 'stopped' : 'sweeping',
              { pass: avgPass || 1, avg: avgTotal, received, total }
            );
            setCalBadges(sample.flags);

            if (progressive) {
              const now = performance.now();
              if (blockDone || now - lastDrawTs > 90 || received === total) {
                lastDrawTs = now;
                const partialAnalysis = analyzeSweep(tempPoints);
                cartesianChart.setData(tempPoints, partialAnalysis, { startHz, stopHz });
                smithChart.setData(tempPoints, partialAnalysis);
              }
            }
          },
          {
            signal: controller.signal,
            shouldAbort: () => state.abortSweep,
          }
        );
      }

      const commitCurrent = (useAveraging) => {
        if (tempPoints.length === 0) return;
        if (modeAtStart === 'pc') {
          let rawToApply = tempRaw;
          if (useAveraging && avgTotal > 1) {
            state.avgRing.push(tempRaw);
            while (state.avgRing.length > avgTotal) state.avgRing.shift();
            rawToApply = averageSweeps(state.avgRing);
          }
          state.rawPoints = rawToApply;
          state.lastSweepRange = { startHz, stopHz };
          reapplySoltToRawSweep();
        } else {
          let ptsToCommit = tempPoints;
          if (useAveraging && avgTotal > 1) {
            state.avgRing.push(tempPoints);
            while (state.avgRing.length > avgTotal) state.avgRing.shift();
            ptsToCommit = averageSweeps(state.avgRing);
          }
          commitSweepPoints(ptsToCommit, { startHz, stopHz }, result.flagsUnion);
        }
      };

      if (!result.aborted && tempPoints.length > 0) {
        commitCurrent(pushToAvgRing);
        if (pushToAvgRing && avgTotal > 1) {
          setProgress(points, points, 'status.avgOk', 'idle', {
            points,
            avg: state.avgRing.length,
          });
        } else {
          setProgress(points, points, 'status.ptsOk', 'idle', { points });
        }
      } else if (result.aborted && !state.restartLivePending) {
        commitCurrent(false);
        setProgress(
          tempPoints.length,
          points,
          'status.stopped',
          'stopped',
          { received: tempPoints.length, total: points }
        );
      }

      return result;
    } finally {
      state.isSweeping = false;
      state.abortSweep = false;
      if (state.sweepAbort === controller) {
        state.sweepAbort = null;
      }
      updateControlsAvailability();
    }
  })();

  state.activeSweepPromise = runPromise;
  try {
    return await runPromise;
  } finally {
    if (state.activeSweepPromise === runPromise) {
      state.activeSweepPromise = null;
    }
  }
}

async function stopAnySweep() {
  state.abortSweep = true;
  state.liveMode = false;
  state.restartLivePending = false;
  if (state.sweepAbort) {
    state.sweepAbort.abort();
  }
  updateControlsAvailability();
  if (state.activeSweepPromise) {
    try {
      await state.activeSweepPromise;
    } catch {
      // Handled by caller
    }
  }
  state.abortSweep = false;
  updateControlsAvailability();
}

async function handleStopSweep() {
  hideAlert();
  if (!state.isSweeping && !state.liveMode) return;
  const wasSweeping = state.isSweeping;
  await stopAnySweep();
  if (!wasSweeping && state.points.length > 0) {
    setProgress(
      state.points.length,
      state.points.length,
      'status.stopped',
      'stopped',
      { received: state.points.length, total: state.points.length }
    );
  }
}

async function handleSingleScan() {
  hideAlert();
  if (!isSourceReady() || state.isSweeping || state.liveMode) return;

  const avgTotal = getAvgCount();
  resetAvgRing();

  try {
    for (let pass = 1; pass <= avgTotal; pass++) {
      const res = await executeOneSweep({
        progressive: pass === 1,
        avgPass: pass,
        avgTotal,
        pushToAvgRing: avgTotal > 1,
      });
      if (!res || res.aborted || !isSourceReady()) break;
    }
  } catch (err) {
    if (err?.message) showAlert(err.message);
    else showAlertKey('alert.sweepError');
    setProgress(0, 0, 'status.error');
  }
}

async function toggleLiveSweep() {
  hideAlert();
  if (!isSourceReady()) return;

  if (state.liveMode) {
    const wasSweeping = state.isSweeping;
    await stopAnySweep();
    if (!wasSweeping && state.points.length > 0) {
      setProgress(
        state.points.length,
        state.points.length,
        'status.stopped',
        'stopped',
        { received: state.points.length, total: state.points.length }
      );
    }
    return;
  }

  try {
    readSweepParams();
  } catch (err) {
    showAlert(err.message);
    return;
  }

  if (state.activeSweepPromise) {
    await stopAnySweep();
  }

  resetAvgRing();
  state.liveMode = true;
  updateControlsAvailability();

  let firstPass = state.points.length === 0;

  while (state.liveMode && isSourceReady()) {
    state.restartLivePending = false;
    const avgTotal = getAvgCount();
    const avgPass = Math.min(state.avgRing.length + 1, avgTotal);
    try {
      const res = await executeOneSweep({
        progressive: firstPass,
        avgPass,
        avgTotal,
        pushToAvgRing: avgTotal > 1,
      });
      firstPass = false;

      if (!state.liveMode || !isSourceReady()) break;
      if (res.aborted && !state.restartLivePending) break;

      await new Promise((r) => setTimeout(r, state.demoMode ? 120 : 45));
    } catch (err) {
      state.liveMode = false;
      updateControlsAvailability();
      if (isSourceReady()) {
        if (err?.message) showAlert(err.message);
        else showAlertKey('alert.liveError');
        setProgress(0, 0, 'status.error');
      }
      break;
    }
  }

  state.liveMode = false;
  updateControlsAvailability();
}

async function switchMeasureMode(nextMode) {
  if (nextMode !== 'flash' && nextMode !== 'pc') return;
  if (state.measureMode === nextMode) return;
  hideAlert();

  if (state.isSweeping || state.liveMode) {
    await stopAnySweep();
  }
  if (state.tuneRunning) {
    await stopTuneLoop();
  }
  if (state.filterIsSweeping || state.filterLiveMode) {
    await stopFilterSweep();
  }
  if (state.cableIsSweeping || state.cableLiveMode) {
    await stopCableSweep();
  }
  if (state.chokeIsSweeping || state.chokeLiveMode) {
    await stopChokeSweep();
  }
  if (state.mbScanning) {
    await stopMbScan();
  }

  resetAvgRing();
  state.filterAvgRing = [];
  state.cableAvgRing = [];
  state.chokeAvgRing = [];
  state.measureMode = nextMode;
  updateModeUI();
  updateControlsAvailability();
}

/* ==================== PC Calibration (SOLT) ==================== */

async function captureSoltStandard(stepKey) {
  hideAlert();
  if (!isSourceReady() || state.isSweeping) return;

  if (state.liveMode) {
    await stopAnySweep();
  }

  let params;
  try {
    params = readSweepParams();
  } catch (err) {
    showAlert(err.message);
    return;
  }

  let draftReset = false;
  if (
    state.soltDraftMeta &&
    (state.soltDraftMeta.startHz !== params.startHz ||
      state.soltDraftMeta.stopHz !== params.stopHz ||
      state.soltDraftMeta.points !== params.points)
  ) {
    state.soltDraft = { open: null, short: null, load: null, isoln: null, thru: null };
    draftReset = true;
  }

  const label = SOLT_STEP_LABELS[stepKey] || stepKey;
  const controller = new AbortController();
  state.abortSweep = false;
  state.sweepAbort = controller;
  state.isSweeping = true;
  updateControlsAvailability();

  setProgress(0, params.points, 'status.calProgress', 'sweeping', {
    label,
    received: 0,
    total: params.points,
  });

  const runPromise = (async () => {
    try {
      const result = state.demoMode
        ? simulateSweep(params.startHz, params.stopHz, params.points, state.demoProfile)
        : await state.protocol.sweepRaw(params.startHz, params.stopHz, params.points, {
            signal: controller.signal,
            shouldAbort: () => state.abortSweep,
            onProgress: ({ received, total }) => {
              setProgress(
                received,
                total,
                state.abortSweep ? 'status.calStopping' : 'status.calProgress',
                state.abortSweep ? 'stopped' : 'sweeping',
                { label, received, total }
              );
            },
          });

      if (result.aborted) {
        setProgress(
          result.samples.length,
          params.points,
          'status.stopped',
          'stopped',
          { received: result.samples.length, total: params.points }
        );
        return;
      }

      state.soltDraft[stepKey] = result.samples;
      state.soltDraftMeta = {
        startHz: params.startHz,
        stopHz: params.stopHz,
        points: params.points,
      };

      const check = validateSoltStandard(stepKey, result.samples, state.soltDraft);
      state.soltWarningData = check.ok ? null : check.warnings[0];
      renderSoltWarningUI();

      setProgress(params.points, params.points, 'status.calOk', 'idle', { label });
      showAlertKey(
        'alert.soltCaptured',
        {
          label,
          points: params.points,
          start: (params.startHz / 1e6).toFixed(2),
          stop: (params.stopHz / 1e6).toFixed(2),
          note: draftReset ? t('alert.draftResetNote') : '',
        },
        'info'
      );
    } catch (err) {
      if (err?.message) showAlert(err.message);
      else showAlertKey('alert.soltCaptureError', { label });
      setProgress(0, 0, 'status.error');
    } finally {
      state.isSweeping = false;
      state.abortSweep = false;
      if (state.sweepAbort === controller) {
        state.sweepAbort = null;
      }
      updateControlsAvailability();
    }
  })();

  state.activeSweepPromise = runPromise;
  try {
    await runPromise;
  } finally {
    if (state.activeSweepPromise === runPromise) {
      state.activeSweepPromise = null;
    }
  }
}

function renderSoltWarningUI() {
  const w = state.soltWarningData;
  if (!w) {
    ui.soltWarning.classList.add('hidden');
    ui.soltWarning.textContent = '';
    return;
  }

  let msg = '';
  if (w.code === 'LOAD_HIGH_REFLECTION') {
    msg = t('solt.warnLoadHigh', { mag: w.detail?.loadMag ?? '—' });
  } else if (w.code === 'LOW_REFLECTION_SIGNAL') {
    const lbl = SOLT_STEP_LABELS[w.detail?.step] || w.detail?.step || '';
    msg = t('solt.warnLowSignal', { step: lbl, mag: w.detail?.mag ?? '—' });
  } else if (w.code === 'OPEN_SHORT_PHASE_TOO_CLOSE') {
    msg = t('solt.warnOpenShortPhase', { deg: w.detail?.phaseDeg ?? '0' });
  } else if (w.code === 'THRU_SEVERE_ATTENUATION') {
    msg = t('solt.warnThruAtten', { db: w.detail?.meanDb ?? '-60' });
  } else if (w.code === 'ISOLN_HIGH_LEAKAGE') {
    msg = t('solt.warnIsolnLeak', { db: w.detail?.meanDb ?? '0' });
  }

  ui.soltWarning.textContent = msg;
  ui.soltWarning.classList.toggle('hidden', !msg);
}

function handleApplySolt() {
  hideAlert();
  try {
    const customName = ui.inputCalName.value.trim();
    state.soltCal.computeFromStandards({
      ...state.soltDraft,
      name: customName,
    });
    state.soltWarningData = null;
    renderSoltWarningUI();
    ui.selectCalProfile.value = '';
    reapplySoltToRawSweep();
    showAlertKey('alert.soltApplied', null, 'info');
  } catch (err) {
    if (err?.message) showAlert(err.message);
    else showAlertKey('alert.soltApplyError');
  }
}

function handleResetSolt() {
  hideAlert();
  state.soltDraft = { open: null, short: null, load: null, isoln: null, thru: null };
  state.soltDraftMeta = null;
  state.soltWarningData = null;
  renderSoltWarningUI();
  state.soltCal.reset();
  ui.selectCalProfile.value = '';
  reapplySoltToRawSweep();
  showAlertKey('alert.soltReset', null, 'info');
}

function refreshProfileDropdown(selectedName = '') {
  const profiles = listSoltProfiles();
  ui.selectCalProfile.innerHTML = '';

  const defaultOpt = document.createElement('option');
  defaultOpt.value = '';
  defaultOpt.textContent = t('solt.selectProfile');
  ui.selectCalProfile.appendChild(defaultOpt);

  for (const p of profiles) {
    const opt = document.createElement('option');
    opt.value = p.name;
    const f1 = (p.startHz / 1e6).toFixed(1);
    const f2 = (p.stopHz / 1e6).toFixed(1);
    opt.textContent = `${p.name} (${f1}–${f2} MHz, ${p.points} pts)`;
    ui.selectCalProfile.appendChild(opt);
  }
  if (selectedName) {
    ui.selectCalProfile.value = selectedName;
  }
  ui.btnCalDelete.disabled = !ui.selectCalProfile.value;
}

function handleSaveProfile() {
  hideAlert();
  if (!state.soltCal.isActive) {
    showAlertKey('alert.profileSaveNeedCal');
    return;
  }
  let name = ui.inputCalName.value.trim();
  if (!name) {
    const f1 = Number((state.soltCal.startHz / 1e6).toFixed(1));
    const f2 = Number((state.soltCal.stopHz / 1e6).toFixed(1));
    name = `SOLT ${f1}-${f2}MHz ${state.soltCal.points}pts`;
    ui.inputCalName.value = name;
  }
  try {
    saveSoltProfile(state.soltCal, name);
    refreshProfileDropdown(name);
    updateSoltPanelUI();
    showAlertKey('alert.profileSaved', { name }, 'info');
  } catch (err) {
    if (err?.message) showAlert(err.message);
    else showAlertKey('alert.profileSaveError');
  }
}

function handleSelectProfile() {
  hideAlert();
  const name = ui.selectCalProfile.value;
  ui.btnCalDelete.disabled = !name;
  if (!name) return;

  try {
    state.soltCal = loadSoltProfile(name);
    ui.inputCalName.value = state.soltCal.name;
    reapplySoltToRawSweep();
    showAlertKey('alert.profileLoaded', { name }, 'info');
  } catch (err) {
    if (err?.message) showAlert(err.message);
    else showAlertKey('alert.profileLoadError');
  }
}

function handleDeleteProfile() {
  hideAlert();
  const name = ui.selectCalProfile.value;
  if (!name) return;
  deleteSoltProfile(name);
  refreshProfileDropdown('');
  showAlertKey('alert.profileDeleted', { name }, 'info');
}

function handleExportProfileJson() {
  hideAlert();
  if (!state.soltCal.isActive) return;
  const safeBase = (state.soltCal.name || 'solt_profile')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const filename = `${safeBase || 'solt_profile'}.json`;
  const content = JSON.stringify(state.soltCal.toJSON(), null, 2);
  downloadTextFile(filename, content, 'application/json;charset=utf-8');
}

async function handleImportProfileFile(event) {
  hideAlert();
  const file = event.target.files && event.target.files[0];
  event.target.value = '';
  if (!file) return;

  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const cal = SOLTCalibration.fromJSON(parsed);
    if (!cal.name) {
      cal.name = file.name.replace(/\.json$/i, '');
    }
    state.soltCal = cal;
    ui.inputCalName.value = cal.name;
    saveSoltProfile(cal, cal.name);
    refreshProfileDropdown(cal.name);
    reapplySoltToRawSweep();
    showAlertKey('alert.profileImported', { name: cal.name }, 'info');
  } catch (err) {
    if (err?.message) showAlert(err.message);
    else showAlertKey('alert.profileImportError');
  }
}

/* ==================== Touchstone Export (.s1p / .s2p) ==================== */

function handleExportTouchstone(ext) {
  hideAlert();
  if (state.points.length === 0) {
    showAlertKey('alert.exportNeedSweep');
    return;
  }

  const now = new Date();
  const device = state.protocol.deviceInfo
    ? `${state.protocol.deviceInfo.modelName} ${state.protocol.deviceInfo.fwString}`
    : 'SAA2-DipStick';
  const mode = state.measureMode === 'pc' ? 'PC SOLT (FIFO 0x30)' : 'Flash 0x88';
  const calStatus =
    state.measureMode === 'pc'
      ? `CAL: ${state.pcCalStatus}`
      : state.lastFlashFlags & DIPS_CAL_FLAG.OSL_VALID
      ? 'Flash OSL'
      : 'Flash Raw';

  const meta = { mode, device, calStatus, date: now };
  const content =
    ext === 's2p'
      ? buildTouchstoneS2P(state.points, meta)
      : buildTouchstoneS1P(state.points, meta);
  const filename = buildTouchstoneFilename(state.points, ext, now);
  downloadTextFile(filename, content, 'text/plain;charset=utf-8');
}

function handleExportCsv() {
  hideAlert();
  if (state.points.length === 0) {
    showAlertKey('alert.exportNeedSweep');
    return;
  }

  const lines = ['Frequency_Hz,VSWR,S11_dB,S21_dB,R_ohm,X_ohm,MagZ_ohm,Q'];
  for (const pt of state.points) {
    const extras = impedanceExtras(pt.s11.r, pt.s11.x, pt.freqHz);
    const magZStr = Number.isFinite(extras.magZ) ? extras.magZ.toFixed(3) : '';
    const qStr = !pt.s11.isOpen && Number.isFinite(extras.q) ? extras.q.toFixed(4) : '';
    lines.push(
      [
        Math.round(pt.freqHz),
        pt.s11.vswr.toFixed(4),
        pt.s11.s11Db.toFixed(4),
        pt.s21.db.toFixed(4),
        pt.s11.r.toFixed(3),
        pt.s11.x.toFixed(3),
        magZStr,
        qStr,
      ].join(',')
    );
  }

  const filename = buildTouchstoneFilename(state.points, 'csv', new Date());
  downloadTextFile(filename, `${lines.join('\n')}\n`, 'text/csv;charset=utf-8');
}

function updateBandControlsUI() {
  ui.btnToggleBands.classList.toggle('active', state.showBands);
  ui.btnToggleBands.setAttribute('aria-pressed', String(state.showBands));
  ui.selectItuRegion.value = String(state.ituRegion);
  ui.selectItuRegion.disabled = !state.showBands;
  cartesianChart.setBandOptions({
    showBands: state.showBands,
    ituRegion: state.ituRegion,
  });
}

/* ==================== Sweep Params & Span ==================== */

function syncActivePresetUI() {
  const startMHz = Number.parseFloat(ui.inputStart.value);
  const stopMHz = Number.parseFloat(ui.inputStop.value);

  for (const btn of ui.presetBtns) {
    const pStart = Number.parseFloat(btn.dataset.start);
    const pStop = Number.parseFloat(btn.dataset.stop);
    const isMatch = matchesFreqPreset(startMHz, stopMHz, pStart, pStop);
    btn.classList.toggle('active', isMatch);
    btn.setAttribute('aria-pressed', String(isMatch));
  }
}

function handleSweepParamChange() {
  resetAvgRing();
  cartesianChart.resetZoom();
  syncActivePresetUI();

  try {
    const { startHz, stopHz } = readSweepParams();
    if (state.points.length === 0) {
      cartesianChart.setData([], null, { startHz, stopHz }, { preserveZoom: false });
    }
  } catch {
    // Reported on sweep start
  }

  if (state.liveMode && state.sweepAbort) {
    state.restartLivePending = true;
    state.abortSweep = true;
    state.sweepAbort.abort();
  }
}

/* ==================== Theme (Dark / Daylight) ==================== */

const THEME_STORAGE_KEY = 'saa2_theme';

function loadSavedTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'daylight' || saved === 'dark') return saved;
  } catch {
    // ignore
  }
  return 'dark';
}

function applyTheme(theme) {
  const next = theme === 'daylight' ? 'daylight' : 'dark';
  state.theme = next;
  if (next === 'daylight') {
    document.documentElement.dataset.theme = 'daylight';
  } else {
    delete document.documentElement.dataset.theme;
  }
  try {
    localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // ignore
  }
  updateThemeButtonUI();
  cartesianChart.render();
  smithChart.render();
  tuneHistoryChart.render();
  filterChart.render();
  cableChart.render();
  chokeChart.render();
  multiBandChart.render();
}

function updateThemeButtonUI() {
  const isDaylight = state.theme === 'daylight';
  const label = isDaylight ? t('theme.toDark') : t('theme.toDaylight');
  ui.btnTheme.classList.toggle('active', isDaylight);
  ui.btnTheme.textContent = label;
}

/* ==================== Demo Mode, Operating Tabs & Tune Mode ==================== */

function getDemoProfileLabel(profile) {
  switch (profile) {
    case 'filter':
      return t('demo.profFilter');
    case 'coax':
      return t('demo.profCoax');
    case 'choke':
      return t('demo.profChoke');
    case 'multiband':
      return t('demo.profMultiband');
    case 'antenna':
    default:
      return t('demo.profAntenna');
  }
}

async function setDemoMode(enabled, { silent = false } = {}) {
  const next = Boolean(enabled);
  if (next && state.protocol.connected) return;
  if (state.demoMode === next) return;

  await stopAnySweep();
  await stopTuneLoop();
  await stopFilterSweep();
  await stopCableSweep();
  await stopChokeSweep();
  await stopMbScan();
  resetAvgRing();
  state.filterAvgRing = [];
  state.cableAvgRing = [];
  state.chokeAvgRing = [];
  state.tuneTracker.clearAll();

  state.demoMode = next;
  ui.selectDemoProfile.value = state.demoProfile;
  updateConnectionUI(false, null, !next);
  renderTuneUI();
  updateFilterNoticesUI();
  updateCableNoticesUI();
  updateChokeNoticesUI();
  updateMbNoticesUI();

  if (next) {
    setProgress(0, 0, 'status.ready');
    if (!silent) {
      showAlertKey(
        'demo.enabledAlert',
        { profile: getDemoProfileLabel(state.demoProfile) },
        'info'
      );
    }
    if (state.activeTab === 'vna') {
      handleSingleScan();
    } else if (state.activeTab === 'tune') {
      captureSingleTuneSample();
    } else if (state.activeTab === 'filter') {
      handleFilterSingleScan();
    } else if (state.activeTab === 'cable') {
      handleCableSingleScan();
    } else if (state.activeTab === 'choke') {
      handleChokeSingleScan();
    } else if (state.activeTab === 'multiband') {
      handleMbStartScan();
    }
  } else {
    setProgress(0, 0, 'status.ready');
    if (!silent) {
      showAlertKey('demo.disabledAlert', null, 'info');
    }
  }
}

async function handleDemoProfileChange() {
  state.demoProfile = ui.selectDemoProfile.value || DEFAULT_DEMO_PROFILE;
  resetAvgRing();
  state.filterAvgRing = [];
  state.cableAvgRing = [];
  state.chokeAvgRing = [];
  state.tuneTracker.clearAll();

  const suggested = DEMO_PROFILE_SUGGESTED_RANGE_MHZ[state.demoProfile];
  if (suggested && state.activeTab === 'vna') {
    ui.inputStart.value = String(suggested.startMHz);
    ui.inputStop.value = String(suggested.stopMHz);
    syncActivePresetUI();
  } else if (suggested && state.activeTab === 'filter') {
    ui.filterInputStart.value = String(suggested.startMHz);
    ui.filterInputStop.value = String(suggested.stopMHz);
    syncFilterPresetUI();
  } else if (suggested && state.activeTab === 'cable') {
    ui.cableInputStart.value = String(suggested.startMHz);
    ui.cableInputStop.value = String(suggested.stopMHz);
    syncCablePresetUI();
  } else if (suggested && state.activeTab === 'choke') {
    ui.chokeInputStart.value = String(suggested.startMHz);
    ui.chokeInputStop.value = String(suggested.stopMHz);
    syncChokePresetUI();
  }

  updateFilterNoticesUI();
  updateCableNoticesUI();
  updateChokeNoticesUI();
  updateMbNoticesUI();

  if (state.demoMode) {
    showAlertKey(
      'demo.enabledAlert',
      { profile: getDemoProfileLabel(state.demoProfile) },
      'info'
    );
    if (state.activeTab === 'vna') {
      if (state.liveMode && state.sweepAbort) {
        state.restartLivePending = true;
        state.abortSweep = true;
        state.sweepAbort.abort();
      } else if (!state.isSweeping) {
        await handleSingleScan();
      }
    } else if (state.activeTab === 'tune') {
      renderTuneUI();
      if (!state.tuneRunning) {
        await captureSingleTuneSample();
      }
    } else if (state.activeTab === 'filter') {
      if (state.filterLiveMode && state.filterSweepAbort) {
        state.filterRestartLive = true;
        state.filterAbortSweep = true;
        state.filterSweepAbort.abort();
      } else if (!state.filterIsSweeping) {
        await handleFilterSingleScan();
      }
    } else if (state.activeTab === 'cable') {
      if (state.cableLiveMode && state.cableSweepAbort) {
        state.cableRestartLive = true;
        state.cableAbortSweep = true;
        state.cableSweepAbort.abort();
      } else if (!state.cableIsSweeping) {
        await handleCableSingleScan();
      }
    } else if (state.activeTab === 'choke') {
      if (state.chokeLiveMode && state.chokeSweepAbort) {
        state.chokeRestartLive = true;
        state.chokeAbortSweep = true;
        state.chokeSweepAbort.abort();
      } else if (!state.chokeIsSweeping) {
        await handleChokeSingleScan();
      }
    } else if (state.activeTab === 'multiband') {
      if (!state.mbScanning) {
        await handleMbStartScan();
      }
    }
  }
}

function updateTabsHintUI() {
  if (state.activeTab === 'tune') {
    ui.tabsHint.textContent = t('tabs.tuneHint');
  } else if (state.activeTab === 'filter') {
    ui.tabsHint.textContent = t('tabs.filterHint');
  } else if (state.activeTab === 'cable') {
    ui.tabsHint.textContent = t('tabs.cableHint');
  } else if (state.activeTab === 'choke') {
    ui.tabsHint.textContent = t('tabs.chokeHint');
  } else if (state.activeTab === 'multiband') {
    ui.tabsHint.textContent = t('tabs.multibandHint');
  } else {
    ui.tabsHint.textContent = t('tabs.vnaHint');
  }
}

async function switchTab(nextTab) {
  const validTabs = ['vna', 'tune', 'filter', 'cable', 'choke', 'multiband'];
  if (!validTabs.includes(nextTab)) return;
  if (state.activeTab === nextTab) return;
  hideAlert();

  // Stop active video recording cleanly before switching tabs to prevent mixed frames
  if (clipRecorder.isRecording()) {
    clipRecorder.stop();
  }

  // Cleanly stop active continuous sweeps / scans before switching tabs to prevent serial collisions
  if (state.activeTab === 'vna') {
    await stopAnySweep();
  } else if (state.activeTab === 'tune') {
    await stopTuneLoop();
  } else if (state.activeTab === 'filter') {
    await stopFilterSweep();
  } else if (state.activeTab === 'cable') {
    await stopCableSweep();
  } else if (state.activeTab === 'choke') {
    await stopChokeSweep();
  } else if (state.activeTab === 'multiband') {
    await stopMbScan();
  }

  state.activeTab = nextTab;
  const tabPairs = [
    ['vna', ui.tabVna, ui.viewVna],
    ['tune', ui.tabTune, ui.viewTune],
    ['filter', ui.tabFilter, ui.viewFilter],
    ['cable', ui.tabCable, ui.viewCable],
    ['choke', ui.tabChoke, ui.viewChoke],
    ['multiband', ui.tabMultiband, ui.viewMultiband],
  ];
  for (const [id, tabBtn, viewEl] of tabPairs) {
    const active = id === nextTab;
    tabBtn.classList.toggle('active', active);
    tabBtn.setAttribute('aria-selected', String(active));
    viewEl.classList.toggle('hidden', !active);
  }

  updateTabsHintUI();
  updateControlsAvailability();

  requestAnimationFrame(() => {
    if (nextTab === 'tune') {
      renderTuneUI();
      tuneHistoryChart.resize();
    } else if (nextTab === 'filter') {
      renderFilterMetricsUI();
      updateFilterNoticesUI();
      filterChart.resize();
    } else if (nextTab === 'cable') {
      renderCableMetricsUI();
      updateCableNoticesUI();
      cableChart.resize();
    } else if (nextTab === 'choke') {
      renderChokeMetricsUI();
      updateChokeNoticesUI();
      chokeChart.resize();
    } else if (nextTab === 'multiband') {
      syncMultiBandPresetButtons();
      renderMbTableUI();
      updateMbNoticesUI();
      multiBandChart.resize();
    } else {
      cartesianChart.resize();
      smithChart.resize();
    }
  });
}

function renderTuneUI() {
  const tr = state.tuneTracker;
  const freqMHz = tr.freqHz / 1e6;
  ui.tuneFreqDisplay.textContent = formatFreqMHz(tr.freqHz, 3);

  if (document.activeElement !== ui.tuneInputMHz) {
    ui.tuneInputMHz.value = formatMHzInput(freqMHz);
  }

  const hasBest = Number.isFinite(tr.bestSwr);
  ui.tuneBtnClearHistory.disabled = tr.history.length === 0 && !hasBest;
  ui.tuneBestValue.textContent = hasBest ? formatVswr(tr.bestSwr) : '—';
  if (hasBest) {
    ui.tuneMeterBestMark.style.left = `${swrToMeterPercent(tr.bestSwr).toFixed(2)}%`;
    ui.tuneMeterBestMark.classList.remove('hidden');
  } else {
    ui.tuneMeterBestMark.classList.add('hidden');
  }

  const sample = tr.lastSample;
  if (!sample || !sample.s11) {
    ui.tuneVswrBig.textContent = '—';
    ui.tuneVswrBig.dataset.status = 'idle';
    ui.tuneStatusBadge.textContent = '—';
    ui.tuneStatusBadge.dataset.status = 'idle';
    ui.tuneMeterFill.style.width = '0%';
    ui.tuneMeterFill.dataset.status = 'idle';
    ui.tuneMeterNeedle.classList.add('hidden');
    ui.tuneValZ.textContent = '—';
    ui.tuneValMagZ.textContent = '—';
    ui.tuneValRl.textContent = '—';
    ui.tuneValLc.textContent = '—';
    ui.tuneValQ.textContent = '—';
  } else {
    const vswr = sample.s11.vswr;
    const status = classifySwr(vswr);
    const pct = swrToMeterPercent(vswr);
    const extras = impedanceExtras(sample.s11.r, sample.s11.x, sample.freqHz);

    ui.tuneVswrBig.textContent = formatVswr(vswr);
    ui.tuneVswrBig.dataset.status = status;

    const statusKey =
      status === 'good'
        ? 'tune.statusGood'
        : status === 'ok'
        ? 'tune.statusOk'
        : 'tune.statusHigh';
    ui.tuneStatusBadge.textContent = t(statusKey);
    ui.tuneStatusBadge.dataset.status = status;

    ui.tuneMeterFill.style.width = `${pct.toFixed(2)}%`;
    ui.tuneMeterFill.dataset.status = status;
    ui.tuneMeterNeedle.style.left = `${pct.toFixed(2)}%`;
    ui.tuneMeterNeedle.dataset.status = status;
    ui.tuneMeterNeedle.classList.remove('hidden');

    ui.tuneValZ.textContent = formatImpedanceLocalized(sample.s11);
    ui.tuneValMagZ.textContent = formatMagZ(extras.magZ, sample.s11.isOpen);
    ui.tuneValRl.textContent = formatDb(sample.s11.returnLossDb, 2);
    ui.tuneValLc.textContent = formatSeriesLcLocalized(extras, sample.s11.isOpen);
    ui.tuneValQ.textContent = sample.s11.isOpen ? '—' : formatQ(extras.q);
  }

  tuneHistoryChart.setData({
    history: tr.history,
    bestSwr: tr.bestSwr,
    freqHz: tr.freqHz,
  });
}

async function acquireOneTuneSample(freqHz, signal = null) {
  if (state.demoMode) {
    const raw = simulateSample(freqHz, state.demoProfile);
    if (state.measureMode === 'pc') {
      const calRes = state.soltCal.applySample(raw);
      return enrichSample(calRes.sample);
    }
    setCalBadges(raw.flags);
    return enrichSample(raw);
  }

  // Physical SAA-2: minimal 3-point sweep centered on target frequency without altering protocol_v2.js
  const halfSpan = 500;
  const fStart = Math.max(FREQ_MIN_HZ, Math.round(freqHz - halfSpan));
  const fStop = Math.min(FREQ_MAX_HZ, Math.max(fStart + 2, Math.round(freqHz + halfSpan)));
  const abortCtrl = { signal, shouldAbort: () => Boolean(signal && signal.aborted) };

  if (state.measureMode === 'pc') {
    const res = await state.protocol.sweepRaw(fStart, fStop, 3, abortCtrl);
    if (res.aborted || !res.samples || res.samples.length === 0) return null;
    const mid = res.samples[Math.floor(res.samples.length / 2)];
    const calRes = state.soltCal.applySample(mid);
    return enrichSample({ ...calRes.sample, freqHz });
  }

  const res = await state.protocol.sweepCalibrated(fStart, fStop, 3, null, abortCtrl);
  if (res.aborted || !res.samples || res.samples.length === 0) return null;
  const mid = res.samples[Math.floor(res.samples.length / 2)];
  setCalBadges(mid.flags);
  return enrichSample({ ...mid, freqHz });
}

async function captureSingleTuneSample() {
  if (!isSourceReady() || state.isSweeping) return;
  try {
    const sample = await acquireOneTuneSample(state.tuneTracker.freqHz);
    if (sample) {
      state.tuneTracker.recordSample(sample);
      renderTuneUI();
    }
  } catch (err) {
    if (err?.message) showAlert(err.message);
  }
}

async function stopTuneLoop() {
  state.tuneRunning = false;
  if (state.tuneAbort) {
    state.tuneAbort.abort();
  }
  updateControlsAvailability();
  if (state.tuneLoopPromise) {
    try {
      await state.tuneLoopPromise;
    } catch {
      // ignore
    }
  }
  state.tuneAbort = null;
  updateControlsAvailability();
}

async function toggleTuneRunning() {
  hideAlert();
  if (!isSourceReady()) return;

  if (state.tuneRunning) {
    await stopTuneLoop();
    setProgress(0, 0, 'tune.pausedStatus');
    return;
  }

  if (state.isSweeping || state.liveMode) {
    await stopAnySweep();
  }

  const controller = new AbortController();
  state.tuneAbort = controller;
  state.tuneRunning = true;
  updateControlsAvailability();

  const loop = (async () => {
    try {
      while (state.tuneRunning && isSourceReady() && !controller.signal.aborted) {
        const targetHz = state.tuneTracker.freqHz;
        setProgress(100, 100, 'tune.runningStatus', 'sweeping', {
          mhz: (targetHz / 1e6).toFixed(3),
        });

        const sample = await acquireOneTuneSample(targetHz, controller.signal);
        if (!state.tuneRunning || controller.signal.aborted) break;

        // Ignore stale sample if frequency changed mid-acquisition
        if (sample && state.tuneTracker.freqHz === targetHz) {
          state.tuneTracker.recordSample(sample);
          renderTuneUI();
        }

        await new Promise((r) => setTimeout(r, state.demoMode ? 190 : 45));
      }
    } catch (err) {
      if (state.tuneRunning && isSourceReady()) {
        showAlert(err?.message || t('alert.liveError'));
        setProgress(0, 0, 'status.error');
      }
    } finally {
      state.tuneRunning = false;
      if (state.tuneAbort === controller) {
        state.tuneAbort = null;
      }
      updateControlsAvailability();
    }
  })();

  state.tuneLoopPromise = loop;
  try {
    await loop;
  } finally {
    if (state.tuneLoopPromise === loop) {
      state.tuneLoopPromise = null;
    }
  }
}

function setTuneFrequencyMHz(mhz) {
  if (!Number.isFinite(mhz) || mhz <= 0) return;
  const hz = Math.round(mhz * 1e6);
  state.tuneTracker.setFrequency(hz);
  ui.tuneInputMHz.value = formatMHzInput(state.tuneTracker.freqHz / 1e6);
  renderTuneUI();
  if (!state.tuneRunning && isSourceReady()) {
    captureSingleTuneSample();
  }
}

function handleTuneStep(direction) {
  state.tuneTracker.step(direction);
  ui.tuneInputMHz.value = formatMHzInput(state.tuneTracker.freqHz / 1e6);
  renderTuneUI();
  if (!state.tuneRunning && isSourceReady()) {
    captureSingleTuneSample();
  }
}

function handleTuneUseDip() {
  hideAlert();
  if (state.analysis && state.analysis.minPoint) {
    const refined = refineDipFrequency(state.points, state.analysis.minIndex);
    const dipHz = Number.isFinite(refined) ? refined : state.analysis.minPoint.freqHz;
    setTuneFrequencyMHz(dipHz / 1e6);
    return;
  }

  const targetMHz = Number.parseFloat(ui.inputTargetMHz.value);
  if (Number.isFinite(targetMHz) && targetMHz > 0) {
    setTuneFrequencyMHz(targetMHz);
    return;
  }

  showAlertKey('tune.noDipAlert', null, 'info');
}

function handleTuneResetBest() {
  state.tuneTracker.resetBest();
  renderTuneUI();
  updateControlsAvailability();
}

function handleTuneClearHistory() {
  state.tuneTracker.clearAll();
  renderTuneUI();
  updateControlsAvailability();
}

/* ==================== Filter / S21 Dedicated Mode ==================== */

function readFilterSweepParams() {
  const startMHz = Number.parseFloat(ui.filterInputStart.value);
  const stopMHz = Number.parseFloat(ui.filterInputStop.value);
  const points = Number.parseInt(ui.filterSelectPoints.value, 10);

  if (!Number.isFinite(startMHz) || !Number.isFinite(stopMHz)) {
    throw new Error(t('alert.invalidFreq'));
  }

  const startHz = Math.round(startMHz * 1e6);
  const stopHz = Math.round(stopMHz * 1e6);

  if (startHz < FREQ_MIN_HZ || stopHz > FREQ_MAX_HZ) {
    throw new Error(
      t('alert.freqOutOfRange', {
        min: (FREQ_MIN_HZ / 1e6).toFixed(2),
        max: (FREQ_MAX_HZ / 1e6).toFixed(0),
      })
    );
  }
  if (stopHz <= startHz) {
    throw new Error(t('alert.stopGtStart'));
  }
  if (!Number.isFinite(points) || points < 3 || points > SWEEP_POINTS_MAX) {
    throw new Error(t('alert.invalidPoints', { max: SWEEP_POINTS_MAX }));
  }

  return { startHz, stopHz, points };
}

function getFilterAvgCount() {
  const n = Number.parseInt(ui.filterSelectAvg.value, 10);
  return [1, 2, 4, 8].includes(n) ? n : 1;
}

function syncFilterPresetUI() {
  const startMHz = Number.parseFloat(ui.filterInputStart.value);
  const stopMHz = Number.parseFloat(ui.filterInputStop.value);

  for (const btn of ui.filterPresetBtns) {
    const pStart = Number.parseFloat(btn.dataset.start);
    const pStop = Number.parseFloat(btn.dataset.stop);
    const isMatch = matchesFreqPreset(startMHz, stopMHz, pStart, pStop);
    btn.classList.toggle('active', isMatch);
    btn.setAttribute('aria-pressed', String(isMatch));
  }
}

function updateFilterNoticesUI() {
  // 1) Discrete Demo profile helper (when Demo is active but using another profile)
  const showDemoHint = state.demoMode && state.demoProfile !== 'filter';
  ui.filterDemoHint.classList.toggle('hidden', !showDemoHint);

  // 2) Discrete non-blocking S21 THRU calibration reminder
  let s21CalActive = false;
  if (state.measureMode === 'pc') {
    s21CalActive = Boolean(state.soltCal.isActive && state.soltCal.hasS21);
  } else if (state.demoMode) {
    s21CalActive = true;
  } else {
    const combinedFlags = state.filterLastFlags || state.lastFlashFlags;
    s21CalActive = (combinedFlags & DIPS_CAL_FLAG.S21_VALID) !== 0;
  }
  ui.filterCalNotice.classList.toggle('hidden', s21CalActive);
}

function getFilterTypeLabel(type) {
  switch (type) {
    case 'band-pass':
      return t('filter.typeBandPass');
    case 'low-pass':
      return t('filter.typeLowPass');
    case 'high-pass':
      return t('filter.typeHighPass');
    case 'band-stop':
      return t('filter.typeBandStop');
    case 'flat':
      return t('filter.typeFlat');
    default:
      return '—';
  }
}

function renderFilterMetricsUI() {
  const a = state.filterAnalysis;
  if (!a) {
    ui.filterValType.textContent = '—';
    ui.filterValType.dataset.type = 'idle';
    ui.filterValPeak.textContent = '—';
    ui.filterValIl.textContent = '—';
    ui.filterValRipple.textContent = '—';
    ui.filterValBw.textContent = '—';
    ui.filterValCutoffs.textContent = '—';
    ui.filterValCenter.textContent = '—';
    ui.filterValQ.textContent = '—';
    ui.filterValStopband.textContent = '—';
    ui.filterValS11.textContent = '—';
    return;
  }

  ui.filterValType.textContent = getFilterTypeLabel(a.type);
  ui.filterValType.dataset.type = a.type;
  ui.filterValPeak.textContent =
    a.type === 'flat'
      ? t('filter.meanSub', { db: formatDb(a.meanDb, 2) })
      : t('filter.peakSub', { db: formatDb(a.peakDb, 2), mhz: (a.peakFreqHz / 1e6).toFixed(3) });

  ui.filterValIl.textContent = `${a.insertionLossDb.toFixed(2)} dB`;
  ui.filterValRipple.textContent = t('filter.rippleSub', { db: a.passbandRippleDb.toFixed(2) });

  if (a.type === 'band-pass' || a.type === 'band-stop') {
    ui.filterValBw.textContent = a.bwHz !== null ? formatSpanHz(a.bwHz) : '—';
    ui.filterValCutoffs.textContent = t('filter.cutoffDual', {
      fL: (a.fLowHz / 1e6).toFixed(3),
      fH: (a.fHighHz / 1e6).toFixed(3),
    });
    ui.filterValCenter.textContent =
      a.centerFreqHz !== null ? formatFreqMHz(a.centerFreqHz, 3) : '—';
    if (a.type === 'band-stop' && a.notchFreqHz !== null) {
      const qTxt = a.qFactor !== null ? `Q = ${formatQ(a.qFactor)}` : 'Q —';
      ui.filterValQ.textContent = `${qTxt} · fN ${(a.notchFreqHz / 1e6).toFixed(2)} MHz`;
    } else {
      ui.filterValQ.textContent =
        a.qFactor !== null ? `Q = ${formatQ(a.qFactor)}` : '—';
    }
  } else if (a.type === 'low-pass') {
    ui.filterValBw.textContent = formatFreqMHz(a.fHighHz, 3);
    ui.filterValCutoffs.textContent = t('filter.cutoffLp', { fH: (a.fHighHz / 1e6).toFixed(3) });
    ui.filterValCenter.textContent = '—';
    ui.filterValQ.textContent = '—';
  } else if (a.type === 'high-pass') {
    ui.filterValBw.textContent = formatFreqMHz(a.fLowHz, 3);
    ui.filterValCutoffs.textContent = t('filter.cutoffHp', { fL: (a.fLowHz / 1e6).toFixed(3) });
    ui.filterValCenter.textContent = '—';
    ui.filterValQ.textContent = '—';
  } else {
    ui.filterValBw.textContent = '—';
    ui.filterValCutoffs.textContent = '—';
    ui.filterValCenter.textContent = '—';
    ui.filterValQ.textContent = '—';
  }

  if (a.type === 'band-stop' && a.notchDepthDb !== null) {
    ui.filterValStopband.textContent = t('filter.notchDepthVal', { db: a.notchDepthDb.toFixed(1) });
  } else if (a.stopbandDb !== null) {
    ui.filterValStopband.textContent = t('filter.stopRejVal', { db: a.stopbandDb.toFixed(1) });
  } else {
    ui.filterValStopband.textContent = '—';
  }

  ui.filterValS11.textContent =
    a.passbandS11Db !== null
      ? t('filter.passbandS11Sub', { db: formatDb(a.passbandS11Db, 1) })
      : t('filter.passbandS11None');
}

function commitFilterSweep(enrichedPoints, freqRange, calFlags = 0) {
  state.filterPoints = enrichedPoints;
  state.filterLastRange = freqRange;
  state.filterLastFlags = calFlags;
  state.filterAnalysis = analyzeFilterS21(enrichedPoints);

  if (state.measureMode === 'flash') {
    setCalBadges(calFlags);
  }

  renderFilterMetricsUI();
  filterChart.setData(state.filterPoints, state.filterAnalysis, freqRange);
  updateControlsAvailability();
}

async function executeOneFilterSweep({
  progressive = true,
  avgPass = null,
  avgTotal = 1,
  pushToAvgRing = false,
} = {}) {
  const { startHz, stopHz, points } = readFilterSweepParams();
  const modeAtStart = state.measureMode;
  const controller = new AbortController();
  state.filterAbortSweep = false;
  state.filterSweepAbort = controller;
  state.filterIsSweeping = true;
  updateControlsAvailability();

  const tempPoints = [];
  const tempRaw = [];
  let lastDrawTs = 0;

  const progressKey = avgTotal > 1 ? 'status.avgProgress' : 'status.ptsProgress';
  setProgress(0, points, progressKey, 'sweeping', {
    pass: avgPass || 1,
    avg: avgTotal,
    received: 0,
    total: points,
  });

  const runPromise = (async () => {
    try {
      let result;

      if (state.demoMode) {
        await new Promise((r) => setTimeout(r, 40));
        if (state.filterAbortSweep) {
          result = { samples: [], flagsUnion: 0x03, aborted: true };
        } else {
          result = simulateSweep(startHz, stopHz, points, state.demoProfile, {
            onProgress: ({ received, total, sample }) => {
              if (modeAtStart === 'pc') {
                tempRaw.push(sample);
                const calRes = state.soltCal.applySample(sample);
                tempPoints.push(enrichSample(calRes.sample));
              } else {
                tempPoints.push(enrichSample(sample));
              }
              if (received === total) {
                setProgress(received, total, progressKey, 'sweeping', {
                  pass: avgPass || 1,
                  avg: avgTotal,
                  received,
                  total,
                });
              }
            },
          });
        }
      } else if (modeAtStart === 'pc') {
        result = await state.protocol.sweepRaw(startHz, stopHz, points, {
          signal: controller.signal,
          shouldAbort: () => state.filterAbortSweep,
          onProgress: ({ received, total, sample, blockDone }) => {
            tempRaw.push(sample);
            const calRes = state.soltCal.applySample(sample);
            tempPoints.push(enrichSample(calRes.sample));
            setProgress(
              received,
              total,
              state.filterAbortSweep ? 'status.stopping' : progressKey,
              state.filterAbortSweep ? 'stopped' : 'sweeping',
              { pass: avgPass || 1, avg: avgTotal, received, total }
            );
            if (progressive) {
              const now = performance.now();
              if (blockDone || now - lastDrawTs > 90 || received === total) {
                lastDrawTs = now;
                filterChart.setData(tempPoints, analyzeFilterS21(tempPoints), { startHz, stopHz });
              }
            }
          },
        });
      } else {
        result = await state.protocol.sweepCalibrated(
          startHz,
          stopHz,
          points,
          ({ received, total, sample, blockDone }) => {
            tempPoints.push(enrichSample(sample));
            setProgress(
              received,
              total,
              state.filterAbortSweep ? 'status.stopping' : progressKey,
              state.filterAbortSweep ? 'stopped' : 'sweeping',
              { pass: avgPass || 1, avg: avgTotal, received, total }
            );
            setCalBadges(sample.flags);
            if (progressive) {
              const now = performance.now();
              if (blockDone || now - lastDrawTs > 90 || received === total) {
                lastDrawTs = now;
                filterChart.setData(tempPoints, analyzeFilterS21(tempPoints), { startHz, stopHz });
              }
            }
          },
          {
            signal: controller.signal,
            shouldAbort: () => state.filterAbortSweep,
          }
        );
      }

      const commitCurrent = (useAveraging) => {
        if (tempPoints.length === 0) return;
        if (modeAtStart === 'pc') {
          let rawToApply = tempRaw;
          if (useAveraging && avgTotal > 1) {
            state.filterAvgRing.push(tempRaw);
            while (state.filterAvgRing.length > avgTotal) state.filterAvgRing.shift();
            rawToApply = averageSweeps(state.filterAvgRing);
          }
          state.filterRawPoints = rawToApply;
          const applied = state.soltCal.applySweep(rawToApply);
          const enriched = applied.samples.map((s) => enrichSample(s));
          updatePcStatusBadge(applied.status);
          commitFilterSweep(enriched, { startHz, stopHz }, applied.flagsUnion);
        } else {
          let ptsToCommit = tempPoints;
          if (useAveraging && avgTotal > 1) {
            state.filterAvgRing.push(tempPoints);
            while (state.filterAvgRing.length > avgTotal) state.filterAvgRing.shift();
            ptsToCommit = averageSweeps(state.filterAvgRing);
          }
          commitFilterSweep(ptsToCommit, { startHz, stopHz }, result.flagsUnion);
        }
      };

      if (!result.aborted && tempPoints.length > 0) {
        commitCurrent(pushToAvgRing);
        if (pushToAvgRing && avgTotal > 1) {
          setProgress(points, points, 'status.avgOk', 'idle', {
            points,
            avg: state.filterAvgRing.length,
          });
        } else {
          setProgress(points, points, 'status.ptsOk', 'idle', { points });
        }
      } else if (result.aborted && !state.filterRestartLive) {
        commitCurrent(false);
        setProgress(
          tempPoints.length,
          points,
          'status.stopped',
          'stopped',
          { received: tempPoints.length, total: points }
        );
      }

      return result;
    } finally {
      state.filterIsSweeping = false;
      state.filterAbortSweep = false;
      if (state.filterSweepAbort === controller) {
        state.filterSweepAbort = null;
      }
      updateControlsAvailability();
    }
  })();

  state.filterActivePromise = runPromise;
  try {
    return await runPromise;
  } finally {
    if (state.filterActivePromise === runPromise) {
      state.filterActivePromise = null;
    }
  }
}

async function stopFilterSweep() {
  state.filterAbortSweep = true;
  state.filterLiveMode = false;
  state.filterRestartLive = false;
  if (state.filterSweepAbort) {
    state.filterSweepAbort.abort();
  }
  updateControlsAvailability();
  if (state.filterActivePromise) {
    try {
      await state.filterActivePromise;
    } catch {
      // Handled by caller
    }
  }
  state.filterAbortSweep = false;
  updateControlsAvailability();
}

async function handleFilterSingleScan() {
  hideAlert();
  if (!isSourceReady() || state.filterIsSweeping || state.filterLiveMode) return;

  const avgTotal = getFilterAvgCount();
  state.filterAvgRing = [];

  try {
    for (let pass = 1; pass <= avgTotal; pass++) {
      const res = await executeOneFilterSweep({
        progressive: pass === 1,
        avgPass: pass,
        avgTotal,
        pushToAvgRing: avgTotal > 1,
      });
      if (!res || res.aborted || !isSourceReady()) break;
    }
  } catch (err) {
    showAlert(err?.message || t('alert.sweepError'));
    setProgress(0, 0, 'status.error');
  }
}

async function toggleFilterLiveSweep() {
  hideAlert();
  if (!isSourceReady()) return;

  if (state.filterLiveMode) {
    const wasSweeping = state.filterIsSweeping;
    await stopFilterSweep();
    if (!wasSweeping && state.filterPoints.length > 0) {
      setProgress(
        state.filterPoints.length,
        state.filterPoints.length,
        'status.stopped',
        'stopped',
        { received: state.filterPoints.length, total: state.filterPoints.length }
      );
    }
    return;
  }

  try {
    readFilterSweepParams();
  } catch (err) {
    showAlert(err.message);
    return;
  }

  if (state.filterActivePromise) {
    await stopFilterSweep();
  }

  state.filterAvgRing = [];
  state.filterLiveMode = true;
  updateControlsAvailability();

  let firstPass = state.filterPoints.length === 0;
  while (state.filterLiveMode && isSourceReady()) {
    state.filterRestartLive = false;
    const avgTotal = getFilterAvgCount();
    const avgPass = Math.min(state.filterAvgRing.length + 1, avgTotal);
    try {
      const res = await executeOneFilterSweep({
        progressive: firstPass,
        avgPass,
        avgTotal,
        pushToAvgRing: avgTotal > 1,
      });
      firstPass = false;

      if (!state.filterLiveMode || !isSourceReady()) break;
      if (res.aborted && !state.filterRestartLive) break;

      await new Promise((r) => setTimeout(r, state.demoMode ? 120 : 45));
    } catch (err) {
      state.filterLiveMode = false;
      updateControlsAvailability();
      if (isSourceReady()) {
        showAlert(err?.message || t('alert.liveError'));
        setProgress(0, 0, 'status.error');
      }
      break;
    }
  }

  state.filterLiveMode = false;
  updateControlsAvailability();
}

async function handleFilterStopSweep() {
  hideAlert();
  if (!state.filterIsSweeping && !state.filterLiveMode) return;
  const wasSweeping = state.filterIsSweeping;
  await stopFilterSweep();
  if (!wasSweeping && state.filterPoints.length > 0) {
    setProgress(
      state.filterPoints.length,
      state.filterPoints.length,
      'status.stopped',
      'stopped',
      { received: state.filterPoints.length, total: state.filterPoints.length }
    );
  }
}

function handleFilterParamChange() {
  state.filterAvgRing = [];
  filterChart.clearPin();
  filterChart.resetZoom();
  syncFilterPresetUI();

  try {
    const { startHz, stopHz } = readFilterSweepParams();
    if (state.filterPoints.length === 0) {
      filterChart.setData([], null, { startHz, stopHz }, { preserveZoom: false });
    }
  } catch {
    // Reported on scan start
  }

  if (state.filterLiveMode && state.filterSweepAbort) {
    state.filterRestartLive = true;
    state.filterAbortSweep = true;
    state.filterSweepAbort.abort();
  }
}

function handleFilterExportS2P() {
  hideAlert();
  if (state.filterPoints.length === 0) {
    showAlertKey('alert.exportNeedSweep');
    return;
  }
  const now = new Date();
  const device = state.protocol.deviceInfo
    ? `${state.protocol.deviceInfo.modelName} ${state.protocol.deviceInfo.fwString}`
    : state.demoMode
    ? `DEMO (${state.demoProfile})`
    : 'SAA2-DipStick';
  const mode = state.measureMode === 'pc' ? 'PC SOLT (FIFO 0x30)' : 'Flash 0x88';
  const calStatus = state.measureMode === 'pc' ? `CAL: ${state.pcCalStatus}` : 'Filter S21';
  const content = buildTouchstoneS2P(state.filterPoints, { mode, device, calStatus, date: now });
  const filename = buildTouchstoneFilename(state.filterPoints, 's2p', now);
  downloadTextFile(filename, content, 'text/plain;charset=utf-8');
}

function handleFilterExportCsv() {
  hideAlert();
  if (state.filterPoints.length === 0) {
    showAlertKey('alert.exportNeedSweep');
    return;
  }
  const lines = ['Frequency_Hz,S21_dB,S11_dB,VSWR,R_ohm,X_ohm'];
  for (const pt of state.filterPoints) {
    lines.push(
      [
        Math.round(pt.freqHz),
        pt.s21.db.toFixed(4),
        pt.s11.s11Db.toFixed(4),
        pt.s11.vswr.toFixed(4),
        pt.s11.r.toFixed(3),
        pt.s11.x.toFixed(3),
      ].join(',')
    );
  }
  const filename = buildTouchstoneFilename(state.filterPoints, 'csv', new Date());
  downloadTextFile(filename, `${lines.join('\n')}\n`, 'text/csv;charset=utf-8');
}

/* ==================== Cable / Coax Dedicated Mode ==================== */

function getActiveCableVf() {
  if (state.cableVfPresetId === 'custom') {
    return clampVf(state.cableCustomVf);
  }
  const found = VF_PRESETS.find((p) => p.id === state.cableVfPresetId);
  return found ? found.vf : 0.66;
}

function formatVfLabel(vf) {
  const rounded3 = Number(vf.toFixed(3));
  const rounded2 = Number(vf.toFixed(2));
  return Math.abs(rounded3 - rounded2) > 1e-6 ? vf.toFixed(3) : vf.toFixed(2);
}

function syncCableVfUI() {
  ui.cableSelectVf.value = state.cableVfPresetId;
  const isCustom = state.cableVfPresetId === 'custom';
  ui.cableCustomVfRow.classList.toggle('hidden', !isCustom);
  ui.cableInputCustomVf.value = state.cableCustomVf.toFixed(3);
}

function handleCableCalcVf() {
  hideAlert();
  const a = state.cableAnalysis;
  if (!a || a.termination === 'LOADED' || !Number.isFinite(a.electricalLengthMeters) || a.electricalLengthMeters <= 0.01) {
    showAlertKey('cable.vfNeedSweep');
    return;
  }

  const rawLen = Number.parseFloat(ui.cableInputKnownLen.value);
  if (!Number.isFinite(rawLen) || rawLen <= 0) {
    showAlertKey('cable.vfInvalidLength');
    return;
  }

  const unit = ui.cableSelectKnownUnit.value === 'ft' ? 'ft' : 'm';
  const knownMeters = unit === 'ft' ? rawLen / METERS_TO_FEET : rawLen;
  const res = calibrateVelocityFactor(knownMeters, a.electricalLengthMeters);

  if (!res.ok) {
    if (res.reason === 'VF_OUT_OF_RANGE') {
      showAlertKey('cable.vfOutOfRange', {
        vf: Number.isFinite(res.vf) ? res.vf.toFixed(3) : '—',
      });
    } else if (res.reason === 'INVALID_KNOWN_LENGTH') {
      showAlertKey('cable.vfInvalidLength');
    } else {
      showAlertKey('cable.vfNeedSweep');
    }
    return;
  }

  const vf3 = Number(res.vf.toFixed(3));
  state.cableVfPresetId = 'custom';
  state.cableCustomVf = vf3;
  saveCableVf('custom', vf3);
  syncCableVfUI();

  if (state.cablePoints.length >= 3) {
    state.cableAnalysis = analyzeCableS11(state.cablePoints, vf3);
    renderCableMetricsUI();
    cableChart.setData(state.cablePoints, state.cableAnalysis, state.cableLastRange);
  }

  showAlertKey('cable.vfCalibrated', { vf: vf3.toFixed(3) }, 'info');
}

function handleCableVfChange() {
  state.cableVfPresetId = ui.cableSelectVf.value || 'rg58';
  if (state.cableVfPresetId === 'custom') {
    const parsed = Number.parseFloat(ui.cableInputCustomVf.value);
    state.cableCustomVf = clampVf(Number.isFinite(parsed) ? parsed : state.cableCustomVf);
  }
  const saved = saveCableVf(state.cableVfPresetId, state.cableCustomVf);
  state.cableVfPresetId = saved.presetId;
  state.cableCustomVf = saved.customVf;
  syncCableVfUI();

  // Re-analyze existing sweep immediately with the new VF
  if (state.cablePoints.length >= 3) {
    state.cableAnalysis = analyzeCableS11(state.cablePoints, getActiveCableVf());
    renderCableMetricsUI();
    cableChart.setData(state.cablePoints, state.cableAnalysis, state.cableLastRange);
  }
}

function readCableSweepParams() {
  const startMHz = Number.parseFloat(ui.cableInputStart.value);
  const stopMHz = Number.parseFloat(ui.cableInputStop.value);
  const points = Number.parseInt(ui.cableSelectPoints.value, 10);

  if (!Number.isFinite(startMHz) || !Number.isFinite(stopMHz)) {
    throw new Error(t('alert.invalidFreq'));
  }

  const startHz = Math.round(startMHz * 1e6);
  const stopHz = Math.round(stopMHz * 1e6);

  if (startHz < FREQ_MIN_HZ || stopHz > FREQ_MAX_HZ) {
    throw new Error(
      t('alert.freqOutOfRange', {
        min: (FREQ_MIN_HZ / 1e6).toFixed(2),
        max: (FREQ_MAX_HZ / 1e6).toFixed(0),
      })
    );
  }
  if (stopHz <= startHz) {
    throw new Error(t('alert.stopGtStart'));
  }
  if (!Number.isFinite(points) || points < 3 || points > SWEEP_POINTS_MAX) {
    throw new Error(t('alert.invalidPoints', { max: SWEEP_POINTS_MAX }));
  }

  return { startHz, stopHz, points };
}

function getCableAvgCount() {
  const n = Number.parseInt(ui.cableSelectAvg.value, 10);
  return [1, 2, 4, 8].includes(n) ? n : 1;
}

function syncCablePresetUI() {
  const startMHz = Number.parseFloat(ui.cableInputStart.value);
  const stopMHz = Number.parseFloat(ui.cableInputStop.value);

  for (const btn of ui.cablePresetBtns) {
    const pStart = Number.parseFloat(btn.dataset.start);
    const pStop = Number.parseFloat(btn.dataset.stop);
    const isMatch = matchesFreqPreset(startMHz, stopMHz, pStart, pStop);
    btn.classList.toggle('active', isMatch);
    btn.setAttribute('aria-pressed', String(isMatch));
  }
}

function updateCableNoticesUI() {
  const showDemoHint = state.demoMode && state.demoProfile !== 'coax';
  ui.cableDemoHint.classList.toggle('hidden', !showDemoHint);
}

function setCableViewMode(mode) {
  state.cableViewMode = mode === 'phase' ? 'phase' : 'loss';
  ui.cableViewLoss.classList.toggle('active', state.cableViewMode === 'loss');
  ui.cableViewLoss.setAttribute('aria-pressed', String(state.cableViewMode === 'loss'));
  ui.cableViewPhase.classList.toggle('active', state.cableViewMode === 'phase');
  ui.cableViewPhase.setAttribute('aria-pressed', String(state.cableViewMode === 'phase'));
  cableChart.setViewMode(state.cableViewMode);
}

function renderCableZ0UI() {
  const hasOpen = Boolean(state.cableZ0Open && state.cableZ0Open.length >= 3);
  const hasShort = Boolean(state.cableZ0Short && state.cableZ0Short.length >= 3);

  ui.cableBtnZ0Open.dataset.done = String(hasOpen);
  const openMark = ui.cableBtnZ0Open.querySelector('.step-mark');
  if (openMark) openMark.textContent = hasOpen ? '✓' : '○';

  ui.cableBtnZ0Short.dataset.done = String(hasShort);
  const shortMark = ui.cableBtnZ0Short.querySelector('.step-mark');
  if (shortMark) shortMark.textContent = hasShort ? '✓' : '○';

  const res = state.cableZ0Result;
  if (res && res.valid) {
    ui.cableValZ0.textContent = `${res.z0Ohm.toFixed(1)} Ω (${res.label})`;
    ui.cableValZ0Sub.textContent = t('cable.z0ValidSub', {
      valid: res.validPoints,
      total: res.totalPoints,
    });
    ui.cableZ0Status.textContent = `${res.z0Ohm.toFixed(1)} Ω · ${res.label} (${res.validPoints}/${res.totalPoints} pts)`;
  } else if (hasOpen && hasShort) {
    ui.cableValZ0.textContent = '—';
    ui.cableValZ0Sub.textContent = t('cable.z0Invalid');
    ui.cableZ0Status.textContent = t('cable.z0Invalid');
  } else if (hasOpen || hasShort) {
    const nextStep = hasOpen ? 'Short' : 'Open';
    ui.cableValZ0.textContent = '—';
    ui.cableValZ0Sub.textContent = t('cable.z0OneStep', { next: nextStep });
    ui.cableZ0Status.textContent = t('cable.z0OneStep', { next: nextStep });
  } else {
    ui.cableValZ0.textContent = '—';
    ui.cableValZ0Sub.textContent = t('cable.z0StepsSub');
    ui.cableZ0Status.textContent = t('cable.z0Hint');
  }
}

function getCableTermLabel(term) {
  if (term === 'OPEN') return t('cable.termOpen');
  if (term === 'SHORT') return t('cable.termShort');
  if (term === 'LOADED') return t('cable.termLoaded');
  return '—';
}

function renderCableMetricsUI() {
  renderCableZ0UI();

  const a = state.cableAnalysis;
  if (!a) {
    ui.cableValLength.textContent = '—';
    ui.cableValElec.textContent = '—';
    ui.cableValTerm.textContent = '—';
    ui.cableValTerm.dataset.term = 'idle';
    ui.cableValR2.textContent = '—';
    ui.cableValLoss.textContent = '—';
    ui.cableValLoss100.textContent = '—';
    ui.cableRefStrip.replaceChildren();
    return;
  }

  ui.cableValTerm.textContent = getCableTermLabel(a.termination);
  ui.cableValTerm.dataset.term = a.termination;
  ui.cableValR2.textContent =
    a.rSquared < 0.92
      ? t('cable.r2Warn', { r2: a.rSquared.toFixed(3) })
      : t('cable.r2Sub', { r2: a.rSquared.toFixed(4) });

  if (a.termination === 'LOADED') {
    ui.cableValLength.textContent = '—';
    ui.cableValElec.textContent = t('cable.elecSub', {
      elec: '—',
      vf: formatVfLabel(a.vf),
    });
    ui.cableValLoss.textContent = '—';
    ui.cableValLoss100.textContent = '—';
    ui.cableRefStrip.replaceChildren();
    return;
  }

  ui.cableValLength.textContent = `${a.lengthMeters.toFixed(2)} m (${a.lengthFeet.toFixed(1)} ft)`;
  ui.cableValElec.textContent = t('cable.elecSub', {
    elec: a.electricalLengthMeters.toFixed(2),
    vf: formatVfLabel(a.vf),
  });

  if (a.summaryLoss) {
    const fLabel =
      a.summaryLoss.freqMHz >= 10
        ? a.summaryLoss.freqMHz.toFixed(0)
        : a.summaryLoss.freqMHz.toFixed(1);
    ui.cableValLoss.textContent = `${a.summaryLoss.lossDb.toFixed(2)} dB @ ${fLabel} MHz`;
    if (a.summaryLoss.dbPer100m !== null && a.summaryLoss.dbPer100ft !== null) {
      ui.cableValLoss100.textContent = `${a.summaryLoss.dbPer100m.toFixed(1)} dB/100m · ${a.summaryLoss.dbPer100ft.toFixed(1)} dB/100ft`;
    } else {
      ui.cableValLoss100.textContent = '—';
    }
  } else {
    ui.cableValLoss.textContent = '—';
    ui.cableValLoss100.textContent = '—';
  }

  // Reference frequency chips (10 / 30 / 50 / 145 / 435 MHz inside sweep)
  const chips = a.refLosses.map((ref) => {
    const chip = document.createElement('span');
    chip.className = 'cable-ref-chip';
    const per100 = ref.dbPer100m !== null ? ` (${ref.dbPer100m.toFixed(1)}/100m)` : '';
    chip.textContent = `${ref.freqMHz}M: ${ref.lossDb.toFixed(2)} dB${per100}`;
    return chip;
  });
  ui.cableRefStrip.replaceChildren(...chips);
}

function commitCableSweep(enrichedPoints, freqRange, calFlags = 0) {
  state.cablePoints = enrichedPoints;
  state.cableLastRange = freqRange;
  state.cableLastFlags = calFlags;
  state.cableAnalysis = analyzeCableS11(enrichedPoints, getActiveCableVf());

  if (state.measureMode === 'flash') {
    setCalBadges(calFlags);
  }

  renderCableMetricsUI();
  cableChart.setData(state.cablePoints, state.cableAnalysis, freqRange);
  updateControlsAvailability();
}

async function executeOneCableSweep({
  progressive = true,
  avgPass = null,
  avgTotal = 1,
  pushToAvgRing = false,
  invertDemoS11 = false,
} = {}) {
  const { startHz, stopHz, points } = readCableSweepParams();
  const modeAtStart = state.measureMode;
  const controller = new AbortController();
  state.cableAbortSweep = false;
  state.cableSweepAbort = controller;
  state.cableIsSweeping = true;
  updateControlsAvailability();

  const tempPoints = [];
  const tempRaw = [];
  let lastDrawTs = 0;

  const progressKey = avgTotal > 1 ? 'status.avgProgress' : 'status.ptsProgress';
  setProgress(0, points, progressKey, 'sweeping', {
    pass: avgPass || 1,
    avg: avgTotal,
    received: 0,
    total: points,
  });

  const runPromise = (async () => {
    try {
      let result;

      if (state.demoMode) {
        await new Promise((r) => setTimeout(r, 40));
        if (state.cableAbortSweep) {
          result = { samples: [], flagsUnion: 0x03, aborted: true };
        } else {
          result = simulateSweep(startHz, stopHz, points, state.demoProfile, {
            onProgress: ({ received, total, sample }) => {
              const adj = invertDemoS11
                ? { ...sample, s11Re: -sample.s11Re, s11Im: -sample.s11Im }
                : sample;
              if (modeAtStart === 'pc') {
                tempRaw.push(adj);
                const calRes = state.soltCal.applySample(adj);
                tempPoints.push(enrichSample(calRes.sample));
              } else {
                tempPoints.push(enrichSample(adj));
              }
              if (received === total) {
                setProgress(received, total, progressKey, 'sweeping', {
                  pass: avgPass || 1,
                  avg: avgTotal,
                  received,
                  total,
                });
              }
            },
          });
        }
      } else if (modeAtStart === 'pc') {
        result = await state.protocol.sweepRaw(startHz, stopHz, points, {
          signal: controller.signal,
          shouldAbort: () => state.cableAbortSweep,
          onProgress: ({ received, total, sample, blockDone }) => {
            tempRaw.push(sample);
            const calRes = state.soltCal.applySample(sample);
            tempPoints.push(enrichSample(calRes.sample));
            setProgress(
              received,
              total,
              state.cableAbortSweep ? 'status.stopping' : progressKey,
              state.cableAbortSweep ? 'stopped' : 'sweeping',
              { pass: avgPass || 1, avg: avgTotal, received, total }
            );
            if (progressive) {
              const now = performance.now();
              if (blockDone || now - lastDrawTs > 90 || received === total) {
                lastDrawTs = now;
                cableChart.setData(
                  tempPoints,
                  analyzeCableS11(tempPoints, getActiveCableVf()),
                  { startHz, stopHz }
                );
              }
            }
          },
        });
      } else {
        result = await state.protocol.sweepCalibrated(
          startHz,
          stopHz,
          points,
          ({ received, total, sample, blockDone }) => {
            tempPoints.push(enrichSample(sample));
            setProgress(
              received,
              total,
              state.cableAbortSweep ? 'status.stopping' : progressKey,
              state.cableAbortSweep ? 'stopped' : 'sweeping',
              { pass: avgPass || 1, avg: avgTotal, received, total }
            );
            setCalBadges(sample.flags);
            if (progressive) {
              const now = performance.now();
              if (blockDone || now - lastDrawTs > 90 || received === total) {
                lastDrawTs = now;
                cableChart.setData(
                  tempPoints,
                  analyzeCableS11(tempPoints, getActiveCableVf()),
                  { startHz, stopHz }
                );
              }
            }
          },
          {
            signal: controller.signal,
            shouldAbort: () => state.cableAbortSweep,
          }
        );
      }

      const commitCurrent = (useAveraging) => {
        if (tempPoints.length === 0) return [];
        if (modeAtStart === 'pc') {
          let rawToApply = tempRaw;
          if (useAveraging && avgTotal > 1) {
            state.cableAvgRing.push(tempRaw);
            while (state.cableAvgRing.length > avgTotal) state.cableAvgRing.shift();
            rawToApply = averageSweeps(state.cableAvgRing);
          }
          state.cableRawPoints = rawToApply;
          const applied = state.soltCal.applySweep(rawToApply);
          const enriched = applied.samples.map((s) => enrichSample(s));
          updatePcStatusBadge(applied.status);
          commitCableSweep(enriched, { startHz, stopHz }, applied.flagsUnion);
          return enriched;
        }
        let ptsToCommit = tempPoints;
        if (useAveraging && avgTotal > 1) {
          state.cableAvgRing.push(tempPoints);
          while (state.cableAvgRing.length > avgTotal) state.cableAvgRing.shift();
          ptsToCommit = averageSweeps(state.cableAvgRing);
        }
        commitCableSweep(ptsToCommit, { startHz, stopHz }, result.flagsUnion);
        return ptsToCommit;
      };

      let committed = [];
      if (!result.aborted && tempPoints.length > 0) {
        committed = commitCurrent(pushToAvgRing);
        if (pushToAvgRing && avgTotal > 1) {
          setProgress(points, points, 'status.avgOk', 'idle', {
            points,
            avg: state.cableAvgRing.length,
          });
        } else {
          setProgress(points, points, 'status.ptsOk', 'idle', { points });
        }
      } else if (result.aborted && !state.cableRestartLive) {
        committed = commitCurrent(false);
        setProgress(
          tempPoints.length,
          points,
          'status.stopped',
          'stopped',
          { received: tempPoints.length, total: points }
        );
      }

      return { ...result, committed };
    } finally {
      state.cableIsSweeping = false;
      state.cableAbortSweep = false;
      if (state.cableSweepAbort === controller) {
        state.cableSweepAbort = null;
      }
      updateControlsAvailability();
    }
  })();

  state.cableActivePromise = runPromise;
  try {
    return await runPromise;
  } finally {
    if (state.cableActivePromise === runPromise) {
      state.cableActivePromise = null;
    }
  }
}

async function stopCableSweep() {
  state.cableAbortSweep = true;
  state.cableLiveMode = false;
  state.cableRestartLive = false;
  if (state.cableSweepAbort) {
    state.cableSweepAbort.abort();
  }
  updateControlsAvailability();
  if (state.cableActivePromise) {
    try {
      await state.cableActivePromise;
    } catch {
      // Handled by caller
    }
  }
  state.cableAbortSweep = false;
  updateControlsAvailability();
}

async function handleCableSingleScan() {
  hideAlert();
  if (!isSourceReady() || state.cableIsSweeping || state.cableLiveMode) return;

  const avgTotal = getCableAvgCount();
  state.cableAvgRing = [];

  try {
    for (let pass = 1; pass <= avgTotal; pass++) {
      const res = await executeOneCableSweep({
        progressive: pass === 1,
        avgPass: pass,
        avgTotal,
        pushToAvgRing: avgTotal > 1,
      });
      if (!res || res.aborted || !isSourceReady()) break;
    }
  } catch (err) {
    showAlert(err?.message || t('alert.sweepError'));
    setProgress(0, 0, 'status.error');
  }
}

async function toggleCableLiveSweep() {
  hideAlert();
  if (!isSourceReady()) return;

  if (state.cableLiveMode) {
    const wasSweeping = state.cableIsSweeping;
    await stopCableSweep();
    if (!wasSweeping && state.cablePoints.length > 0) {
      setProgress(
        state.cablePoints.length,
        state.cablePoints.length,
        'status.stopped',
        'stopped',
        { received: state.cablePoints.length, total: state.cablePoints.length }
      );
    }
    return;
  }

  try {
    readCableSweepParams();
  } catch (err) {
    showAlert(err.message);
    return;
  }

  if (state.cableActivePromise) {
    await stopCableSweep();
  }

  state.cableAvgRing = [];
  state.cableLiveMode = true;
  updateControlsAvailability();

  let firstPass = state.cablePoints.length === 0;
  while (state.cableLiveMode && isSourceReady()) {
    state.cableRestartLive = false;
    const avgTotal = getCableAvgCount();
    const avgPass = Math.min(state.cableAvgRing.length + 1, avgTotal);
    try {
      const res = await executeOneCableSweep({
        progressive: firstPass,
        avgPass,
        avgTotal,
        pushToAvgRing: avgTotal > 1,
      });
      firstPass = false;

      if (!state.cableLiveMode || !isSourceReady()) break;
      if (res.aborted && !state.cableRestartLive) break;

      await new Promise((r) => setTimeout(r, state.demoMode ? 120 : 45));
    } catch (err) {
      state.cableLiveMode = false;
      updateControlsAvailability();
      if (isSourceReady()) {
        showAlert(err?.message || t('alert.liveError'));
        setProgress(0, 0, 'status.error');
      }
      break;
    }
  }

  state.cableLiveMode = false;
  updateControlsAvailability();
}

async function handleCableStopSweep() {
  hideAlert();
  if (!state.cableIsSweeping && !state.cableLiveMode) return;
  const wasSweeping = state.cableIsSweeping;
  await stopCableSweep();
  if (!wasSweeping && state.cablePoints.length > 0) {
    setProgress(
      state.cablePoints.length,
      state.cablePoints.length,
      'status.stopped',
      'stopped',
      { received: state.cablePoints.length, total: state.cablePoints.length }
    );
  }
}

function handleCableParamChange() {
  state.cableAvgRing = [];
  cableChart.clearPin();
  syncCablePresetUI();

  try {
    const { startHz, stopHz } = readCableSweepParams();
    if (state.cablePoints.length === 0) {
      cableChart.setData([], null, { startHz, stopHz });
    }
  } catch {
    // Reported on scan start
  }

  if (state.cableLiveMode && state.cableSweepAbort) {
    state.cableRestartLive = true;
    state.cableAbortSweep = true;
    state.cableSweepAbort.abort();
  }
}

async function handleCableCaptureZ0Step(kind) {
  hideAlert();
  if (!isSourceReady() || state.cableIsSweeping) return;
  if (state.cableLiveMode) {
    await stopCableSweep();
  }

  try {
    const res = await executeOneCableSweep({
      progressive: true,
      avgPass: 1,
      avgTotal: 1,
      pushToAvgRing: false,
      invertDemoS11: state.demoMode && kind === 'short',
    });
    if (!res || res.aborted || !res.committed || res.committed.length < 3) return;

    if (kind === 'open') {
      state.cableZ0Open = res.committed.slice();
    } else {
      state.cableZ0Short = res.committed.slice();
    }

    if (state.cableZ0Open && state.cableZ0Short) {
      state.cableZ0Result = computeUnknownZ0(state.cableZ0Open, state.cableZ0Short);
    } else {
      state.cableZ0Result = null;
    }

    renderCableZ0UI();
    showAlertKey(
      'cable.z0Captured',
      { step: kind === 'open' ? 'Open' : 'Short', points: res.committed.length },
      'info'
    );
  } catch (err) {
    showAlert(err?.message || t('alert.sweepError'));
    setProgress(0, 0, 'status.error');
  }
}

function handleCableResetZ0() {
  state.cableZ0Open = null;
  state.cableZ0Short = null;
  state.cableZ0Result = null;
  renderCableZ0UI();
  updateControlsAvailability();
}

function handleCableExportS1P() {
  hideAlert();
  if (state.cablePoints.length === 0) {
    showAlertKey('alert.exportNeedSweep');
    return;
  }
  const now = new Date();
  const device = state.protocol.deviceInfo
    ? `${state.protocol.deviceInfo.modelName} ${state.protocol.deviceInfo.fwString}`
    : state.demoMode
    ? `DEMO (${state.demoProfile})`
    : 'SAA2-DipStick';
  const mode = state.measureMode === 'pc' ? 'PC SOLT (FIFO 0x30)' : 'Flash 0x88';
  const calStatus = `Cable VF=${getActiveCableVf().toFixed(2)}`;
  const content = buildTouchstoneS1P(state.cablePoints, { mode, device, calStatus, date: now });
  const filename = buildTouchstoneFilename(state.cablePoints, 's1p', now);
  downloadTextFile(filename, content, 'text/plain;charset=utf-8');
}

function handleCableExportCsv() {
  hideAlert();
  if (state.cablePoints.length === 0 || !state.cableAnalysis) {
    showAlertKey('alert.exportNeedSweep');
    return;
  }
  const a = state.cableAnalysis;
  const lines = ['Frequency_Hz,OneWayLoss_dB,dB_per_100m,S11_dB,UnwrappedPhase_deg,R_ohm,X_ohm'];
  for (let i = 0; i < state.cablePoints.length; i++) {
    const pt = state.cablePoints[i];
    const per100 = Number.isFinite(a.lossPer100m[i]) ? a.lossPer100m[i].toFixed(3) : '';
    lines.push(
      [
        Math.round(pt.freqHz),
        a.oneWayLossDb[i].toFixed(4),
        per100,
        a.s11Db[i].toFixed(4),
        a.unwrappedPhaseDeg[i].toFixed(3),
        pt.s11.r.toFixed(3),
        pt.s11.x.toFixed(3),
      ].join(',')
    );
  }
  const filename = buildTouchstoneFilename(state.cablePoints, 'csv', new Date());
  downloadTextFile(filename, `${lines.join('\n')}\n`, 'text/csv;charset=utf-8');
}

/* ==================== Choke Check Dedicated Mode (S21) ==================== */

function readChokeSweepParams() {
  const startMHz = Number.parseFloat(ui.chokeInputStart.value);
  const stopMHz = Number.parseFloat(ui.chokeInputStop.value);
  const points = Number.parseInt(ui.chokeSelectPoints.value, 10);

  if (!Number.isFinite(startMHz) || !Number.isFinite(stopMHz)) {
    throw new Error(t('alert.invalidFreq'));
  }

  const startHz = Math.round(startMHz * 1e6);
  const stopHz = Math.round(stopMHz * 1e6);

  if (startHz < FREQ_MIN_HZ || stopHz > FREQ_MAX_HZ) {
    throw new Error(
      t('alert.freqOutOfRange', {
        min: (FREQ_MIN_HZ / 1e6).toFixed(2),
        max: (FREQ_MAX_HZ / 1e6).toFixed(0),
      })
    );
  }
  if (stopHz <= startHz) {
    throw new Error(t('alert.stopGtStart'));
  }
  if (!Number.isFinite(points) || points < 2 || points > SWEEP_POINTS_MAX) {
    throw new Error(t('alert.invalidPoints', { max: SWEEP_POINTS_MAX }));
  }

  return { startHz, stopHz, points };
}

function getChokeAvgCount() {
  const n = Number.parseInt(ui.chokeSelectAvg.value, 10);
  return [1, 2, 4, 8].includes(n) ? n : 1;
}

function syncChokePresetUI() {
  const startMHz = Number.parseFloat(ui.chokeInputStart.value);
  const stopMHz = Number.parseFloat(ui.chokeInputStop.value);

  for (const btn of ui.chokePresetBtns) {
    const pStart = Number.parseFloat(btn.dataset.start);
    const pStop = Number.parseFloat(btn.dataset.stop);
    const isMatch = matchesFreqPreset(startMHz, stopMHz, pStart, pStop);
    btn.classList.toggle('active', isMatch);
    btn.setAttribute('aria-pressed', String(isMatch));
  }
}

function updateChokeNoticesUI() {
  const showDemoHint = state.demoMode && state.demoProfile !== 'choke';
  ui.chokeDemoHint.classList.toggle('hidden', !showDemoHint);

  let s21CalActive = false;
  if (state.measureMode === 'pc') {
    s21CalActive = Boolean(state.soltCal.isActive && state.soltCal.hasS21);
  } else if (state.demoMode) {
    s21CalActive = true;
  } else {
    const combinedFlags = state.chokeLastFlags || state.lastFlashFlags;
    s21CalActive = (combinedFlags & DIPS_CAL_FLAG.S21_VALID) !== 0;
  }
  ui.chokeCalNotice.classList.toggle('hidden', s21CalActive);
}

function setChokeViewMode(mode) {
  state.chokeViewMode = mode === 'zcm' ? 'zcm' : 'atten';
  ui.chokeViewAtten.classList.toggle('active', state.chokeViewMode === 'atten');
  ui.chokeViewAtten.setAttribute('aria-pressed', String(state.chokeViewMode === 'atten'));
  ui.chokeViewZcm.classList.toggle('active', state.chokeViewMode === 'zcm');
  ui.chokeViewZcm.setAttribute('aria-pressed', String(state.chokeViewMode === 'zcm'));
  chokeChart.setViewMode(state.chokeViewMode);
}

function getChokeCharLabel(ch) {
  return ch === 'Resistive' ? t('choke.charResistive') : t('choke.charReactive');
}

function getChokeRatingLabel(rating) {
  if (rating === 'GOOD') return t('choke.ratingGood');
  if (rating === 'MARGINAL') return t('choke.ratingMarginal');
  return t('choke.ratingWeak');
}

function renderChokeMetricsUI() {
  const a = state.chokeAnalysis;
  if (!a) {
    ui.chokeValAtten.textContent = '—';
    ui.chokeValPeakFreq.textContent = '—';
    ui.chokeValZcm.textContent = '—';
    ui.chokeValRcm.textContent = '—';
    ui.chokeValChar.textContent = '—';
    ui.chokeValRx.textContent = '—';
    ui.chokeValPassing.textContent = '—';
    ui.chokeValPassingSub.textContent = '—';
    ui.chokeBandTbody.replaceChildren();
    return;
  }

  ui.chokeValAtten.textContent = `${a.peakAttenDb.toFixed(1)} dB`;
  ui.chokeValPeakFreq.textContent = `@ ${formatFreqMHz(a.peakFreqHz, 3)}`;
  ui.chokeValZcm.textContent = formatChokeOhm(a.peakZcmOhm);
  ui.chokeValRcm.textContent = `R = ${formatChokeOhm(a.peakRcmOhm)}`;
  ui.chokeValChar.textContent = getChokeCharLabel(a.peakCharacter);
  ui.chokeValRx.textContent = `R ${formatChokeOhm(a.peakRcmOhm)} / |X| ${formatChokeOhm(Math.abs(a.peakXcmOhm))}`;
  ui.chokeValPassing.textContent = `${a.bandsPassing} / ${a.bandsTotal}`;
  ui.chokeValPassingSub.textContent = t('choke.passingSub', {
    passing: a.bandsPassing,
    total: a.bandsTotal,
  });

  const rows = a.bandResults.map((b) => {
    const tr = document.createElement('tr');
    const tdBand = document.createElement('td');
    tdBand.textContent = b.band;
    const tdMin = document.createElement('td');
    tdMin.textContent = `${b.minAttenDb.toFixed(1)} dB`;
    const tdAvg = document.createElement('td');
    tdAvg.textContent = `${b.meanAttenDb.toFixed(1)} dB`;
    const tdZ = document.createElement('td');
    tdZ.textContent = formatChokeOhm(b.meanZcmOhm);
    const tdChar = document.createElement('td');
    tdChar.textContent = getChokeCharLabel(b.character);
    const tdRating = document.createElement('td');
    const pill = document.createElement('span');
    pill.className = 'rating-pill';
    pill.dataset.rating = b.rating;
    pill.textContent = getChokeRatingLabel(b.rating);
    tdRating.appendChild(pill);

    tr.append(tdBand, tdMin, tdAvg, tdZ, tdChar, tdRating);
    return tr;
  });
  ui.chokeBandTbody.replaceChildren(...rows);
}

function commitChokeSweep(enrichedPoints, freqRange, calFlags = 0) {
  state.chokePoints = enrichedPoints;
  state.chokeLastRange = freqRange;
  state.chokeLastFlags = calFlags;
  state.chokeAnalysis = analyzeChokeS21(enrichedPoints, 50, state.ituRegion);

  if (state.measureMode === 'flash') {
    setCalBadges(calFlags);
  }

  chokeChart.setItuRegion(state.ituRegion);
  renderChokeMetricsUI();
  chokeChart.setData(state.chokePoints, state.chokeAnalysis, freqRange);
  updateControlsAvailability();
}

async function executeOneChokeSweep({
  progressive = true,
  avgPass = null,
  avgTotal = 1,
  pushToAvgRing = false,
} = {}) {
  const { startHz, stopHz, points } = readChokeSweepParams();
  const modeAtStart = state.measureMode;
  const controller = new AbortController();
  state.chokeAbortSweep = false;
  state.chokeSweepAbort = controller;
  state.chokeIsSweeping = true;
  updateControlsAvailability();

  const tempPoints = [];
  const tempRaw = [];
  let lastDrawTs = 0;

  const progressKey = avgTotal > 1 ? 'status.avgProgress' : 'status.ptsProgress';
  setProgress(0, points, progressKey, 'sweeping', {
    pass: avgPass || 1,
    avg: avgTotal,
    received: 0,
    total: points,
  });

  const runPromise = (async () => {
    try {
      let result;

      if (state.demoMode) {
        await new Promise((r) => setTimeout(r, 40));
        if (state.chokeAbortSweep) {
          result = { samples: [], flagsUnion: 0x03, aborted: true };
        } else {
          result = simulateSweep(startHz, stopHz, points, state.demoProfile, {
            onProgress: ({ received, total, sample }) => {
              if (modeAtStart === 'pc') {
                tempRaw.push(sample);
                const calRes = state.soltCal.applySample(sample);
                tempPoints.push(enrichSample(calRes.sample));
              } else {
                tempPoints.push(enrichSample(sample));
              }
              if (received === total) {
                setProgress(received, total, progressKey, 'sweeping', {
                  pass: avgPass || 1,
                  avg: avgTotal,
                  received,
                  total,
                });
              }
            },
          });
        }
      } else if (modeAtStart === 'pc') {
        result = await state.protocol.sweepRaw(startHz, stopHz, points, {
          signal: controller.signal,
          shouldAbort: () => state.chokeAbortSweep,
          onProgress: ({ received, total, sample, blockDone }) => {
            tempRaw.push(sample);
            const calRes = state.soltCal.applySample(sample);
            tempPoints.push(enrichSample(calRes.sample));
            setProgress(
              received,
              total,
              state.chokeAbortSweep ? 'status.stopping' : progressKey,
              state.chokeAbortSweep ? 'stopped' : 'sweeping',
              { pass: avgPass || 1, avg: avgTotal, received, total }
            );
            if (progressive) {
              const now = performance.now();
              if (blockDone || now - lastDrawTs > 90 || received === total) {
                lastDrawTs = now;
                chokeChart.setData(
                  tempPoints,
                  analyzeChokeS21(tempPoints, 50, state.ituRegion),
                  { startHz, stopHz }
                );
              }
            }
          },
        });
      } else {
        result = await state.protocol.sweepCalibrated(
          startHz,
          stopHz,
          points,
          ({ received, total, sample, blockDone }) => {
            tempPoints.push(enrichSample(sample));
            setProgress(
              received,
              total,
              state.chokeAbortSweep ? 'status.stopping' : progressKey,
              state.chokeAbortSweep ? 'stopped' : 'sweeping',
              { pass: avgPass || 1, avg: avgTotal, received, total }
            );
            setCalBadges(sample.flags);
            if (progressive) {
              const now = performance.now();
              if (blockDone || now - lastDrawTs > 90 || received === total) {
                lastDrawTs = now;
                chokeChart.setData(
                  tempPoints,
                  analyzeChokeS21(tempPoints, 50, state.ituRegion),
                  { startHz, stopHz }
                );
              }
            }
          },
          {
            signal: controller.signal,
            shouldAbort: () => state.chokeAbortSweep,
          }
        );
      }

      const commitCurrent = (useAveraging) => {
        if (tempPoints.length === 0) return;
        if (modeAtStart === 'pc') {
          let rawToApply = tempRaw;
          if (useAveraging && avgTotal > 1) {
            state.chokeAvgRing.push(tempRaw);
            while (state.chokeAvgRing.length > avgTotal) state.chokeAvgRing.shift();
            rawToApply = averageSweeps(state.chokeAvgRing);
          }
          state.chokeRawPoints = rawToApply;
          const applied = state.soltCal.applySweep(rawToApply);
          const enriched = applied.samples.map((s) => enrichSample(s));
          updatePcStatusBadge(applied.status);
          commitChokeSweep(enriched, { startHz, stopHz }, applied.flagsUnion);
        } else {
          let ptsToCommit = tempPoints;
          if (useAveraging && avgTotal > 1) {
            state.chokeAvgRing.push(tempPoints);
            while (state.chokeAvgRing.length > avgTotal) state.chokeAvgRing.shift();
            ptsToCommit = averageSweeps(state.chokeAvgRing);
          }
          commitChokeSweep(ptsToCommit, { startHz, stopHz }, result.flagsUnion);
        }
      };

      if (!result.aborted && tempPoints.length > 0) {
        commitCurrent(pushToAvgRing);
        if (pushToAvgRing && avgTotal > 1) {
          setProgress(points, points, 'status.avgOk', 'idle', {
            points,
            avg: state.chokeAvgRing.length,
          });
        } else {
          setProgress(points, points, 'status.ptsOk', 'idle', { points });
        }
      } else if (result.aborted && !state.chokeRestartLive) {
        commitCurrent(false);
        setProgress(
          tempPoints.length,
          points,
          'status.stopped',
          'stopped',
          { received: tempPoints.length, total: points }
        );
      }

      return result;
    } finally {
      state.chokeIsSweeping = false;
      state.chokeAbortSweep = false;
      if (state.chokeSweepAbort === controller) {
        state.chokeSweepAbort = null;
      }
      updateControlsAvailability();
    }
  })();

  state.chokeActivePromise = runPromise;
  try {
    return await runPromise;
  } finally {
    if (state.chokeActivePromise === runPromise) {
      state.chokeActivePromise = null;
    }
  }
}

async function stopChokeSweep() {
  state.chokeAbortSweep = true;
  state.chokeLiveMode = false;
  state.chokeRestartLive = false;
  if (state.chokeSweepAbort) {
    state.chokeSweepAbort.abort();
  }
  updateControlsAvailability();
  if (state.chokeActivePromise) {
    try {
      await state.chokeActivePromise;
    } catch {
      // Handled by caller
    }
  }
  state.chokeAbortSweep = false;
  updateControlsAvailability();
}

async function handleChokeSingleScan() {
  hideAlert();
  if (!isSourceReady() || state.chokeIsSweeping || state.chokeLiveMode) return;

  const avgTotal = getChokeAvgCount();
  state.chokeAvgRing = [];

  try {
    for (let pass = 1; pass <= avgTotal; pass++) {
      const res = await executeOneChokeSweep({
        progressive: pass === 1,
        avgPass: pass,
        avgTotal,
        pushToAvgRing: avgTotal > 1,
      });
      if (!res || res.aborted || !isSourceReady()) break;
    }
  } catch (err) {
    showAlert(err?.message || t('alert.sweepError'));
    setProgress(0, 0, 'status.error');
  }
}

async function toggleChokeLiveSweep() {
  hideAlert();
  if (!isSourceReady()) return;

  if (state.chokeLiveMode) {
    const wasSweeping = state.chokeIsSweeping;
    await stopChokeSweep();
    if (!wasSweeping && state.chokePoints.length > 0) {
      setProgress(
        state.chokePoints.length,
        state.chokePoints.length,
        'status.stopped',
        'stopped',
        { received: state.chokePoints.length, total: state.chokePoints.length }
      );
    }
    return;
  }

  try {
    readChokeSweepParams();
  } catch (err) {
    showAlert(err.message);
    return;
  }

  if (state.chokeActivePromise) {
    await stopChokeSweep();
  }

  state.chokeAvgRing = [];
  state.chokeLiveMode = true;
  updateControlsAvailability();

  let firstPass = state.chokePoints.length === 0;
  while (state.chokeLiveMode && isSourceReady()) {
    state.chokeRestartLive = false;
    const avgTotal = getChokeAvgCount();
    const avgPass = Math.min(state.chokeAvgRing.length + 1, avgTotal);
    try {
      const res = await executeOneChokeSweep({
        progressive: firstPass,
        avgPass,
        avgTotal,
        pushToAvgRing: avgTotal > 1,
      });
      firstPass = false;

      if (!state.chokeLiveMode || !isSourceReady()) break;
      if (res.aborted && !state.chokeRestartLive) break;

      await new Promise((r) => setTimeout(r, state.demoMode ? 120 : 45));
    } catch (err) {
      state.chokeLiveMode = false;
      updateControlsAvailability();
      if (isSourceReady()) {
        showAlert(err?.message || t('alert.liveError'));
        setProgress(0, 0, 'status.error');
      }
      break;
    }
  }

  state.chokeLiveMode = false;
  updateControlsAvailability();
}

async function handleChokeStopSweep() {
  hideAlert();
  if (!state.chokeIsSweeping && !state.chokeLiveMode) return;
  const wasSweeping = state.chokeIsSweeping;
  await stopChokeSweep();
  if (!wasSweeping && state.chokePoints.length > 0) {
    setProgress(
      state.chokePoints.length,
      state.chokePoints.length,
      'status.stopped',
      'stopped',
      { received: state.chokePoints.length, total: state.chokePoints.length }
    );
  }
}

function handleChokeParamChange() {
  state.chokeAvgRing = [];
  chokeChart.clearPin();
  syncChokePresetUI();

  try {
    const { startHz, stopHz } = readChokeSweepParams();
    if (state.chokePoints.length === 0) {
      chokeChart.setData([], null, { startHz, stopHz });
    }
  } catch {
    // Reported on scan start
  }

  if (state.chokeLiveMode && state.chokeSweepAbort) {
    state.chokeRestartLive = true;
    state.chokeAbortSweep = true;
    state.chokeSweepAbort.abort();
  }
}

function handleChokeExportS2P() {
  hideAlert();
  if (state.chokePoints.length === 0) {
    showAlertKey('alert.exportNeedSweep');
    return;
  }
  const now = new Date();
  const device = state.protocol.deviceInfo
    ? `${state.protocol.deviceInfo.modelName} ${state.protocol.deviceInfo.fwString}`
    : state.demoMode
    ? `DEMO (${state.demoProfile})`
    : 'SAA2-DipStick';
  const mode = state.measureMode === 'pc' ? 'PC SOLT (FIFO 0x30)' : 'Flash 0x88';
  const content = buildTouchstoneS2P(state.chokePoints, {
    mode,
    device,
    calStatus: 'Choke S21',
    date: now,
  });
  const filename = buildTouchstoneFilename(state.chokePoints, 's2p', now);
  downloadTextFile(filename, content, 'text/plain;charset=utf-8');
}

function handleChokeExportCsv() {
  hideAlert();
  if (state.chokePoints.length === 0 || !state.chokeAnalysis) {
    showAlertKey('alert.exportNeedSweep');
    return;
  }
  const a = state.chokeAnalysis;
  const lines = ['Frequency_Hz,Atten_dB,Zcm_Mag_ohm,Rcm_ohm,Xcm_ohm,S21_dB'];
  for (let i = 0; i < state.chokePoints.length; i++) {
    const pt = state.chokePoints[i];
    lines.push(
      [
        Math.round(pt.freqHz),
        a.attenDb[i].toFixed(4),
        a.zcmMag[i].toFixed(2),
        a.rcmOhm[i].toFixed(2),
        a.xcmOhm[i].toFixed(2),
        pt.s21.db.toFixed(4),
      ].join(',')
    );
  }
  const filename = buildTouchstoneFilename(state.chokePoints, 'csv', new Date());
  downloadTextFile(filename, `${lines.join('\n')}\n`, 'text/csv;charset=utf-8');
}

/* ==================== Multi-Band Sequential Scanner ==================== */

function renderMbBandCheckboxes() {
  const bands = getMultiBandList(state.ituRegion);
  const frag = document.createDocumentFragment();
  for (const b of bands) {
    const label = document.createElement('label');
    label.className = 'mb-band-chip';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.value = b.name;
    cb.checked = state.mbSelectedBands.has(b.name);
    cb.addEventListener('change', () => {
      if (cb.checked) state.mbSelectedBands.add(b.name);
      else state.mbSelectedBands.delete(b.name);
      syncMultiBandPresetButtons();
      updateControlsAvailability();
    });
    const span = document.createElement('span');
    span.textContent = b.name;
    label.append(cb, span);
    frag.appendChild(label);
  }
  ui.mbBandChecks.replaceChildren(frag);
  syncMultiBandPresetButtons();
  updateControlsAvailability();
}

function syncMultiBandPresetButtons() {
  const states = resolveMultiBandPresetStates(state.mbSelectedBands);
  for (const btn of ui.mbGroupBtns) {
    const isMatch = Boolean(states[btn.dataset.group]);
    btn.classList.toggle('active', isMatch);
    btn.setAttribute('aria-pressed', String(isMatch));
  }
}

function applyMbGroupPreset(groupId) {
  state.mbSelectedBands = toggleMultiBandPreset(state.mbSelectedBands, groupId);
  renderMbBandCheckboxes();
}

function handleMbClearBands() {
  state.mbSelectedBands = new Set();
  renderMbBandCheckboxes();
}

function handleMbClearResults() {
  if (state.mbScanning) return;
  state.mbResults = [];
  multiBandChart.setResults([]);
  renderMbTableUI();
  ui.mbProgressFill.style.width = '0%';
  updateControlsAvailability();
}

function updateMbNoticesUI() {
  const showDemoHint = state.demoMode && state.demoProfile !== 'multiband';
  ui.mbDemoHint.classList.toggle('hidden', !showDemoHint);
}

function getMbStatusLabel(status) {
  if (status === 'EXCELLENT') return t('mb.statusExcellent');
  if (status === 'GOOD') return t('mb.statusGood');
  if (status === 'TUNER') return t('mb.statusTuner');
  return t('mb.statusHigh');
}

function renderMbTableUI() {
  const rows = state.mbResults.map((r) => {
    const tr = document.createElement('tr');
    tr.addEventListener('click', () => openBandInVna(r));

    const tdBand = document.createElement('td');
    tdBand.textContent = r.bandName;

    const tdVswr = document.createElement('td');
    tdVswr.textContent = formatVswr(r.minVswr);

    const tdFreq = document.createElement('td');
    tdFreq.textContent = formatFreqMHz(r.resFreqHz, 3);

    const tdRl = document.createElement('td');
    tdRl.textContent = formatDb(r.returnLossDb, 1);

    const tdZ = document.createElement('td');
    tdZ.textContent = r.isOpen
      ? t('metric.openImpedance')
      : formatImpedance(r.rOhm, r.xOhm, false);

    const tdBw15 = document.createElement('td');
    tdBw15.textContent = r.bw15Hz > 0 ? formatSpanHz(r.bw15Hz) : '--';

    const tdBw20 = document.createElement('td');
    tdBw20.textContent = r.bw20Hz > 0 ? formatSpanHz(r.bw20Hz) : '--';

    const tdSt = document.createElement('td');
    const pill = document.createElement('span');
    pill.className = 'rating-pill';
    pill.dataset.rating = r.status === 'GOOD' ? 'MB_GOOD' : r.status;
    pill.textContent = getMbStatusLabel(r.status);
    tdSt.appendChild(pill);

    tr.append(tdBand, tdVswr, tdFreq, tdRl, tdZ, tdBw15, tdBw20, tdSt);
    return tr;
  });
  ui.mbResultsTbody.replaceChildren(...rows);
}

async function openBandInVna(bandResult) {
  if (!bandResult) return;
  ui.inputStart.value = formatMHzInput(bandResult.startHz / 1e6);
  ui.inputStop.value = formatMHzInput(bandResult.stopHz / 1e6);
  handleSweepParamChange();
  await switchTab('vna');
  if (isSourceReady() && !state.isSweeping && !state.liveMode) {
    handleSingleScan();
  }
}

async function stopMbScan() {
  state.mbAbortFlag = true;
  if (state.mbAbortCtrl) {
    state.mbAbortCtrl.abort();
  }
  updateControlsAvailability();
  if (state.mbActivePromise) {
    try {
      await state.mbActivePromise;
    } catch {
      // Handled by caller
    }
  }
  state.mbAbortFlag = false;
  updateControlsAvailability();
}

async function handleMbStartScan() {
  hideAlert();
  if (!isSourceReady() || state.mbScanning) return;

  const allBands = getMultiBandList(state.ituRegion);
  const selected = allBands.filter((b) => state.mbSelectedBands.has(b.name));
  if (selected.length === 0) {
    showAlertKey('mb.selectOneAlert', null, 'info');
    return;
  }

  const ptsPerBand = Number.parseInt(ui.mbSelectPoints.value, 10) || 101;
  const modeAtStart = state.measureMode;
  const controller = new AbortController();
  state.mbAbortFlag = false;
  state.mbAbortCtrl = controller;
  state.mbScanning = true;
  state.mbResults = [];
  multiBandChart.setResults([]);
  renderMbTableUI();
  updateControlsAvailability();

  const runPromise = (async () => {
    try {
      let doneCount = 0;
      for (let i = 0; i < selected.length; i++) {
        if (state.mbAbortFlag || controller.signal.aborted || !isSourceReady()) break;

        const band = selected[i];
        ui.mbProgressLabel.textContent = t('mb.scanningBand', {
          band: band.name,
          idx: i + 1,
          total: selected.length,
        });
        ui.mbProgressFill.style.width = `${Math.round((i / selected.length) * 100)}%`;
        setProgress(i, selected.length, 'mb.scanningBand', 'sweeping', {
          band: band.name,
          idx: i + 1,
          total: selected.length,
        });

        let sweepRes;
        let enriched = [];

        if (state.demoMode) {
          await new Promise((r) => setTimeout(r, 70));
          if (state.mbAbortFlag) break;
          sweepRes = simulateSweep(band.startHz, band.stopHz, ptsPerBand, state.demoProfile);
          if (modeAtStart === 'pc') {
            const applied = state.soltCal.applySweep(sweepRes.samples);
            enriched = applied.samples.map((s) => enrichSample(s));
            state.mbLastFlags = applied.flagsUnion;
          } else {
            enriched = sweepRes.samples.map((s) => enrichSample(s));
            state.mbLastFlags = sweepRes.flagsUnion;
            setCalBadges(sweepRes.flagsUnion);
          }
        } else if (modeAtStart === 'pc') {
          sweepRes = await state.protocol.sweepRaw(band.startHz, band.stopHz, ptsPerBand, {
            signal: controller.signal,
            shouldAbort: () => state.mbAbortFlag,
          });
          if (sweepRes.aborted) break;
          const applied = state.soltCal.applySweep(sweepRes.samples);
          enriched = applied.samples.map((s) => enrichSample(s));
          state.mbLastFlags = applied.flagsUnion;
          updatePcStatusBadge(applied.status);
        } else {
          sweepRes = await state.protocol.sweepCalibrated(
            band.startHz,
            band.stopHz,
            ptsPerBand,
            null,
            {
              signal: controller.signal,
              shouldAbort: () => state.mbAbortFlag,
            }
          );
          if (sweepRes.aborted) break;
          enriched = sweepRes.samples.map((s) => enrichSample(s));
          state.mbLastFlags = sweepRes.flagsUnion;
          setCalBadges(sweepRes.flagsUnion);
        }

        const summary = summarizeBandSweep(band, enriched);
        if (summary) {
          state.mbResults.push(summary);
          doneCount++;
          multiBandChart.setResults(state.mbResults);
          renderMbTableUI();
        }
      }

      const pct = Math.round((doneCount / selected.length) * 100);
      ui.mbProgressFill.style.width = `${pct}%`;

      if (state.mbAbortFlag) {
        ui.mbProgressLabel.textContent = t('mb.scanStopped', {
          done: doneCount,
          total: selected.length,
        });
        setProgress(doneCount, selected.length, 'mb.scanStopped', 'stopped', {
          done: doneCount,
          total: selected.length,
        });
      } else {
        ui.mbProgressLabel.textContent = t('mb.scanDone', { count: doneCount });
        setProgress(selected.length, selected.length, 'mb.scanDone', 'idle', {
          count: doneCount,
        });
      }
    } catch (err) {
      showAlert(err?.message || t('alert.sweepError'));
      setProgress(0, 0, 'status.error');
    } finally {
      state.mbScanning = false;
      state.mbAbortFlag = false;
      if (state.mbAbortCtrl === controller) {
        state.mbAbortCtrl = null;
      }
      updateControlsAvailability();
    }
  })();

  state.mbActivePromise = runPromise;
  try {
    await runPromise;
  } finally {
    if (state.mbActivePromise === runPromise) {
      state.mbActivePromise = null;
    }
  }
}

function handleMbExportCsv() {
  hideAlert();
  if (state.mbResults.length === 0) {
    showAlertKey('alert.exportNeedSweep');
    return;
  }
  const lines = [
    'Band,Start_MHz,Stop_MHz,Min_VSWR,ResFreq_MHz,ReturnLoss_dB,R_ohm,X_ohm,BW_1_5_kHz,BW_2_0_kHz,Status',
  ];
  for (const r of state.mbResults) {
    lines.push(
      [
        r.bandName,
        (r.startHz / 1e6).toFixed(3),
        (r.stopHz / 1e6).toFixed(3),
        r.minVswr.toFixed(3),
        (r.resFreqHz / 1e6).toFixed(4),
        r.returnLossDb.toFixed(2),
        r.rOhm.toFixed(2),
        r.xOhm.toFixed(2),
        (r.bw15Hz / 1e3).toFixed(1),
        (r.bw20Hz / 1e3).toFixed(1),
        r.status,
      ].join(',')
    );
  }
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate()
  ).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(
    now.getMinutes()
  ).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
  downloadTextFile(`saa2_multiband_${stamp}.csv`, `${lines.join('\n')}\n`, 'text/csv;charset=utf-8');
}

function formatMHzInput(mhz) {
  return String(Number(mhz.toFixed(3)));
}

function adjustSpan(factor) {
  hideAlert();
  const minMHz = FREQ_MIN_HZ / 1e6;
  const maxMHz = FREQ_MAX_HZ / 1e6;
  const minSpanMHz = 0.05;

  const startMHz = Number.parseFloat(ui.inputStart.value);
  const stopMHz = Number.parseFloat(ui.inputStop.value);

  if (!Number.isFinite(startMHz) || !Number.isFinite(stopMHz) || stopMHz <= startMHz) {
    showAlertKey('alert.invalidSpan');
    return;
  }

  const centerMHz = (startMHz + stopMHz) / 2;
  const currentSpan = stopMHz - startMHz;
  const newSpan = Math.min(maxMHz - minMHz, Math.max(minSpanMHz, currentSpan * factor));
  const halfSpan = newSpan / 2;

  let nextStart = Math.max(minMHz, centerMHz - halfSpan);
  let nextStop = Math.min(maxMHz, centerMHz + halfSpan);

  if (nextStop - nextStart < minSpanMHz) {
    if (nextStart <= minMHz) {
      nextStop = Math.min(maxMHz, minMHz + minSpanMHz);
    } else {
      nextStart = Math.max(minMHz, maxMHz - minSpanMHz);
    }
  }

  ui.inputStart.value = formatMHzInput(nextStart);
  ui.inputStop.value = formatMHzInput(nextStop);
  handleSweepParamChange();
}

/* ==================== Reference Trace (Hold / Clear) & Capture (PNG / Clip) ==================== */

function updateRefUI() {
  const hasRef = Boolean(state.refPoints && state.refPoints.length >= 2);
  ui.btnHoldRef.classList.toggle('active', hasRef);
  ui.btnHoldRef.textContent = hasRef ? t('ref.holdActive') : t('ref.hold');
  ui.btnClearRef.classList.toggle('hidden', !hasRef);
  ui.refStatusPill.classList.toggle('hidden', !hasRef);

  if (hasRef) {
    const f0 = (state.refPoints[0].freqHz / 1e6).toFixed(1);
    const f1 = (state.refPoints[state.refPoints.length - 1].freqHz / 1e6).toFixed(1);
    ui.refStatusPill.textContent = `REF: ${f0}–${f1} MHz (${state.refPoints.length} pts)`;
  }
}

function handleHoldRef() {
  if (state.points.length < 2) return;
  state.refPoints = state.points.slice();
  cartesianChart.setReference(state.refPoints);
  smithChart.setReference(state.refPoints);
  updateRefUI();
}

function handleClearRef() {
  state.refPoints = null;
  cartesianChart.setReference(null);
  smithChart.setReference(null);
  updateRefUI();
}

function showCaptureToast(text, durationMs = 2600) {
  if (state.captureToastTimer) {
    clearTimeout(state.captureToastTimer);
    state.captureToastTimer = null;
  }
  ui.captureToast.textContent = text;
  ui.captureToast.classList.remove('hidden');
  state.captureToastTimer = setTimeout(() => {
    ui.captureToast.classList.add('hidden');
    state.captureToastTimer = null;
  }, durationMs);
}

function getCaptureRenderOpts() {
  const deviceLabel = state.protocol.deviceInfo
    ? `${state.protocol.deviceInfo.modelName} ${state.protocol.deviceInfo.fwString}`
    : state.demoMode
    ? `DEMO (${state.demoProfile})`
    : 'Offline';
  const modeLabel = state.measureMode === 'pc' ? 'PC Raw 0x30' : 'Flash 0x88';

  const resolveCalLabel = (flashFlags) => {
    if (state.measureMode === 'pc') {
      return `CAL: ${state.pcCalStatus}`;
    }
    const parts = [];
    if (flashFlags & DIPS_CAL_FLAG.OSL_VALID) parts.push('OSL');
    if (flashFlags & DIPS_CAL_FLAG.S21_VALID) parts.push('S21');
    if (flashFlags & DIPS_CAL_FLAG.S21_ISOLN) parts.push('ISOLN');
    return parts.length > 0 ? `CAL: ${parts.join('+')}` : 'CAL: NONE';
  };

  if (state.activeTab === 'tune') {
    const tr = state.tuneTracker;
    const sample = tr.lastSample;
    const vswrStr = sample?.s11 ? formatVswr(sample.s11.vswr) : '—';
    const bestStr = Number.isFinite(tr.bestSwr) ? formatVswr(tr.bestSwr) : '—';
    const zStr = sample?.s11 ? formatImpedanceLocalized(sample.s11) : '—';

    return {
      tab: 'tune',
      primaryCanvas: ui.canvasTuneHistory,
      deviceLabel,
      modeLabel: `Tune · ${modeLabel}`,
      calLabel: resolveCalLabel(state.lastFlashFlags),
      startHz: tr.freqHz,
      stopHz: tr.freqHz,
      pointsCount: tr.history.length,
      rangeLabel: `${formatFreqMHz(tr.freqHz, 3)}  ·  ${tr.history.length} pts`,
      dipSummary: `Freq: ${formatFreqMHz(tr.freqHz, 3)}  |  VSWR ${vswrStr}  |  Best ${bestStr}  |  Z ${zStr}`,
      subtitleRight: 'Tune Mode · Z₀ = 50 Ω',
    };
  }

  if (state.activeTab === 'filter') {
    let startHz = state.filterLastRange?.startHz || 13e6;
    let stopHz = state.filterLastRange?.stopHz || 15.4e6;
    if (state.filterPoints.length >= 2) {
      startHz = state.filterPoints[0].freqHz;
      stopHz = state.filterPoints[state.filterPoints.length - 1].freqHz;
    } else {
      try {
        const p = readFilterSweepParams();
        startHz = p.startHz;
        stopHz = p.stopHz;
      } catch {
        // fallback to last range
      }
    }

    const a = state.filterAnalysis;
    let summary = 'No filter sweep data';
    if (a) {
      const parts = [
        getFilterTypeLabel(a.type),
        `IL ${a.insertionLossDb.toFixed(2)} dB`,
      ];
      if (a.fLowHz !== null && a.fHighHz !== null) {
        parts.push(`fL ${(a.fLowHz / 1e6).toFixed(3)} / fH ${(a.fHighHz / 1e6).toFixed(3)} MHz`);
      } else if (a.fHighHz !== null) {
        parts.push(`fH ${(a.fHighHz / 1e6).toFixed(3)} MHz`);
      } else if (a.fLowHz !== null) {
        parts.push(`fL ${(a.fLowHz / 1e6).toFixed(3)} MHz`);
      }
      if (a.bwHz !== null) {
        parts.push(`BW ${formatSpanHz(a.bwHz)}`);
      }
      if (a.centerFreqHz !== null) {
        parts.push(`fc ${(a.centerFreqHz / 1e6).toFixed(3)} MHz`);
      }
      if (a.type === 'band-stop' && a.notchFreqHz !== null) {
        parts.push(`Notch ${(a.notchFreqHz / 1e6).toFixed(3)} MHz`);
      }
      if (a.stopbandDb !== null) {
        parts.push(`Rej ${a.stopbandDb.toFixed(1)} dB`);
      }
      summary = parts.join('  |  ');
    }

    return {
      tab: 'filter',
      primaryCanvas: ui.canvasFilter,
      deviceLabel,
      modeLabel: `Filter · ${modeLabel}`,
      calLabel: resolveCalLabel(state.filterLastFlags || state.lastFlashFlags),
      startHz,
      stopHz,
      pointsCount: state.filterPoints.length,
      dipSummary: summary,
      subtitleRight: 'Filter / S21 · Z₀ = 50 Ω',
    };
  }

  if (state.activeTab === 'cable') {
    let startHz = state.cableLastRange?.startHz || 1e6;
    let stopHz = state.cableLastRange?.stopHz || 50e6;
    if (state.cablePoints.length >= 2) {
      startHz = state.cablePoints[0].freqHz;
      stopHz = state.cablePoints[state.cablePoints.length - 1].freqHz;
    } else {
      try {
        const p = readCableSweepParams();
        startHz = p.startHz;
        stopHz = p.stopHz;
      } catch {
        // fallback
      }
    }

    const a = state.cableAnalysis;
    let summary = 'No cable sweep data';
    if (a) {
      const parts = [];
      if (a.termination !== 'LOADED') {
        parts.push(`L: ${a.lengthMeters.toFixed(2)} m (${a.lengthFeet.toFixed(1)} ft)`);
      }
      parts.push(getCableTermLabel(a.termination));
      parts.push(`VF ${formatVfLabel(a.vf)}`);
      if (a.termination !== 'LOADED' && a.summaryLoss) {
        const fLbl =
          a.summaryLoss.freqMHz >= 10
            ? a.summaryLoss.freqMHz.toFixed(0)
            : a.summaryLoss.freqMHz.toFixed(1);
        const per100 =
          a.summaryLoss.dbPer100m !== null ? ` (${a.summaryLoss.dbPer100m.toFixed(1)} dB/100m)` : '';
        parts.push(`Loss ${a.summaryLoss.lossDb.toFixed(2)} dB @ ${fLbl}M${per100}`);
      }
      if (state.cableZ0Result && state.cableZ0Result.valid) {
        parts.push(`Z0 ${state.cableZ0Result.z0Ohm.toFixed(1)} Ω (${state.cableZ0Result.label})`);
      }
      summary = parts.join('  |  ');
    }

    return {
      tab: 'cable',
      primaryCanvas: ui.canvasCable,
      deviceLabel,
      modeLabel: `Cable · ${modeLabel}`,
      calLabel: resolveCalLabel(state.cableLastFlags || state.lastFlashFlags),
      startHz,
      stopHz,
      pointsCount: state.cablePoints.length,
      dipSummary: summary,
      subtitleRight: 'Cable / Coax · Z₀ = 50 Ω',
    };
  }

  if (state.activeTab === 'choke') {
    let startHz = state.chokeLastRange?.startHz || 1e6;
    let stopHz = state.chokeLastRange?.stopHz || 30e6;
    if (state.chokePoints.length >= 2) {
      startHz = state.chokePoints[0].freqHz;
      stopHz = state.chokePoints[state.chokePoints.length - 1].freqHz;
    } else {
      try {
        const p = readChokeSweepParams();
        startHz = p.startHz;
        stopHz = p.stopHz;
      } catch {
        // fallback
      }
    }

    const a = state.chokeAnalysis;
    let summary = 'No choke sweep data';
    if (a) {
      summary =
        `Peak: ${a.peakAttenDb.toFixed(1)} dB @ ${formatFreqMHz(a.peakFreqHz, 3)}` +
        `  |  |Zcm| ${formatChokeOhm(a.peakZcmOhm)} (${getChokeCharLabel(a.peakCharacter)})` +
        `  |  Passing ≥25 dB: ${a.bandsPassing}/${a.bandsTotal}`;
    }

    return {
      tab: 'choke',
      primaryCanvas: ui.canvasChoke,
      deviceLabel,
      modeLabel: `Choke · ${modeLabel}`,
      calLabel: resolveCalLabel(state.chokeLastFlags || state.lastFlashFlags),
      startHz,
      stopHz,
      pointsCount: state.chokePoints.length,
      dipSummary: summary,
      subtitleRight: 'Choke Check (S21) · Z₀ = 50 Ω',
    };
  }

  if (state.activeTab === 'multiband') {
    const resList = state.mbResults;
    const startHz = resList.length > 0 ? resList[0].startHz : 3.5e6;
    const stopHz = resList.length > 0 ? resList[resList.length - 1].stopHz : 30e6;
    let summary = 'No multi-band scan data';
    if (resList.length > 0) {
      let best = resList[0];
      let goodCnt = 0;
      for (const r of resList) {
        if (r.minVswr < best.minVswr) best = r;
        if (r.status === 'EXCELLENT' || r.status === 'GOOD') goodCnt++;
      }
      summary =
        `Scanned: ${resList.length} bands (${goodCnt} ≤ 2.0:1)` +
        `  |  Best: ${best.bandName} ${formatVswr(best.minVswr)} @ ${formatFreqMHz(best.resFreqHz, 3)}`;
    }

    return {
      tab: 'multiband',
      primaryCanvas: ui.canvasMultiband,
      deviceLabel,
      modeLabel: `Multi-Band · ${modeLabel}`,
      calLabel: resolveCalLabel(state.mbLastFlags || state.lastFlashFlags),
      startHz,
      stopHz,
      pointsCount: resList.length,
      rangeLabel: `${resList.length} bands`,
      dipSummary: summary,
      subtitleRight: 'Multi-Band Scan · Z₀ = 50 Ω',
    };
  }

  let startHz = 0;
  let stopHz = 0;
  if (state.points.length >= 2) {
    startHz = state.points[0].freqHz;
    stopHz = state.points[state.points.length - 1].freqHz;
  } else if (state.lastSweepRange) {
    startHz = state.lastSweepRange.startHz;
    stopHz = state.lastSweepRange.stopHz;
  } else {
    try {
      const p = readSweepParams();
      startHz = p.startHz;
      stopHz = p.stopHz;
    } catch {
      startHz = 50e6;
      stopHz = 500e6;
    }
  }

  let dipSummary = 'No sweep data';
  if (state.analysis && state.analysis.minPoint) {
    const mp = state.analysis.minPoint;
    const { bw20 } = computeSweepBandwidths(state.points);
    const bw20Str = bw20 ? formatBandwidthDisplay(bw20) : '--';
    dipSummary =
      `Dip: ${formatFreqMHz(mp.freqHz, 3)}  |  VSWR ${formatVswr(mp.s11.vswr)}` +
      `  |  RL ${formatDb(mp.s11.returnLossDb, 2)}  |  BW 2.0:1 ${bw20Str}`;
  }

  return {
    tab: 'vna',
    cartesianCanvas: ui.canvasCartesian,
    smithCanvas: ui.canvasSmith,
    deviceLabel,
    modeLabel,
    calLabel: resolveCalLabel(state.lastFlashFlags),
    startHz,
    stopHz,
    pointsCount: state.points.length,
    dipSummary,
    refActive: Boolean(state.refPoints && state.refPoints.length >= 2),
    subtitleRight: 'Web VNA · Z₀ = 50 Ω',
  };
}

async function handleCapturePng() {
  hideAlert();
  try {
    const res = await captureScreenshot(getCaptureRenderOpts());
    showCaptureToast(res.copied ? t('capture.savedCopied') : t('capture.savedOnly'));
  } catch (err) {
    showAlert(err?.message || t('capture.pngError'));
  }
}

function updateRecButtonUI() {
  const supported = isClipRecordingSupported();
  ui.btnCaptureRec.disabled = !supported;
  ui.btnCaptureRec.classList.toggle('recording', state.isRecording);

  if (!supported) {
    ui.btnCaptureRecLabel.textContent = 'REC';
    ui.btnCaptureRec.title = t('capture.recUnsupported');
    return;
  }

  if (state.isRecording) {
    ui.btnCaptureRecLabel.textContent = `REC ${formatRecordingTime(
      state.recElapsedSec
    )} / ${formatRecordingTime(MAX_CLIP_SECONDS)}`;
    ui.btnCaptureRec.title = t('capture.recStopTitle');
  } else {
    ui.btnCaptureRecLabel.textContent = 'REC';
    ui.btnCaptureRec.title = t('capture.recTitle');
  }
}

const clipRecorder = createClipRecorder(getCaptureRenderOpts, {
  onTick(elapsedSec) {
    state.recElapsedSec = elapsedSec;
    updateRecButtonUI();
  },
  onStop({ durationSec, autoStopped }) {
    state.isRecording = false;
    state.recElapsedSec = 0;
    updateRecButtonUI();
    showCaptureToast(
      autoStopped
        ? t('capture.clipAutoSaved')
        : t('capture.clipSaved', { dur: formatRecordingTime(durationSec) }),
      3200
    );
  },
  onError(err) {
    state.isRecording = false;
    state.recElapsedSec = 0;
    updateRecButtonUI();
    showAlertKey('capture.recError', { msg: err?.message || 'Unknown error' });
  },
});

function handleToggleRec() {
  hideAlert();
  if (!isClipRecordingSupported()) return;

  if (clipRecorder.isRecording()) {
    clipRecorder.stop();
    return;
  }

  try {
    state.isRecording = true;
    state.recElapsedSec = 0;
    clipRecorder.start();
    updateRecButtonUI();
  } catch (err) {
    state.isRecording = false;
    state.recElapsedSec = 0;
    updateRecButtonUI();
    showAlertKey('capture.recError', { msg: err?.message || 'Unavailable' });
  }
}

/* ==================== WebSerial DFU Firmware Flasher Modal ==================== */

const dfuState = {
  port: null,
  ready: false,
  statusKey: 'dfu.statusIdle',
  statusKind: 'idle', // 'idle' | 'warn' | 'ready' | 'not-dfu' | 'error'
  deviceInfo: null,
  selectedScreen: null, // 'saa2_28' | 'saa2n_40' (mandatory)
  screenCheck: null,
  mismatchConfirmed: false,
  imageBytes: null,
  validation: null,
  isFlashing: false,
  lastPhase: null,
};

function fmtHex32(val) {
  return Number.isFinite(val) ? `0x${(val >>> 0).toString(16).toUpperCase().padStart(8, '0')}` : '—';
}

function appendDfuLog(line) {
  const now = new Date();
  const stamp = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(
    2,
    '0'
  )}:${String(now.getSeconds()).padStart(2, '0')}`;
  const entry = `[${stamp}] ${line}`;
  ui.dfuLog.textContent = ui.dfuLog.textContent ? `${ui.dfuLog.textContent}\n${entry}` : entry;
  ui.dfuLog.scrollTop = ui.dfuLog.scrollHeight;
}

function setDfuStatus(statusKey, statusKind) {
  dfuState.statusKey = statusKey;
  dfuState.statusKind = statusKind;
  ui.dfuStatusBadge.textContent = t(statusKey);
  ui.dfuStatusBadge.dataset.state = statusKind;
}

function setDfuProgress(percent, bytesSent = 0, totalBytes = 0) {
  const pct = Math.max(0, Math.min(100, Math.round(percent)));
  ui.dfuProgressBar.style.width = `${pct}%`;
  ui.dfuProgressText.textContent =
    totalBytes > 0 ? `${pct}% (${bytesSent.toLocaleString()} / ${totalBytes.toLocaleString()} B)` : `${pct}%`;
}

function updateDfuUI() {
  const supported = SAA2Protocol.isSupported();
  ui.dfuStatusBadge.textContent = t(dfuState.statusKey);
  ui.dfuStatusBadge.dataset.state = dfuState.statusKind;

  ui.btnDfuConnect.disabled = !supported || dfuState.isFlashing;
  ui.btnDfuClose.disabled = dfuState.isFlashing;
  ui.dfuDropzone.classList.toggle('disabled', dfuState.isFlashing);

  // Mandatory screen size selector UI
  const is28 = dfuState.selectedScreen === DFU_SCREEN_MODELS.SAA2_28;
  const is40 = dfuState.selectedScreen === DFU_SCREEN_MODELS.SAA2N_40;
  if (ui.btnDfuScreen28 && ui.btnDfuScreen40) {
    ui.btnDfuScreen28.classList.toggle('active', is28);
    ui.btnDfuScreen28.setAttribute('aria-checked', String(is28));
    ui.btnDfuScreen28.disabled = dfuState.isFlashing;
    ui.btnDfuScreen40.classList.toggle('active', is40);
    ui.btnDfuScreen40.setAttribute('aria-checked', String(is40));
    ui.btnDfuScreen40.disabled = dfuState.isFlashing;
  }
  if (ui.dfuScreenHint) {
    ui.dfuScreenHint.classList.toggle('hidden', Boolean(dfuState.selectedScreen));
  }

  // Re-evaluate screen/filename hardware guard
  const filename = dfuState.validation?.filename || '';
  const screenCheck = checkFirmwareScreenMatch(dfuState.selectedScreen, filename);
  dfuState.screenCheck = screenCheck;

  const hasMismatch = Boolean(
    dfuState.validation && dfuState.validation.valid && dfuState.selectedScreen && screenCheck.mismatch
  );
  if (ui.dfuHwWarning && ui.dfuHwWarningText && ui.dfuHwConfirm) {
    ui.dfuHwWarning.classList.toggle('hidden', !hasMismatch);
    ui.dfuHwConfirm.checked = Boolean(dfuState.mismatchConfirmed);
    ui.dfuHwConfirm.disabled = dfuState.isFlashing;
    if (hasMismatch) {
      const warnKey =
        screenCheck.reason === 'EXPECTED_SAA2N'
          ? 'dfu.mismatchExpected40'
          : 'dfu.mismatchUnexpected40';
      ui.dfuHwWarningText.textContent = t(warnKey, { name: filename });
    }
  }

  const imageValid = Boolean(dfuState.validation && dfuState.validation.valid);
  const screenGuardOk = Boolean(dfuState.selectedScreen) && (!hasMismatch || dfuState.mismatchConfirmed);
  ui.btnDfuFlash.disabled = !dfuState.ready || !imageValid || !screenGuardOk || dfuState.isFlashing;
  ui.btnDfuFlash.textContent = dfuState.isFlashing ? t('dfu.flashingBtn') : t('dfu.flashBtn');

  if (dfuState.validation) {
    ui.dfuFileValid.textContent = dfuState.validation.valid
      ? t('dfu.validOk')
      : t('dfu.validInvalid');
    ui.dfuFileValid.dataset.state = dfuState.validation.valid ? 'ok' : 'error';
  }

  if (dfuState.deviceInfo) {
    ui.dfuDeviceInfo.textContent = `${dfuState.deviceInfo.hwName} · 0xF0=0x${dfuState.deviceInfo.deviceVariant
      .toString(16)
      .padStart(2, '0')} · 0xF3=0x${dfuState.deviceInfo.fwMajor.toString(16).padStart(2, '0')}`;
    ui.dfuDeviceInfo.classList.remove('hidden');
  } else {
    ui.dfuDeviceInfo.classList.add('hidden');
  }
}

function handleDfuSelectScreen(screenModel) {
  if (dfuState.isFlashing) return;
  if (dfuState.selectedScreen !== screenModel) {
    dfuState.selectedScreen = screenModel;
    dfuState.mismatchConfirmed = false;
    updateDfuUI();
  }
}

function openDfuModal() {
  closeHelpModal();
  ui.modalFlash.classList.remove('hidden');
  if (!ui.dfuLog.textContent) {
    appendDfuLog(t('dfu.logOpen'));
  }
  updateDfuUI();
}

const MANUAL_URLS = Object.freeze({
  en: 'https://github.com/Juanvelo/SAA2-DipStick/blob/main/docs/USER_MANUAL_EN.md',
  es: 'https://github.com/Juanvelo/SAA2-DipStick/blob/main/docs/USER_MANUAL_ES.md',
});

function updateHelpManualLink() {
  if (!ui.linkHelpManual) return;
  const lang = getLang();
  ui.linkHelpManual.href = lang === 'es' ? MANUAL_URLS.es : MANUAL_URLS.en;
}

function openHelpModal() {
  if (dfuState.isFlashing) return;
  updateHelpManualLink();
  ui.modalHelp.classList.remove('hidden');
}

function closeHelpModal() {
  if (!ui.modalHelp) return;
  ui.modalHelp.classList.add('hidden');
}

async function closeDfuModal() {
  if (dfuState.isFlashing) return;
  ui.modalFlash.classList.add('hidden');
  if (dfuState.port) {
    const portToClose = dfuState.port;
    dfuState.port = null;
    dfuState.ready = false;
    dfuState.deviceInfo = null;
    setDfuStatus('dfu.statusIdle', 'idle');
    await closeDfuPort(portToClose);
    updateDfuUI();
  }
}

async function handleDfuConnect() {
  if (dfuState.isFlashing) return;

  // Cleanly disconnect active VNA session before probing DFU port
  if (state.protocol.connected) {
    appendDfuLog(t('dfu.logDisconnectingVna'));
    await stopAnySweep();
    await stopTuneLoop();
    await stopFilterSweep();
    await stopCableSweep();
    await stopChokeSweep();
    await stopMbScan();
    await state.protocol.disconnect();
    updateConnectionUI(false);
  }

  if (dfuState.port) {
    await closeDfuPort(dfuState.port);
    dfuState.port = null;
    dfuState.ready = false;
    dfuState.deviceInfo = null;
  }

  setDfuStatus('dfu.statusProbing', 'warn');
  updateDfuUI();

  let port;
  try {
    port = await requestDfuPort();
  } catch (err) {
    setDfuStatus('dfu.statusIdle', 'idle');
    if (!err || err.code !== 'USER_CANCELLED') {
      appendDfuLog(t('dfu.logConnectErr', { msg: err?.message || 'Unknown error' }));
    }
    updateDfuUI();
    return;
  }

  try {
    const info = await probeBootloader(port);
    dfuState.deviceInfo = info;

    if (info.isBootloader) {
      dfuState.port = port;
      dfuState.ready = true;
      setDfuStatus('dfu.statusReady', 'ready');
      appendDfuLog(
        t('dfu.logProbeOk', {
          hw: info.hwName,
          proto: info.protocolVersion,
        })
      );
    } else {
      dfuState.port = null;
      dfuState.ready = false;
      setDfuStatus('dfu.statusNotDfu', 'not-dfu');
      appendDfuLog(
        t('dfu.logNotDfu', {
          major: info.fwMajor.toString(16).toUpperCase().padStart(2, '0'),
        })
      );
    }
  } catch (err) {
    dfuState.port = null;
    dfuState.ready = false;
    dfuState.deviceInfo = null;
    setDfuStatus('dfu.statusIdle', 'error');
    appendDfuLog(t('dfu.logConnectErr', { msg: err?.message || 'Probe failed' }));
  } finally {
    updateDfuUI();
  }
}

async function handleDfuFile(file) {
  if (!file || dfuState.isFlashing) return;

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const result = await validateFirmwareImage(bytes, file.name);
    dfuState.imageBytes = result.valid ? bytes : null;
    dfuState.validation = result;
    dfuState.mismatchConfirmed = false;

    ui.dfuFileCard.classList.remove('hidden');
    ui.dfuFileName.textContent = result.filename || file.name;
    ui.dfuFileSize.textContent = `${result.size.toLocaleString()} B (${(result.size / 1024).toFixed(
      1
    )} KB)`;
    ui.dfuFileSha.textContent = result.sha256Short || '—';
    ui.dfuFileSha.title = result.sha256 || '';
    ui.dfuFileSp.textContent = fmtHex32(result.initialSP);
    ui.dfuFileReset.textContent = fmtHex32(result.resetVector);

    if (result.valid) {
      appendDfuLog(
        t('dfu.logFileValid', {
          name: result.filename,
          size: result.size.toLocaleString(),
          sha: result.sha256Short,
        })
      );
    } else {
      appendDfuLog(
        t('dfu.logFileInvalid', {
          name: result.filename,
          reasons: result.errors.join(' '),
        })
      );
    }
  } catch (err) {
    dfuState.imageBytes = null;
    dfuState.validation = null;
    appendDfuLog(t('dfu.logFileInvalid', { name: file.name, reasons: err?.message || 'Read error' }));
  } finally {
    updateDfuUI();
  }
}

async function handleDfuFlash() {
  const hasMismatch = Boolean(dfuState.screenCheck && dfuState.screenCheck.mismatch);
  if (
    dfuState.isFlashing ||
    !dfuState.ready ||
    !dfuState.port ||
    !dfuState.imageBytes ||
    !dfuState.selectedScreen ||
    (hasMismatch && !dfuState.mismatchConfirmed)
  ) {
    return;
  }

  const port = dfuState.port;
  const image = dfuState.imageBytes;
  dfuState.isFlashing = true;
  dfuState.lastPhase = null;
  setDfuStatus('dfu.statusFlashing', 'warn');
  setDfuProgress(0, 0, image.byteLength);
  appendDfuLog(t('dfu.logStartFlash', { size: image.byteLength.toLocaleString() }));
  updateDfuUI();

  try {
    const res = await flashFirmware(
      port,
      image,
      ({ phase, bytesSent, totalBytes, percent }) => {
        setDfuProgress(percent, bytesSent, totalBytes);
        if (phase === 'rebooting' && dfuState.lastPhase !== 'rebooting') {
          dfuState.lastPhase = 'rebooting';
          appendDfuLog(t('dfu.logRebooting'));
        }
      }
    );

    dfuState.port = null;
    dfuState.ready = false;
    setDfuStatus('dfu.statusDone', 'ready');
    setDfuProgress(100, res.bytesWritten, res.bytesWritten);
    appendDfuLog(t('dfu.logDone', { bytes: res.bytesWritten.toLocaleString() }));
  } catch (err) {
    dfuState.port = null;
    dfuState.ready = false;
    setDfuStatus('dfu.statusIdle', 'error');
    appendDfuLog(t('dfu.logFlashErr', { msg: err?.message || 'Flash failed' }));
  } finally {
    dfuState.isFlashing = false;
    updateDfuUI();
  }
}

if (typeof navigator !== 'undefined' && navigator.serial && navigator.serial.addEventListener) {
  navigator.serial.addEventListener('disconnect', (event) => {
    if (dfuState.port && event.target === dfuState.port && !dfuState.isFlashing) {
      const lostPort = dfuState.port;
      dfuState.port = null;
      dfuState.ready = false;
      dfuState.deviceInfo = null;
      closeDfuPort(lostPort).catch(() => {});
      setDfuStatus('dfu.statusIdle', 'error');
      appendDfuLog(t('dfu.logUnplugged'));
      updateDfuUI();
    }
  });
}

/* ==================== Physical Disconnect & Events ==================== */

state.protocol.onDisconnect = () => {
  state.liveMode = false;
  state.tuneRunning = false;
  state.filterLiveMode = false;
  state.cableLiveMode = false;
  state.chokeLiveMode = false;
  state.mbScanning = false;
  state.abortSweep = false;
  state.filterAbortSweep = false;
  state.cableAbortSweep = false;
  state.chokeAbortSweep = false;
  state.mbAbortFlag = false;
  state.restartLivePending = false;
  state.filterRestartLive = false;
  state.cableRestartLive = false;
  state.chokeRestartLive = false;
  if (state.sweepAbort) state.sweepAbort.abort();
  if (state.tuneAbort) state.tuneAbort.abort();
  if (state.filterSweepAbort) state.filterSweepAbort.abort();
  if (state.cableSweepAbort) state.cableSweepAbort.abort();
  if (state.chokeSweepAbort) state.chokeSweepAbort.abort();
  if (state.mbAbortCtrl) state.mbAbortCtrl.abort();
  updateConnectionUI(false);
  showAlertKey('alert.disconnected');
};

ui.btnConnect.addEventListener('click', toggleConnect);
ui.btnDemo.addEventListener('click', () => setDemoMode(!state.demoMode));
ui.selectDemoProfile.addEventListener('change', handleDemoProfileChange);
ui.tabVna.addEventListener('click', () => switchTab('vna'));
ui.tabTune.addEventListener('click', () => switchTab('tune'));
ui.tabFilter.addEventListener('click', () => switchTab('filter'));
ui.tabCable.addEventListener('click', () => switchTab('cable'));
ui.tabChoke.addEventListener('click', () => switchTab('choke'));
ui.tabMultiband.addEventListener('click', () => switchTab('multiband'));

ui.chokeBtnSingle.addEventListener('click', handleChokeSingleScan);
ui.chokeBtnLive.addEventListener('click', toggleChokeLiveSweep);
ui.chokeBtnStop.addEventListener('click', handleChokeStopSweep);
ui.chokeViewAtten.addEventListener('click', () => setChokeViewMode('atten'));
ui.chokeViewZcm.addEventListener('click', () => setChokeViewMode('zcm'));
ui.chokeBtnExportS2P.addEventListener('click', handleChokeExportS2P);
ui.chokeBtnExportCsv.addEventListener('click', handleChokeExportCsv);
ui.chokeBtnDemoSwitch.addEventListener('click', () => {
  ui.selectDemoProfile.value = 'choke';
  handleDemoProfileChange();
});
for (const input of [
  ui.chokeInputStart,
  ui.chokeInputStop,
  ui.chokeSelectPoints,
  ui.chokeSelectAvg,
]) {
  input.addEventListener('change', handleChokeParamChange);
}
for (const input of [ui.chokeInputStart, ui.chokeInputStop]) {
  input.addEventListener('input', () => {
    syncChokePresetUI();
    chokeChart.clearPin();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && isSourceReady() && !state.chokeLiveMode && !state.chokeIsSweeping) {
      syncChokePresetUI();
      chokeChart.clearPin();
      handleChokeSingleScan();
    }
  });
}
for (const btn of ui.chokePresetBtns) {
  btn.addEventListener('click', () => {
    ui.chokeInputStart.value = btn.dataset.start;
    ui.chokeInputStop.value = btn.dataset.stop;
    handleChokeParamChange();
  });
}

for (const btn of ui.mbGroupBtns) {
  btn.addEventListener('click', () => applyMbGroupPreset(btn.dataset.group));
}
ui.mbBtnClearBands.addEventListener('click', handleMbClearBands);
ui.mbBtnClearResults.addEventListener('click', handleMbClearResults);
ui.mbBtnScan.addEventListener('click', handleMbStartScan);
ui.mbBtnStop.addEventListener('click', stopMbScan);
ui.mbBtnExportCsv.addEventListener('click', handleMbExportCsv);
ui.mbBtnDemoSwitch.addEventListener('click', () => {
  ui.selectDemoProfile.value = 'multiband';
  handleDemoProfileChange();
});

ui.cableBtnSingle.addEventListener('click', handleCableSingleScan);
ui.cableBtnLive.addEventListener('click', toggleCableLiveSweep);
ui.cableBtnStop.addEventListener('click', handleCableStopSweep);
ui.cableSelectVf.addEventListener('change', handleCableVfChange);
ui.cableInputCustomVf.addEventListener('change', handleCableVfChange);
ui.cableInputCustomVf.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') handleCableVfChange();
});
ui.cableBtnCalcVf.addEventListener('click', handleCableCalcVf);
ui.cableInputKnownLen.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') handleCableCalcVf();
});
ui.cableBtnZ0Open.addEventListener('click', () => handleCableCaptureZ0Step('open'));
ui.cableBtnZ0Short.addEventListener('click', () => handleCableCaptureZ0Step('short'));
ui.cableBtnZ0Reset.addEventListener('click', handleCableResetZ0);
ui.cableBtnExportS1P.addEventListener('click', handleCableExportS1P);
ui.cableBtnExportCsv.addEventListener('click', handleCableExportCsv);
ui.cableViewLoss.addEventListener('click', () => setCableViewMode('loss'));
ui.cableViewPhase.addEventListener('click', () => setCableViewMode('phase'));
ui.cableBtnDemoSwitch.addEventListener('click', () => {
  ui.selectDemoProfile.value = 'coax';
  handleDemoProfileChange();
});
for (const input of [
  ui.cableInputStart,
  ui.cableInputStop,
  ui.cableSelectPoints,
  ui.cableSelectAvg,
]) {
  input.addEventListener('change', handleCableParamChange);
}
for (const input of [ui.cableInputStart, ui.cableInputStop]) {
  input.addEventListener('input', () => {
    syncCablePresetUI();
    cableChart.clearPin();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && isSourceReady() && !state.cableLiveMode && !state.cableIsSweeping) {
      syncCablePresetUI();
      cableChart.clearPin();
      handleCableSingleScan();
    }
  });
}
for (const btn of ui.cablePresetBtns) {
  btn.addEventListener('click', () => {
    ui.cableInputStart.value = btn.dataset.start;
    ui.cableInputStop.value = btn.dataset.stop;
    handleCableParamChange();
  });
}

ui.filterBtnSingle.addEventListener('click', handleFilterSingleScan);
ui.filterBtnLive.addEventListener('click', toggleFilterLiveSweep);
ui.filterBtnStop.addEventListener('click', handleFilterStopSweep);
ui.filterShowS11.addEventListener('change', () => {
  filterChart.setShowS11(ui.filterShowS11.checked);
});
ui.filterBtnExportS2P.addEventListener('click', handleFilterExportS2P);
ui.filterBtnExportCsv.addEventListener('click', handleFilterExportCsv);
ui.filterBtnDemoSwitch.addEventListener('click', () => {
  ui.selectDemoProfile.value = 'filter';
  handleDemoProfileChange();
});
for (const input of [
  ui.filterInputStart,
  ui.filterInputStop,
  ui.filterSelectPoints,
  ui.filterSelectAvg,
]) {
  input.addEventListener('change', handleFilterParamChange);
}
for (const input of [ui.filterInputStart, ui.filterInputStop]) {
  input.addEventListener('input', () => {
    syncFilterPresetUI();
    filterChart.clearPin();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && isSourceReady() && !state.filterLiveMode && !state.filterIsSweeping) {
      syncFilterPresetUI();
      filterChart.clearPin();
      handleFilterSingleScan();
    }
  });
}
for (const btn of ui.filterPresetBtns) {
  btn.addEventListener('click', () => {
    ui.filterInputStart.value = btn.dataset.start;
    ui.filterInputStop.value = btn.dataset.stop;
    handleFilterParamChange();
  });
}

ui.tuneBtnDown.addEventListener('click', () => handleTuneStep(-1));
ui.tuneBtnUp.addEventListener('click', () => handleTuneStep(1));
ui.tuneSelectStep.addEventListener('change', () => {
  const stepHz = Number.parseFloat(ui.tuneSelectStep.value);
  state.tuneTracker.setStep(stepHz);
});
ui.tuneInputMHz.addEventListener('change', () => {
  const mhz = Number.parseFloat(ui.tuneInputMHz.value);
  if (Number.isFinite(mhz) && mhz > 0) {
    setTuneFrequencyMHz(mhz);
  } else {
    ui.tuneInputMHz.value = formatMHzInput(state.tuneTracker.freqHz / 1e6);
  }
});
ui.tuneInputMHz.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const mhz = Number.parseFloat(ui.tuneInputMHz.value);
    if (Number.isFinite(mhz) && mhz > 0) setTuneFrequencyMHz(mhz);
  }
});
ui.tuneBtnUseDip.addEventListener('click', handleTuneUseDip);
ui.tuneBtnToggle.addEventListener('click', toggleTuneRunning);
ui.tuneBtnResetBest.addEventListener('click', handleTuneResetBest);
ui.tuneBtnClearHistory.addEventListener('click', handleTuneClearHistory);

ui.btnFlashFw.addEventListener('click', openDfuModal);
ui.btnDfuClose.addEventListener('click', closeDfuModal);
ui.modalFlash.addEventListener('click', (e) => {
  if (e.target === ui.modalFlash) closeDfuModal();
});
ui.btnHelp.addEventListener('click', openHelpModal);
ui.btnHelpClose.addEventListener('click', closeHelpModal);
ui.modalHelp.addEventListener('click', (e) => {
  if (e.target === ui.modalHelp) closeHelpModal();
});
window.addEventListener('keydown', (e) => {
  const dfuModalOpen = !ui.modalFlash.classList.contains('hidden');
  const helpModalOpen = !ui.modalHelp.classList.contains('hidden');
  if (e.key === 'Escape') {
    if (helpModalOpen) {
      closeHelpModal();
    } else if (dfuModalOpen) {
      closeDfuModal();
    } else if (state.activeTab === 'vna' && state.pinnedIndex !== null) {
      handlePinIndex(null);
    } else if (state.activeTab === 'filter') {
      filterChart.clearPin();
    } else if (state.activeTab === 'cable') {
      cableChart.clearPin();
    } else if (state.activeTab === 'choke') {
      chokeChart.clearPin();
    }
    return;
  }

  if (dfuModalOpen || helpModalOpen) return;

  // Ignore global shortcuts when typing inside inputs, selects, or editable fields
  const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || e.target?.isContentEditable) {
    return;
  }

  if (state.activeTab === 'choke') {
    if (e.key === ' ' || e.code === 'Space') {
      if (!isSourceReady()) return;
      e.preventDefault();
      if (state.chokeLiveMode || state.chokeIsSweeping) {
        handleChokeStopSweep();
      } else {
        toggleChokeLiveSweep();
      }
    }
    return;
  }

  if (state.activeTab === 'multiband') {
    if (e.key === ' ' || e.code === 'Space') {
      if (!isSourceReady()) return;
      e.preventDefault();
      if (state.mbScanning) stopMbScan();
      else handleMbStartScan();
    }
    return;
  }

  if (state.activeTab === 'cable') {
    if (e.key === ' ' || e.code === 'Space') {
      if (!isSourceReady()) return;
      e.preventDefault();
      if (state.cableLiveMode || state.cableIsSweeping) {
        handleCableStopSweep();
      } else {
        toggleCableLiveSweep();
      }
    }
    return;
  }

  if (state.activeTab === 'filter') {
    if (e.key === ' ' || e.code === 'Space') {
      if (!isSourceReady()) return;
      e.preventDefault();
      if (state.filterLiveMode || state.filterIsSweeping) {
        handleFilterStopSweep();
      } else {
        toggleFilterLiveSweep();
      }
    }
    return;
  }

  if (state.activeTab === 'tune') {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      handleTuneStep(1);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      handleTuneStep(-1);
      return;
    }
    if (e.key === ' ' || e.code === 'Space') {
      if (!isSourceReady()) return;
      e.preventDefault();
      toggleTuneRunning();
      return;
    }
    return;
  }

  if (e.key === ' ' || e.code === 'Space') {
    if (!isSourceReady()) return;
    e.preventDefault();
    if (state.liveMode || state.isSweeping) {
      handleStopSweep();
    } else {
      toggleLiveSweep();
    }
    return;
  }

  if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && state.points.length > 0) {
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    const delta = e.key === 'ArrowRight' ? step : -step;
    const base =
      state.pinnedIndex !== null
        ? state.pinnedIndex
        : state.hoverIndex !== null
        ? state.hoverIndex
        : state.analysis && state.analysis.minIndex >= 0
        ? state.analysis.minIndex
        : 0;
    const nextIdx = Math.max(0, Math.min(state.points.length - 1, base + delta));
    state.pinnedIndex = nextIdx;
    state.hoverIndex = null;
    syncCursorViews();
  }
});
ui.btnDfuConnect.addEventListener('click', handleDfuConnect);
ui.btnDfuFlash.addEventListener('click', handleDfuFlash);
ui.btnDfuScreen28.addEventListener('click', () => handleDfuSelectScreen(DFU_SCREEN_MODELS.SAA2_28));
ui.btnDfuScreen40.addEventListener('click', () => handleDfuSelectScreen(DFU_SCREEN_MODELS.SAA2N_40));
ui.dfuHwConfirm.addEventListener('change', () => {
  dfuState.mismatchConfirmed = Boolean(ui.dfuHwConfirm.checked);
  updateDfuUI();
});
ui.btnVnaResetZoom.addEventListener('click', () => cartesianChart.resetZoom());
ui.btnFilterResetZoom.addEventListener('click', () => filterChart.resetZoom());

ui.dfuDropzone.addEventListener('click', () => {
  if (!dfuState.isFlashing) ui.dfuFileInput.click();
});
ui.dfuDropzone.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && !dfuState.isFlashing) {
    e.preventDefault();
    ui.dfuFileInput.click();
  }
});
ui.dfuFileInput.addEventListener('change', (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (file) handleDfuFile(file);
});
ui.dfuDropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (!dfuState.isFlashing) ui.dfuDropzone.classList.add('dragover');
});
ui.dfuDropzone.addEventListener('dragleave', () => {
  ui.dfuDropzone.classList.remove('dragover');
});
ui.dfuDropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  ui.dfuDropzone.classList.remove('dragover');
  if (dfuState.isFlashing) return;
  const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (file) handleDfuFile(file);
});

ui.btnLang.addEventListener('click', () => {
  setLang(getLang() === 'en' ? 'es' : 'en');
});
onLangChange(refreshDynamicLocale);

ui.btnModeFlash.addEventListener('click', () => switchMeasureMode('flash'));
ui.btnModePc.addEventListener('click', () => switchMeasureMode('pc'));
ui.btnSingle.addEventListener('click', handleSingleScan);
ui.btnLive.addEventListener('click', toggleLiveSweep);
ui.btnStop.addEventListener('click', handleStopSweep);
ui.alertClose.addEventListener('click', hideAlert);

ui.btnUnpin.addEventListener('click', () => handlePinIndex(null));
ui.btnSpanNarrow.addEventListener('click', () => adjustSpan(0.5));
ui.btnSpanWide.addEventListener('click', () => adjustSpan(2));

for (const key of Object.keys(ui.soltStepBtns)) {
  ui.soltStepBtns[key].addEventListener('click', () => captureSoltStandard(key));
}
ui.btnCalApply.addEventListener('click', handleApplySolt);
ui.btnCalReset.addEventListener('click', handleResetSolt);
ui.btnCalSave.addEventListener('click', handleSaveProfile);
ui.selectCalProfile.addEventListener('change', handleSelectProfile);
ui.btnCalDelete.addEventListener('click', handleDeleteProfile);
ui.btnCalExport.addEventListener('click', handleExportProfileJson);
ui.btnCalImport.addEventListener('click', () => ui.inputCalFile.click());
ui.inputCalFile.addEventListener('change', handleImportProfileFile);

ui.btnExportS1P.addEventListener('click', () => handleExportTouchstone('s1p'));
ui.btnExportS2P.addEventListener('click', () => handleExportTouchstone('s2p'));
ui.btnExportCsv.addEventListener('click', handleExportCsv);
ui.btnHoldRef.addEventListener('click', handleHoldRef);
ui.btnClearRef.addEventListener('click', handleClearRef);
ui.btnToggleBands.addEventListener('click', () => {
  state.showBands = saveShowBands(!state.showBands);
  updateBandControlsUI();
});
ui.selectItuRegion.addEventListener('change', () => {
  state.ituRegion = saveItuRegion(ui.selectItuRegion.value);
  updateBandControlsUI();
  chokeChart.setItuRegion(state.ituRegion);
  if (state.chokePoints.length >= 2) {
    state.chokeAnalysis = analyzeChokeS21(state.chokePoints, 50, state.ituRegion);
    renderChokeMetricsUI();
    chokeChart.setData(state.chokePoints, state.chokeAnalysis, state.chokeLastRange);
  }
  renderMbBandCheckboxes();
});
ui.btnTheme.addEventListener('click', () => {
  applyTheme(state.theme === 'daylight' ? 'dark' : 'daylight');
});
ui.inputTargetMHz.addEventListener('input', () => {
  if (state.analysis && state.analysis.minPoint) {
    const refined = refineDipFrequency(state.points, state.analysis.minIndex);
    const displayHz = Number.isFinite(refined) ? refined : state.analysis.minPoint.freqHz;
    updateTrimHintUI(displayHz, state.points);
  } else {
    updateTrimHintUI(NaN, []);
  }
});
ui.btnCapturePng.addEventListener('click', handleCapturePng);
ui.btnCaptureRec.addEventListener('click', handleToggleRec);

for (const input of [ui.inputStart, ui.inputStop, ui.selectPoints, ui.selectAvg]) {
  input.addEventListener('change', handleSweepParamChange);
}

for (const input of [ui.inputStart, ui.inputStop]) {
  input.addEventListener('input', syncActivePresetUI);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && isSourceReady() && !state.liveMode && !state.isSweeping) {
      syncActivePresetUI();
      handleSingleScan();
    }
  });
}

for (const btn of ui.presetBtns) {
  btn.addEventListener('click', () => {
    ui.inputStart.value = btn.dataset.start;
    ui.inputStop.value = btn.dataset.stop;
    handleSweepParamChange();
  });
}

function updateTraceVisibility() {
  cartesianChart.setVisibleTraces({
    vswr: ui.traceVswr.checked,
    s11: ui.traceS11.checked,
    s21: ui.traceS21.checked,
  });
}

ui.traceVswr.addEventListener('change', updateTraceVisibility);
ui.traceS11.addEventListener('change', updateTraceVisibility);
ui.traceS21.addEventListener('change', updateTraceVisibility);

window.addEventListener('beforeunload', () => {
  if (clipRecorder.isRecording()) {
    clipRecorder.stop();
  }
  if (state.protocol.connected) {
    state.protocol.disconnect().catch(() => {});
  }
});

/* ==================== Startup & PWA Support ==================== */

function init() {
  applyTranslations();
  applyTheme(loadSavedTheme());

  if (!SAA2Protocol.isSupported()) {
    ui.btnConnect.disabled = true;
    showAlertKey('alert.noWebSerial');
  }

  refreshProfileDropdown();
  updateModeUI();
  updateTabsHintUI();
  updateHelpManualLink();
  updateControlsAvailability();
  updateExportButtons();
  updateRefUI();
  updateBandControlsUI();
  updateVnaZoomUI();
  updateFilterZoomUI();
  syncActivePresetUI();
  syncFilterPresetUI();
  syncCableVfUI();
  syncCablePresetUI();
  syncChokePresetUI();
  renderMbBandCheckboxes();
  updateRecButtonUI();
  renderTuneUI();
  renderFilterMetricsUI();
  updateFilterNoticesUI();
  renderCableMetricsUI();
  updateCableNoticesUI();
  renderChokeMetricsUI();
  updateChokeNoticesUI();
  renderMbTableUI();
  updateMbNoticesUI();

  try {
    const { startHz, stopHz } = readSweepParams();
    cartesianChart.setData([], null, { startHz, stopHz });
  } catch {
    cartesianChart.render();
  }
  smithChart.render();
  filterChart.setData([], null, state.filterLastRange);
  cableChart.setData([], null, state.cableLastRange);
  chokeChart.setItuRegion(state.ituRegion);
  chokeChart.setData([], null, state.chokeLastRange);
  multiBandChart.setResults([]);

  if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
}

init();
