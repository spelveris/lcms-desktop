/**
 * Main application logic for LC-MS Desktop Frontend.
 * Handles UI interactions, state management, and orchestrates API calls + chart rendering.
 */

// api and charts are loaded as global objects from their script tags

// ===== Application State =====
const CUSTOM_MOUNTS_STORAGE_KEY = 'lcms-custom-mounts';
const RUN_ROUTER_STORAGE_KEY = 'lcms-run-router-settings';
const RUN_ROUTER_LOG_STORAGE_KEY = 'lcms-run-router-recent-log';
const RUN_ROUTER_DEFAULT_MONITOR_LOOKBACK_DAYS = 7;
const DEFAULT_DECONV_NOISE_CUTOFF = 1000.0;
const DEFAULT_DECONV_LOW_MASS_DA = 500.0;
const DEFAULT_DECONV_HIGH_MASS_DA = 50000.0;
const DECONV_EXPERT_DEFAULTS = {
  minCharge: 1,
  maxCharge: 50,
  minIons: 3,
  mwAgreePct: 0.05,
  contigMin: 3,
  abundancePct: 5,
  envelopePct: 50,
  fwhm: 0.6,
  minInputMz: 100,
  massLow: '',
  massHigh: '',
  noiseCutoff: '',
  monoisotopic: false,
  mwAlgorithm: 'apex',
};

const state = {
  currentPath: localStorage.getItem('lcms-browse-path') || '/',
  systemVolumes: [],
  personalFolder: null,
  showVolumeShortcuts: false,
  volumesRequestId: 0,
  customMountPaths: loadStoredCustomMounts(),
  runRouterSettings: loadStoredRunRouterSettings(),
  runRouterRecentLog: loadStoredRunRouterRecentLog(),
  runRouterBackendLogPath: '',
  deconvInteractionMode: localStorage.getItem('lcms-deconv-interaction-mode') || 'deconvolute',
  selectedFiles: JSON.parse(localStorage.getItem('lcms-selected-files') || '[]'),
  loadedSamples: {},      // path -> sample metadata
  mzTargets: JSON.parse(localStorage.getItem('lcms-mz-targets') || '[]'),
  sortMode: 'date-desc',
  singleSampleData: null,
  singleLoadInFlight: false,
  singleSpectrumSelections: {},
  backgroundSubtractionData: null,
  backgroundSubtractInFlight: false,
  backgroundSubtractionSpectrumSelections: {},
  progressionData: null,
  progressionLoadInFlight: false,
  uptakeAssayData: null,
  uptakeAssayEntries: {},
  uptakeAssayLoadInFlight: false,
  eicBatchData: null,
  eicBatchOriginalData: null,
  deconvResults: null,
  deconvDisplayComponents: [],
  deconvSamplePath: null,
  deconvTimeRange: null,
  deconvIonSelectionObjectUrl: null,
  deconvDenseProfileRenderId: 0,
  deconvDenseViewMode: 'focus',
  deconvAutoRunSignature: '',
  deconvAutoRunInFlight: false,
  deconvWindowEditTimer: null,
  deconvWindowEditRunId: 0,
  deconvContextLoadId: 0,
  deconvSelectedComponentIndex: null,
  deconvDragSelectionInFlight: false,
  progressionAssignments: {},
  masscalcData: null,
  masscalcFigureUrls: { main: null, clean: null },
  batchDeconvData: null,
  batchDeconvPreviewUrls: {},
  batchDeconvTicCache: {},
  batchDeconvAutoRunSignature: '',
  batchDeconvAutoRunInFlight: false,
  eicCollapsedSections: {},
  timeChangeMSData: null,
  timeChangeUvWavelength: null,
  timeChangeAverageReplicates: false,
  timeChangeReplicateAssignments: {},
  timeChangeReplicateCache: null,
  sequenceModSelectedIndices: [149],
  sequenceModActiveIndex: 149,
  sequenceModReplacementMode: 'standard',
  sequenceModCustomMods: {},
  browseItems: [],
  fileSearchQuery: '',
  fileSearchResults: [],
  fileSearchScopePath: '',
  fileSearchInFlight: false,
  fileSearchError: '',
  fileSearchTruncated: false,
  fileSearchRequestId: 0,
  fileSearchDebounceId: null,
  watchInterval: null,
  watchKnownPaths: new Set(),
  runRouterResults: [],
  runRouterSummary: null,
  runRouterInterval: null,
  runRouterCycleInFlight: false,
  singleSketcher: null,
  singleSketcherType: '',
  singleSketcherWheelGuardBound: false,
  singleSketcherWheelHandler: null,
  emptyQuoteIndexes: {},
};

const FILE_BROWSER_SEARCH_MIN_CHARS = 2;
const FILE_BROWSER_SEARCH_DEBOUNCE_MS = 250;
const FILE_BROWSER_SEARCH_LIMIT = 200;
const DECONV_DISPLAY_TOP_N = 5;
const NPG_COLOR_PALETTE = [
  '#E64B35',
  '#4DBBD5',
  '#00A087',
  '#3C5488',
  '#F39B7F',
  '#8491B4',
  '#91D1C2',
  '#DC0000',
  '#7E6148',
  '#B09C85',
];

const PROTON_MASS = 1.007276466812;
const ADDUCT_SPECS = {
  '[M+H]+': { delta: PROTON_MASS, charge: 1 },
  '[M+Na]+': { delta: 22.989218, charge: 1 },
  '[M+K]+': { delta: 38.963158, charge: 1 },
  '[M+2H]2+': { delta: 2 * PROTON_MASS, charge: 2 },
  '[M-H]-': { delta: -PROTON_MASS, charge: -1 },
  '[M-2H]2-': { delta: -2 * PROTON_MASS, charge: -2 },
};

const FALLBACK_EMPTY_QUOTES = [
  { text: 'Data reveals patterns only after you ask a sharp question.', author: 'LCMS Desktop' },
  { text: 'Good analysis starts with a clean baseline and a clear hypothesis.', author: 'LCMS Desktop' },
  { text: 'Measure twice, deconvolute once.', author: 'LCMS Desktop' },
];

function loadStoredCustomMounts() {
  try {
    const raw = JSON.parse(localStorage.getItem(CUSTOM_MOUNTS_STORAGE_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    return raw
      .map((entry) => {
        if (typeof entry === 'string') {
          const path = normalizeEnteredPath(entry);
          if (!path) return null;
          return { path, label: getPathLeafName(path) || path, source: '' };
        }
        if (!entry || typeof entry !== 'object') return null;
        const path = normalizeEnteredPath(entry.path);
        if (!path) return null;
        return {
          path,
          label: String(entry.label || getPathLeafName(path) || path).trim(),
          source: normalizeEnteredPath(entry.source || ''),
        };
      })
      .filter((entry) => {
        if (!entry || seen.has(entry.path)) return false;
        seen.add(entry.path);
        return true;
      });
  } catch (_) {
    return [];
  }
}

function loadStoredRunRouterSettings() {
  const defaults = {
    sourcePath: '',
    initialsRoot: '',
    recursive: true,
    autoCopy: true,
    pollSeconds: 15,
    monitorLookbackDays: RUN_ROUTER_DEFAULT_MONITOR_LOOKBACK_DAYS,
  };
  try {
    const raw = JSON.parse(localStorage.getItem(RUN_ROUTER_STORAGE_KEY) || '{}');
    if (!raw || typeof raw !== 'object') return defaults;
    return {
      sourcePath: normalizeEnteredPath(raw.sourcePath || ''),
      initialsRoot: normalizeEnteredPath(raw.initialsRoot || ''),
      recursive: raw.recursive !== false,
      autoCopy: raw.autoCopy !== false,
      pollSeconds: Math.max(5, Math.min(3600, parseInt(raw.pollSeconds, 10) || defaults.pollSeconds)),
      monitorLookbackDays: Math.max(
        0,
        Math.min(30, parseInt(raw.monitorLookbackDays, 10) || defaults.monitorLookbackDays)
      ),
    };
  } catch (_) {
    return defaults;
  }
}

function saveRunRouterSettings() {
  localStorage.setItem(RUN_ROUTER_STORAGE_KEY, JSON.stringify(state.runRouterSettings || {}));
}

function loadStoredRunRouterRecentLog() {
  try {
    const raw = JSON.parse(localStorage.getItem(RUN_ROUTER_LOG_STORAGE_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((entry) => entry && typeof entry === 'object')
      .slice(0, 50)
      .map((entry) => ({
        timestamp: String(entry.timestamp || ''),
        runName: String(entry.runName || ''),
        sourcePath: String(entry.sourcePath || ''),
        destinationPath: String(entry.destinationPath || ''),
        status: String(entry.status || 'scanned'),
        detail: String(entry.detail || ''),
      }));
  } catch (_) {
    return [];
  }
}

function saveRunRouterRecentLog() {
  localStorage.setItem(
    RUN_ROUTER_LOG_STORAGE_KEY,
    JSON.stringify((state.runRouterRecentLog || []).slice(0, 50))
  );
}

function saveCustomMounts() {
  localStorage.setItem(CUSTOM_MOUNTS_STORAGE_KEY, JSON.stringify(state.customMountPaths || []));
}

function normalizeEnteredPath(rawPath) {
  let path = String(rawPath || '').trim();
  if (!path) return '';
  if (
    (path.startsWith('"') && path.endsWith('"')) ||
    (path.startsWith("'") && path.endsWith("'"))
  ) {
    path = path.slice(1, -1).trim();
  }
  if (!path) return '';
  if (/^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\') || path.startsWith('//')) {
    return path.replace(/\//g, '\\');
  }
  return path;
}

function getPathLeafName(path) {
  const cleaned = String(path || '').replace(/[\\/]+$/, '');
  if (!cleaned) return '';
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || cleaned;
}

function isPreferredLcmsDataPath(path) {
  return getPathLeafName(path).toLowerCase() === 'lc-ms agilent data';
}

function rememberCustomMountPath(resolvedPath, sourcePath = '') {
  const normalizedResolved = normalizeEnteredPath(resolvedPath);
  if (!normalizedResolved || normalizedResolved === '/') return;
  if (state.systemVolumes.some((vol) => vol.path === normalizedResolved)) return;

  const normalizedSource = normalizeEnteredPath(sourcePath);
  const entry = {
    path: normalizedResolved,
    label: getPathLeafName(normalizedResolved) || getPathLeafName(normalizedSource) || normalizedResolved,
    source: normalizedSource && normalizedSource !== normalizedResolved ? normalizedSource : '',
  };

  state.customMountPaths = [
    entry,
    ...(state.customMountPaths || []).filter((mount) => mount.path !== entry.path),
  ].slice(0, 8);
  saveCustomMounts();
  renderMountButtons();
}

function renderMountButtons() {
  const shortcuts = document.getElementById('mount-buttons');
  const volumes = document.getElementById('volume-shortcuts');
  if (!shortcuts || !volumes) return;

  const entries = [];
  const seen = new Set();

  (state.systemVolumes || []).forEach((vol) => {
    const path = normalizeEnteredPath(vol.path);
    if (!path || seen.has(path)) return;
    seen.add(path);
    entries.push({
      path,
      label: vol.pinned === true || isPreferredLcmsDataPath(path)
        ? 'LC-MS Agilent data'
        : String(vol.name || getPathLeafName(path) || path),
      title: path,
      pinned: vol.pinned === true || isPreferredLcmsDataPath(path),
    });
  });

  const personal = state.personalFolder;
  const personalPath = normalizeEnteredPath(personal?.path);
  if (personalPath && !seen.has(personalPath)) {
    seen.add(personalPath);
    entries.push({ path: personalPath, label: personal.name, title: personalPath, personal: true, pinned: false });
  }

  (state.customMountPaths || []).forEach((mount) => {
    const path = normalizeEnteredPath(mount.path);
    if (!path || seen.has(path)) return;
    seen.add(path);
    const source = normalizeEnteredPath(mount.source || '');
    entries.push({
      path,
      label: isPreferredLcmsDataPath(path)
        ? 'LC-MS Agilent data'
        : String(mount.label || getPathLeafName(path) || path),
      title: source && source !== path ? `${source} -> ${path}` : path,
      pinned: isPreferredLcmsDataPath(path),
    });
  });

  entries.sort((left, right) => Number(right.pinned) - Number(left.pinned));

  shortcuts.innerHTML = '';
  volumes.innerHTML = '';
  entries.forEach((entry) => {
    const isShortcut = entry.pinned || entry.personal;
    if (!isShortcut && !state.showVolumeShortcuts) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-sm mount-btn';
    if (entry.pinned) btn.classList.add('mount-btn-pinned');
    if (entry.personal) btn.classList.add('mount-btn-personal');
    btn.textContent = entry.label;
    btn.title = entry.title;
    btn.addEventListener('click', () => browseTo(entry.path));
    (isShortcut ? shortcuts : volumes).appendChild(btn);
  });
  shortcuts.hidden = !shortcuts.children.length;
  volumes.hidden = !volumes.children.length;
}

// ===== Initialization =====
document.addEventListener('DOMContentLoaded', () => {
  initAppVersionBadge();
  initUpdateIndicator();
  initSidebar();
  initPlotlyResizeObserver();
  initTabs();
  initSettings();
  initFileBrowser();
  initWatchFolder();
  initRunRouter();
  initSingleSample();
  initQtofViewer();
  initPeptideMapping();
  initReferenceMasses();
  initBackgroundSubtraction();
  initProgression();
  initUptakeAssayCC();
  initEICBatch();
  initDeconvolution();
  initBatchDeconvolution();
  initTimeChangeMS();
  initSequenceModTool();
  initMassCalc();
  initReportExport();
  restoreState();
  renderDefaultTabEmptyStates();
  window.addEventListener('resize', () => schedulePlotlyResize(), { passive: true });
  window.addEventListener('focus', () => schedulePlotlyResize(), { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) schedulePlotlyResize();
  });
});

function getAppVersionLabel() {
  const fallback = 'vdev';
  try {
    const params = new URLSearchParams(window.location.search || '');
    const raw = String(params.get('appVersion') || window.LCMS_APP_VERSION || '').trim();
    if (!raw) return fallback;
    return raw.startsWith('v') ? raw : `v${raw}`;
  } catch (_) {
    return fallback;
  }
}

function initAppVersionBadge() {
  const el = document.getElementById('app-version-badge');
  if (!el) return;
  el.textContent = getAppVersionLabel();
}

function initUpdateIndicator() {
  const controls = document.getElementById('update-controls');
  const refresh = document.getElementById('update-refresh-button');
  const badge = document.getElementById('update-available-badge');
  const label = document.getElementById('update-status-label');
  const version = document.getElementById('update-available-version');
  const updates = window.catrupoleUpdates;
  if (!badge || !label || !version || !updates) return;
  let latestStatus = { state: 'idle' };
  let manualCheckPending = false;
  let statusRevision = 0;

  const render = (status) => {
    status = status || { state: 'offline', available: false };
    latestStatus = status;
    const state = String(status?.state || 'idle');
    const available = Boolean(status?.available);
    const current = state === 'current';
    const offline = state === 'offline';
    const checking = state === 'checking';
    const downloading = state === 'downloading';
    const ready = state === 'ready';
    const installing = state === 'installing';
    const canOpenDevelopmentRelease = available && status?.installable === false;
    const actionable = ready || canOpenDevelopmentRelease;
    badge.hidden = !available && !current && !offline && !checking;
    badge.disabled = !actionable;
    badge.classList.toggle('is-current', current);
    badge.classList.toggle('is-offline', offline);
    badge.classList.toggle('is-downloading', downloading || checking);
    badge.classList.toggle('is-ready', ready);
    if (installing) label.textContent = 'Installing update…';
    else if (ready) label.textContent = 'Restart to update';
    else if (downloading) label.textContent = `Downloading update ${Number(status?.progressPercent) || 0}%`;
    else if (available) label.textContent = status?.installable === false ? 'Update available' : 'Preparing update…';
    else if (current) label.textContent = 'You are up to date!';
    else if (checking) label.textContent = 'Checking for updates…';
    else label.textContent = 'Update check unavailable';
    badge.title = ready
      ? 'Restart CATrupole now and install the downloaded update'
      : (downloading || available
        ? 'CATrupole is downloading the update automatically'
        : (current ? 'This is the latest CATrupole release' : 'CATrupole could not check GitHub for updates'));
    version.textContent = available && status.latestVersion ? `v${status.latestVersion}` : '';
    if (refresh) {
      const busy = manualCheckPending || checking;
      refresh.hidden = typeof updates.checkForUpdates !== 'function';
      refresh.disabled = busy || downloading || installing || (available && !ready && !canOpenDevelopmentRelease);
      refresh.classList.toggle('is-checking', busy);
      refresh.setAttribute('aria-busy', String(busy));
      refresh.title = busy ? 'Checking for updates…'
        : (ready ? 'Check for a newer update'
          : (installing ? 'Installing update…'
            : (downloading || available && !canOpenDevelopmentRelease ? 'An update is already downloading' : 'Check for updates now')));
    }
    if (controls) controls.hidden = badge.hidden && (!refresh || refresh.hidden);
  };

  badge.addEventListener('click', async () => {
    try {
      if (typeof updates.performAction === 'function') await updates.performAction();
      else await updates.openRelease();
    } catch (_) {
      toast('CATrupole could not start the update.', 'error');
    }
  });

  refresh?.addEventListener('click', async () => {
    if (refresh.disabled || manualCheckPending || typeof updates.checkForUpdates !== 'function') return;
    manualCheckPending = true;
    const requestRevision = ++statusRevision;
    render({ ...latestStatus, state: 'checking', available: false });
    try {
      const status = await updates.checkForUpdates();
      // Do not replace a newer download/progress event with an older reply.
      if (statusRevision === requestRevision || latestStatus.state === 'checking') render(status);
    } catch (_) {
      if (statusRevision === requestRevision || latestStatus.state === 'checking') {
        render({ ...latestStatus, state: 'offline', available: false });
      }
    } finally {
      manualCheckPending = false;
      render(latestStatus);
    }
  });

  updates.onStatus((status) => { statusRevision += 1; render(status); });
  render(latestStatus);
  const initialRevision = statusRevision;
  updates.getStatus().then((status) => {
    if (statusRevision === initialRevision) render(status);
  }).catch(() => {
    if (statusRevision === initialRevision) render({ state: 'offline', available: false });
  });
}

// ===== Toast Notifications =====
function toast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  const msg = String(message || '').toLowerCase();
  const isLoadToast = msg.includes('loaded') || msg.startsWith('load:') || msg.startsWith('loaded:');
  const ttlMs = type === 'success' ? 2000 : (isLoadToast ? 2000 : 4000);
  setTimeout(() => { el.remove(); }, ttlMs);
}

// ===== Loading Overlay =====
function showLoading(text) {
  const overlay = document.getElementById('loading-overlay');
  overlay.classList.remove('hidden');
  const textEl = overlay.querySelector('.loading-text');
  if (textEl) textEl.textContent = text || 'Loading...';
}

function hideLoading() {
  document.getElementById('loading-overlay').classList.add('hidden');
}

function getQuotePool() {
  const pool = Array.isArray(window.LCMS_QUOTES) ? window.LCMS_QUOTES : [];
  if (pool.length > 0) return pool;
  return FALLBACK_EMPTY_QUOTES;
}

function pickQuoteIndex(slotKey, poolLength, disallow = -1, forceNew = false) {
  if (!Number.isFinite(poolLength) || poolLength <= 0) return 0;
  const existing = state.emptyQuoteIndexes[slotKey];
  if (!forceNew && Number.isInteger(existing) && existing >= 0 && existing < poolLength && existing !== disallow) {
    return existing;
  }

  let index = Math.floor(Math.random() * poolLength);
  if (poolLength > 1 && index === disallow) index = (index + 1) % poolLength;
  state.emptyQuoteIndexes[slotKey] = index;
  return index;
}

function renderQuoteEmptyState(containerId, keyPrefix, forceNew = false) {
  const container = document.getElementById(containerId);
  if (!container) return;
  const pool = getQuotePool();
  if (pool.length === 0) {
    container.innerHTML = '';
    return;
  }

  const mainIdx = pickQuoteIndex(`${keyPrefix}-main`, pool.length, -1, forceNew);
  const main = pool[mainIdx] || pool[0];

  container.innerHTML = `
    <div class="quote-empty-card quote-empty-card-main">
      <div class="quote-empty-content">
        <div class="quote-empty-text">"${escapeHtml(main.text || '')}"</div>
        <div class="quote-empty-author">- ${escapeHtml(main.author || 'Unknown')}</div>
      </div>
    </div>
  `;
}

function setElementHidden(id, hidden) {
  const el = document.getElementById(id);
  if (el) el.classList.toggle('hidden', hidden);
}

function setDeconvolutionBusy(isBusy) {
  const runBtn = document.getElementById('btn-run-deconv');
  if (!runBtn) return;
  if (!runBtn.dataset.defaultLabel) {
    runBtn.dataset.defaultLabel = runBtn.textContent || 'Run Deconvolution';
  }
  runBtn.disabled = !!isBusy;
  runBtn.textContent = isBusy ? 'Deconvoluting...' : runBtn.dataset.defaultLabel;
}

function syncDeconvExpertModeUI() {
  const expertMode = document.getElementById('expert-mode-toggle')?.checked === true;
  document.getElementById('expert-params')?.classList.toggle('hidden', !expertMode);
  document.querySelectorAll('.deconv-expert-only').forEach((el) => {
    el.classList.toggle('hidden', !expertMode);
  });
  syncDeconvMwAlgorithmDefault(document.getElementById('deconv-sample-select')?.value || '');
}

async function handleDeconvExpertModeChange() {
  const path = document.getElementById('deconv-sample-select')?.value || '';
  const previousMethod = document.getElementById('deconv-mw-algorithm')?.value === 'charge-profile'
    ? 'charge-profile' : document.getElementById('deconv-intact-method')?.value || 'envelope';
  syncDeconvExpertModeUI();
  if (previousMethod !== getIntactAnalysisMethod(path) && path) {
    // Leaving Expert Mode also leaves the experimental preset. Recalculate so
    // the displayed/exported result cannot silently retain the previous method.
    state.deconvAutoRunSignature = '';
    await runDeconvolution({ useOverlay: false, silentSuccess: true });
  }
}

function setQuoteContainerState(emptyId, keyPrefix, isEmpty, forceNew = false) {
  const empty = document.getElementById(emptyId);
  if (!empty) return;
  empty.classList.toggle('hidden', !isEmpty);
  if (isEmpty) renderQuoteEmptyState(emptyId, keyPrefix, forceNew);
}

function setSingleEmptyState(isEmpty, forceNew = false) {
  const empty = document.getElementById('single-empty-state');
  const results = document.getElementById('single-results');
  if (empty) {
    empty.classList.toggle('hidden', !isEmpty);
    if (isEmpty) renderQuoteEmptyState('single-empty-state', 'single', forceNew);
  }
  if (results) results.classList.toggle('hidden', isEmpty);
}

function setBackgroundSubtractionEmptyState(isEmpty, forceNew = false) {
  const empty = document.getElementById('bgsub-empty-state');
  const results = document.getElementById('bgsub-results');
  const metrics = document.getElementById('bgsub-metrics');
  if (empty) {
    empty.classList.toggle('hidden', !isEmpty);
    if (isEmpty) renderQuoteEmptyState('bgsub-empty-state', 'background-subtraction', forceNew);
  }
  if (results) results.classList.toggle('hidden', isEmpty);
  if (metrics) metrics.classList.toggle('hidden', isEmpty);
}

function setEICBatchEmptyState(isEmpty, forceNew = false) {
  setQuoteContainerState('eic-empty-state', 'eic-batch', isEmpty, forceNew);
  setElementHidden('eic-batch-content', isEmpty);
}

function setDeconvEmptyState(isEmpty, forceNew = false) {
  if (isEmpty) clearDeconvContextDownloads();
  setQuoteContainerState('deconv-empty-state', 'deconv', isEmpty, forceNew);
  setElementHidden('deconv-window-context', isEmpty);
  if (isEmpty) setElementHidden('deconv-results', true);
}

function setProgressionEmptyState(isEmpty, forceNew = false) {
  setQuoteContainerState('progression-empty-state', 'progression', isEmpty, forceNew);
  setElementHidden('progression-plots', isEmpty);
}

function setUptakeAssayEmptyState(isEmpty, forceNew = false) {
  setQuoteContainerState('uptake-assay-empty-state', 'uptake-assay', isEmpty, forceNew);
  setElementHidden('uptake-assay-content', isEmpty);
}

function setBatchDeconvEmptyState(isEmpty, forceNew = false) {
  setQuoteContainerState('batch-deconv-empty-state', 'batch-deconv', isEmpty, forceNew);
  setElementHidden('batch-deconv-content', isEmpty);
}

function setTimeChangeEmptyState(isEmpty, forceNew = false) {
  setQuoteContainerState('timechange-empty-state', 'timechange', isEmpty, forceNew);
  setElementHidden('timechange-content', isEmpty);
}

function setMasscalcEmptyState(isEmpty, forceNew = false) {
  setQuoteContainerState('masscalc-empty-state', 'masscalc', isEmpty, forceNew);
  setElementHidden('masscalc-results', isEmpty);
}

function setReportEmptyState(isEmpty, forceNew = false) {
  setQuoteContainerState('report-empty-state', 'report', isEmpty, forceNew);
  setElementHidden('report-summary', isEmpty);
}

function refreshVisibleTabQuote(tabId) {
  if (tabId === 'tab-single') {
    const visible = !document.getElementById('single-empty-state')?.classList.contains('hidden');
    if (visible) setSingleEmptyState(true, true);
    return;
  }
  if (tabId === 'tab-background-subtraction') {
    const visible = !document.getElementById('bgsub-empty-state')?.classList.contains('hidden');
    if (visible) setBackgroundSubtractionEmptyState(true, true);
    return;
  }
  if (tabId === 'tab-eic-batch') {
    const visible = !document.getElementById('eic-empty-state')?.classList.contains('hidden');
    if (visible) setEICBatchEmptyState(true, true);
    return;
  }
  if (tabId === 'tab-deconv') {
    const visible = !document.getElementById('deconv-empty-state')?.classList.contains('hidden');
    if (visible) setDeconvEmptyState(true, true);
    return;
  }
  if (tabId === 'tab-progression') {
    const visible = !document.getElementById('progression-empty-state')?.classList.contains('hidden');
    if (visible) setProgressionEmptyState(true, true);
    return;
  }
  if (tabId === 'tab-uptake-assay-cc') {
    const visible = !document.getElementById('uptake-assay-empty-state')?.classList.contains('hidden');
    if (visible) setUptakeAssayEmptyState(true, true);
    return;
  }
  if (tabId === 'tab-batch-deconv') {
    const visible = !document.getElementById('batch-deconv-empty-state')?.classList.contains('hidden');
    if (visible) setBatchDeconvEmptyState(true, true);
    return;
  }
  if (tabId === 'tab-time-change-ms') {
    const visible = !document.getElementById('timechange-empty-state')?.classList.contains('hidden');
    if (visible) setTimeChangeEmptyState(true, true);
    return;
  }
  if (tabId === 'tab-masscalc') {
    const visible = !document.getElementById('masscalc-empty-state')?.classList.contains('hidden');
    if (visible) setMasscalcEmptyState(true, true);
    return;
  }
  if (tabId === 'tab-report') {
    const visible = !document.getElementById('report-empty-state')?.classList.contains('hidden');
    if (visible) setReportEmptyState(true, true);
  }
}

function resetSingleSampleView() {
  const metrics = document.getElementById('single-metrics');
  const uv = document.getElementById('single-uv-plots');
  const tic = document.getElementById('single-tic-plot');
  const eic = document.getElementById('single-eic-plots');
  state.singleSpectrumSelections = {};
  if (metrics) {
    metrics.innerHTML = '';
    metrics.hidden = true;
  }
  if (uv) uv.innerHTML = '';
  if (tic) {
    tic.innerHTML = '';
    tic.className = 'plot-container';
  }
  if (eic) eic.innerHTML = '';
  setSingleEmptyState(true);
}

function getSingleSpectrumSelectionKey(polarity = null) {
  if (polarity === 'positive') return 'positive';
  if (polarity === 'negative') return 'negative';
  return 'default';
}

function getSingleSummedSpectrumPlaceholderHtml(panelLabel = '') {
  const labelText = panelLabel ? ` ${escapeHtml(panelLabel)}` : '';
  return `<p class="placeholder-msg">Drag over the TIC${labelText} to show the summed m/z spectrum for that retention-time window</p>`;
}

function renderSingleSummedSpectrumPlaceholder(plotId, panelLabel = '') {
  const el = document.getElementById(plotId);
  if (!el) return;
  el.innerHTML = getSingleSummedSpectrumPlaceholderHtml(panelLabel);
}

function getSingleSummedSpectrumXRange(mzValues) {
  if (!Array.isArray(mzValues) || mzValues.length === 0) return null;
  let maxMz = Number.NEGATIVE_INFINITY;
  mzValues.forEach((value) => {
    const mz = Number(value);
    if (Number.isFinite(mz) && mz > maxMz) maxMz = mz;
  });
  if (!Number.isFinite(maxMz) || maxMz <= 100) return null;
  return [100, Math.min(1000, maxMz)];
}

async function loadSingleSummedSpectrumWindow({ samplePath, plotId, start, end, polarity = null, panelLabel = '' }) {
  const plotEl = document.getElementById(plotId);
  if (!plotEl || !samplePath) return;

  const token = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  plotEl.dataset.requestToken = token;
  plotEl.innerHTML = '<p class="muted" style="padding:8px 4px;">Loading summed MS spectrum...</p>';

  try {
    const spectrum = await api.getSummedSpectrum(samplePath, start, end, polarity);
    if (!document.body.contains(plotEl) || plotEl.dataset.requestToken !== token) return;

    const labelSuffix = panelLabel ? ` ${panelLabel}` : '';
    charts.plotMassSpectrum(plotId, spectrum.mz || [], spectrum.intensities || [], [], {
      title: `Summed MS Spectrum${labelSuffix} (${start.toFixed(2)}-${end.toFixed(2)} min)`,
      xRange: getSingleSummedSpectrumXRange(spectrum.mz || []),
      heightPx: 300,
    });
    schedulePlotlyResize([plotId]);
  } catch (_) {
    if (!document.body.contains(plotEl) || plotEl.dataset.requestToken !== token) return;
    plotEl.innerHTML = `<p class="placeholder-msg">No summed MS spectrum could be generated for the selected TIC${panelLabel ? ` ${escapeHtml(panelLabel)}` : ''} window</p>`;
  }
}

function renderSingleInteractiveTicPlot({
  plotId,
  times,
  intensities,
  title,
  color,
  samplePath,
  polarity = null,
  panelLabel = '',
  spectrumPlotId,
}) {
  const selection = state.singleSpectrumSelections[getSingleSpectrumSelectionKey(polarity)] || null;
  charts.plotTIC(plotId, times, intensities, title, color, {
    startAtZero: true,
    dragmode: 'select',
    selectdirection: 'h',
    heightPx: 300,
    start: selection?.start,
    end: selection?.end,
    windowColor: 'rgba(255, 215, 0, 0.25)',
    showWindowAnnotation: false,
  });
  bindSingleTicSpectrumSelection(plotId, spectrumPlotId, samplePath, polarity, panelLabel, {
    times,
    intensities,
    title,
    color,
  });
}

function bindSingleTicSpectrumSelection(ticPlotId, spectrumPlotId, samplePath, polarity = null, panelLabel = '', renderArgs = null) {
  const plot = document.getElementById(ticPlotId);
  if (!plot || typeof plot.on !== 'function') return;

  if (typeof plot.removeAllListeners === 'function') {
    plot.removeAllListeners('plotly_selected');
  }

  plot.on('plotly_selected', async (eventData) => {
    if (!eventData) return;
    const points = Array.isArray(eventData.points) ? eventData.points : [];
    const startRaw = eventData.range?.x?.[0] ?? points[0]?.x;
    const endRaw = eventData.range?.x?.[1] ?? points[points.length - 1]?.x;
    const start = Number(startRaw);
    const end = Number(endRaw);

    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
    if ((end - start) < 0.02) return;

    const normalizedStart = Math.max(0, Math.min(start, end));
    const normalizedEnd = Math.max(normalizedStart, end);
    state.singleSpectrumSelections[getSingleSpectrumSelectionKey(polarity)] = {
      start: normalizedStart,
      end: normalizedEnd,
    };

    if (renderArgs) {
      renderSingleInteractiveTicPlot({
        plotId: ticPlotId,
        times: renderArgs.times,
        intensities: renderArgs.intensities,
        title: renderArgs.title,
        color: renderArgs.color,
        samplePath,
        polarity,
        panelLabel,
        spectrumPlotId,
      });
    }

    await loadSingleSummedSpectrumWindow({
      samplePath,
      plotId: spectrumPlotId,
      start: normalizedStart,
      end: normalizedEnd,
      polarity,
      panelLabel,
    });
  });
}

function getBgsubSpectrumSelectionKey(polarity = null) {
  if (polarity === 'negative') return 'negative';
  if (polarity === 'positive') return 'positive';
  return 'default';
}

function renderBgsubSummedSpectrumPlaceholder(plotId, panelLabel = '') {
  const plotEl = document.getElementById(plotId);
  if (!plotEl) return;
  const labelSuffix = panelLabel ? ` ${panelLabel}` : '';
  plotEl.innerHTML = `<p class="placeholder-msg">Drag on the TIC${labelSuffix} to populate a summed MS spectrum</p>`;
}

async function loadBgsubSummedSpectrumWindow({
  samplePath,
  plotId,
  start,
  end,
  polarity = null,
  panelLabel = '',
}) {
  const plotEl = document.getElementById(plotId);
  if (!plotEl || !samplePath) return;

  const token = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  plotEl.dataset.requestToken = token;
  plotEl.innerHTML = '<p class="muted" style="padding:8px 4px;">Loading summed MS spectrum...</p>';

  try {
    const spectrum = await api.getSummedSpectrum(samplePath, start, end, polarity);
    if (!document.body.contains(plotEl) || plotEl.dataset.requestToken !== token) return;

    const labelSuffix = panelLabel ? ` ${panelLabel}` : '';
    charts.plotMassSpectrum(plotId, spectrum.mz || [], spectrum.intensities || [], [], {
      title: `Summed MS Spectrum${labelSuffix} (${start.toFixed(2)}-${end.toFixed(2)} min)`,
      xRange: getSingleSummedSpectrumXRange(spectrum.mz || []),
      heightPx: 300,
    });
    schedulePlotlyResize([plotId]);
  } catch (_) {
    if (!document.body.contains(plotEl) || plotEl.dataset.requestToken !== token) return;
    plotEl.innerHTML = `<p class="placeholder-msg">No summed MS spectrum could be generated for the selected TIC${panelLabel ? ` ${escapeHtml(panelLabel)}` : ''} window</p>`;
  }
}

function renderBgsubInteractiveTicPlot({
  plotId,
  times,
  intensities,
  title,
  color,
  samplePath,
  polarity = null,
  panelLabel = '',
  spectrumPlotId,
}) {
  const selection = state.backgroundSubtractionSpectrumSelections[getBgsubSpectrumSelectionKey(polarity)] || null;
  charts.plotTIC(plotId, times, intensities, title, color, {
    startAtZero: true,
    dragmode: 'select',
    selectdirection: 'h',
    heightPx: 300,
    start: selection?.start,
    end: selection?.end,
    windowColor: 'rgba(255, 215, 0, 0.25)',
    showWindowAnnotation: false,
  });
  bindBgsubTicSpectrumSelection(plotId, spectrumPlotId, samplePath, polarity, panelLabel, {
    times,
    intensities,
    title,
    color,
  });
}

function bindBgsubTicSpectrumSelection(ticPlotId, spectrumPlotId, samplePath, polarity = null, panelLabel = '', renderArgs = null) {
  const plot = document.getElementById(ticPlotId);
  if (!plot || typeof plot.on !== 'function') return;

  if (typeof plot.removeAllListeners === 'function') {
    plot.removeAllListeners('plotly_selected');
  }

  plot.on('plotly_selected', async (eventData) => {
    if (!eventData) return;
    const points = Array.isArray(eventData.points) ? eventData.points : [];
    const startRaw = eventData.range?.x?.[0] ?? points[0]?.x;
    const endRaw = eventData.range?.x?.[1] ?? points[points.length - 1]?.x;
    const start = Number(startRaw);
    const end = Number(endRaw);

    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
    if ((end - start) < 0.02) return;

    const normalizedStart = Math.max(0, Math.min(start, end));
    const normalizedEnd = Math.max(normalizedStart, end);
    state.backgroundSubtractionSpectrumSelections[getBgsubSpectrumSelectionKey(polarity)] = {
      start: normalizedStart,
      end: normalizedEnd,
    };

    if (renderArgs) {
      renderBgsubInteractiveTicPlot({
        plotId: ticPlotId,
        times: renderArgs.times,
        intensities: renderArgs.intensities,
        title: renderArgs.title,
        color: renderArgs.color,
        samplePath,
        polarity,
        panelLabel,
        spectrumPlotId,
      });
    }

    await loadBgsubSummedSpectrumWindow({
      samplePath,
      plotId: spectrumPlotId,
      start: normalizedStart,
      end: normalizedEnd,
      polarity,
      panelLabel,
    });
  });
}

function resetBackgroundSubtractionView() {
  const metrics = document.getElementById('bgsub-metrics');
  const uv = document.getElementById('bgsub-uv-plots');
  const tic = document.getElementById('bgsub-tic-plot');
  const summedSpectrumPanel = document.getElementById('bgsub-summed-spectrum-panel');
  const spectrum = document.getElementById('bgsub-spectrum-plot');
  const spectrumTable = document.getElementById('bgsub-spectrum-table');
  const eic = document.getElementById('bgsub-eic-plots');
  if (metrics) metrics.innerHTML = '';
  if (uv) uv.innerHTML = '';
  if (tic) {
    tic.innerHTML = '';
    tic.className = 'plot-container';
  }
  if (summedSpectrumPanel) {
    summedSpectrumPanel.innerHTML = '';
    summedSpectrumPanel.className = 'plot-container hidden';
  }
  if (spectrum) spectrum.innerHTML = '';
  if (spectrum) spectrum.className = 'plot-container';
  if (spectrumTable) {
    spectrumTable.innerHTML = '';
    spectrumTable.className = 'plot-container';
  }
  if (eic) eic.innerHTML = '';
  state.backgroundSubtractionSpectrumSelections = {};
  setBackgroundSubtractionEmptyState(true);
}

function resetEICBatchView() {
  const plot = document.getElementById('eic-combined-plot');
  const sections = document.getElementById('eic-peak-sections');
  const table = document.getElementById('eic-results-table-container');
  if (plot) plot.innerHTML = '';
  if (sections) sections.innerHTML = '';
  if (table) table.innerHTML = '';
  setEICBatchEmptyState(true);
}

function resetDeconvolutionView() {
  const uv = document.getElementById('deconv-uv-plot');
  const tic = document.getElementById('deconv-tic-plot');
  const table = document.getElementById('deconv-results-table-container');
  const ion = document.getElementById('deconv-ion-selection-plot');
  const detail = document.getElementById('deconv-ion-detail');
  const mass = document.getElementById('deconv-mass-plot');
  const densePreview = document.getElementById('deconv-dense-mass-preview');
  const spectrum = document.getElementById('deconv-spectrum-plot');
  if (uv) uv.innerHTML = '';
  if (tic) tic.innerHTML = '';
  if (table) table.innerHTML = '';
  if (ion) ion.innerHTML = '';
  if (detail) detail.innerHTML = '';
  if (mass) mass.innerHTML = '';
  if (densePreview) {
    state.deconvDenseProfileRenderId += 1;
    try { charts.clearPlot('deconv-dense-mass-preview'); } catch (_) {}
    densePreview.innerHTML = '<p class="placeholder-msg">Run deconvolution to render the full dense mass profile.</p>';
  }
  if (spectrum) spectrum.innerHTML = '';
  setDeconvEmptyState(true);
}

function resetProgressionView() {
  const plots = document.getElementById('progression-plots');
  if (plots) plots.innerHTML = '';
  setProgressionEmptyState(true);
}

function resetUptakeAssayView() {
  const overlay = document.getElementById('uptake-assay-overlay-plot');
  const curve = document.getElementById('uptake-assay-curve-plot');
  const bar = document.getElementById('uptake-assay-bar-plot');
  const summary = document.getElementById('uptake-assay-summary');
  if (overlay) overlay.innerHTML = '';
  if (curve) curve.innerHTML = '';
  if (bar) bar.innerHTML = '';
  if (summary) summary.innerHTML = '';
  setUptakeAssayEmptyState(true);
}

function resetBatchDeconvView() {
  const summary = document.getElementById('batch-deconv-summary');
  const samples = document.getElementById('batch-deconv-samples');
  const table = document.getElementById('batch-deconv-table-container');
  if (summary) summary.innerHTML = '';
  if (samples) samples.innerHTML = '';
  if (table) table.innerHTML = '';
  setBatchDeconvEmptyState(true);
}

function resetTimeChangeView() {
  const plot = document.getElementById('timechange-ms-plot');
  const offset = document.getElementById('timechange-ms-offset-plot');
  const table = document.getElementById('timechange-ms-table-container');
  if (plot) plot.innerHTML = '';
  if (offset) offset.innerHTML = '';
  if (table) table.innerHTML = '';
  syncTimeChangeDownloads();
  renderTimeChangeReplicateControls();
  setTimeChangeEmptyState(true);
}

function resetMasscalcView() {
  const summary = document.getElementById('masscalc-summary');
  const mod = document.getElementById('masscalc-mod-table-container');
  const cmp = document.getElementById('masscalc-compare-table-container');
  const main = document.getElementById('masscalc-figure-main');
  const clean = document.getElementById('masscalc-figure-clean');
  if (summary) summary.innerHTML = '';
  if (mod) mod.innerHTML = '';
  if (cmp) cmp.innerHTML = '';
  if (main) main.innerHTML = '';
  if (clean) clean.innerHTML = '';
  setMasscalcEmptyState(true);
}

function renderDefaultTabEmptyStates() {
  if (state.singleSampleData) setSingleEmptyState(false);
  else resetSingleSampleView();

  if (state.backgroundSubtractionData) setBackgroundSubtractionEmptyState(false);
  else resetBackgroundSubtractionView();

  if (state.eicBatchData) setEICBatchEmptyState(false);
  else resetEICBatchView();

  const hasDeconvContext = Boolean(state.deconvResults || document.getElementById('deconv-sample-select')?.value);
  if (hasDeconvContext) setDeconvEmptyState(false);
  else resetDeconvolutionView();

  if (state.progressionData) setProgressionEmptyState(false);
  else resetProgressionView();

  if (state.uptakeAssayData) setUptakeAssayEmptyState(false);
  else resetUptakeAssayView();

  if (state.batchDeconvData) setBatchDeconvEmptyState(false);
  else resetBatchDeconvView();

  if (state.timeChangeMSData) setTimeChangeEmptyState(false);
  else resetTimeChangeView();

  if (state.masscalcData) setMasscalcEmptyState(false);
  else resetMasscalcView();

  renderReportSummary();
}

function resizePlotlyById(plotId) {
  if (!plotId || !(window.Plotly && window.Plotly.Plots && typeof window.Plotly.Plots.resize === 'function')) return;
  const el = document.getElementById(plotId);
  if (!el || !el.classList.contains('js-plotly-plot')) return;
  // Deliberately wide charts (such as the uptake bars) keep their scrollable canvas.
  if (el.layout?.autosize === false) return;
  try {
    const width = Math.floor(el.clientWidth || 0);
    const fixedHeight = Number(el.dataset.fixedPlotHeight || 0);
    const layoutHeight = Number(el.layout?.height || el._fullLayout?.height || 0);
    const height = Number.isFinite(fixedHeight) && fixedHeight > 0
      ? Math.floor(fixedHeight)
      : Number.isFinite(layoutHeight) && layoutHeight > 120
        ? Math.floor(layoutHeight)
        : Math.floor(el.clientHeight || 0);
    if (Number.isFinite(fixedHeight) && fixedHeight > 0) {
      el.style.height = `${Math.floor(fixedHeight)}px`;
      el.style.minHeight = `${Math.floor(fixedHeight)}px`;
    }
    if (typeof window.Plotly.relayout === 'function' && width > 80 && height > 120) {
      window.Plotly.relayout(el, { width, height });
    }
    window.Plotly.Plots.resize(el);
  } catch (_) {
    // Ignore transient Plotly resize failures during layout transitions.
  }
}

function initPlotlyResizeObserver() {
  if (typeof ResizeObserver === 'undefined') return;
  const main = document.querySelector('.main-content');
  if (!main) return;
  let previousWidth = -1;
  let frame = null;
  const observer = new ResizeObserver(entries => {
    const width = Math.floor(entries[0]?.contentRect.width || 0);
    if (width < 80 || width === previousWidth) return;
    previousWidth = width;
    if (frame !== null) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      main.querySelectorAll('.js-plotly-plot[id]').forEach(plot => {
        if (plot.clientWidth > 80) resizePlotlyById(plot.id);
      });
    });
  });
  observer.observe(main);
  return observer;
}

function syncDeconvBottomLayout() {
  // Size the plots, not their outer cards. Download rows can wrap naturally
  // without shrinking a Plotly canvas or covering its buttons.
  ['deconv-spectrum-plot', 'deconv-mass-plot'].forEach((id) => {
    const plot = document.getElementById(id);
    if (!plot) return;
    plot.style.height = '400px';
    plot.style.minHeight = '400px';
    plot.dataset.fixedPlotHeight = '400';
    plot.dataset.plotHeight = '400';
  });
}

function schedulePlotlyResize(plotIds = []) {
  const resizeAll = !(Array.isArray(plotIds) && plotIds.length > 0);
  const ids = !resizeAll
    ? plotIds
    : [
      'deconv-spectrum-plot',
      'deconv-mass-plot',
      'deconv-dense-mass-preview',
      'deconv-uv-plot',
      'deconv-tic-plot',
      'deconv-ion-selection-plot',
      'single-tic-plot',
      'single-tic-plot-main',
      'single-tic-pos-plot',
      'single-tic-neg-plot',
      'single-spectrum-plot',
      'single-spectrum-pos-plot',
      'single-spectrum-neg-plot',
      'bgsub-tic-plot',
      'bgsub-tic-plot-main',
      'bgsub-summed-spectrum-plot',
      'bgsub-spectrum-plot',
      'bgsub-tic-pos-plot',
      'bgsub-tic-neg-plot',
      'bgsub-summed-spectrum-pos-plot',
      'bgsub-summed-spectrum-neg-plot',
      'bgsub-spectrum-positive-plot',
      'bgsub-spectrum-negative-plot',
      'eic-overlay-plot',
      'uptake-assay-overlay-plot',
      'uptake-assay-curve-plot',
      'timechange-ms-plot',
      'timechange-ms-offset-plot',
      'peptide-spectrum-plot',
      'peptide-chromatogram-plot',
    ];
  const includesDeconvBottom = ids.includes('deconv-spectrum-plot') || ids.includes('deconv-mass-plot') || ids.includes('deconv-dense-mass-preview');
  [0, 120, 280].forEach((delayMs) => {
    setTimeout(() => {
      if (includesDeconvBottom) syncDeconvBottomLayout();
      // UV, EIC, progression and batch canvases are created after startup.
      // Discover them again after each layout transition instead of relying on IDs.
      const currentIds = resizeAll
        ? [...new Set([...ids, ...Array.from(document.querySelectorAll('.js-plotly-plot[id]'), plot => plot.id)])]
        : ids;
      currentIds.forEach((id) => resizePlotlyById(id));
    }, delayMs);
  });
}

// ===== Sidebar =====
function initSidebar() {
  const sidebar = document.getElementById('sidebar');
  const resizeHandle = document.getElementById('sidebar-resize-handle');
  const sidebarWidthStorageKey = 'catrupole.sidebarWidth';
  const defaultSidebarWidth = 320;
  const minimumSidebarWidth = 240;
  const maximumSidebarWidth = () => Math.max(minimumSidebarWidth, Math.min(640, Math.floor(window.innerWidth * 0.6)));
  const clampSidebarWidth = (width) => Math.min(maximumSidebarWidth(), Math.max(minimumSidebarWidth, Math.round(width)));
  const applySidebarWidth = (width, persist = false) => {
    const normalizedWidth = clampSidebarWidth(Number(width) || defaultSidebarWidth);
    document.documentElement.style.setProperty('--sidebar-width', `${normalizedWidth}px`);
    resizeHandle?.setAttribute('aria-valuenow', String(normalizedWidth));
    resizeHandle?.setAttribute('aria-valuemax', String(maximumSidebarWidth()));
    if (persist) {
      try {
        localStorage.setItem(sidebarWidthStorageKey, String(normalizedWidth));
      } catch (_) {
        // Resizing still works when local storage is unavailable.
      }
    }
    return normalizedWidth;
  };

  try {
    applySidebarWidth(localStorage.getItem(sidebarWidthStorageKey) || defaultSidebarWidth);
  } catch (_) {
    applySidebarWidth(defaultSidebarWidth);
  }

  if (sidebar && resizeHandle) {
    let activePointerId = null;
    let startingX = 0;
    let startingWidth = defaultSidebarWidth;

    const finishResize = (event) => {
      if (activePointerId === null || (event?.pointerId !== undefined && event.pointerId !== activePointerId)) return;
      activePointerId = null;
      document.body.classList.remove('sidebar-resizing');
      applySidebarWidth(sidebar.getBoundingClientRect().width, true);
      schedulePlotlyResize();
    };

    resizeHandle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      activePointerId = event.pointerId;
      startingX = event.clientX;
      startingWidth = sidebar.getBoundingClientRect().width;
      document.body.classList.add('sidebar-resizing');
      resizeHandle.setPointerCapture?.(event.pointerId);
      event.preventDefault();
    });

    resizeHandle.addEventListener('pointermove', (event) => {
      if (activePointerId !== event.pointerId) return;
      applySidebarWidth(startingWidth + event.clientX - startingX);
    });
    resizeHandle.addEventListener('pointerup', finishResize);
    resizeHandle.addEventListener('pointercancel', finishResize);
    resizeHandle.addEventListener('dblclick', () => {
      applySidebarWidth(defaultSidebarWidth, true);
      schedulePlotlyResize();
    });
    resizeHandle.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home'].includes(event.key)) return;
      const currentWidth = sidebar.getBoundingClientRect().width;
      const nextWidth = event.key === 'Home'
        ? defaultSidebarWidth
        : currentWidth + (event.key === 'ArrowRight' ? 16 : -16);
      applySidebarWidth(nextWidth, true);
      schedulePlotlyResize();
      event.preventDefault();
    });
    window.addEventListener('resize', () => applySidebarWidth(sidebar.getBoundingClientRect().width), { passive: true });
  }

  // Collapse/expand
  document.getElementById('sidebar-toggle-collapse').addEventListener('click', () => {
    sidebar.classList.add('collapsed');
    document.getElementById('sidebar-expand').classList.remove('hidden');
    setTimeout(() => window.dispatchEvent(new Event('resize')), 180);
    schedulePlotlyResize();
  });

  document.getElementById('sidebar-expand').addEventListener('click', () => {
    sidebar.classList.remove('collapsed');
    document.getElementById('sidebar-expand').classList.add('hidden');
    setTimeout(() => window.dispatchEvent(new Event('resize')), 180);
    schedulePlotlyResize();
  });

  // Collapsible sections
  document.querySelectorAll('.section-header[data-toggle]').forEach(header => {
    header.addEventListener('click', () => {
      const target = document.getElementById(header.dataset.toggle);
      if (target) {
        header.classList.toggle('collapsed');
        target.classList.toggle('collapsed');
      }
    });
  });

  // Collapsible settings sub-sections
  document.querySelectorAll('fieldset.settings-group legend[data-toggle]').forEach(legend => {
    legend.addEventListener('click', () => {
      const target = document.getElementById(legend.dataset.toggle);
      if (target) {
        legend.classList.toggle('collapsed');
        target.classList.toggle('collapsed');
      }
    });
  });
}

// ===== Tabs =====
function initTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.add('hidden'));
      btn.classList.add('active');
      const panel = document.getElementById(btn.dataset.tab);
      if (panel) panel.classList.remove('hidden');
      refreshVisibleTabQuote(btn.dataset.tab);
      schedulePlotlyResize();
    });
  });
}

// ===== Settings =====
function getMzWindow(prefix = 'mz-window') {
  const field = document.getElementById(`${prefix}-number`) || document.getElementById(prefix);
  const value = parseFloat(field?.value);
  return Number.isFinite(value) ? Math.max(0, value) : 0.5;
}

function initMzWindowControls(prefix = 'mz-window') {
  const slider = document.getElementById(prefix);
  const number = document.getElementById(`${prefix}-number`);
  if (!slider || !number) return;
  slider.addEventListener('input', () => { number.value = slider.value; });
  const syncSlider = () => { slider.value = String(Math.min(1, getMzWindow(prefix))); };
  number.addEventListener('input', syncSlider);
  syncSlider();
}

function initSettings() {
  // Slider value displays
  const sliderMap = {
    'uv-smoothing': 'uv-smooth-val',
    'eic-smoothing': 'eic-smooth-val',
    'export-dpi': 'dpi-val',
    'fig-width': 'fig-width-val',
    'line-width': 'line-width-val',
  };

  Object.entries(sliderMap).forEach(([sliderId, displayId]) => {
    const slider = document.getElementById(sliderId);
    const display = document.getElementById(displayId);
    if (slider && display) {
      slider.addEventListener('input', () => { display.textContent = slider.value; });
    }
  });

  initMzWindowControls();

  // Clear all m/z buttons
  const clearMzBtn = document.getElementById('btn-clear-mz');
  if (clearMzBtn) clearMzBtn.addEventListener('click', clearAllMzTargets);
  const eicClearMzBtn = document.getElementById('btn-eic-clear-mz');
  if (eicClearMzBtn) eicClearMzBtn.addEventListener('click', clearAllMzTargets);

  renderMzTargets();

  // Expert mode toggle
  document.getElementById('expert-mode-toggle').addEventListener('change', handleDeconvExpertModeChange);
  syncDeconvExpertModeUI();
  const expertResetBtn = document.getElementById('btn-deconv-expert-reset');
  if (expertResetBtn) {
    expertResetBtn.addEventListener('click', () => {
      restoreDefaultDeconvExpertSettings();
      if (state.deconvResults) renderDeconvResults(state.deconvResults);
      if (state.batchDeconvData) renderBatchDeconvolution(state.batchDeconvData);
      toast('Expert defaults restored', 'success');
    });
  }

  function syncMassRangeInputs(source) {
    const axisMin = document.getElementById('mass-axis-min');
    const axisMax = document.getElementById('mass-axis-max');
    const expertMin = document.getElementById('dp-mass-low');
    const expertMax = document.getElementById('dp-mass-high');
    if (!axisMin || !axisMax || !expertMin || !expertMax) return;

    if (source === 'axis') {
      expertMin.value = axisMin.value;
      expertMax.value = axisMax.value;
      return;
    }
    if (source === 'expert') {
      axisMin.value = expertMin.value;
      axisMax.value = expertMax.value;
    }
  }

  // Keep Graph & Export mass axis limits and Expert mass range inputs visually synced.
  ['mass-axis-min', 'mass-axis-max'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', () => syncMassRangeInputs('axis'));
    el.addEventListener('change', () => syncMassRangeInputs('axis'));
  });
  ['dp-mass-low', 'dp-mass-high'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', () => syncMassRangeInputs('expert'));
    el.addEventListener('change', () => syncMassRangeInputs('expert'));
  });
  syncMassRangeInputs('axis');

  ['deconv-show-title', 'deconv-show-subtitle'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('change', () => {
      if (state.deconvResults) renderDeconvResults(state.deconvResults);
      if (state.batchDeconvData) renderBatchDeconvolution(state.batchDeconvData);
      if (state.masscalcData) renderMasscalcFigures();
    });
  });
}

function _getMzAddPolarity() {
  return document.getElementById('mz-add-negative')?.checked ? 'negative' : 'positive';
}

function addMzTargetFromInput(inputRef) {
  const input = typeof inputRef === 'string' ? document.getElementById(inputRef) : inputRef;
  if (!input) return false;
  const val = parseFloat(input.value);
  if (isNaN(val) || val <= 0) {
    toast('Enter a valid m/z value', 'warning');
    return false;
  }
  const polarity = _getMzAddPolarity();
  if (state.mzTargets.some((t) => Math.abs(t.mz - val) <= 1e-9 && t.polarity === polarity)) {
    toast('m/z already added', 'warning');
    return false;
  }
  state.mzTargets.push({ mz: val, polarity });
  normalizeMzTargets();
  input.value = '';
  saveMzTargets();
  renderMzTargets();
  return true;
}

function removeMzTarget(mz, polarity) {
  state.mzTargets = state.mzTargets.filter(
    (t) => !(Math.abs(t.mz - mz) <= 1e-9 && t.polarity === polarity)
  );
  normalizeMzTargets();
  saveMzTargets();
  renderMzTargets();
}

function clearAllMzTargets() {
  if (state.mzTargets.length === 0) return;
  state.mzTargets = [];
  saveMzTargets();
  renderMzTargets();
  toast('All m/z targets cleared', 'info');
}

function normalizeMzTargets() {
  const cleaned = [];
  (Array.isArray(state.mzTargets) ? state.mzTargets : []).forEach((raw) => {
    // Support legacy plain-number format from localStorage
    const t = (typeof raw === 'object' && raw !== null) ? raw : { mz: Number(raw), polarity: 'positive' };
    const mz = Number(t.mz);
    const polarity = t.polarity === 'negative' ? 'negative' : 'positive';
    if (!Number.isFinite(mz) || mz <= 0) return;
    if (cleaned.some((e) => Math.abs(e.mz - mz) <= 1e-9 && e.polarity === polarity)) return;
    cleaned.push({ mz, polarity });
  });
  cleaned.sort((a, b) => a.mz - b.mz || a.polarity.localeCompare(b.polarity));
  state.mzTargets = cleaned;
}

function saveMzTargets() {
  normalizeMzTargets();
  localStorage.setItem('lcms-mz-targets', JSON.stringify(state.mzTargets));
}

function renderMzTargets() {
  normalizeMzTargets();
  const containerIds = ['single-mz-targets-inline', 'eic-mz-targets-inline'];
  containerIds.forEach((id) => {
    const container = document.getElementById(id);
    if (!container) return;
    container.innerHTML = '';

    if (state.mzTargets.length === 0) {
      container.innerHTML = '<span class="muted">No m/z targets</span>';
      return;
    }

    state.mzTargets.forEach(({ mz, polarity }) => {
      const tag = document.createElement('span');
      const isNeg = polarity === 'negative';
      tag.className = `tag${isNeg ? ' tag-neg' : ' tag-pos'}`;
      tag.innerHTML = `${mz.toFixed(2)} <span class="tag-polarity">${isNeg ? '−' : '+'}</span> <button class="remove-tag" title="Remove">&times;</button>`;
      tag.querySelector('.remove-tag').addEventListener('click', () => removeMzTarget(mz, polarity));
      container.appendChild(tag);
    });
  });
}

// ===== File Browser =====
function initFileBrowser() {
  const searchInput = document.getElementById('file-search-input');

  document.getElementById('btn-go').addEventListener('click', () => {
    const path = document.getElementById('path-input').value.trim();
    if (path) browseTo(path, { rememberMountCandidate: true, sourcePath: path });
  });

  document.getElementById('path-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const path = e.target.value.trim();
      if (path) browseTo(path, { rememberMountCandidate: true, sourcePath: path });
    }
  });

  document.getElementById('btn-up').addEventListener('click', () => {
    const parts = state.currentPath.replace(/\/+$/, '').split('/');
    parts.pop();
    const parent = parts.join('/') || '/';
    browseTo(parent);
  });

  document.getElementById('btn-home').addEventListener('click', async () => {
    try {
      const data = await api.config();
      browseTo(data.default_path || '/');
    } catch {
      browseTo('/');
    }
  });

  const volumesButton = document.getElementById('btn-volumes');
  volumesButton.addEventListener('click', () => {
    state.showVolumeShortcuts = !state.showVolumeShortcuts;
    volumesButton.setAttribute('aria-expanded', String(state.showVolumeShortcuts));
    renderMountButtons();
    loadVolumes();
  });

  // Auto-load volumes on startup
  loadVolumes();

  document.getElementById('sort-select').addEventListener('change', (e) => {
    state.sortMode = e.target.value;
    renderFileList();
  });

  searchInput.addEventListener('input', (e) => {
    state.fileSearchQuery = e.target.value.trim();
    state.fileSearchError = '';
    state.fileSearchTruncated = false;
    scheduleFileSearch();
  });

  searchInput.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    state.fileSearchQuery = e.target.value.trim();
    state.fileSearchError = '';
    state.fileSearchTruncated = false;
    scheduleFileSearch({ immediate: true });
  });

  document.getElementById('file-search-clear').addEventListener('click', () => {
    resetFileSearchState();
  });

  document.getElementById('btn-clear-all').addEventListener('click', () => {
    state.selectedFiles = [];
    state.loadedSamples = {};
    state.singleSampleData = null;
    state.eicBatchData = null;
    state.eicBatchOriginalData = null;
    state.progressionData = null;
    state.uptakeAssayData = null;
    state.uptakeAssayEntries = {};
    state.deconvResults = null;
    state.deconvDisplayComponents = [];
    state.batchDeconvData = null;
    state.timeChangeMSData = null;
    state.timeChangeReplicateAssignments = {};
    state.timeChangeReplicateCache = null;
    state.masscalcData = null;
    state.deconvAutoRunSignature = '';
    state.batchDeconvAutoRunSignature = '';
    syncProgressionAssignmentsToSelectedFiles();
    refreshProgressionAssignmentsIfNeeded();
    syncUptakeAssayEntriesToSelectedFiles();
    refreshUptakeAssayInputsIfNeeded();
    saveSelectedFiles();
    updateWavelengthCheckboxes();
    resetSingleSampleView();
    resetEICBatchView();
    resetDeconvolutionView();
    resetProgressionView();
    resetUptakeAssayView();
    resetBatchDeconvView();
    resetTimeChangeView();
    resetMasscalcView();
    renderSelectedFiles();
    renderFileList();
    updateSampleDropdowns();
    renderDefaultTabEmptyStates();
  });
}

async function loadVolumes() {
  const requestId = ++state.volumesRequestId;
  let data;
  try {
    data = await api.getVolumes();
  } catch (_) {
    // The volume list may be temporarily unavailable.
  }
  if (requestId !== state.volumesRequestId) return;
  state.systemVolumes = Array.isArray(data?.volumes) ? data.volumes : [];
  state.personalFolder = data?.personal_folder || null;
  renderMountButtons();
}

function getFileSearchQuery() {
  return String(state.fileSearchQuery || '').trim();
}

function isRecursiveFileSearchActive() {
  return getFileSearchQuery().length >= FILE_BROWSER_SEARCH_MIN_CHARS;
}

function clearPendingFileSearch() {
  if (state.fileSearchDebounceId) {
    clearTimeout(state.fileSearchDebounceId);
    state.fileSearchDebounceId = null;
  }
}

function resetFileSearchState(options = {}) {
  const render = options.render !== false;
  const input = document.getElementById('file-search-input');
  clearPendingFileSearch();
  state.fileSearchRequestId += 1;
  state.fileSearchQuery = '';
  state.fileSearchResults = [];
  state.fileSearchScopePath = '';
  state.fileSearchInFlight = false;
  state.fileSearchError = '';
  state.fileSearchTruncated = false;
  if (input) input.value = '';
  if (render) renderFileList();
}

function scheduleFileSearch(options = {}) {
  const immediate = options.immediate === true;
  const query = getFileSearchQuery();

  clearPendingFileSearch();

  if (!query) {
    state.fileSearchRequestId += 1;
    state.fileSearchResults = [];
    state.fileSearchScopePath = '';
    state.fileSearchInFlight = false;
    state.fileSearchError = '';
    state.fileSearchTruncated = false;
    renderFileList();
    return;
  }

  if (query.length < FILE_BROWSER_SEARCH_MIN_CHARS) {
    state.fileSearchRequestId += 1;
    state.fileSearchResults = [];
    state.fileSearchScopePath = '';
    state.fileSearchInFlight = false;
    state.fileSearchError = '';
    state.fileSearchTruncated = false;
    renderFileList();
    return;
  }

  if (immediate) {
    runFileSearch();
    return;
  }

  state.fileSearchDebounceId = setTimeout(() => {
    runFileSearch();
  }, FILE_BROWSER_SEARCH_DEBOUNCE_MS);
}

async function runFileSearch() {
  const query = getFileSearchQuery();
  if (query.length < FILE_BROWSER_SEARCH_MIN_CHARS) {
    renderFileList();
    return;
  }

  clearPendingFileSearch();

  const requestId = state.fileSearchRequestId + 1;
  state.fileSearchRequestId = requestId;
  state.fileSearchResults = [];
  state.fileSearchScopePath = state.currentPath;
  state.fileSearchInFlight = true;
  state.fileSearchError = '';
  state.fileSearchTruncated = false;
  renderFileList();

  try {
    const data = await api.searchBrowser(
      state.currentPath,
      query,
      FILE_BROWSER_SEARCH_LIMIT,
      state.runRouterSettings.initialsRoot || state.currentPath
    );
    if (requestId !== state.fileSearchRequestId) return;
    state.fileSearchResults = Array.isArray(data.items) ? data.items : [];
    state.fileSearchScopePath = data.path || state.currentPath;
    state.fileSearchInFlight = false;
    state.fileSearchError = '';
    state.fileSearchTruncated = data.truncated === true;
    renderFileList();
  } catch (err) {
    if (requestId !== state.fileSearchRequestId) return;
    state.fileSearchResults = [];
    state.fileSearchScopePath = state.currentPath;
    state.fileSearchInFlight = false;
    state.fileSearchError = err.message || 'Search failed';
    state.fileSearchTruncated = false;
    renderFileList();
  }
}

async function browseTo(path, options = {}) {
  const targetPath = normalizeEnteredPath(path);
  const silent = !!options.silent;
  const throwOnError = !!options.throwOnError;
  const rememberMountCandidate = !!options.rememberMountCandidate;
  const sourcePath = options.sourcePath || targetPath;
  try {
    const data = await api.browse(targetPath, {
      includeState: options.includeState === true,
    });
    state.currentPath = data.path;
    state.browseItems = data.items || [];
    document.getElementById('path-input').value = data.path;
    localStorage.setItem('lcms-browse-path', data.path);
    if (rememberMountCandidate) {
      rememberCustomMountPath(data.path, sourcePath);
    }
    if (isRecursiveFileSearchActive()) {
      scheduleFileSearch({ immediate: true });
    } else {
      renderFileList();
    }
    return data;
  } catch (err) {
    if (!silent) toast(`Browse failed: ${err.message}`, 'error');
    if (throwOnError) throw err;
    return null;
  }
}

async function initializeBrowsePath() {
  const candidates = [];
  if (state.currentPath) candidates.push(state.currentPath);
  try {
    const cfg = await api.config();
    if (cfg && cfg.default_path) candidates.push(cfg.default_path);
  } catch (_) {
    // Ignore and keep fallbacks below.
  }

  candidates.push('/Volumes', '/');

  const seen = new Set();
  for (const p of candidates) {
    if (!p || seen.has(p)) continue;
    seen.add(p);
    try {
      await browseTo(p, { silent: true, throwOnError: true });
      return;
    } catch (_) {
      // Try next fallback path.
    }
  }

  toast('Browse failed: could not open any default path', 'error');
}

function describeFileSearchItem(item) {
  switch (item?.kind) {
    case 'sample-folder':
      return 'Sample';
    case 'rslt-run':
    case 'olax-run':
      return 'Run';
    case 'rslt-container':
    case 'olax-container':
      return 'Container';
    case 'directory':
      return 'Folder';
    case 'file':
      return 'File';
    default:
      if (item?.is_d_folder) return 'Sample';
      if (item?.is_dir) return 'Folder';
      return 'File';
  }
}

function formatFileSearchMeta(item) {
  const parent = String(item?.parent || '.');
  return `${describeFileSearchItem(item)} • ${parent}`;
}

function renderFileSearchStatus() {
  const el = document.getElementById('file-search-status');
  if (!el) return;

  const query = getFileSearchQuery();
  if (!query) {
    el.textContent = '';
    el.classList.remove('is-error');
    el.style.display = 'none';
    return;
  }

  let text = '';
  let isError = false;
  if (query.length < FILE_BROWSER_SEARCH_MIN_CHARS) {
    text = `Type at least ${FILE_BROWSER_SEARCH_MIN_CHARS} characters to search recursively under ${state.currentPath}`;
  } else if (state.fileSearchInFlight) {
    text = `Searching for "${query}" under ${state.currentPath}...`;
  } else if (state.fileSearchError) {
    text = `Search failed: ${state.fileSearchError}`;
    isError = true;
  } else {
    const count = state.fileSearchResults.length;
    const countLabel = state.fileSearchTruncated ? `Showing first ${count}` : String(count);
    text = `${countLabel} match${count === 1 ? '' : 'es'} for "${query}" under ${state.fileSearchScopePath || state.currentPath}`;
  }

  el.textContent = text;
  el.classList.toggle('is-error', isError);
  el.style.display = 'block';
}

function renderFileList() {
  const container = document.getElementById('file-list');
  const searchMode = isRecursiveFileSearchActive();
  renderFileSearchStatus();

  let items = searchMode
    ? [...state.fileSearchResults]
    : [...state.browseItems].filter((item) => {
        if (!item || item.is_dir || item.is_d_folder) return true;
        return !String(item.name || '').toLowerCase().endsWith('.pdf');
      });

  // Sort
  items = sortItems(items, state.sortMode);

  container.innerHTML = '';

  if (searchMode && state.fileSearchError) {
    container.innerHTML = `<p class="muted" style="padding:12px;">Search failed: ${escapeHtml(state.fileSearchError)}</p>`;
    return;
  }

  if (items.length === 0) {
    if (searchMode && state.fileSearchInFlight) {
      container.innerHTML = '<p class="muted" style="padding:12px;">Searching...</p>';
    } else if (searchMode) {
      container.innerHTML = '<p class="muted" style="padding:12px;">No matching items under this path</p>';
    } else {
      container.innerHTML = '<p class="muted" style="padding:12px;">Empty directory</p>';
    }
    return;
  }

  const renderLabelHtml = (item) => {
    const titlePath = escapeAttr(String(item.path || ''));
    const name = escapeHtml(String(item.name || ''));
    if (!searchMode) {
      return `<span class="file-name" title="${titlePath}">${name}</span>`;
    }
    const metaTitle = escapeAttr(String(item.parent_path || item.path || ''));
    const meta = escapeHtml(formatFileSearchMeta(item));
    return `
      <div class="file-item-text">
        <span class="file-name" title="${titlePath}">${name}</span>
        <span class="file-item-meta" title="${metaTitle}">${meta}</span>
      </div>
    `;
  };

  const orderedItems = searchMode
    ? items
    : [
        ...items.filter((item) => item.is_dir && !item.is_d_folder),
        ...items.filter((item) => item.is_d_folder),
        ...items.filter((item) => !item.is_dir && !item.is_d_folder),
      ];

  orderedItems.forEach(item => {
    const el = document.createElement('div');
    el.className = 'file-item';

    if (item.is_d_folder) {
      const isWashPosition = item.is_wash_position === true;
      const isSelected = state.selectedFiles.some(f => f.path === item.path);
      if (isWashPosition) {
        el.classList.add('file-item-wash');
      }
      el.innerHTML = `
        <input type="checkbox" class="d-folder-check" data-path="${escapeAttr(item.path)}" data-name="${escapeAttr(item.name)}" ${isSelected ? 'checked' : ''}>
        <span class="file-icon d-folder">&#9670;</span>
        ${renderLabelHtml(item)}
        ${isWashPosition ? `<span class="file-item-badge" title="Autosampler location ${escapeAttr(String(item.sample_location || '91'))}">Wash ${escapeHtml(String(item.sample_location || '91'))}</span>` : ''}
      `;
      const checkbox = el.querySelector('.d-folder-check');
      checkbox.addEventListener('change', (e) => {
        if (e.target.checked) {
          selectFile(item);
        } else {
          deselectFile(item.path);
        }
      });
      el.style.cursor = 'pointer';
      el.addEventListener('click', (e) => {
        if (e.target === checkbox) return;
        checkbox.checked = !checkbox.checked;
        checkbox.dispatchEvent(new Event('change', { bubbles: true }));
      });
    } else if (item.is_dir) {
      el.innerHTML = `
        <span class="file-icon folder">&#128193;</span>
        ${renderLabelHtml(item)}
      `;
      el.addEventListener('click', () => {
        if (searchMode) resetFileSearchState({ render: false });
        browseTo(item.path);
      });
      el.style.cursor = 'pointer';
    } else {
      el.innerHTML = `
        <span class="file-icon">&#128196;</span>
        ${renderLabelHtml(item)}
      `;
      if (searchMode) {
        el.addEventListener('click', () => {
          resetFileSearchState({ render: false });
          browseTo(item.parent_path || state.currentPath);
        });
        el.style.cursor = 'pointer';
      } else {
        el.style.opacity = '0.5';
      }
    }

    container.appendChild(el);
  });
}

function sortItems(items, mode) {
  const sorted = [...items];
  const naturalNameCompare = (a, b) => String(a || '').localeCompare(String(b || ''), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
  const washBias = (item) => (item && item.is_d_folder && item.is_wash_position ? 1 : 0);
  const applyWashBias = (a, b) => {
    const diff = washBias(a) - washBias(b);
    return diff !== 0 ? diff : null;
  };
  const dateValue = (item) => {
    if (item?.is_dir && !item.is_d_folder) {
      // A copied experiment folder may have a much newer filesystem birth
      // time. Its leading calendar date retains the original experiment day.
      const name = String(item.name || '').trim();
      const compact = name.match(/^(\d{4})(\d{2})(\d{2})(?!\d)/);
      const separated = name.match(/^(\d{4})([._ -])(\d{2})\2(\d{2})(?!\d)/);
      const parts = compact ? compact.slice(1) : (separated ? [separated[1], separated[3], separated[4]] : null);
      if (parts) {
        const [year, month, day] = parts.map(Number);
        const date = new Date(Date.UTC(year, month - 1, day));
        if (date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day) {
          return date.getTime() / 1000;
        }
      }
      const created = Number(item.created);
      if (Number.isFinite(created) && created > 0) return created;
    }
    const modified = Number(item?.modified);
    return Number.isFinite(modified) ? modified : 0;
  };
  switch (mode) {
    case 'name-asc':
      sorted.sort((a, b) => applyWashBias(a, b) ?? naturalNameCompare(a.name, b.name));
      break;
    case 'name-desc':
      sorted.sort((a, b) => applyWashBias(a, b) ?? naturalNameCompare(b.name, a.name));
      break;
    case 'date-asc':
      sorted.sort((a, b) => applyWashBias(a, b) ?? (dateValue(a) - dateValue(b)));
      break;
    case 'date-desc':
    default:
      sorted.sort((a, b) => applyWashBias(a, b) ?? (dateValue(b) - dateValue(a)));
      break;
  }
  return sorted;
}

function selectFile(file) {
  if (!state.selectedFiles.some(f => f.path === file.path)) {
    state.selectedFiles.push(file);
    state.deconvAutoRunSignature = '';
    state.batchDeconvAutoRunSignature = '';
    state.uptakeAssayData = null;
    syncProgressionAssignmentsToSelectedFiles();
    refreshProgressionAssignmentsIfNeeded();
    syncUptakeAssayEntriesToSelectedFiles();
    refreshUptakeAssayInputsIfNeeded();
    saveSelectedFiles();
    renderSelectedFiles();
    updateSampleDropdowns();
    loadSampleMeta(file.path);
    renderReportSummary();
  }
}

function deselectFile(path) {
  state.selectedFiles = state.selectedFiles.filter(f => f.path !== path);
  delete state.loadedSamples[path];
  state.deconvAutoRunSignature = '';
  state.batchDeconvAutoRunSignature = '';
  state.uptakeAssayData = null;
  syncProgressionAssignmentsToSelectedFiles();
  refreshProgressionAssignmentsIfNeeded();
  syncUptakeAssayEntriesToSelectedFiles();
  refreshUptakeAssayInputsIfNeeded();
  saveSelectedFiles();
  renderSelectedFiles();
  renderFileList(); // update checkboxes
  updateSampleDropdowns();
  renderReportSummary();
}

function saveSelectedFiles() {
  localStorage.setItem('lcms-selected-files', JSON.stringify(state.selectedFiles));
}

function renderSelectedFiles() {
  const container = document.getElementById('selected-files-list');
  const count = document.getElementById('selected-count');
  const clearBtn = document.getElementById('btn-clear-all');
  const timeChangeRequirement = document.getElementById('timechange-sample-requirement');

  count.textContent = state.selectedFiles.length;
  clearBtn.style.display = state.selectedFiles.length > 0 ? 'block' : 'none';
  if (timeChangeRequirement) timeChangeRequirement.hidden = state.selectedFiles.length !== 1;
  renderTimeChangeUvControls();

  renderTimeChangeReplicateControls();

  if (state.selectedFiles.length === 0) {
    container.innerHTML = '<p class="muted">No files selected</p>';
    return;
  }

  container.innerHTML = '';
  state.selectedFiles.forEach(file => {
    const el = document.createElement('div');
    el.className = 'selected-file-item';
    el.innerHTML = `
      <span class="name" title="${escapeAttr(file.path)}">${escapeHtml(file.name)}</span>
      <button class="remove-btn" title="Remove">&times;</button>
    `;
    el.querySelector('.remove-btn').addEventListener('click', () => deselectFile(file.path));
    container.appendChild(el);
  });
}

function refreshProgressionAssignmentsIfNeeded() {
  const tab = document.getElementById('tab-progression');
  const container = document.getElementById('progression-assignments');
  if (!tab || !container) return;
  const tabIsVisible = !tab.classList.contains('hidden');
  if (tabIsVisible || container.children.length > 0) {
    renderProgressionAssignments();
  }
}

async function loadSampleMeta(path, options = {}) {
  const silent = options.silent === true;
  try {
    const meta = await api.loadSample(path);
    state.loadedSamples[path] = meta;
    qtofSyncSamples(state.selectedFiles, state.loadedSamples);
    updateWavelengthCheckboxes();
    renderTimeChangeUvControls();
    const sampleLabel = meta.name || path.split(/[\\/]/).pop();
    if (silent) {
      return meta;
    }
    if (meta.run_in_progress) {
      toast(`Loaded partial run: ${sampleLabel} (still acquiring, not cached)`, 'warning');
    } else {
      toast(`Loaded: ${sampleLabel}`, 'success');
    }
    return meta;
  } catch (err) {
    if (!silent) {
      toast(`Failed to load sample: ${err.message}`, 'error');
      return null;
    }
    throw err;
  }
}

function availableUvWavelengths(meta) {
  return [...new Set((meta?.uv_wavelengths || meta?.wavelengths || []).map(Number).filter(wl=>Number.isFinite(wl)&&wl>0))].sort((a,b)=>a-b);
}

function defaultUvWavelength(available) {
  return available.includes(194) ? 194 : available.includes(214) ? 214 : available[0];
}

function preferredUvWavelength(meta, selected) {
  const available=availableUvWavelengths(meta);
  for(const value of selected.map(Number).filter(Number.isFinite)) {
    const nearest=available.reduce((best,wl)=>Math.abs(wl-value)<Math.abs(best-value)?wl:best,Infinity);
    if(Math.abs(nearest-value)<=5)return nearest;
  }
  return defaultUvWavelength(available);
}

function uvWavelengthChoices(samples, previous) {
  const known=new Set(previous.map(option=>Number(option.value)));
  const selected=new Set(previous.filter(option=>option.checked).map(option=>Number(option.value)));
  const all=new Set();
  for(const meta of Object.values(samples)) {
    const available=availableUvWavelengths(meta);available.forEach(wl=>all.add(wl));
    // Give newly encountered channels an applicable default. Preserve deliberate
    // changes (including all-unchecked) when the same channels are loaded again.
    if(available.length && (!previous.length || available.some(wl=>!known.has(wl)))
        && !available.some(wl=>selected.has(wl)))selected.add(defaultUvWavelength(available));
  }
  return [...all].sort((a,b)=>a-b).map(value=>({value,checked:selected.has(value)}));
}

function updateWavelengthCheckboxes() {
  const container = document.getElementById('uv-wavelength-checks');
  const choices=uvWavelengthChoices(state.loadedSamples,Array.from(container.querySelectorAll('.wl-check')));

  if (!choices.length) {
    container.innerHTML = '<p class="muted">Load a sample to see wavelengths</p>';
    return;
  }

  container.innerHTML = '';
  choices.forEach(({value:wl,checked}) => {
    const label = document.createElement('label');
    label.className = 'checkbox-label';
    label.innerHTML = `<input type="checkbox" class="wl-check" value="${wl}" ${checked ? 'checked' : ''}> ${wl} nm`;
    container.appendChild(label);
  });
}

function getSelectedWavelengths() {
  return Array.from(document.querySelectorAll('.wl-check:checked')).map(cb => parseFloat(cb.value));
}

function updateSampleDropdowns() {
  const selects = [
    document.getElementById('single-sample-select'),
    document.getElementById('bgsub-sample-a-select'),
    document.getElementById('bgsub-sample-b-select'),
    document.getElementById('eic-sample-select'),
    document.getElementById('deconv-sample-select'),
    document.getElementById('masscalc-sample-select'),
    document.getElementById('report-sample-select'),
  ];

  selects.forEach(sel => {
    if (!sel) return;
    const currentVal = sel.value;
    sel.innerHTML = '<option value="">-- Select sample --</option>';
    state.selectedFiles.forEach(file => {
      const opt = document.createElement('option');
      opt.value = file.path;
      opt.textContent = file.name;
      sel.appendChild(opt);
    });
    // Restore selection if still valid
    if (state.selectedFiles.some(f => f.path === currentVal)) {
      sel.value = currentVal;
    }
  });

  syncSingleSampleMetrics();
  syncBackgroundSubtractionSelections();
  syncDeconvBackgroundSelection();
  syncDeconvMwAlgorithmDefault(document.getElementById('deconv-sample-select')?.value || '');
  qtofSyncSamples(state.selectedFiles, state.loadedSamples);
}

function syncBackgroundSubtractionSelections() {
  const backgroundSelect = document.getElementById('bgsub-background-select');
  const sampleASelect = document.getElementById('bgsub-sample-a-select');
  const sampleBSelect = document.getElementById('bgsub-sample-b-select');
  if (!backgroundSelect || !sampleASelect || !sampleBSelect) return;

  const candidatePaths = [sampleASelect.value, sampleBSelect.value]
    .filter(Boolean)
    .filter((path, index, arr) => arr.indexOf(path) === index);

  const currentBackground = backgroundSelect.value;
  if (candidatePaths.length === 0) {
    backgroundSelect.innerHTML = '<option value="">-- Choose two files first --</option>';
    return;
  }

  backgroundSelect.innerHTML = '<option value="">-- Select background --</option>';
  candidatePaths.forEach((path) => {
    const file = state.selectedFiles.find((entry) => entry.path === path);
    const opt = document.createElement('option');
    opt.value = path;
    opt.textContent = file?.name || path.split(/[\\/]/).pop() || path;
    backgroundSelect.appendChild(opt);
  });

  if (candidatePaths.includes(currentBackground)) {
    backgroundSelect.value = currentBackground;
  } else if (candidatePaths.length === 2) {
    backgroundSelect.value = candidatePaths[1];
  } else {
    backgroundSelect.value = candidatePaths[0];
  }
}

function syncDeconvBackgroundSelection() {
  const sampleSelect = document.getElementById('deconv-sample-select');
  const backgroundSelect = document.getElementById('deconv-background-select');
  if (!sampleSelect || !backgroundSelect) return;

  const samplePath = sampleSelect.value || '';
  const currentBackground = backgroundSelect.value || '';
  const candidates = state.selectedFiles
    .map((file) => ({ path: file.path, name: file.name }))
    .filter((file) => file.path && file.path !== samplePath);

  backgroundSelect.innerHTML = '<option value="">-- No background --</option>';
  candidates.forEach((file) => {
    const opt = document.createElement('option');
    opt.value = file.path;
    opt.textContent = file.name;
    backgroundSelect.appendChild(opt);
  });

  if (candidates.some((file) => file.path === currentBackground)) {
    backgroundSelect.value = currentBackground;
  } else {
    backgroundSelect.value = '';
  }
}

// ===== Background Subtraction Tab =====
function initBackgroundSubtraction() {
  const runBtn = document.getElementById('btn-run-bgsub');
  const sampleASelect = document.getElementById('bgsub-sample-a-select');
  const sampleBSelect = document.getElementById('bgsub-sample-b-select');
  const backgroundSelect = document.getElementById('bgsub-background-select');

  if (runBtn) runBtn.addEventListener('click', loadBackgroundSubtraction);
  [sampleASelect, sampleBSelect].forEach((sel) => {
    if (!sel) return;
    sel.addEventListener('change', () => {
      syncBackgroundSubtractionSelections();
    });
  });
  if (backgroundSelect) {
    backgroundSelect.addEventListener('change', () => {
      if (!backgroundSelect.value) return;
      const emptyVisible = !document.getElementById('bgsub-empty-state')?.classList.contains('hidden');
      if (emptyVisible) setBackgroundSubtractionEmptyState(true, true);
    });
  }

  syncBackgroundSubtractionSelections();
}

async function loadBackgroundSubtraction() {
  if (state.backgroundSubtractInFlight) return;

  const sampleAPath = document.getElementById('bgsub-sample-a-select')?.value || '';
  const sampleBPath = document.getElementById('bgsub-sample-b-select')?.value || '';
  const backgroundPath = document.getElementById('bgsub-background-select')?.value || '';

  if (!sampleAPath || !sampleBPath) {
    toast('Select two samples first', 'warning');
    return;
  }
  if (sampleAPath === sampleBPath) {
    toast('Choose two different samples for subtraction', 'warning');
    return;
  }
  if (!backgroundPath || (backgroundPath !== sampleAPath && backgroundPath !== sampleBPath)) {
    toast('Choose which selected file should be treated as the background', 'warning');
    return;
  }

  const samplePath = backgroundPath === sampleAPath ? sampleBPath : sampleAPath;
  const wavelengths = getSelectedWavelengths();
  const uvSmoothing = parseInt(document.getElementById('uv-smoothing').value, 10);
  const eicSmoothing = parseInt(document.getElementById('eic-smoothing').value, 10);
  const mzWindow = getMzWindow();

  state.backgroundSubtractInFlight = true;
  showLoading('Subtracting background...');
  try {
    const data = await api.runBackgroundSubtraction({
      samplePath,
      backgroundPath,
      wavelengths,
      uvSmoothing,
      eicSmoothing,
      mzTargets: state.mzTargets,
      mzWindow,
    });
    state.backgroundSubtractionSpectrumSelections = {};
    state.backgroundSubtractionData = data;
    renderBackgroundSubtraction(data);
    toast('Background subtraction finished', 'success');
  } catch (err) {
    toast(`Background subtraction failed: ${err.message}`, 'error');
  } finally {
    state.backgroundSubtractInFlight = false;
    hideLoading();
  }
}

function renderBackgroundSubtraction(data) {
  setBackgroundSubtractionEmptyState(false);

  const metricsBar = document.getElementById('bgsub-metrics');
  metricsBar.innerHTML = '';

  const uvAvail = data.uv && data.uv.wavelengths && data.uv.wavelengths.length > 0;
  const hasDualTic = Boolean(data.tic && data.tic.has_dual_polarity);
  const msAvail = hasDualTic
    ? Boolean((data.tic.times_pos && data.tic.times_pos.length) || (data.tic.times_neg && data.tic.times_neg.length))
    : Boolean(data.tic && data.tic.times && data.tic.times.length);
  const scanCount = Number(data.ms_scan_count) || 0;
  const sampleTitle = data.sample_name || 'Sample';
  const backgroundTitle = data.background_name || 'Background';
  const sampleLabel = escapeHtml(sampleTitle);
  const backgroundLabel = escapeHtml(backgroundTitle);
  const residualChannels = (() => {
    if (Array.isArray(data.residual_channels) && data.residual_channels.length > 0) {
      return data.residual_channels;
    }
    if (data.spectrum || (Array.isArray(data.spectrum_peaks) && data.spectrum_peaks.length > 0)) {
      return [{
        polarity: data.spectrum_polarity === 'negative' ? 'negative' : 'positive',
        spectrum: data.spectrum || null,
        spectrum_peaks: Array.isArray(data.spectrum_peaks) ? data.spectrum_peaks : [],
      }];
    }
    return [];
  })();
  const residualChannelLabels = residualChannels.map((channel) => (
    channel.polarity === 'negative' ? 'Negative' : 'Positive'
  ));

  metricsBar.innerHTML = `
    <div class="metric"><span class="dot blue"></span> ${sampleLabel} - ${backgroundLabel}</div>
    <div class="metric"><span class="dot ${uvAvail ? 'green' : 'red'}"></span> UV Data ${uvAvail ? 'Available' : 'Not found'}</div>
    <div class="metric"><span class="dot ${msAvail ? 'green' : 'red'}"></span> MS Data ${msAvail ? 'Available' : 'Not found'}</div>
    ${residualChannelLabels.length > 0 ? `<div class="metric"><span class="dot blue"></span> Residual MS ${escapeHtml(residualChannelLabels.join(' + '))}</div>` : ''}
    ${msAvail ? `<div class="metric"><span class="dot blue"></span> ${scanCount} MS Scans</div>` : ''}
  `;

  const uvContainer = document.getElementById('bgsub-uv-plots');
  uvContainer.innerHTML = '';
  if (uvAvail) {
    const titleInput = document.getElementById('label-uv-panel');
    const baseTitle = (titleInput && titleInput.value) || 'UV Chromatogram';
    const plotTitle = `${baseTitle} (${sampleTitle} - ${backgroundTitle})`;

    if (data.uv.wavelengths.length > 1) {
      const combinedDiv = document.createElement('div');
      combinedDiv.className = 'plot-container';
      combinedDiv.id = 'bgsub-uv-combined-plot';
      uvContainer.appendChild(combinedDiv);
      charts.plotUV('bgsub-uv-combined-plot', data.uv.wavelengths, plotTitle);
    } else if (data.uv.wavelengths.length === 1) {
      const singleDiv = document.createElement('div');
      singleDiv.className = 'plot-container';
      singleDiv.id = 'bgsub-uv-plot-0';
      uvContainer.appendChild(singleDiv);
      charts.plotUV('bgsub-uv-plot-0', data.uv.wavelengths, `${plotTitle} (${data.uv.wavelengths[0].nm} nm)`);
    }

    if (data.uv.wavelengths.length > 2) {
      data.uv.wavelengths.forEach((wl, index) => {
        const div = document.createElement('div');
        div.className = 'plot-container';
        div.id = `bgsub-uv-plot-${index}`;
        uvContainer.appendChild(div);
        charts.plotUV(`bgsub-uv-plot-${index}`, [wl], `${plotTitle} (${wl.nm} nm)`);
      });
    }
  } else {
    uvContainer.innerHTML = '<p class="placeholder-msg">No UV data available for the selected subtraction</p>';
  }

  const ticContainer = document.getElementById('bgsub-tic-plot');
  const summedSpectrumPanel = document.getElementById('bgsub-summed-spectrum-panel');
  ticContainer.innerHTML = '';
  if (summedSpectrumPanel) {
    summedSpectrumPanel.innerHTML = '';
    summedSpectrumPanel.className = 'plot-container hidden';
  }
  if (hasDualTic) {
    const ticTitle = document.getElementById('label-tic-panel');
    const baseTitle = (ticTitle && ticTitle.value) || 'Total Ion Chromatogram';
    ticContainer.className = 'plot-stack';

    const posDiv = document.createElement('div');
    posDiv.className = 'plot-container';
    posDiv.id = 'bgsub-tic-pos-plot';
    ticContainer.appendChild(posDiv);
    const posSpectrumDiv = document.createElement('div');
    posSpectrumDiv.className = 'plot-container';
    posSpectrumDiv.id = 'bgsub-summed-spectrum-pos-plot';
    ticContainer.appendChild(posSpectrumDiv);
    renderBgsubSummedSpectrumPlaceholder('bgsub-summed-spectrum-pos-plot', '(+)');
    renderBgsubInteractiveTicPlot({
      plotId: 'bgsub-tic-pos-plot',
      times: data.tic.times_pos,
      intensities: data.tic.intensities_pos,
      title: `${baseTitle} (+) (${sampleTitle} - ${backgroundTitle})`,
      color: '#1f77b4',
      samplePath: data.sample_path,
      polarity: 'positive',
      panelLabel: '(+)',
      spectrumPlotId: 'bgsub-summed-spectrum-pos-plot',
    });

    const negDiv = document.createElement('div');
    negDiv.className = 'plot-container';
    negDiv.id = 'bgsub-tic-neg-plot';
    ticContainer.appendChild(negDiv);
    const negSpectrumDiv = document.createElement('div');
    negSpectrumDiv.className = 'plot-container';
    negSpectrumDiv.id = 'bgsub-summed-spectrum-neg-plot';
    ticContainer.appendChild(negSpectrumDiv);
    renderBgsubSummedSpectrumPlaceholder('bgsub-summed-spectrum-neg-plot', '(−)');
    renderBgsubInteractiveTicPlot({
      plotId: 'bgsub-tic-neg-plot',
      times: data.tic.times_neg,
      intensities: data.tic.intensities_neg,
      title: `${baseTitle} (-) (${sampleTitle} - ${backgroundTitle})`,
      color: '#d62728',
      samplePath: data.sample_path,
      polarity: 'negative',
      panelLabel: '(−)',
      spectrumPlotId: 'bgsub-summed-spectrum-neg-plot',
    });
  } else if (data.tic && data.tic.times && data.tic.times.length > 0) {
    const ticTitle = document.getElementById('label-tic-panel');
    ticContainer.className = 'plot-stack';
    const ticDiv = document.createElement('div');
    ticDiv.className = 'plot-container';
    ticDiv.id = 'bgsub-tic-plot-main';
    ticContainer.appendChild(ticDiv);
    const spectrumDiv = document.createElement('div');
    spectrumDiv.className = 'plot-container';
    spectrumDiv.id = 'bgsub-summed-spectrum-plot';
    ticContainer.appendChild(spectrumDiv);
    renderBgsubSummedSpectrumPlaceholder('bgsub-summed-spectrum-plot');
    renderBgsubInteractiveTicPlot({
      plotId: 'bgsub-tic-plot-main',
      times: data.tic.times,
      intensities: data.tic.intensities,
      title: `${(ticTitle && ticTitle.value) || 'Total Ion Chromatogram'} (${sampleTitle} - ${backgroundTitle})`,
      color: '#ff7f0e',
      samplePath: data.sample_path,
      polarity: null,
      panelLabel: '',
      spectrumPlotId: 'bgsub-summed-spectrum-plot',
    });
  } else {
    ticContainer.className = 'plot-container';
    ticContainer.innerHTML = '<p class="placeholder-msg">No TIC data available for the selected subtraction</p>';
  }

  const spectrumContainer = document.getElementById('bgsub-spectrum-plot');
  const spectrumTable = document.getElementById('bgsub-spectrum-table');
  if (spectrumContainer) {
    spectrumContainer.innerHTML = '';
    if (residualChannels.length > 0) {
      spectrumContainer.className = 'plot-stack';
      residualChannels.forEach((channel) => {
        const polarity = channel.polarity === 'negative' ? 'negative' : 'positive';
        const polarityLabel = polarity === 'negative' ? 'Negative' : 'Positive';
        const plotId = `bgsub-spectrum-${polarity}-plot`;
        const plotWrap = document.createElement('div');
        plotWrap.className = 'plot-container';
        plotWrap.id = plotId;
        spectrumContainer.appendChild(plotWrap);
        if (channel.spectrum && Array.isArray(channel.spectrum.mz) && channel.spectrum.mz.length > 0) {
          charts.plotMassSpectrum(plotId, channel.spectrum.mz, channel.spectrum.intensities || [], [], {
            title: `Residual Mass Spectrum (${polarityLabel} Channel, ${sampleTitle} - ${backgroundTitle})`,
          });
        } else {
          plotWrap.innerHTML = `<p class="placeholder-msg">No summed MS spectrum available on the ${escapeHtml(polarityLabel.toLowerCase())} channel</p>`;
        }
      });
    } else {
      spectrumContainer.className = 'plot-container';
      spectrumContainer.innerHTML = '<p class="placeholder-msg">No summed MS spectrum available for the selected subtraction</p>';
    }
  }

  if (spectrumTable) {
    spectrumTable.innerHTML = '';
    if (residualChannels.length === 0) {
      spectrumTable.className = 'plot-container';
      spectrumTable.innerHTML = '<p class="placeholder-msg">No dominant residual m/z peaks were detected after subtraction</p>';
    } else {
      spectrumTable.className = 'plot-stack';
      residualChannels.forEach((channel) => {
        const polarity = channel.polarity === 'negative' ? 'negative' : 'positive';
        const polarityLabel = polarity === 'negative' ? 'Negative' : 'Positive';
        const peaks = Array.isArray(channel.spectrum_peaks) ? channel.spectrum_peaks : [];
        const card = document.createElement('div');
        card.className = 'plot-container';
        if (peaks.length === 0) {
          card.innerHTML = `
            <div class="toolbar-note">Strongest single residual chromatographic peak per m/z. If one mass appears at multiple retention times, only the highest apex is kept.</div>
            <div class="toolbar-note">Residual peak channel: ${escapeHtml(polarityLabel)}</div>
            <p class="placeholder-msg">No dominant residual m/z peaks were detected after subtraction on the ${escapeHtml(polarityLabel.toLowerCase())} channel</p>
          `;
        } else {
          const rows = peaks.map((peak) => `
            <tr>
              <td>${escapeHtml(String(peak.polarity || polarity))}</td>
              <td>${Number(peak.mz).toFixed(4)}</td>
              <td>${Number(peak.apex_time).toFixed(3)}</td>
              <td>${Number(peak.intensity).toExponential(3)}</td>
              <td>${Number(peak.area).toExponential(3)}</td>
              <td>${Number(peak.relative_intensity).toFixed(1)}%</td>
            </tr>
          `).join('');
          card.innerHTML = `
            <div class="toolbar-note">Strongest single residual chromatographic peak per m/z. If one mass appears at multiple retention times, only the highest apex is kept.</div>
            <div class="toolbar-note">Residual peak channel: ${escapeHtml(polarityLabel)}</div>
            <div class="data-table-wrapper">
              <table class="data-table">
                <thead>
                  <tr><th>Polarity</th><th>m/z</th><th>Apex RT</th><th>Apex Intensity</th><th>Peak Area</th><th>Relative</th></tr>
                </thead>
                <tbody>${rows}</tbody>
              </table>
            </div>
          `;
        }
        spectrumTable.appendChild(card);
      });
    }
  }

  const eicContainer = document.getElementById('bgsub-eic-plots');
  eicContainer.innerHTML = '';
  if (data.eic && data.eic.targets && data.eic.targets.length > 0) {
    const eicXRange = (() => {
      let maxTime = Number.NEGATIVE_INFINITY;
      (data.eic.targets || []).forEach((target) => {
        (target.times || []).forEach((tv) => {
          const t = Number(tv);
          if (Number.isFinite(t) && t > maxTime) maxTime = t;
        });
      });
      return Number.isFinite(maxTime) && maxTime > 0 ? [0, maxTime] : null;
    })();

    const combinedDiv = document.createElement('div');
    combinedDiv.className = 'plot-container';
    combinedDiv.id = 'bgsub-eic-combined';
    eicContainer.appendChild(combinedDiv);
    charts.plotEIC('bgsub-eic-combined', data.eic.targets, `Background-Subtracted EICs (${sampleTitle} - ${backgroundTitle})`, {
      xRange: eicXRange,
    });

    data.eic.targets.forEach((target, index) => {
      const div = document.createElement('div');
      div.className = 'plot-container';
      div.id = `bgsub-eic-${index}`;
      eicContainer.appendChild(div);
      const traceColor = charts.getColor(index);
      const polarityLabel = target.polarity === 'negative' ? ' (-)' : ' (+)';
      charts.plotEIC(`bgsub-eic-${index}`, [target], `Background-Subtracted EIC m/z ${target.mz.toFixed(2)}${polarityLabel}`, {
        xRange: eicXRange,
        colorIndexStart: index,
        traceColor,
        titleColor: traceColor,
      });
    });
  } else if (state.mzTargets.length === 0) {
    eicContainer.innerHTML = '<p class="placeholder-msg">Add target m/z values to compare background-subtracted EICs</p>';
  } else {
    eicContainer.innerHTML = '<p class="placeholder-msg">No EIC data available for the selected subtraction</p>';
  }
}

// ===== Single Sample Tab =====
function initSingleSample() {
  document.getElementById('btn-load-single').addEventListener('click', loadSingleSample);
  const singleSelect = document.getElementById('single-sample-select');
  if (singleSelect) {
    singleSelect.addEventListener('change', () => {
      syncSingleSampleMetrics();
      if (!singleSelect.value) return;
      loadSingleSample({ silentNoSelection: true });
    });
  }
  const singleAddBtn = document.getElementById('btn-single-add-mz');
  const singleAddInput = document.getElementById('single-mz-add-input');
  if (singleAddBtn && singleAddInput) {
    singleAddBtn.addEventListener('click', () => addMzTargetFromInput(singleAddInput));
    singleAddInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') addMzTargetFromInput(singleAddInput);
    });
  }

  const smilesInput = document.getElementById('single-smiles-input');
  const smilesBtn = document.getElementById('btn-single-smiles-to-target');
  const sketcherToggleBtn = document.getElementById('btn-single-toggle-sketcher');
  const useDrawnBtn = document.getElementById('btn-single-use-drawn');
  if (smilesBtn) smilesBtn.addEventListener('click', () => addSmilesMzTarget());
  if (smilesInput) {
    smilesInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addSmilesMzTarget();
      }
    });
  }
  if (sketcherToggleBtn) sketcherToggleBtn.addEventListener('click', () => toggleSingleSketcher());
  if (useDrawnBtn) useDrawnBtn.addEventListener('click', () => useDrawnStructureAsSmiles());

  // Export buttons
  document.querySelectorAll('.btn-export').forEach(btn => {
    btn.addEventListener('click', () => exportSingle(btn.dataset.format));
  });
}

function setSingleSmilesResult(message, tone = 'muted') {
  const resultEl = document.getElementById('single-smiles-result');
  if (!resultEl) return;
  resultEl.textContent = message;
  if (tone === 'error') {
    resultEl.style.color = 'var(--danger)';
  } else if (tone === 'success') {
    resultEl.style.color = 'var(--success)';
  } else {
    resultEl.style.color = 'var(--text-muted)';
  }
}

function getSingleSmilesAdduct() {
  const adductSel = document.getElementById('single-smiles-adduct');
  const key = adductSel ? adductSel.value : 'auto';
  if (key === 'auto') return 'auto';
  return ADDUCT_SPECS[key] ? key : 'auto';
}

function normalizeMassForFormalCharge(mass, netCharge) {
  const numericMass = Number(mass);
  const numericCharge = Number(netCharge || 0);
  if (!Number.isFinite(numericMass) || numericMass <= 0) return numericMass;
  if (!Number.isFinite(numericCharge) || numericCharge === 0) return numericMass;
  return numericMass - (numericCharge * PROTON_MASS);
}

function normalizeSmilesMassForAdduct(exactMass, netCharge) {
  return normalizeMassForFormalCharge(exactMass, netCharge);
}

async function computeSmilesMz(smiles, adductKey) {
  const props = await api.computeSmiles(smiles);
  const formula = String(props.formula || '');
  const exactMass = Number(props.exact_mass);
  const netCharge = Number(props.net_charge || 0);
  if (!Number.isFinite(exactMass) || exactMass <= 0) {
    throw new Error('Unable to calculate molecular mass from this SMILES');
  }

  let mz;
  let modeLabel;
  const neutralizedMass = normalizeSmilesMassForAdduct(exactMass, netCharge);
  if (adductKey === 'auto') {
    if (netCharge !== 0) {
      const ionMode = document.querySelector('input[name="ion-mode"]:checked')?.value || 'positive';
      const autoAdductKey = ionMode === 'negative' ? '[M-H]-' : '[M+H]+';
      const adduct = ADDUCT_SPECS[autoAdductKey];
      const denom = Math.abs(Number(adduct.charge) || 1);
      mz = (neutralizedMass + Number(adduct.delta || 0)) / denom;
      modeLabel = `${autoAdductKey} (auto from ${ionMode} mode; normalized from formal charge ${netCharge > 0 ? `+${netCharge}` : String(netCharge)})`;
    } else {
      const ionMode = document.querySelector('input[name="ion-mode"]:checked')?.value || 'positive';
      const autoAdductKey = ionMode === 'negative' ? '[M-H]-' : '[M+H]+';
      const adduct = ADDUCT_SPECS[autoAdductKey];
      const denom = Math.abs(Number(adduct.charge) || 1);
      mz = (exactMass + Number(adduct.delta || 0)) / denom;
      modeLabel = `${autoAdductKey} (auto from ${ionMode} mode)`;
    }
  } else {
    const adduct = ADDUCT_SPECS[adductKey] || ADDUCT_SPECS['[M+H]+'];
    const denom = Math.abs(Number(adduct.charge) || 1);
    mz = (neutralizedMass + Number(adduct.delta || 0)) / denom;
    modeLabel = netCharge !== 0
      ? `${adductKey} (normalized from formal charge ${netCharge > 0 ? `+${netCharge}` : String(netCharge)})`
      : adductKey;
  }

  if (!Number.isFinite(mz) || mz <= 0) {
    throw new Error('Calculated m/z is invalid');
  }

  return { formula, exactMass, neutralizedMass, mz, adductKey: modeLabel, netCharge };
}

async function addSmilesMzTarget(smilesOverride = '') {
  const smilesInput = document.getElementById('single-smiles-input');
  const mzInput = document.getElementById('single-mz-add-input');
  if (!smilesInput || !mzInput) return;

  const smiles = String(smilesOverride || smilesInput.value || '').trim();
  if (!smiles) {
    toast('Enter a SMILES string first', 'warning');
    return;
  }

  const adductKey = getSingleSmilesAdduct();
  showLoading('Calculating m/z from SMILES...');
  try {
    const result = await computeSmilesMz(smiles, adductKey);
    mzInput.value = result.mz.toFixed(4);
    const polarity = result.adductKey.includes('-') && result.adductKey.includes('[M') ? 'negative' : 'positive';
    const polarityButton = document.getElementById(`mz-add-${polarity}`);
    if (polarityButton) polarityButton.checked = true;
    const added = addMzTargetFromInput(mzInput);
    const massText = result.netCharge !== 0
      ? `Exact ion mass ${result.exactMass.toFixed(5)} Da | Neutralized mass ${result.neutralizedMass.toFixed(5)} Da`
      : `Exact mass ${result.exactMass.toFixed(5)} Da`;
    setSingleSmilesResult(
      `${result.formula || 'Formula n/a'} | ${massText} | ${result.adductKey}: m/z ${result.mz.toFixed(4)}`,
      'success'
    );
    if (added) toast(`Added m/z ${result.mz.toFixed(4)} from SMILES`, 'success');
  } catch (err) {
    setSingleSmilesResult(`SMILES calculation failed: ${err.message}`, 'error');
    toast(`SMILES calculation failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

// JSME runs inside an iframe (jsme-frame.html) for complete CSS isolation.
let _jsmeReady = false;

function _jsmeFrame() {
  return document.getElementById('single-sketcher-frame');
}

function _initJsmeInFrame() {
  return new Promise((resolve, reject) => {
    const frame = _jsmeFrame();
    if (!frame || !frame.contentWindow) { reject(new Error('Sketcher frame missing')); return; }

    const timeout = setTimeout(() => { reject(new Error('JSME init timed out')); }, 15000);

    function onMsg(e) {
      if (!e.data || !e.data.type) return;
      if (e.data.type === 'jsme-ready') {
        clearTimeout(timeout);
        window.removeEventListener('message', onMsg);
        _jsmeReady = true;
        resolve();
      }
      if (e.data.type === 'jsme-error') {
        clearTimeout(timeout);
        window.removeEventListener('message', onMsg);
        reject(new Error(e.data.msg || 'JSME error'));
      }
    }
    window.addEventListener('message', onMsg);

    const w = Math.max(420, frame.clientWidth || 760);
    const h = Math.max(380, frame.clientHeight || 420);
    frame.contentWindow.postMessage({ type: 'jsme-init', width: w, height: h }, '*');
  });
}

function _getSmilesFromFrame() {
  return new Promise((resolve) => {
    const frame = _jsmeFrame();
    if (!frame || !frame.contentWindow) { resolve(''); return; }

    const timeout = setTimeout(() => resolve(''), 3000);
    function onMsg(e) {
      if (e.data && e.data.type === 'jsme-smiles') {
        clearTimeout(timeout);
        window.removeEventListener('message', onMsg);
        resolve(String(e.data.smiles || '').trim());
      }
    }
    window.addEventListener('message', onMsg);
    frame.contentWindow.postMessage({ type: 'jsme-get-smiles' }, '*');
  });
}

async function toggleSingleSketcher() {
  const wrap = document.getElementById('single-sketcher-wrap');
  const btn = document.getElementById('btn-single-toggle-sketcher');
  if (!wrap || !btn) return;

  const opening = wrap.classList.contains('hidden');
  if (!opening) {
    wrap.classList.add('hidden');
    btn.textContent = 'Draw Molecule';
    return;
  }

  wrap.classList.remove('hidden');
  btn.textContent = 'Hide Drawer';

  if (!_jsmeReady) {
    showLoading('Loading molecule drawer...');
    try {
      await _initJsmeInFrame();
    } catch (err) {
      wrap.classList.add('hidden');
      btn.textContent = 'Draw Molecule';
      toast(`Molecule drawer failed: ${err.message}`, 'error');
    } finally {
      hideLoading();
    }
  }
}

async function useDrawnStructureAsSmiles() {
  try {
    if (!_jsmeReady) { toast('Open the molecule drawer first', 'warning'); return; }
    const smiles = await _getSmilesFromFrame();
    if (!smiles) {
      toast('Draw a molecule first', 'warning');
      return;
    }
    const smilesInput = document.getElementById('single-smiles-input');
    if (smilesInput) smilesInput.value = smiles;
    await addSmilesMzTarget(smiles);
  } catch (err) {
    toast(`Could not use drawn structure: ${err.message}`, 'error');
  }
}

let _seqmodJsmeReady = false;

function _seqmodJsmeFrame() {
  return document.getElementById('seqmod-sketcher-frame');
}

function _initSeqmodJsmeInFrame() {
  return new Promise((resolve, reject) => {
    const frame = _seqmodJsmeFrame();
    if (!frame || !frame.contentWindow) { reject(new Error('Sketcher frame missing')); return; }

    const timeout = setTimeout(() => { reject(new Error('JSME init timed out')); }, 15000);

    function onMsg(e) {
      if (!e.data || !e.data.type) return;
      if (e.data.type === 'jsme-ready') {
        clearTimeout(timeout);
        window.removeEventListener('message', onMsg);
        _seqmodJsmeReady = true;
        resolve();
      }
      if (e.data.type === 'jsme-error') {
        clearTimeout(timeout);
        window.removeEventListener('message', onMsg);
        reject(new Error(e.data.msg || 'JSME error'));
      }
    }
    window.addEventListener('message', onMsg);

    const w = Math.max(420, frame.clientWidth || 760);
    const h = Math.max(380, frame.clientHeight || 420);
    frame.contentWindow.postMessage({ type: 'jsme-init', width: w, height: h }, '*');
  });
}

function _getSmilesFromSeqmodFrame() {
  return new Promise((resolve) => {
    const frame = _seqmodJsmeFrame();
    if (!frame || !frame.contentWindow) { resolve(''); return; }

    const timeout = setTimeout(() => resolve(''), 3000);
    function onMsg(e) {
      if (e.data && e.data.type === 'jsme-smiles') {
        clearTimeout(timeout);
        window.removeEventListener('message', onMsg);
        resolve(String(e.data.smiles || '').trim());
      }
    }
    window.addEventListener('message', onMsg);
    frame.contentWindow.postMessage({ type: 'jsme-get-smiles' }, '*');
  });
}

async function toggleSequenceModSketcher() {
  const wrap = document.getElementById('seqmod-sketcher-wrap');
  const btn = document.getElementById('btn-seqmod-toggle-sketcher');
  if (!wrap || !btn) return;

  const opening = wrap.classList.contains('hidden');
  if (!opening) {
    wrap.classList.add('hidden');
    btn.textContent = 'Draw Residue';
    return;
  }

  wrap.classList.remove('hidden');
  btn.textContent = 'Hide Drawer';

  if (!_seqmodJsmeReady) {
    showLoading('Loading modification drawer...');
    try {
      await _initSeqmodJsmeInFrame();
    } catch (err) {
      wrap.classList.add('hidden');
      btn.textContent = 'Draw Residue';
      toast(`Molecule drawer failed: ${err.message}`, 'error');
    } finally {
      hideLoading();
    }
  }
}

async function useDrawnStructureForSequenceMod() {
  try {
    if (!_seqmodJsmeReady) {
      toast('Open the modification drawer first', 'warning');
      return;
    }
    const smiles = await _getSmilesFromSeqmodFrame();
    if (!smiles) {
      toast('Draw a modification first', 'warning');
      return;
    }
    const context = getSequenceModContext();
    const targetIndex = context.activeIndex;
    if (!Number.isInteger(targetIndex) || targetIndex < 0) {
      toast('Select a target residue first', 'warning');
      return;
    }
    const smilesInput = document.querySelector(`.seqmod-custom-smiles-input[data-index="${targetIndex}"]`);
    if (smilesInput) smilesInput.value = smiles;
    patchSequenceModCustomEntry(targetIndex, { smiles, smilesResult: null });
    await applySequenceModSmilesMass(smiles, targetIndex);
  } catch (err) {
    toast(`Could not use drawn modification: ${err.message}`, 'error');
  }
}

async function loadSingleSample(options = {}) {
  if (state.singleLoadInFlight) return;
  const sampleSelect = document.getElementById('single-sample-select');
  const samplePath = sampleSelect.value;
  if (!samplePath) {
    if (!options.silentNoSelection) toast('Select a sample first', 'warning');
    return;
  }

  const wavelengths = getSelectedWavelengths();
  const ionMode = document.querySelector('input[name="ion-mode"]:checked').value;
  const uvSmoothing = parseInt(document.getElementById('uv-smoothing').value);
  const eicSmoothing = parseInt(document.getElementById('eic-smoothing').value);
  const mzWindow = getMzWindow();

  state.singleLoadInFlight = true;
  const analysisSettings = {
    path: samplePath, wavelengths: [...wavelengths], ionMode, uvSmoothing, eicSmoothing,
    mzWindow, mzTargets: state.mzTargets.map(target => typeof target === 'object' ? {...target} : target),
  };
  showLoading('Analyzing sample...');
  try {
    state.singleSpectrumSelections = {};
    const data = await api.getSingleSampleData(analysisSettings);
    if (sampleSelect.value !== samplePath) return;
    state.singleSampleData = { ...data, analysisSettings };
    renderSingleSample(state.singleSampleData);
    renderReportSummary();
    toast('Sample loaded successfully', 'success');
  } catch (err) {
    if (sampleSelect.value === samplePath) toast(`Analysis failed: ${err.message}`, 'error');
  } finally {
    state.singleLoadInFlight = false;
    hideLoading();
    if (sampleSelect.value && sampleSelect.value !== samplePath) {
      loadSingleSample({ silentNoSelection: true });
    }
  }
}

function syncSingleSampleMetrics() {
  const metricsBar = document.getElementById('single-metrics');
  if (!metricsBar) return;
  const samplePath = document.getElementById('single-sample-select')?.value || '';
  const data = state.singleSampleData;
  metricsBar.hidden = !samplePath || data?.analysisSettings?.path !== samplePath;
  if (metricsBar.hidden) {
    metricsBar.innerHTML = '';
    return;
  }

  const uvAvail = data.uv?.wavelengths?.length > 0;
  const msAvail = data.tic?.times?.length > 0;
  const scanCount = Number(data.ms_scan_count) || (msAvail ? data.tic.times.length : 0);
  metricsBar.innerHTML = `
    <div class="metric"><span class="dot ${uvAvail ? 'green' : 'red'}" aria-hidden="true"></span> UV Data ${uvAvail ? 'Available' : 'Not found'}</div>
    <div class="metric"><span class="dot ${msAvail ? 'green' : 'red'}" aria-hidden="true"></span> MS Data ${msAvail ? 'Available' : 'Not found'}</div>
    ${msAvail ? `<div class="metric"><span class="dot blue" aria-hidden="true"></span> ${scanCount} MS Scans</div>` : ''}
  `;
}

function renderSingleSample(data) {
  setSingleEmptyState(false);
  syncSingleSampleMetrics();
  const samplePath = document.getElementById('single-sample-select')?.value || '';
  const sampleName = state.loadedSamples[samplePath]?.name || samplePath.split(/[\\/]/).pop() || 'sample';
  const singlePlotIds = [];

  // UV plots
  const uvContainer = document.getElementById('single-uv-plots');
  uvContainer.innerHTML = '';
  if (data.uv && data.uv.wavelengths) {
    const titleInput = document.getElementById('label-uv-panel');
    const uvTitle = (titleInput && titleInput.value) || 'UV Chromatogram';

    if (data.uv.wavelengths.length > 1) {
      // One combined plot
      const div = document.createElement('div');
      div.className = 'plot-container';
      div.id = 'uv-combined-plot';
      uvContainer.appendChild(div);
      charts.plotUV('uv-combined-plot', data.uv.wavelengths, uvTitle);
      appendSingleChromatogramDownloads(uvContainer, {
        plotId: div.id, kind: 'uv', title: uvTitle, sampleName,
        traces: data.uv.wavelengths.map((wl, i) => ({...wl, color: charts.getColor(i)})),
      });
    } else if (data.uv.wavelengths.length === 1) {
      const div = document.createElement('div');
      div.className = 'plot-container';
      div.id = 'uv-plot-0';
      uvContainer.appendChild(div);
      charts.plotUV('uv-plot-0', data.uv.wavelengths, `${uvTitle} (${data.uv.wavelengths[0].nm} nm)`);
      appendSingleChromatogramDownloads(uvContainer, {
        plotId: div.id, kind: 'uv', title: `${uvTitle} (${data.uv.wavelengths[0].nm} nm)`, sampleName,
        traces: [{...data.uv.wavelengths[0], color: charts.getColor(0)}],
      });
    }

    // Also plot individual wavelengths if more than 2
    if (data.uv.wavelengths.length > 2) {
      data.uv.wavelengths.forEach((wl, i) => {
        const div = document.createElement('div');
        div.className = 'plot-container';
        div.id = `uv-plot-${i}`;
        uvContainer.appendChild(div);
        charts.plotUV(`uv-plot-${i}`, [wl], `${uvTitle} (${wl.nm} nm)`);
        appendSingleChromatogramDownloads(uvContainer, {
          plotId: div.id, kind: 'uv', title: `${uvTitle} (${wl.nm} nm)`, sampleName,
          traces: [{...wl, color: charts.getColor(0)}],
        });
      });
    }
  }

  // TIC plot(s)
  const ticContainer = document.getElementById('single-tic-plot');
  ticContainer.innerHTML = '';
  ticContainer.className = 'plot-stack';
  if (data.tic && data.tic.has_dual_polarity && data.tic.times_pos && data.tic.times_neg) {
    const ticTitle = document.getElementById('label-tic-panel');
    const baseTitle = (ticTitle && ticTitle.value) || 'Total Ion Chromatogram';

    const posDiv = document.createElement('div');
    posDiv.className = 'plot-container single-tic-compact';
    posDiv.id = 'single-tic-pos-plot';
    ticContainer.appendChild(posDiv);
    renderSingleInteractiveTicPlot({
      plotId: 'single-tic-pos-plot',
      times: data.tic.times_pos,
      intensities: data.tic.intensities_pos,
      title: `${baseTitle} (+)`,
      color: '#1f77b4',
      samplePath,
      polarity: 'positive',
      panelLabel: '(+)',
      spectrumPlotId: 'single-spectrum-pos-plot',
    });
    singlePlotIds.push('single-tic-pos-plot');
    appendSingleChromatogramDownloads(ticContainer, {
      plotId: posDiv.id, kind: 'tic', title: `${baseTitle} (+)`, sampleName, polarity: 'positive',
      traces: [{times: data.tic.times_pos, intensities: data.tic.intensities_pos, color: '#1f77b4'}],
    });

    const posSpectrumDiv = document.createElement('div');
    posSpectrumDiv.className = 'plot-container single-spectrum-compact';
    posSpectrumDiv.id = 'single-spectrum-pos-plot';
    ticContainer.appendChild(posSpectrumDiv);
    renderSingleSummedSpectrumPlaceholder('single-spectrum-pos-plot', '(+)');

    const negDiv = document.createElement('div');
    negDiv.className = 'plot-container single-tic-compact';
    negDiv.id = 'single-tic-neg-plot';
    ticContainer.appendChild(negDiv);
    renderSingleInteractiveTicPlot({
      plotId: 'single-tic-neg-plot',
      times: data.tic.times_neg,
      intensities: data.tic.intensities_neg,
      title: `${baseTitle} (−)`,
      color: '#d62728',
      samplePath,
      polarity: 'negative',
      panelLabel: '(−)',
      spectrumPlotId: 'single-spectrum-neg-plot',
    });
    singlePlotIds.push('single-tic-neg-plot');
    appendSingleChromatogramDownloads(ticContainer, {
      plotId: negDiv.id, kind: 'tic', title: `${baseTitle} (-)`, sampleName, polarity: 'negative',
      traces: [{times: data.tic.times_neg, intensities: data.tic.intensities_neg, color: '#d62728'}],
    });

    const negSpectrumDiv = document.createElement('div');
    negSpectrumDiv.className = 'plot-container single-spectrum-compact';
    negSpectrumDiv.id = 'single-spectrum-neg-plot';
    ticContainer.appendChild(negSpectrumDiv);
    renderSingleSummedSpectrumPlaceholder('single-spectrum-neg-plot', '(−)');
  } else if (data.tic && data.tic.times && data.tic.times.length > 0) {
    const ticTitle = document.getElementById('label-tic-panel');
    const ticDiv = document.createElement('div');
    ticDiv.className = 'plot-container single-tic-compact';
    ticDiv.id = 'single-tic-plot-main';
    ticContainer.appendChild(ticDiv);
    renderSingleInteractiveTicPlot({
      plotId: 'single-tic-plot-main',
      times: data.tic.times,
      intensities: data.tic.intensities,
      title: (ticTitle && ticTitle.value) || 'Total Ion Chromatogram',
      color: '#ff7f0e',
      samplePath,
      polarity: null,
      panelLabel: '',
      spectrumPlotId: 'single-spectrum-plot',
    });
    singlePlotIds.push('single-tic-plot-main');
    appendSingleChromatogramDownloads(ticContainer, {
      plotId: ticDiv.id, kind: 'tic', title: (ticTitle && ticTitle.value) || 'Total Ion Chromatogram', sampleName,
      polarity: data.tic.polarity || (state.loadedSamples[samplePath]?.has_ms_pos ? 'positive'
        : state.loadedSamples[samplePath]?.has_ms_neg ? 'negative' : null),
      traces: [{times: data.tic.times, intensities: data.tic.intensities, color: '#ff7f0e'}],
    });

    const spectrumDiv = document.createElement('div');
    spectrumDiv.className = 'plot-container single-spectrum-compact';
    spectrumDiv.id = 'single-spectrum-plot';
    ticContainer.appendChild(spectrumDiv);
    renderSingleSummedSpectrumPlaceholder('single-spectrum-plot');
  } else {
    ticContainer.className = 'plot-container';
    ticContainer.innerHTML = '<p class="placeholder-msg">No MS data available</p>';
  }

  // EIC plots
  const eicContainer = document.getElementById('single-eic-plots');
  eicContainer.innerHTML = '';
  if (data.eic && data.eic.targets && data.eic.targets.length > 0) {
    const eicXRange = (() => {
      let maxTime = Number.NEGATIVE_INFINITY;
      (data.eic.targets || []).forEach((target) => {
        (target.times || []).forEach((tv) => {
          const t = Number(tv);
          if (Number.isFinite(t) && t > maxTime) maxTime = t;
        });
      });
      return Number.isFinite(maxTime) && maxTime > 0 ? [0, maxTime] : null;
    })();

    // Combined EIC
    const combinedDiv = document.createElement('div');
    combinedDiv.className = 'plot-container';
    combinedDiv.id = 'eic-combined-single';
    eicContainer.appendChild(combinedDiv);
    charts.plotEIC('eic-combined-single', data.eic.targets, 'Extracted Ion Chromatograms', {
      xRange: eicXRange,
    });
    const combinedDownloadRow = document.createElement('div');
    combinedDownloadRow.className = 'single-eic-download-row';
    combinedDownloadRow.innerHTML = `
      <button class="btn btn-sm" data-format="png">Download PNG</button>
      <button class="btn btn-sm" data-format="svg">Download SVG</button>
      <button class="btn btn-sm" data-format="pdf">Download PDF</button>
    `;
    eicContainer.appendChild(combinedDownloadRow);
    combinedDownloadRow.querySelectorAll('button[data-format]').forEach((btn) => {
      btn.addEventListener('click', () => exportSingleCombinedEic(btn.dataset.format));
    });

    // Individual EICs
    data.eic.targets.forEach((t, i) => {
      const div = document.createElement('div');
      div.className = 'plot-container';
      div.id = `eic-single-${i}`;
      eicContainer.appendChild(div);
      const traceColor = charts.getColor(i);
      const polarityLabel = t.polarity === 'negative' ? ' (−)' : ' (+)';
      charts.plotEIC(`eic-single-${i}`, [t], `EIC m/z ${t.mz.toFixed(2)}${polarityLabel}`, {
        xRange: eicXRange,
        colorIndexStart: i,
        traceColor,
        titleColor: traceColor,
      });
    });
  } else if (state.mzTargets.length === 0) {
    eicContainer.innerHTML = '<p class="placeholder-msg">Add target m/z values in Settings to view EIC plots</p>';
  } else {
    eicContainer.innerHTML = '<p class="placeholder-msg">No EIC data available</p>';
  }

  if (singlePlotIds.length > 0) {
    schedulePlotlyResize(singlePlotIds);
  }
}

function appendSingleChromatogramDownloads(container, options) {
  if (!options.traces?.length || options.traces.some(trace => !trace.times?.length || !trace.intensities?.length)) return;
  const row = document.createElement('div');
  row.className = options.deconvolution ? 'deconv-mass-download-row' : 'single-eic-download-row single-chromatogram-download-row';
  row.dataset.plotId = options.plotId;
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', `${options.title} downloads`);
  const buttons = [];
  for (const format of options.formats || ['csv', 'pdf', 'png']) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-sm';
    button.dataset.format = format;
    button.textContent = `Download ${format.toUpperCase()}`;
    button.addEventListener('click', async () => {
      if (row.dataset.busy === 'true') return;
      row.dataset.busy = 'true';
      buttons.forEach(item => { item.disabled = true; });
      try {
        await exportSingleChromatogram(options, format);
      } finally {
        row.dataset.busy = 'false';
        buttons.forEach(item => { item.disabled = false; });
      }
    });
    buttons.push(button);
    row.appendChild(button);
  }
  container.appendChild(row);
}

async function exportSingleChromatogram(options, format) {
  const name = String(options.sampleName || 'sample').replace(/\.(?:sirslt|rslt|olax|d)$/i, '');
  const suffix = options.kind === 'tic' ? `tic_${options.polarity || 'default'}`
    : options.traces.length === 1 ? `uv_${options.traces[0].wavelength ?? options.traces[0].nm}nm` : 'uv_combined';
  const contextTag = options.deconvolution ? `deconv_${options.backgroundSubtracted ? 'bgsub_' : ''}` : '';
  const filenameBase = `${sanitizeFilename(name)}_${contextTag}${suffix}`;
  showLoading(`Exporting ${format.toUpperCase()}...`);
  try {
    const response = await api.exportSingleChromatogram({
      kind: options.kind, polarity: options.polarity, traces: options.traces,
      title: options.title, sample_name: name, filename_base: filenameBase, format,
      ...(options.backgroundSubtracted ? { background_subtracted: true } : {}),
      dpi: parseInt(document.getElementById('export-dpi')?.value, 10) || 300,
      style: {
        ...buildCurrentDeconvStyle(),
        ...(options.deconvolution ? { x_axis_width_multiplier: 1, selection_window: options.selectionWindow } : {}),
      },
    });
    const blob = await backendResponseToBlob(response);
    const filename = getFilenameFromContentDisposition(response.headers.get('content-disposition'), `${filenameBase}.${format}`);
    downloadBlob(blob, filename);
    toast(`Exported ${format.toUpperCase()}`, 'success');
  } catch (err) {
    toast(`Chromatogram export failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

async function exportSingle(format) {
  if (!state.singleSampleData) {
    toast('Load a sample first', 'warning');
    return;
  }
  const fileBase = getSingleSampleFilenameBase('single_sample');
  if (format === 'pdf') {
    const exportContext = getSingleSampleExportContext();
    const samplePath = exportContext.path;
    if (!samplePath) {
      toast('Select a sample first', 'warning');
      return;
    }
    const dpi = parseInt(document.getElementById('export-dpi')?.value, 10) || 300;
    showLoading('Exporting PDF...');
    try {
      const response = await api.exportSingleSample({
        path: samplePath,
        kind: 'overview',
        format: 'pdf',
        dpi,
        ...exportContext,
      });
      const blob = await response.blob();
      const filename = getFilenameFromContentDisposition(
        response.headers.get('content-disposition'),
        `${fileBase}_single_sample.pdf`
      );
      downloadBlob(blob, filename);
      toast('Exported PDF', 'success');
    } catch (err) {
      toast(`Export failed: ${err.message}`, 'error');
    } finally {
      hideLoading();
    }
    return;
  }
  await exportAllPlots('tab-single', fileBase, format, {
    singleSample: true,
    pdfPerPage: 4,
    pdfOrientation: 'portrait',
    pdfPreset: 'deconv-like',
  });
}

function getSingleSampleFilenameBase(fallback = 'single_sample') {
  const samplePath = state.singleSampleData?.analysisSettings?.path || document.getElementById('single-sample-select')?.value || '';
  const selected = state.selectedFiles.find((f) => f.path === samplePath);
  let sampleName = selected?.name || (samplePath ? samplePath.split(/[\\/]/).pop() : '') || fallback;
  if (sampleName.toLowerCase().endsWith('.d')) sampleName = sampleName.slice(0, -2);
  return sanitizeFilename(sampleName || fallback);
}

function getSingleSampleExportContext() {
  const saved = state.singleSampleData?.analysisSettings;
  const settings = getReportSettingsPayload();
  if (saved) {
    settings.uv_wavelengths = saved.wavelengths;
    settings.uv_smoothing = saved.uvSmoothing;
    settings.eic_smoothing = saved.eicSmoothing;
  }
  return {
    path: saved?.path || document.getElementById('single-sample-select')?.value || '',
    mz_window: saved?.mzWindow ?? getMzWindow(),
    mz_targets: saved?.mzTargets ?? state.mzTargets,
    settings,
  };
}

async function exportSingleCombinedEic(format) {
  if (!state.singleSampleData) {
    toast('Load a sample first', 'warning');
    return;
  }
  const fileBase = `${getSingleSampleFilenameBase('single_sample')}_extracted_ion_chromatograms`;
  if (format === 'pdf') {
    const exportContext = getSingleSampleExportContext();
    const samplePath = exportContext.path;
    if (!samplePath) {
      toast('Select a sample first', 'warning');
      return;
    }
    const dpi = parseInt(document.getElementById('export-dpi')?.value, 10) || 300;
    showLoading('Exporting PDF...');
    try {
      const response = await api.exportSingleSample({
        path: samplePath,
        kind: 'eic-overlay',
        format: 'pdf',
        dpi,
        ...exportContext,
      });
      const blob = await response.blob();
      const filename = getFilenameFromContentDisposition(
        response.headers.get('content-disposition'),
        `${fileBase}.pdf`
      );
      downloadBlob(blob, filename);
      toast('Exported PDF', 'success');
    } catch (err) {
      toast(`Export failed: ${err.message}`, 'error');
    } finally {
      hideLoading();
    }
    return;
  }
  const plotDiv = document.getElementById('eic-combined-single');
  const traceCount = Array.isArray(plotDiv?.data) ? plotDiv.data.length : 0;
  const firstTraceColor = getFirstTraceColor(plotDiv);
  const legendEntries = (Array.isArray(plotDiv?.data) ? plotDiv.data : []).map((trace, i) => {
    const traceName = String(trace?.name || `m/z ${i + 1}`);
    const color = (typeof trace?.line?.color === 'string' && trace.line.color)
      || (typeof trace?.marker?.color === 'string' && trace.marker.color)
      || charts.getColor(i);
    return { name: traceName, color };
  });
  const singleSampleEicYMax = computeSingleSampleEicGlobalYMax([plotDiv]);
  await exportPlotById('eic-combined-single', fileBase, format, {
    // Reuse the same high-quality export style used for polished single-sample outputs.
    pdfPreset: 'deconv-like',
    singleSample: format === 'pdf',
    pdfPerPage: 1,
    pdfOrientation: 'landscape',
    pdfCropToPlot: format === 'pdf',
    pdfCropMarginPt: 8,
    singleSampleEic: true,
    singleSampleEicFitLegend: true,
    singleSampleEicMultiColLegend: true,
    singleSampleEicLegendEntries: legendEntries,
    traceCount,
    firstTraceColor,
    singleSampleEicYMax,
    exportHeightScale: 2 / 3,
    traceLineWidthMultiplier: 1.5,
    exportTransparentBackground: format === 'pdf',
    exportFilenameLabel: `${fileBase}.${format}`,
  });
}

/** Export all Plotly plots in a tab container as images. */
async function exportAllPlots(containerId, filenameBase, format, options = {}) {
  const container = document.getElementById(containerId);
  const plotDivs = container.querySelectorAll('.js-plotly-plot');
  if (plotDivs.length === 0) {
    toast('No plots to export', 'warning');
    return;
  }

  const dpi = parseInt(document.getElementById('export-dpi').value) || 300;
  const scale = dpi / 96;

  showLoading(`Exporting ${format.toUpperCase()}...`);
  try {
    if (format === 'pdf') {
      await exportPlotsAsPDF(plotDivs, filenameBase, scale, options);
      toast(`Exported ${plotDivs.length} plot(s) as PDF`, 'success');
      return;
    }

    for (let i = 0; i < plotDivs.length; i++) {
      const div = plotDivs[i];
      const suffix = plotDivs.length > 1 ? `_${i + 1}` : '';
      const filename = `${filenameBase}${suffix}.${format}`;
      const dims = getExportDimensions(div, scale, options);
      const exportOptions = {
        ...options,
        exportPixelWidth: dims.width,
        exportPixelHeight: dims.height,
      };
      const imageDataUrl = await buildExportImage(
        div,
        format,
        dims.width,
        dims.height,
        exportOptions
      );
      downloadBlob(dataUrlToBlob(imageDataUrl), filename);
    }
    toast(`Exported ${plotDivs.length} plot(s) as ${format.toUpperCase()}`, 'success');
  } catch (err) {
    toast(`Export failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

async function exportPlotsAsPDF(plotDivs, filenameBase, scale, options = {}) {
  if (!window.jspdf || !window.jspdf.jsPDF) {
    throw new Error('PDF library not loaded');
  }

  const { jsPDF } = window.jspdf;
  const isSingleSamplePdf = options.singleSample === true;
  const orientation = String(options.pdfOrientation || (isSingleSamplePdf ? 'portrait' : 'landscape'));
  const plotsPerPage = Math.max(1, parseInt(options.pdfPerPage, 10) || (isSingleSamplePdf ? 4 : 1));
  const singlePdfScale = isSingleSamplePdf
    ? Math.max(1.75, Math.min(3.0, Number(scale) || 1))
    : scale;
  const singleSampleEicYMax = Number.isFinite(Number(options.singleSampleEicYMax)) && Number(options.singleSampleEicYMax) > 0
    ? Number(options.singleSampleEicYMax)
    : (isSingleSamplePdf ? computeSingleSampleEicGlobalYMax(plotDivs) : null);

  if (options.pdfCropToPlot === true && plotDivs.length === 1) {
    const div = plotDivs[0];
    const singleSampleEic = (options.singleSampleEic === true && isSingleSampleEicPlot(div))
      || (isSingleSamplePdf && isSingleSampleEicPlot(div));
    const traceCount = Number(options.traceCount) || (Array.isArray(div?.data) ? div.data.length : 0);
    const firstTraceColor = options.firstTraceColor || getFirstTraceColor(div);
    const dims = getExportDimensions(div, scale, options);
    const dataUrl = await buildExportImage(
      div,
      'png',
      dims.width,
      dims.height,
      {
        singleSampleEic,
        singleSampleEicFitLegend: options.singleSampleEicFitLegend,
        singleSampleEicMultiColLegend: options.singleSampleEicMultiColLegend,
        singleSampleEicLegendEntries: options.singleSampleEicLegendEntries,
        traceCount,
        firstTraceColor,
        singleSampleEicYMax,
        pdfPreset: options.pdfPreset,
        pdfScale: singlePdfScale,
        exportFilenameLabel: options.exportFilenameLabel,
        exportPixelWidth: dims.width,
        exportPixelHeight: dims.height,
        traceLineWidthMultiplier: options.traceLineWidthMultiplier,
        exportTransparentBackground: options.exportTransparentBackground,
      }
    );
    const drawW = Math.max(120, Number(dims.width) || 120);
    const drawH = Math.max(120, Number(dims.height) || 120);
    const margin = Math.max(
      0,
      Number.isFinite(Number(options.pdfCropMarginPx))
        ? Number(options.pdfCropMarginPx)
        : (Number(options.pdfCropMarginPt) || 8)
    );
    const pageW = drawW + (margin * 2);
    const pageH = drawH + (margin * 2);
    const pdf = new jsPDF({
      orientation: pageW >= pageH ? 'landscape' : 'portrait',
      unit: 'px',
      format: [pageW, pageH],
      compress: true,
    });
    pdf.addImage(dataUrl, 'PNG', margin, margin, drawW, drawH, undefined, 'FAST');
    pdf.save(`${filenameBase}.pdf`);
    return;
  }

  const pdf = new jsPDF({
    orientation,
    unit: 'pt',
    format: 'a4',
    compress: true,
  });

  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 24;
  const contentWidth = pageWidth - margin * 2;
  const contentHeight = pageHeight - margin * 2;
  const verticalGap = isSingleSamplePdf ? 10 : 0;
  const slotHeight = isSingleSamplePdf
    ? ((contentHeight - (verticalGap * (plotsPerPage - 1))) / plotsPerPage)
    : contentHeight;

  for (let i = 0; i < plotDivs.length; i++) {
    const div = plotDivs[i];
    const singleSampleEic = (options.singleSampleEic === true && isSingleSampleEicPlot(div))
      || (isSingleSamplePdf && isSingleSampleEicPlot(div));
    const traceCount = Number(options.traceCount) || (Array.isArray(div?.data) ? div.data.length : 0);
    const firstTraceColor = options.firstTraceColor || getFirstTraceColor(div);
    const dims = getExportDimensions(div, scale, options);
    if (isSingleSamplePdf) {
      // Keep the same aspect ratio as the destination A4 slot to avoid squashing.
      dims.width = Math.max(900, Math.round(contentWidth * singlePdfScale));
      dims.height = Math.max(260, Math.round(slotHeight * singlePdfScale));
    }
    const dataUrl = await buildExportImage(
      div,
      'png',
      dims.width,
      dims.height,
      {
        singleSampleEic,
        singleSampleEicFitLegend: options.singleSampleEicFitLegend,
        singleSampleEicMultiColLegend: options.singleSampleEicMultiColLegend,
        singleSampleEicLegendEntries: options.singleSampleEicLegendEntries,
        traceCount,
        firstTraceColor,
        singleSampleEicYMax,
        pdfPreset: options.pdfPreset,
        pdfScale: singlePdfScale,
        exportFilenameLabel: options.exportFilenameLabel,
        exportPixelWidth: dims.width,
        exportPixelHeight: dims.height,
        traceLineWidthMultiplier: options.traceLineWidthMultiplier,
        exportTransparentBackground: options.exportTransparentBackground,
      }
    );

    if (i > 0 && (i % plotsPerPage) === 0) {
      pdf.addPage();
    }

    if (isSingleSamplePdf) {
      const slotIndex = i % plotsPerPage;
      const drawX = margin;
      const drawY = margin + (slotIndex * (slotHeight + verticalGap));
      pdf.addImage(dataUrl, 'PNG', drawX, drawY, contentWidth, slotHeight, undefined, 'FAST');
    } else {
      const sourceW = Math.max(1, Number(dims.width) || 1);
      const sourceH = Math.max(1, Number(dims.height) || 1);
      let drawW = contentWidth;
      let drawH = drawW * (sourceH / sourceW);
      if (drawH > contentHeight) {
        drawH = contentHeight;
        drawW = drawH * (sourceW / sourceH);
      }
      const drawX = margin + ((contentWidth - drawW) / 2);
      const drawY = margin + ((contentHeight - drawH) / 2);
      pdf.addImage(dataUrl, 'PNG', drawX, drawY, drawW, drawH, undefined, 'FAST');
    }
  }

  pdf.save(`${filenameBase}.pdf`);
}

function getPlotTitleText(plotDiv) {
  const title = plotDiv?.layout?.title;
  if (typeof title === 'string') return title;
  if (title && typeof title.text === 'string') return title.text;
  return '';
}

function isSingleSampleEicPlot(plotDiv) {
  const id = String(plotDiv?.id || '');
  if (id === 'eic-combined-single' || id.startsWith('eic-single-')) return true;
  const title = getPlotTitleText(plotDiv).toLowerCase();
  return title.includes('eic') || title.includes('extracted ion chromatograms');
}

function getExportDimensions(plotDiv, scale, options = {}) {
  const figWidthIn = parseFloat(document.getElementById('fig-width')?.value) || 6;
  const width = Math.max(600, Math.round(figWidthIn * 96 * scale));
  const layoutHeight = Number(plotDiv?.layout?.height);
  const baseHeight = Number.isFinite(layoutHeight) && layoutHeight > 0
    ? layoutHeight
    : (plotDiv?.offsetHeight || 320);
  const heightScale = Math.max(0.1, Number(options.exportHeightScale) || 1);
  const height = Math.max(120, Math.round(baseHeight * scale * heightScale));
  return { width, height };
}

function applyWebappExportStyle(layout) {
  return applyWebappExportStyleWithOptions(layout, {});
}

function applyWebappExportStyleWithOptions(layout, options = {}) {
  const styled = JSON.parse(JSON.stringify(layout || {}));
  const showGrid = document.getElementById('show-grid')?.checked ?? false;

  styled.paper_bgcolor = 'rgba(0,0,0,0)';
  styled.plot_bgcolor = 'rgba(0,0,0,0)';
  styled.font = {
    ...(styled.font || {}),
    family: 'Arial, Liberation Sans, DejaVu Sans, sans-serif',
    size: styled.font?.size || 10,
    color: '#000000',
  };
  if (styled.title && styled.title.font) {
    styled.title.font = { ...styled.title.font, color: '#000000' };
  }

  for (const key of Object.keys(styled)) {
    if (key.startsWith('xaxis') || key.startsWith('yaxis')) {
      const axis = styled[key] || {};
      styled[key] = {
        ...axis,
        color: '#000000',
        showgrid: showGrid,
        gridcolor: 'rgba(0,0,0,0.30)',
        zeroline: false,
      };
    }
  }

  if (styled.legend) {
    styled.legend = {
      ...styled.legend,
      bgcolor: 'rgba(0,0,0,0)',
      borderwidth: 0,
      font: { ...(styled.legend.font || {}), color: '#000000' },
    };
  }

  if (options.pdfPreset === 'deconv-like') {
    styled.paper_bgcolor = '#ffffff';
    styled.plot_bgcolor = '#ffffff';
    styled.showlegend = false;
    styled.font = {
      ...(styled.font || {}),
      size: 25,
      color: '#000000',
      family: 'Arial, Liberation Sans, DejaVu Sans, sans-serif',
    };
    if (styled.title) {
      const titleFont = (typeof styled.title === 'object' ? styled.title.font : null) || {};
      styled.title = {
        ...(typeof styled.title === 'object' ? styled.title : { text: String(styled.title || '') }),
        font: {
          ...titleFont,
          size: 30,
          color: '#000000',
          family: 'Arial, Liberation Sans, DejaVu Sans, sans-serif',
        },
      };
    }
    const m = styled.margin || {};
    styled.margin = {
      l: Math.max(120, Number(m.l) || 0),
      r: Math.max(40, Number(m.r) || 0),
      t: Math.max(90, Number(m.t) || 0),
      b: Math.max(100, Number(m.b) || 0),
      pad: Number(m.pad) || 0,
    };
    for (const key of Object.keys(styled)) {
      if (key.startsWith('xaxis') || key.startsWith('yaxis')) {
        const axis = styled[key] || {};
        const existingTitle = axis.title;
        const normalizedTitle = typeof existingTitle === 'string'
          ? { text: existingTitle }
          : (existingTitle || {});
        styled[key] = {
          ...axis,
          color: '#000000',
          linecolor: '#000000',
          linewidth: 1.4,
          showline: true,
          mirror: true,
          automargin: true,
          ticks: axis.ticks || 'outside',
          tickfont: {
            ...(axis.tickfont || {}),
            size: 23,
            color: '#000000',
            family: 'Arial, Liberation Sans, DejaVu Sans, sans-serif',
          },
          title: {
            ...normalizedTitle,
            font: {
              ...((normalizedTitle && normalizedTitle.font) || {}),
              size: 25,
              color: '#000000',
              family: 'Arial, Liberation Sans, DejaVu Sans, sans-serif',
            },
          },
          zeroline: false,
        };
      }
    }
  }

  if (options.exportTransparentBackground === true) {
    styled.paper_bgcolor = 'rgba(0,0,0,0)';
    styled.plot_bgcolor = 'rgba(0,0,0,0)';
    if (styled.legend) {
      styled.legend = {
        ...styled.legend,
        bgcolor: 'rgba(0,0,0,0)',
      };
    }
  }

  if (options.singleSampleEic === true) {
    const traceCount = Number(options.traceCount) || 0;
    const showLegend = traceCount > 1;
    const fitLegend = options.singleSampleEicFitLegend === true;
    const useMultiColumnLegend = fitLegend && options.singleSampleEicMultiColLegend === true;
    const axisTickSize = Number(styled?.xaxis?.tickfont?.size)
      || Number(styled?.yaxis?.tickfont?.size)
      || Number(styled?.font?.size)
      || 11;
    const exportPixelWidth = Math.max(600, Number(options.exportPixelWidth) || 1200);
    const exportPixelHeight = Math.max(240, Number(options.exportPixelHeight) || 520);
    styled.showlegend = showLegend;
    const m = styled.margin || {};
    styled.margin = {
      l: Math.max(60, Number(m.l) || 0),
      r: Math.max(showLegend ? (fitLegend ? 280 : 200) : 40, Number(m.r) || 0),
      t: Math.max(traceCount > 6 ? 64 : 72, Number(m.t) || 0),
      b: Math.max(56, Number(m.b) || 0),
      pad: Number(m.pad) || 0,
    };
    if (showLegend && !useMultiColumnLegend) {
      styled.legend = {
        ...(styled.legend || {}),
        x: 1.01,
        xanchor: 'left',
        y: 0.995,
        yanchor: 'top',
        bgcolor: 'rgba(255,255,255,0.9)',
        bordercolor: '#000000',
        borderwidth: 0.6,
        itemsizing: 'constant',
        font: {
          ...((styled.legend && styled.legend.font) || {}),
          color: '#000000',
          // Keep legend font synced with axis tick labels.
          size: axisTickSize,
          family: 'Arial, Liberation Sans, DejaVu Sans, sans-serif',
        },
      };
    }
    if (showLegend && useMultiColumnLegend) {
      const entries = Array.isArray(options.singleSampleEicLegendEntries)
        ? options.singleSampleEicLegendEntries.filter((e) => e && e.name)
        : [];
      if (entries.length > 0) {
        const rowHeightPx = Math.max(16, Math.round(axisTickSize * 1.30));
        const marginLeft = Number(styled.margin?.l) || 60;
        const marginTop = Number(styled.margin?.t) || 72;
        const marginBottom = Number(styled.margin?.b) || 56;
        const plotHeightPx = Math.max(100, exportPixelHeight - marginTop - marginBottom);
        const maxRows = Math.max(1, Math.floor(plotHeightPx / rowHeightPx));
        const columnCount = Math.max(1, Math.ceil(entries.length / maxRows));
        const rowsPerColumn = Math.ceil(entries.length / columnCount);

        const swatchWidth = Math.max(14, Math.round(axisTickSize * 1.25));
        const swatchGap = Math.max(6, Math.round(axisTickSize * 0.35));
        const textPadding = Math.max(10, Math.round(axisTickSize * 0.55));
        const maxNameLen = entries.reduce((acc, e) => Math.max(acc, String(e.name).length), 8);
        const columnWidth = Math.max(120, Math.round(swatchWidth + swatchGap + textPadding + (maxNameLen * axisTickSize * 0.56)));
        const requiredRightMargin = Math.round(columnCount * columnWidth + 18);

        styled.margin = {
          ...styled.margin,
          r: Math.max(Number(styled.margin?.r) || 0, requiredRightMargin),
        };
        styled.showlegend = false;

        const plotWidthPx = Math.max(140, exportPixelWidth - marginLeft - (Number(styled.margin?.r) || requiredRightMargin));
        const plotHeightPxAdjusted = Math.max(100, exportPixelHeight - marginTop - marginBottom);
        const legendLeftPad = 6;
        const firstColX = 1 + (legendLeftPad / plotWidthPx);
        const xStep = columnWidth / plotWidthPx;
        const yTop = 1 - ((axisTickSize * 0.15) / plotHeightPxAdjusted);
        const yStep = rowHeightPx / plotHeightPxAdjusted;

        const legendAnnotations = [];
        const legendShapes = [];
        entries.forEach((entry, idx) => {
          const col = Math.floor(idx / rowsPerColumn);
          const row = idx % rowsPerColumn;
          const y = yTop - (row * yStep);
          const xSwatch0 = firstColX + (col * xStep);
          const xSwatch1 = xSwatch0 + (swatchWidth / plotWidthPx);
          const xText = xSwatch1 + (swatchGap / plotWidthPx);
          legendShapes.push({
            type: 'line',
            xref: 'paper',
            yref: 'paper',
            x0: xSwatch0,
            x1: xSwatch1,
            y0: y,
            y1: y,
            line: {
              color: String(entry.color || '#000000'),
              width: Math.max(2, axisTickSize * 0.12),
            },
          });
          legendAnnotations.push({
            xref: 'paper',
            yref: 'paper',
            x: xText,
            y,
            xanchor: 'left',
            yanchor: 'middle',
            text: String(entry.name),
            showarrow: false,
            align: 'left',
            font: {
              family: 'Arial, Liberation Sans, DejaVu Sans, sans-serif',
              size: axisTickSize,
              color: '#000000',
            },
          });
        });
        styled.shapes = Array.isArray(styled.shapes) ? [...styled.shapes, ...legendShapes] : legendShapes;
        styled.annotations = Array.isArray(styled.annotations)
          ? [...styled.annotations, ...legendAnnotations]
          : legendAnnotations;
      }
    }
    if (!showLegend && options.firstTraceColor && styled.title) {
      const color = String(options.firstTraceColor);
      const titleObj = typeof styled.title === 'object'
        ? styled.title
        : { text: String(styled.title || '') };
      styled.title = {
        ...titleObj,
        font: {
          ...(titleObj.font || {}),
          color,
        },
      };
    }

    const yMax = Number(options.singleSampleEicYMax);
    if (Number.isFinite(yMax) && yMax > 0) {
      const yPad = yMax * 0.03;
      const yTop = yMax + yPad;
      styled.yaxis = {
        ...(styled.yaxis || {}),
        range: [0, yTop],
        autorange: false,
      };
    }
  }

  if (options.exportFilenameLabel) {
    const label = String(options.exportFilenameLabel);
    const marginLeft = Number(styled?.margin?.l) || 0;
    const marginBottom = Number(styled?.margin?.b) || 0;
    // Place filename under the x-axis title and aligned toward left tick labels.
    const labelXShift = -(Math.max(42, Math.min(110, marginLeft - 10)));
    const labelYShift = -(Math.max(58, Math.min(95, marginBottom - 8)));
    styled.annotations = Array.isArray(styled.annotations) ? [...styled.annotations] : [];
    styled.annotations.push({
      xref: 'paper',
      yref: 'paper',
      x: 0,
      y: 0,
      xanchor: 'left',
      yanchor: 'bottom',
      xshift: labelXShift,
      yshift: labelYShift,
      text: `<i>${label}</i>`,
      showarrow: false,
      align: 'left',
      font: {
        family: 'Arial, Liberation Sans, DejaVu Sans, sans-serif',
        size: 12,
        color: '#777777',
      },
    });
  }

  if (Array.isArray(styled.annotations)) {
    styled.annotations = styled.annotations.map((ann) => ({
      ...ann,
      font: { ...(ann.font || {}), color: ann?.font?.color || '#000000' },
      arrowcolor: ann.arrowcolor || '#000000',
    }));
  }

  return styled;
}

function applyExportTraceStyleWithOptions(data, options = {}) {
  const traces = Array.isArray(data) ? data : [];
  const customMultiplier = Number(options.traceLineWidthMultiplier);
  const hasCustomMultiplier = Number.isFinite(customMultiplier) && customMultiplier > 0;
  if (options.pdfPreset !== 'deconv-like' && !hasCustomMultiplier) return traces;
  const widthMultiplier = hasCustomMultiplier ? customMultiplier : 1.8;

  return traces.map((trace) => {
    if (!trace || typeof trace !== 'object') return trace;
    const next = { ...trace };
    const traceType = String(next.type || 'scatter');
    const mode = String(next.mode || '');
    const isLineLike = traceType === 'scatter' || traceType === 'scattergl';
    const drawsLines = mode.includes('lines') || mode === '' || mode === 'none';

    if (isLineLike && drawsLines) {
      const currentWidth = Number(next?.line?.width);
      const baseWidth = Number.isFinite(currentWidth) && currentWidth > 0 ? currentWidth : 1.8;
      next.line = {
        ...(next.line || {}),
        width: baseWidth * widthMultiplier,
      };
    }

    if (next.error_y && typeof next.error_y === 'object') {
      const ew = Number(next.error_y.width);
      if (Number.isFinite(ew) && ew > 0) {
        next.error_y = { ...next.error_y, width: ew * 1.5 };
      }
    }

    if (next.error_x && typeof next.error_x === 'object') {
      const ew = Number(next.error_x.width);
      if (Number.isFinite(ew) && ew > 0) {
        next.error_x = { ...next.error_x, width: ew * 1.5 };
      }
    }

    return next;
  });
}

function getFirstTraceColor(plotDiv) {
  const traces = Array.isArray(plotDiv?.data) ? plotDiv.data : [];
  if (traces.length === 0) return null;
  const t0 = traces[0] || {};
  if (typeof t0?.line?.color === 'string' && t0.line.color) return t0.line.color;
  if (typeof t0?.marker?.color === 'string' && t0.marker.color) return t0.marker.color;
  return null;
}

function computeSingleSampleEicGlobalYMax(plotDivs) {
  const divList = Array.from(plotDivs || []);
  let maxY = 0;
  divList.forEach((div) => {
    if (!isSingleSampleEicPlot(div)) return;
    const traces = Array.isArray(div?.data) ? div.data : [];
    traces.forEach((trace) => {
      const ys = Array.isArray(trace?.y) ? trace.y : [];
      ys.forEach((v) => {
        const n = Number(v);
        if (Number.isFinite(n) && n > maxY) maxY = n;
      });
    });
  });
  return maxY > 0 ? maxY : null;
}

async function buildExportImage(plotDiv, format, width, height, options = {}) {
  const temp = document.createElement('div');
  temp.style.position = 'fixed';
  temp.style.left = '-10000px';
  temp.style.top = '-10000px';
  temp.style.width = `${width}px`;
  temp.style.height = `${height}px`;
  document.body.appendChild(temp);

  try {
    const exportData = applyExportTraceStyleWithOptions(
      JSON.parse(JSON.stringify(plotDiv.data || [])),
      options
    );
    await Plotly.newPlot(
      temp,
      exportData,
      applyWebappExportStyleWithOptions(plotDiv.layout || {}, options),
      { responsive: false, displaylogo: false }
    );

    return await Plotly.toImage(temp, {
      format,
      width,
      height,
      scale: 1,
    });
  } finally {
    Plotly.purge(temp);
    temp.remove();
  }
}

function dataUrlToBlob(dataUrl) {
  if (typeof dataUrl !== 'string') {
    throw new Error('Invalid image data');
  }

  // Plotly can return:
  // 1) data URLs with base64 payload (png),
  // 2) data URLs with URL-encoded text payload (svg),
  // 3) raw SVG text in some environments.
  if (dataUrl.startsWith('<svg') || dataUrl.startsWith('<?xml')) {
    return new Blob([dataUrl], { type: 'image/svg+xml;charset=utf-8' });
  }

  if (!dataUrl.startsWith('data:')) {
    throw new Error('Unsupported export payload format');
  }

  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) {
    throw new Error('Malformed data URL');
  }

  const header = dataUrl.slice(0, commaIdx);
  const data = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/^data:([^;,]+)/i);
  const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
  const isBase64 = /;base64(?:;|$)/i.test(header);

  if (isBase64) {
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  }

  const text = decodeURIComponent(data);
  return new Blob([text], { type: mime });
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function maxFiniteValue(values) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  let maxVal = 0;
  for (let i = 0; i < values.length; i++) {
    const n = Number(values[i]);
    if (Number.isFinite(n) && n > maxVal) maxVal = n;
  }
  return maxVal;
}

function getDefaultProgressionRole(index, total) {
  if (index === 0) return 'initial';
  if (index === total - 1) return 'final';
  return 'mid';
}

function getProgressionRoleBaseLabel(role) {
  if (role === 'initial') return 'Initial';
  if (role === 'final') return 'Final';
  return 'Mid';
}

function buildAutoProgressionLabel(role, ordinal, totalForRole) {
  const base = getProgressionRoleBaseLabel(role);
  if (totalForRole <= 1) return base;
  return `${base} ${ordinal}`;
}

function computeAutoProgressionColorMap(assignments = state.progressionAssignments) {
  const colorsByPath = {};
  let activeIndex = 0;

  state.selectedFiles.forEach((file) => {
    const assignment = assignments?.[file.path] || {};
    if (assignment.active === false) return;
    colorsByPath[file.path] = NPG_COLOR_PALETTE[activeIndex % NPG_COLOR_PALETTE.length];
    activeIndex += 1;
  });

  state.selectedFiles.forEach((file) => {
    if (!colorsByPath[file.path]) {
      colorsByPath[file.path] = '#808080';
    }
  });

  return colorsByPath;
}

function computeAutoProgressionLabelMap() {
  const total = state.selectedFiles.length;
  const roleCounts = { initial: 0, mid: 0, final: 0 };
  const rolesByPath = {};

  state.selectedFiles.forEach((file, i) => {
    const assignment = state.progressionAssignments[file.path] || {};
    const role = assignment.role || getDefaultProgressionRole(i, total);
    rolesByPath[file.path] = role;
    if (roleCounts[role] == null) roleCounts[role] = 0;
    roleCounts[role] += 1;
  });

  const roleOrdinals = { initial: 0, mid: 0, final: 0 };
  const labelsByPath = {};
  state.selectedFiles.forEach((file) => {
    const role = rolesByPath[file.path] || 'mid';
    if (roleOrdinals[role] == null) roleOrdinals[role] = 0;
    roleOrdinals[role] += 1;
    labelsByPath[file.path] = buildAutoProgressionLabel(role, roleOrdinals[role], roleCounts[role] || 1);
  });

  return labelsByPath;
}

function syncProgressionAssignmentsToSelectedFiles() {
  const total = state.selectedFiles.length;
  const next = {};
  const autoColors = computeAutoProgressionColorMap(state.progressionAssignments);
  state.selectedFiles.forEach((file, i) => {
    const existing = state.progressionAssignments[file.path] || {};
    const defaultRole = getDefaultProgressionRole(i, total);
    const hasUserRole = existing.userRole === true;
    const hasUserLabel = existing.userLabel === true;
    const hasUserColor = existing.userColor === true;
    const autoColor = autoColors[file.path] || NPG_COLOR_PALETTE[i % NPG_COLOR_PALETTE.length];
    next[file.path] = {
      role: hasUserRole ? (existing.role || defaultRole) : defaultRole,
      label: hasUserLabel ? (existing.label || '') : '',
      color: hasUserColor ? (existing.color || autoColor) : autoColor,
      autoColor,
      active: existing.active !== false,
      userRole: hasUserRole,
      userLabel: hasUserLabel,
      userColor: hasUserColor,
    };
  });
  state.progressionAssignments = next;
}

function readProgressionAssignmentsFromDOM() {
  // Compare visible labels with their previous defaults before applying a new role.
  const autoLabels = computeAutoProgressionLabelMap();
  document.querySelectorAll('.prog-active').forEach((el) => {
    const path = el.dataset.path;
    if (!path) return;
    const item = state.progressionAssignments[path] || {};
    item.active = Boolean(el.checked);
    state.progressionAssignments[path] = item;
  });

  document.querySelectorAll('.prog-role:checked').forEach((el) => {
    const path = el.dataset.path;
    if (!path) return;
    const item = state.progressionAssignments[path] || {};
    item.role = el.value || item.role || 'mid';
    item.userRole = true;
    state.progressionAssignments[path] = item;
  });

  document.querySelectorAll('.prog-label').forEach((el) => {
    const path = el.dataset.path;
    if (!path) return;
    const item = state.progressionAssignments[path] || {};
    const value = (el.value || '').trim();
    const autoLabel = String(autoLabels[path] || '').trim();
    item.label = value;
    item.userLabel = value.length > 0 && value !== autoLabel;
    state.progressionAssignments[path] = item;
  });

  document.querySelectorAll('.prog-color').forEach((el) => {
    const path = el.dataset.path;
    if (!path) return;
    const item = state.progressionAssignments[path] || {};
    const autoColor = String(item.autoColor || '#808080');
    const value = String(el.value || '').trim();
    item.color = value || item.color || autoColor;
    item.userColor = value.length > 0 && value.toLowerCase() !== String(autoColor).toLowerCase();
    state.progressionAssignments[path] = item;
  });
}

function getProgressionSamples(options = {}) {
  const activeOnly = options.activeOnly !== false;
  const total = state.selectedFiles.length;
  const autoLabels = computeAutoProgressionLabelMap();
  const autoColors = computeAutoProgressionColorMap();
  const samples = state.selectedFiles.map((file, i) => {
    const assignment = state.progressionAssignments[file.path] || {};
    const role = assignment.role || getDefaultProgressionRole(i, total);
    const autoLabel = String(autoLabels[file.path] || getProgressionRoleBaseLabel(role));
    const manualLabel = (assignment.userLabel === true ? String(assignment.label || '').trim() : '');
    const active = assignment.active !== false;
    return {
      path: file.path,
      name: file.name || file.path.split(/[\\/]/).pop() || '',
      role,
      label: manualLabel || autoLabel,
      color: assignment.userColor === true
        ? (assignment.color || autoColors[file.path] || NPG_COLOR_PALETTE[i % NPG_COLOR_PALETTE.length])
        : (autoColors[file.path] || NPG_COLOR_PALETTE[i % NPG_COLOR_PALETTE.length]),
      active,
    };
  });
  return activeOnly ? samples.filter((s) => s.active) : samples;
}

function updateRangeWithTimes(range, times) {
  if (!Array.isArray(times)) return range;
  let [minX, maxX] = range;
  times.forEach((t) => {
    const n = Number(t);
    if (!Number.isFinite(n)) return;
    if (n < minX) minX = n;
    if (n > maxX) maxX = n;
  });
  return [minX, maxX];
}

function normalizeChromatogramSeriesBaseline(series, anchor = 'last') {
  if (!series || typeof series !== 'object') return null;

  const times = Array.isArray(series.times) ? series.times.slice() : [];
  const intensities = Array.isArray(series.intensities) ? series.intensities.slice() : [];
  const count = Math.min(times.length, intensities.length);
  if (count <= 0) {
    return { ...series, times, intensities };
  }

  const useFirst = String(anchor).toLowerCase() === 'first';
  const start = useFirst ? 0 : count - 1;
  const end = useFirst ? count : -1;
  const step = useFirst ? 1 : -1;
  let baselineIndex = -1;

  for (let i = start; i !== end; i += step) {
    const time = Number(times[i]);
    const intensity = Number(intensities[i]);
    if (!Number.isFinite(time) || !Number.isFinite(intensity)) continue;
    baselineIndex = i;
    break;
  }

  if (baselineIndex < 0) {
    return { ...series, times, intensities };
  }

  const baseline = Number(intensities[baselineIndex]);
  for (let i = 0; i < count; i += 1) {
    const value = Number(intensities[i]);
    if (!Number.isFinite(value)) continue;
    intensities[i] = value - baseline;
  }

  return { ...series, times, intensities };
}

function computeProgressionXRange(data) {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;

  (data.uv_progression || []).forEach((s) => {
    [minX, maxX] = updateRangeWithTimes([minX, maxX], s?.times);
  });
  (data.tic_progression || []).forEach((s) => {
    [minX, maxX] = updateRangeWithTimes([minX, maxX], s?.times);
    [minX, maxX] = updateRangeWithTimes([minX, maxX], s?.times_pos);
    [minX, maxX] = updateRangeWithTimes([minX, maxX], s?.times_neg);
  });
  (data.eic_progressions || []).forEach((group) => {
    (group.samples || []).forEach((s) => {
      [minX, maxX] = updateRangeWithTimes([minX, maxX], s?.times);
    });
  });

  if (!Number.isFinite(minX) || !Number.isFinite(maxX) || maxX <= minX) return null;
  return [minX, maxX];
}

function getProgressionBaseTitle() {
  const progTitle = document.getElementById('label-prog-title');
  return (progTitle && progTitle.value && progTitle.value.trim()) || 'Time Progression Analysis';
}

function formatProgressionPolarityLabel(polarity) {
  return polarity === 'negative' ? ' (−)' : ' (+)';
}

function buildProgressionEicTitle(eicGroup) {
  const mz = Number(eicGroup?.mz);
  const mzLabel = Number.isFinite(mz) ? mz.toFixed(2) : '?';
  return `${getProgressionBaseTitle()} - EIC m/z ${mzLabel}${formatProgressionPolarityLabel(eicGroup?.polarity)}`;
}

function buildProgressionExportStyle() {
  return {
    fig_width: 6.0,
    line_width: 0.8,
    show_grid: false,
    panel_width_multiplier: 2.0,
    panel_height_multiplier: 1.0,
  };
}

function buildProgressionSampleNameText(progressionSamples) {
  return (progressionSamples || [])
    .map((sample, index) => {
      const explicitName = String(sample?.name || '').trim();
      if (explicitName) return explicitName.replace(/\.[dD]$/, '');
      const pathName = String(sample?.path || '').split(/[\\/]/).pop() || '';
      if (pathName) return pathName.replace(/\.[dD]$/, '');
      return `Sample ${index + 1}`;
    })
    .filter(Boolean)
    .join(', ');
}

function buildProgressionPdfFilename(progressionSamples) {
  const baseTitle = sanitizeDownloadFilename(getProgressionBaseTitle());
  const sampleText = buildProgressionSampleNameText(progressionSamples);
  return sanitizeDownloadFilename(sampleText ? `${baseTitle} ${sampleText}` : baseTitle);
}

function buildProgressionPanelFilename(panelLabel, progressionSamples) {
  const sampleText = buildProgressionSampleNameText(progressionSamples);
  return sanitizeDownloadFilename(sampleText ? `${panelLabel} ${sampleText}` : panelLabel);
}

function buildProgressionEicFilename(eicGroup, progressionSamples) {
  const mz = Number(eicGroup?.mz);
  const mzLabel = Number.isFinite(mz) ? mz.toFixed(1) : 'EIC';
  const sampleText = buildProgressionSampleNameText(progressionSamples);
  return sanitizeDownloadFilename(sampleText ? `${mzLabel} ${sampleText}` : mzLabel);
}

function buildProgressionPanelTraces(sampleSeries, progressionSamples, options = {}) {
  const getTimes = typeof options.getTimes === 'function'
    ? options.getTimes
    : (series) => series?.times;
  const getIntensities = typeof options.getIntensities === 'function'
    ? options.getIntensities
    : (series) => series?.intensities;

  return (progressionSamples || []).map((sampleMeta, index) => {
    const series = Array.isArray(sampleSeries) ? sampleSeries[index] : null;
    const times = getTimes(series);
    const intensities = getIntensities(series);
    return {
      times: Array.isArray(times) ? times : [],
      intensities: Array.isArray(intensities) ? intensities : [],
      label: sampleMeta?.label || `Sample ${index + 1}`,
      color: sampleMeta?.color || NPG_COLOR_PALETTE[index % NPG_COLOR_PALETTE.length],
    };
  });
}

function buildProgressionPanelExportPayloads() {
  if (!state.progressionData) return [];

  const progressionSamples = getProgressionSamples({ activeOnly: true });
  if (progressionSamples.length === 0) return [];

  const baseTitle = getProgressionBaseTitle();
  const xRange = computeProgressionXRange(state.progressionData);
  const style = buildProgressionExportStyle();
  const panels = [];

  if (Array.isArray(state.progressionData.uv_progression) && state.progressionData.uv_progression.length > 0) {
    panels.push({
      title: `${baseTitle} - UV`,
      x_label: 'Time (min)',
      y_label: 'Absorbance (mAU)',
      x_range: xRange,
      style,
      traces: buildProgressionPanelTraces(state.progressionData.uv_progression, progressionSamples),
    });
  }

  if (Array.isArray(state.progressionData.tic_progression) && state.progressionData.tic_progression.length > 0) {
    const hasDual = state.progressionData.tic_progression.some((sample) => sample?.has_dual_polarity);
    if (hasDual) {
      panels.push({
        title: `${baseTitle} - TIC (+)`,
        x_label: 'Time (min)',
        y_label: 'Intensity',
        x_range: xRange,
        style,
        traces: buildProgressionPanelTraces(
          state.progressionData.tic_progression,
          progressionSamples,
          {
            getTimes: (series) => series?.times_pos || series?.times,
            getIntensities: (series) => series?.intensities_pos || series?.intensities,
          }
        ),
      });
      panels.push({
        title: `${baseTitle} - TIC (−)`,
        x_label: 'Time (min)',
        y_label: 'Intensity',
        x_range: xRange,
        style,
        traces: buildProgressionPanelTraces(
          state.progressionData.tic_progression,
          progressionSamples,
          {
            getTimes: (series) => series?.times_neg || series?.times,
            getIntensities: (series) => series?.intensities_neg || series?.intensities,
          }
        ),
      });
    } else {
      panels.push({
        title: `${baseTitle} - TIC`,
        x_label: 'Time (min)',
        y_label: 'Intensity',
        x_range: xRange,
        style,
        traces: buildProgressionPanelTraces(state.progressionData.tic_progression, progressionSamples),
      });
    }
  }

  (state.progressionData.eic_progressions || []).forEach((eicGroup) => {
    const polarityLabel = formatProgressionPolarityLabel(eicGroup?.polarity);
    const mz = Number(eicGroup?.mz);
    const mzLabel = Number.isFinite(mz) ? mz.toFixed(2) : '?';
    panels.push({
      title: `${baseTitle} - EIC m/z ${mzLabel}${polarityLabel}`,
      x_label: 'Time (min)',
      y_label: 'Intensity',
      x_range: xRange,
      style,
      traces: buildProgressionPanelTraces(eicGroup?.samples, progressionSamples),
    });
  });

  return panels.filter((panel) => Array.isArray(panel.traces) && panel.traces.some((trace) => trace.times.length > 0 && trace.intensities.length > 0));
}

function buildProgressionPdfExportPayload() {
  const progressionSamples = getProgressionSamples({ activeOnly: true });
  const panels = buildProgressionPanelExportPayloads();
  if (panels.length === 0) return null;
  return {
    filename_base: buildProgressionPdfFilename(progressionSamples),
    panels,
  };
}

function buildProgressionEicExportPayload(groupIndex) {
  if (!state.progressionData || !Array.isArray(state.progressionData.eic_progressions)) return null;
  const eicGroup = state.progressionData.eic_progressions[groupIndex];
  if (!eicGroup || !Array.isArray(eicGroup.samples)) return null;

  const progressionSamples = getProgressionSamples({ activeOnly: true });
  const traces = buildProgressionPanelTraces(eicGroup.samples, progressionSamples);

  return {
    title: buildProgressionEicTitle(eicGroup),
    x_label: 'Time (min)',
    y_label: 'Intensity',
    x_range: computeProgressionXRange(state.progressionData),
    style: buildProgressionExportStyle(),
    filename_base: buildProgressionEicFilename(eicGroup, progressionSamples),
    traces,
  };
}

function buildProgressionStandardPanelExportPayload(panelKey) {
  if (!state.progressionData) return null;

  const progressionSamples = getProgressionSamples({ activeOnly: true });
  if (progressionSamples.length === 0) return null;

  const baseTitle = getProgressionBaseTitle();
  const xRange = computeProgressionXRange(state.progressionData);
  const style = buildProgressionExportStyle();

  if (panelKey === 'uv') {
    if (!Array.isArray(state.progressionData.uv_progression) || state.progressionData.uv_progression.length === 0) return null;
    return {
      title: `${baseTitle} - UV`,
      x_label: 'Time (min)',
      y_label: 'Absorbance (mAU)',
      x_range: xRange,
      style,
      filename_base: buildProgressionPanelFilename('UV', progressionSamples),
      traces: buildProgressionPanelTraces(state.progressionData.uv_progression, progressionSamples),
    };
  }

  if (panelKey === 'tic') {
    if (!Array.isArray(state.progressionData.tic_progression) || state.progressionData.tic_progression.length === 0) return null;
    return {
      title: `${baseTitle} - TIC`,
      x_label: 'Time (min)',
      y_label: 'Intensity',
      x_range: xRange,
      style,
      filename_base: buildProgressionPanelFilename('TIC', progressionSamples),
      traces: buildProgressionPanelTraces(state.progressionData.tic_progression, progressionSamples),
    };
  }

  if (panelKey === 'tic-pos') {
    if (!Array.isArray(state.progressionData.tic_progression) || state.progressionData.tic_progression.length === 0) return null;
    return {
      title: `${baseTitle} - TIC (+)`,
      x_label: 'Time (min)',
      y_label: 'Intensity',
      x_range: xRange,
      style,
      filename_base: buildProgressionPanelFilename('TIC positive', progressionSamples),
      traces: buildProgressionPanelTraces(
        state.progressionData.tic_progression,
        progressionSamples,
        {
          getTimes: (series) => series?.times_pos || series?.times,
          getIntensities: (series) => series?.intensities_pos || series?.intensities,
        }
      ),
    };
  }

  if (panelKey === 'tic-neg') {
    if (!Array.isArray(state.progressionData.tic_progression) || state.progressionData.tic_progression.length === 0) return null;
    return {
      title: `${baseTitle} - TIC (−)`,
      x_label: 'Time (min)',
      y_label: 'Intensity',
      x_range: xRange,
      style,
      filename_base: buildProgressionPanelFilename('TIC negative', progressionSamples),
      traces: buildProgressionPanelTraces(
        state.progressionData.tic_progression,
        progressionSamples,
        {
          getTimes: (series) => series?.times_neg || series?.times,
          getIntensities: (series) => series?.intensities_neg || series?.intensities,
        }
      ),
    };
  }

  return null;
}

function appendProgressionDownloadRow(container, onClick) {
  if (!container || typeof onClick !== 'function') return;
  const downloadRow = document.createElement('div');
  downloadRow.className = 'single-eic-download-row';
  downloadRow.innerHTML = '<button class="btn btn-sm" data-format="pdf">Download PDF</button>';
  downloadRow.querySelector('button')?.addEventListener('click', onClick);
  container.appendChild(downloadRow);
}

async function exportProgressionEicPanel(groupIndex) {
  if (!state.progressionData) {
    toast('Generate progression first', 'warning');
    return;
  }

  readProgressionAssignmentsFromDOM();
  const payload = buildProgressionEicExportPayload(groupIndex);
  if (!payload) {
    toast('Progression panel not available for export', 'warning');
    return;
  }

  const dpi = parseInt(document.getElementById('export-dpi').value, 10) || 300;
  showLoading('Exporting PDF...');
  try {
    const response = await api.exportProgressionPanel({
      ...payload,
      format: 'pdf',
      dpi,
    });
    const blob = await backendResponseToBlob(response);
    downloadBlob(blob, `${payload.filename_base}.pdf`);
    toast('Exported PDF', 'success');
  } catch (err) {
    toast(`Export failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

async function exportProgressionStandardPanel(panelKey) {
  if (!state.progressionData) {
    toast('Generate progression first', 'warning');
    return;
  }

  readProgressionAssignmentsFromDOM();
  const payload = buildProgressionStandardPanelExportPayload(panelKey);
  if (!payload) {
    toast('Progression panel not available for export', 'warning');
    return;
  }

  const dpi = parseInt(document.getElementById('export-dpi').value, 10) || 300;
  showLoading('Exporting PDF...');
  try {
    const response = await api.exportProgressionPanel({
      ...payload,
      format: 'pdf',
      dpi,
    });
    const blob = await backendResponseToBlob(response);
    downloadBlob(blob, `${payload.filename_base}.pdf`);
    toast('Exported PDF', 'success');
  } catch (err) {
    toast(`Export failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

function stripUptakeAssayBundleSuffix(fileName) {
  return String(fileName || '').replace(/\.(?:d|sirslt|rslt|olax)$/i, '');
}

function inferUptakeAssayConcentration(fileName) {
  const match = String(fileName || '').match(/CC\s*([1-6])(?:\b|[^0-9])/i) || String(fileName || '').match(/CC([1-6])/i);
  if (!match) return '';
  const concentrationMap = {
    1: 0,
    2: 6.25,
    3: 12.5,
    4: 25,
    5: 50,
    6: 100,
  };
  const value = concentrationMap[parseInt(match[1], 10)];
  return Number.isFinite(value) ? String(value) : '';
}

function inferUptakeAssayRole(fileName) {
  return inferUptakeAssayConcentration(fileName) !== '' ? 'calibration' : 'sample';
}

function inferUptakeAssaySampleLabel(fileName) {
  return stripUptakeAssayBundleSuffix(fileName);
}

function syncUptakeAssayEntriesToSelectedFiles() {
  const next = {};
  state.selectedFiles.forEach((file, index) => {
    const existing = state.uptakeAssayEntries[file.path] || {};
    const inferredConcentration = inferUptakeAssayConcentration(file.name);
    const inferredRole = inferUptakeAssayRole(file.name);
    const inferredLabel = inferUptakeAssaySampleLabel(file.name);
    next[file.path] = {
      active: existing.active !== false,
      role: existing.role === 'calibration' || existing.role === 'sample' ? existing.role : inferredRole,
      concentration: existing.concentration != null && String(existing.concentration).trim() !== ''
        ? String(existing.concentration)
        : inferredConcentration,
      assayLabel: existing.assayLabel != null && String(existing.assayLabel).trim() !== ''
        ? String(existing.assayLabel)
        : inferredLabel,
      color: existing.color || NPG_COLOR_PALETTE[index % NPG_COLOR_PALETTE.length],
    };
  });
  state.uptakeAssayEntries = next;
}

function refreshUptakeAssayInputsIfNeeded() {
  const tab = document.getElementById('tab-uptake-assay-cc');
  const container = document.getElementById('uptake-assay-samples');
  if (!tab || !container) return;
  const tabIsVisible = !tab.classList.contains('hidden');
  if (tabIsVisible || container.children.length > 0) {
    renderUptakeAssayEntries();
  }
}

function getUptakeAssaySamples(options = {}) {
  const activeOnly = options.activeOnly !== false;
  return state.selectedFiles
    .map((file, index) => {
      const entry = state.uptakeAssayEntries[file.path] || {};
      const sampleName = stripUptakeAssayBundleSuffix(file.name || file.path.split(/[\\/]/).pop() || '');
      return {
        path: file.path,
        name: sampleName,
        active: entry.active !== false,
        role: entry.role === 'calibration' ? 'calibration' : 'sample',
        concentration: entry.concentration,
        assayLabel: String(entry.assayLabel || sampleName).trim() || sampleName,
        color: entry.color || NPG_COLOR_PALETTE[index % NPG_COLOR_PALETTE.length],
      };
    })
    .filter((sample) => (activeOnly ? sample.active : true));
}

function getUptakeAssaySettings() {
  const windowValue = parseFloat(document.getElementById('uptake-assay-mz-window')?.value ?? '0');
  return {
    mz: parseFloat(document.getElementById('uptake-assay-mz')?.value),
    polarity: document.getElementById('uptake-assay-polarity')?.value === 'negative' ? 'negative' : 'positive',
    start: parseFloat(document.getElementById('uptake-assay-start')?.value),
    end: parseFloat(document.getElementById('uptake-assay-end')?.value),
    mzWindow: Number.isFinite(windowValue) ? Math.max(0, Math.min(1, windowValue)) : 0,
    smooth: parseInt(document.getElementById('eic-smoothing')?.value, 10) || 0,
  };
}

function computeUptakeAssayFit(points) {
  const usable = (Array.isArray(points) ? points : []).filter((point) =>
    Number.isFinite(Number(point?.x)) && Number.isFinite(Number(point?.y))
  );
  if (usable.length < 2) return null;
  const xVals = usable.map((point) => Number(point.x));
  const yVals = usable.map((point) => Number(point.y));
  if (new Set(xVals.map((x) => x.toFixed(9))).size < 2) return null;

  const xMean = xVals.reduce((sum, value) => sum + value, 0) / xVals.length;
  const yMean = yVals.reduce((sum, value) => sum + value, 0) / yVals.length;
  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < xVals.length; i++) {
    numerator += (xVals[i] - xMean) * (yVals[i] - yMean);
    denominator += (xVals[i] - xMean) ** 2;
  }
  if (denominator === 0) return null;
  const slope = numerator / denominator;
  const intercept = yMean - slope * xMean;
  const fitted = xVals.map((x) => (slope * x) + intercept);
  const ssRes = yVals.reduce((sum, y, index) => sum + ((y - fitted[index]) ** 2), 0);
  const ssTot = yVals.reduce((sum, y) => sum + ((y - yMean) ** 2), 0);
  const rSquared = ssTot <= 0 ? 1 : 1 - (ssRes / ssTot);
  return { slope, intercept, rSquared, r_squared: rSquared };
}

function getUptakeAssayMzLabel(dataOrSettings = null) {
  const source = dataOrSettings || getUptakeAssaySettings();
  const mz = Number(source?.mz);
  return Number.isFinite(mz) ? mz.toFixed(2) : '?';
}

function buildUptakeAssayOverlayTitle(dataOrSettings = null) {
  const source = dataOrSettings || getUptakeAssaySettings();
  return `Uptake Assay CC - EIC m/z ${getUptakeAssayMzLabel(source)}${formatProgressionPolarityLabel(source?.polarity)}`;
}

function buildUptakeAssayCurveTitle(dataOrSettings = null) {
  const source = dataOrSettings || getUptakeAssaySettings();
  return `Calibration Curve - EIC m/z ${getUptakeAssayMzLabel(source)}${formatProgressionPolarityLabel(source?.polarity)}`;
}

function buildUptakeAssayBarTitle(dataOrSettings = null) {
  const source = dataOrSettings || getUptakeAssaySettings();
  return `Uptake Assay - EIC m/z ${getUptakeAssayMzLabel(source)}${formatProgressionPolarityLabel(source?.polarity)}`;
}

function buildUptakeAssayAreaLabel(dataOrSettings = null) {
  const source = dataOrSettings || getUptakeAssaySettings();
  const start = Number(source?.start);
  const end = Number(source?.end);
  if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
    return `Integrated Area (${start.toFixed(3)}-${end.toFixed(3)} min)`;
  }
  return 'Integrated Area';
}

function buildUptakeAssayFilenameBase(dataOrSettings = null) {
  const source = dataOrSettings || getUptakeAssaySettings();
  const mzLabel = getUptakeAssayMzLabel(source);
  return sanitizeDownloadFilename(`Uptake Assay CC ${mzLabel}`);
}

function buildUptakeAssayExportStyle() {
  return {
    fig_width: 6.0,
    line_width: 2.0,
    point_size: 26.0,
    point_edge_width: 0.8,
    line_color: '#1f77b4',
    point_face_color: '#1f77b4',
    point_edge_color: '#0d4f8a',
  };
}

function getUptakeAssayCalibrationRawPointsFromData(data) {
  const samples = Array.isArray(data?.samples) ? data.samples : [];
  return samples
    .map((sample) => {
      const entry = state.uptakeAssayEntries[sample.path] || {};
      if ((entry.role || 'sample') !== 'calibration') return null;
      return {
        x: parseFloat(entry.concentration),
        y: Number(sample.area),
        label: sample.name,
        path: sample.path,
      };
    })
    .filter(Boolean)
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
    .sort((a, b) => a.x - b.x || a.label.localeCompare(b.label));
}

function getUptakeAssayPointsFromData(data) {
  const rawPoints = getUptakeAssayCalibrationRawPointsFromData(data);
  const grouped = new Map();

  rawPoints.forEach((point) => {
    const key = Number(point.x).toFixed(9);
    if (!grouped.has(key)) {
      grouped.set(key, {
        x: Number(point.x),
        points: [],
      });
    }
    grouped.get(key).points.push(point);
  });

  return Array.from(grouped.values())
    .map((group) => {
      const yValues = group.points.map((point) => Number(point.y));
      const replicateCount = yValues.length;
      const meanArea = yValues.reduce((sum, value) => sum + value, 0) / replicateCount;
      let sdArea = 0;
      if (replicateCount >= 2) {
        const variance = yValues.reduce((sum, value) => sum + ((value - meanArea) ** 2), 0) / (replicateCount - 1);
        sdArea = Math.sqrt(Math.max(variance, 0));
      }
      const sampleNames = group.points.map((point) => point.label);
      return {
        x: group.x,
        y: meanArea,
        y_sd: sdArea,
        replicate_count: replicateCount,
        label: replicateCount > 1 ? `${group.x} μM (n=${replicateCount})` : sampleNames[0],
        sample_names: sampleNames,
      };
    })
    .sort((a, b) => a.x - b.x || a.label.localeCompare(b.label));
}

function calculateUptakeAssayConcentrationFromArea(area, fit) {
  const slope = Number(fit?.slope);
  const intercept = Number(fit?.intercept);
  const numericArea = Number(area);
  if (!Number.isFinite(numericArea) || !Number.isFinite(slope) || Math.abs(slope) < 1e-12 || !Number.isFinite(intercept)) {
    return null;
  }
  return (numericArea - intercept) / slope;
}

function getUptakeAssayAssayRawPointsFromData(data, fit) {
  const samples = Array.isArray(data?.samples) ? data.samples : [];
  return samples
    .map((sample) => {
      const entry = state.uptakeAssayEntries[sample.path] || {};
      if ((entry.role || 'sample') !== 'sample') return null;
      const label = String(entry.assayLabel || sample.name || '').trim() || sample.name;
      const concentration = calculateUptakeAssayConcentrationFromArea(sample.area, fit);
      if (!Number.isFinite(concentration)) return null;
      return {
        x: label,
        y: concentration,
        label,
        sample_name: sample.name,
        path: sample.path,
      };
    })
    .filter(Boolean);
}

function getUptakeAssayAssayPointsFromData(data, fit) {
  const rawPoints = getUptakeAssayAssayRawPointsFromData(data, fit);
  const grouped = new Map();

  rawPoints.forEach((point) => {
    const key = String(point.label || '').trim();
    if (!key) return;
    if (!grouped.has(key)) {
      grouped.set(key, {
        label: key,
        points: [],
      });
    }
    grouped.get(key).points.push(point);
  });

  return Array.from(grouped.values())
    .map((group) => {
      const yValues = group.points.map((point) => Number(point.y)).filter((value) => Number.isFinite(value));
      if (yValues.length === 0) return null;
      const replicateCount = yValues.length;
      const meanConcentration = yValues.reduce((sum, value) => sum + value, 0) / replicateCount;
      let sdConcentration = 0;
      if (replicateCount >= 2) {
        const variance = yValues.reduce((sum, value) => sum + ((value - meanConcentration) ** 2), 0) / (replicateCount - 1);
        sdConcentration = Math.sqrt(Math.max(variance, 0));
      }
      return {
        label: group.label,
        x: group.label,
        y: meanConcentration,
        y_sd: sdConcentration,
        replicate_count: replicateCount,
        sample_names: group.points.map((point) => point.sample_name || point.label),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.label.localeCompare(b.label));
}

function getUptakeAssayPerSampleConcentrationMap(data, fit) {
  const map = new Map();
  (Array.isArray(data?.samples) ? data.samples : []).forEach((sample) => {
    const entry = state.uptakeAssayEntries[sample.path] || {};
    if ((entry.role || 'sample') !== 'sample') return;
    const concentration = calculateUptakeAssayConcentrationFromArea(sample.area, fit);
    if (Number.isFinite(concentration)) {
      map.set(sample.path, concentration);
    }
  });
  return map;
}

function renderUptakeAssayEntries() {
  const container = document.getElementById('uptake-assay-samples');
  if (!container) return;

  syncUptakeAssayEntriesToSelectedFiles();
  if (state.selectedFiles.length === 0) {
    container.innerHTML = '<p class="muted">Select samples in the file browser first.</p>';
    return;
  }

  const sampleAreas = new Map(
    ((state.uptakeAssayData?.samples) || []).map((sample) => [sample.path, sample.area])
  );
  const calibrationPoints = state.uptakeAssayData ? getUptakeAssayPointsFromData(state.uptakeAssayData) : [];
  const fit = computeUptakeAssayFit(calibrationPoints);
  const sampleConcentrations = state.uptakeAssayData ? getUptakeAssayPerSampleConcentrationMap(state.uptakeAssayData, fit) : new Map();

  let html = `<table class="uptake-assay-sample-table"><thead><tr>
    <th>Use</th>
    <th>Sample</th>
    <th>Role</th>
    <th>Concentration (<span class="unit-preserve-case">μM</span>)</th>
    <th>Sample Name</th>
    <th>Area</th>
    <th>Calculated Conc. (<span class="unit-preserve-case">μM</span>)</th>
  </tr></thead><tbody>`;

  state.selectedFiles.forEach((file, index) => {
    const entry = state.uptakeAssayEntries[file.path] || {};
    const area = sampleAreas.get(file.path);
    const isActive = entry.active !== false;
    const role = entry.role === 'calibration' ? 'calibration' : 'sample';
    const calculated = sampleConcentrations.get(file.path);
    html += `<tr>
      <td><input type="checkbox" class="uptake-assay-active" data-path="${escapeAttr(file.path)}" ${isActive ? 'checked' : ''}></td>
      <td>
        <div><strong>${escapeHtml(stripUptakeAssayBundleSuffix(String(file.name || '')))}</strong></div>
        <div class="uptake-assay-sample-path">${escapeHtml(file.path)}</div>
      </td>
      <td>
        <div class="uptake-assay-role-toggle" role="radiogroup" aria-label="Role for ${escapeAttr(stripUptakeAssayBundleSuffix(String(file.name || '')))}">
          <label>
            <input type="radio" class="uptake-assay-role" name="uptake-assay-role-${index}" data-path="${escapeAttr(file.path)}" value="calibration" ${role === 'calibration' ? 'checked' : ''}>
            <span>Calibration</span>
          </label>
          <label>
            <input type="radio" class="uptake-assay-role" name="uptake-assay-role-${index}" data-path="${escapeAttr(file.path)}" value="sample" ${role === 'sample' ? 'checked' : ''}>
            <span>Sample</span>
          </label>
        </div>
      </td>
      <td class="uptake-assay-concentration-cell"><input type="number" class="uptake-assay-concentration" data-path="${escapeAttr(file.path)}" value="${escapeAttr(entry.concentration ?? '')}" step="0.01" min="0" ${role === 'calibration' ? '' : 'disabled'}></td>
      <td class="uptake-assay-label-cell"><input type="text" class="uptake-assay-label" data-path="${escapeAttr(file.path)}" value="${escapeAttr(entry.assayLabel ?? stripUptakeAssayBundleSuffix(String(file.name || '')))}" ${role === 'sample' ? '' : 'disabled'}></td>
      <td><span class="uptake-assay-area">${Number.isFinite(Number(area)) ? Number(area).toExponential(3) : '-'}</span></td>
      <td><span class="uptake-assay-calc">${role === 'sample' && Number.isFinite(Number(calculated)) ? Number(calculated).toFixed(2) : '-'}</span></td>
    </tr>`;
  });

  html += '</tbody></table>';
  container.innerHTML = html;

  container.querySelectorAll('.uptake-assay-active').forEach((input) => {
    input.addEventListener('change', () => {
      const path = input.dataset.path;
      if (!path) return;
      const entry = state.uptakeAssayEntries[path] || {};
      entry.active = input.checked;
      state.uptakeAssayEntries[path] = entry;
      state.uptakeAssayData = null;
      resetUptakeAssayView();
      renderUptakeAssayEntries();
    });
  });

  container.querySelectorAll('.uptake-assay-role').forEach((input) => {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      const path = input.dataset.path;
      if (!path) return;
      const entry = state.uptakeAssayEntries[path] || {};
      entry.role = input.value === 'calibration' ? 'calibration' : 'sample';
      if (entry.role === 'calibration' && String(entry.concentration || '').trim() === '') {
        const file = state.selectedFiles.find((item) => item.path === path);
        if (file) entry.concentration = inferUptakeAssayConcentration(file.name);
      }
      if (entry.role === 'sample' && String(entry.assayLabel || '').trim() === '') {
        const file = state.selectedFiles.find((item) => item.path === path);
        if (file) entry.assayLabel = inferUptakeAssaySampleLabel(file.name);
      }
      state.uptakeAssayEntries[path] = entry;
      if (state.uptakeAssayData) {
        renderUptakeAssayData(state.uptakeAssayData);
      } else {
        renderUptakeAssayEntries();
      }
      container.querySelector(`input[name="${input.name}"]:checked`)?.focus({ preventScroll: true });
    });
  });

  container.querySelectorAll('.uptake-assay-concentration').forEach((input) => {
    input.addEventListener('input', () => {
      const path = input.dataset.path;
      if (!path) return;
      const entry = state.uptakeAssayEntries[path] || {};
      entry.concentration = input.value;
      state.uptakeAssayEntries[path] = entry;
    });
    input.addEventListener('change', () => {
      if (state.uptakeAssayData) renderUptakeAssayData(state.uptakeAssayData);
    });
  });

  container.querySelectorAll('.uptake-assay-label').forEach((input) => {
    input.addEventListener('input', () => {
      const path = input.dataset.path;
      if (!path) return;
      const entry = state.uptakeAssayEntries[path] || {};
      entry.assayLabel = input.value;
      state.uptakeAssayEntries[path] = entry;
    });
    input.addEventListener('change', () => {
      if (state.uptakeAssayData) renderUptakeAssayData(state.uptakeAssayData);
    });
  });
}

function renderUptakeAssaySummary(data, fit, pointCount, assayPoints = []) {
  const summary = document.getElementById('uptake-assay-summary');
  if (!summary) return;
  const sampleCount = Array.isArray(data?.samples) ? data.samples.length : 0;
  const calibrationSampleCount = (Array.isArray(data?.samples) ? data.samples : []).filter((sample) => {
    const entry = state.uptakeAssayEntries[sample.path] || {};
    return (entry.role || 'sample') === 'calibration';
  }).length;
  const assaySampleCount = (Array.isArray(data?.samples) ? data.samples : []).filter((sample) => {
    const entry = state.uptakeAssayEntries[sample.path] || {};
    return (entry.role || 'sample') === 'sample';
  }).length;
  const calibrationReplicateGroupCount = getUptakeAssayPointsFromData(data).filter((point) => Number(point.replicate_count) > 1).length;
  const assayReplicateGroupCount = (Array.isArray(assayPoints) ? assayPoints : []).filter((point) => Number(point.replicate_count) > 1).length;
  const parts = [
    `<div class="metric"><span class="dot blue"></span> Samples: ${sampleCount}</div>`,
    `<div class="metric"><span class="dot green"></span> Calibration: ${calibrationSampleCount}</div>`,
    `<div class="metric"><span class="dot red"></span> Assay: ${assaySampleCount}</div>`,
    `<div class="metric"><span class="dot yellow"></span> Curve points: ${pointCount}</div>`,
  ];
  if (calibrationReplicateGroupCount > 0) {
    parts.push(`<div class="metric"><span class="dot yellow"></span> Curve SD bars: ${calibrationReplicateGroupCount}</div>`);
  }
  if (assayReplicateGroupCount > 0) {
    parts.push(`<div class="metric"><span class="dot blue"></span> Uptake SD bars: ${assayReplicateGroupCount}</div>`);
  }
  if (fit && Number.isFinite(fit.slope) && Number.isFinite(fit.intercept) && Number.isFinite(fit.rSquared)) {
    parts.push(`<div class="metric"><span class="dot red"></span> y = ${fit.slope.toFixed(1)}x ${fit.intercept >= 0 ? '+' : '-'} ${Math.abs(fit.intercept).toFixed(1)}</div>`);
    parts.push(`<div class="metric"><span class="dot yellow"></span> R2 = ${fit.rSquared.toFixed(4)}</div>`);
  } else {
    parts.push('<div class="metric"><span class="dot yellow"></span> Enter at least 2 calibration controls with numeric concentrations</div>');
  }
  summary.innerHTML = parts.join('');
}

function renderUptakeAssayData(data) {
  renderUptakeAssayEntries();
  if (!data || !Array.isArray(data.samples) || data.samples.length === 0) {
    resetUptakeAssayView();
    return;
  }

  setUptakeAssayEmptyState(false);
  const overlaySamples = data.samples.map((sample, index) => ({
    times: sample.times || [],
    intensities: sample.intensities || [],
    label: sample.name || `Sample ${index + 1}`,
    color: sample.color || NPG_COLOR_PALETTE[index % NPG_COLOR_PALETTE.length],
  }));
  const points = getUptakeAssayPointsFromData(data);
  const fit = computeUptakeAssayFit(points);
  const assayPoints = getUptakeAssayAssayPointsFromData(data, fit);

  charts.plotUptakeAssayOverlay('uptake-assay-overlay-plot', overlaySamples, {
    title: buildUptakeAssayOverlayTitle(data),
    yLabel: 'Intensity',
    start: data.start,
    end: data.end,
  });
  charts.plotCalibrationCurve('uptake-assay-curve-plot', points, fit, {
    title: buildUptakeAssayCurveTitle(data),
    xLabel: 'Concentration (μM)',
    yLabel: buildUptakeAssayAreaLabel(data),
  });
  charts.plotUptakeAssayBarChart('uptake-assay-bar-plot', assayPoints, {
    title: buildUptakeAssayBarTitle(data),
    xLabel: 'Sample Name',
    yLabel: 'Calculated Concentration (μM)',
  });
  renderUptakeAssaySummary(data, fit, points.length, assayPoints);
  schedulePlotlyResize(['uptake-assay-overlay-plot', 'uptake-assay-curve-plot', 'uptake-assay-bar-plot']);
}

async function autoDetectUptakeAssayWindow() {
  const settings = getUptakeAssaySettings();
  if (!Number.isFinite(settings.mz) || settings.mz <= 0) {
    toast('Enter a valid target m/z first', 'warning');
    return;
  }
  const sample = getUptakeAssaySamples({ activeOnly: true })[0];
  if (!sample) {
    toast('Enable at least 1 sample first', 'warning');
    return;
  }

  showLoading('Detecting uptake assay window...');
  try {
    const response = await api.findPeaks(sample.path, 'eic', {
      mz: settings.mz,
      mzWindow: settings.mzWindow,
      ionMode: settings.polarity,
      smooth: settings.smooth,
      heightThreshold: 0.06,
      prominence: 0.03,
    });
    const peaks = Array.isArray(response?.peaks) ? response.peaks : [];
    if (peaks.length === 0) {
      throw new Error('No EIC peaks found');
    }
    peaks.sort((a, b) => (Number(b.area) || Number(b.intensity) || 0) - (Number(a.area) || Number(a.intensity) || 0));
    const bestPeak = peaks[0];
    document.getElementById('uptake-assay-start').value = Number(bestPeak.start_time).toFixed(3);
    document.getElementById('uptake-assay-end').value = Number(bestPeak.end_time).toFixed(3);
    toast(`Window detected: ${Number(bestPeak.start_time).toFixed(3)} - ${Number(bestPeak.end_time).toFixed(3)} min`, 'success');
  } catch (err) {
    toast(`Auto window failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

async function runUptakeAssayCC() {
  if (state.uptakeAssayLoadInFlight) return;
  const samples = getUptakeAssaySamples({ activeOnly: true });
  if (samples.length < 2) {
    toast('Enable at least 2 samples first', 'warning');
    return;
  }
  const calibrationSamples = samples.filter((sample) =>
    sample.role === 'calibration' && Number.isFinite(parseFloat(sample.concentration))
  );
  if (calibrationSamples.length < 2) {
    toast('Enable at least 2 calibration controls with numeric concentrations', 'warning');
    return;
  }

  const settings = getUptakeAssaySettings();
  if (!Number.isFinite(settings.mz) || settings.mz <= 0) {
    toast('Enter a valid target m/z', 'warning');
    return;
  }
  if (!Number.isFinite(settings.start) || !Number.isFinite(settings.end) || settings.end <= settings.start) {
    toast('Enter a valid time window', 'warning');
    return;
  }

  state.uptakeAssayLoadInFlight = true;
  showLoading('Building uptake assay graphs...');
  try {
    const sampleResults = await Promise.all(samples.map(async (sample) => {
      const [eicData, areaData] = await Promise.all([
        api.getEIC(sample.path, settings.mz, settings.mzWindow, settings.smooth, settings.polarity),
        api.getPeakArea(sample.path, 'eic', settings.start, settings.end, {
          mz: settings.mz,
          mzWindow: settings.mzWindow,
          ionMode: settings.polarity,
          smooth: settings.smooth,
        }),
      ]);
      return {
        path: sample.path,
        name: sample.name,
        color: sample.color,
        times: Array.isArray(eicData?.times) ? eicData.times : [],
        intensities: Array.isArray(eicData?.intensities) ? eicData.intensities : [],
        area: Number(areaData?.area) || 0,
      };
    }));

    state.uptakeAssayData = {
      mz: settings.mz,
      polarity: settings.polarity,
      start: settings.start,
      end: settings.end,
      mzWindow: settings.mzWindow,
      smoothing: settings.smooth,
      samples: sampleResults,
    };
    renderUptakeAssayData(state.uptakeAssayData);
    toast('Uptake assay graphs built', 'success');
  } catch (err) {
    toast(`Uptake assay CC failed: ${err.message}`, 'error');
  } finally {
    state.uptakeAssayLoadInFlight = false;
    hideLoading();
  }
}

async function exportUptakeAssayCCPdf() {
  if (!state.uptakeAssayData) {
    toast('Build the uptake assay graphs first', 'warning');
    return;
  }
  const points = getUptakeAssayPointsFromData(state.uptakeAssayData);
  if (points.length < 2) {
    toast('Enter at least 2 numeric concentrations first', 'warning');
    return;
  }

  const fit = computeUptakeAssayFit(points);
  const assayPoints = getUptakeAssayAssayPointsFromData(state.uptakeAssayData, fit);
  const dpi = parseInt(document.getElementById('export-dpi')?.value, 10) || 300;
  const filenameBase = buildUptakeAssayFilenameBase(state.uptakeAssayData);

  showLoading('Exporting PDF...');
  try {
    const response = await api.exportUptakeAssayCC({
      eic_settings: { target_mz: state.uptakeAssayData.mz, mz_window: state.uptakeAssayData.mzWindow,
        ion_mode: state.uptakeAssayData.polarity, smoothing: state.uptakeAssayData.smoothing,
        start: state.uptakeAssayData.start, end: state.uptakeAssayData.end },
      points,
      fit,
      title: buildUptakeAssayCurveTitle(state.uptakeAssayData),
      x_label: 'Concentration (μM)',
      y_label: buildUptakeAssayAreaLabel(state.uptakeAssayData),
      assay_points: assayPoints,
      assay_title: buildUptakeAssayBarTitle(state.uptakeAssayData),
      assay_y_label: 'Calculated Concentration (μM)',
      filename_base: filenameBase,
      style: buildUptakeAssayExportStyle(),
      format: 'pdf',
      dpi,
    });
    const blob = await backendResponseToBlob(response);
    downloadBlob(blob, `${filenameBase}.pdf`);
    toast('Exported PDF', 'success');
  } catch (err) {
    toast(`Export failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

function initUptakeAssayCC() {
  const windowSlider = document.getElementById('uptake-assay-mz-window');
  const windowLabel = document.getElementById('uptake-assay-mz-window-value');
  const updateWindowLabel = () => {
    const width = getUptakeAssaySettings().mzWindow;
    const text = width === 0 ? 'Exact' : `±${width.toFixed(1)} Da`;
    if (windowLabel) windowLabel.textContent = text;
    windowSlider?.setAttribute('aria-valuetext', width === 0 ? 'Exact recorded m/z only' : text);
  };
  windowSlider?.addEventListener('input', updateWindowLabel);
  updateWindowLabel();
  document.getElementById('btn-uptake-assay-auto-window')?.addEventListener('click', autoDetectUptakeAssayWindow);
  document.getElementById('btn-uptake-assay-run')?.addEventListener('click', runUptakeAssayCC);
  document.getElementById('btn-uptake-assay-export-pdf')?.addEventListener('click', exportUptakeAssayCCPdf);
}

// ===== Time Progression Tab =====
function initProgression() {
  document.getElementById('btn-load-progression').addEventListener('click', loadProgression);

  document.querySelectorAll('.btn-export-prog').forEach(btn => {
    btn.addEventListener('click', () => exportProgression(btn.dataset.format));
  });
}

function renderProgressionAssignments() {
  const container = document.getElementById('progression-assignments');
  container.innerHTML = '';

  if (state.selectedFiles.length < 2) {
    state.progressionAssignments = {};
    setProgressionEmptyState(true);
    return;
  }

  if (!state.progressionData) setProgressionEmptyState(true);

  syncProgressionAssignmentsToSelectedFiles();

  const sampleDefs = getProgressionSamples({ activeOnly: false });
  const autoColors = computeAutoProgressionColorMap();
  state.selectedFiles.forEach((file, i) => {
    const card = document.createElement('div');
    const assignment = state.progressionAssignments[file.path] || {};
    const isActive = assignment.active !== false;
    card.className = `assignment-card${isActive ? '' : ' is-inactive'}`;
    const defaultRole = sampleDefs[i]?.role || assignment.role || getDefaultProgressionRole(i, state.selectedFiles.length);
    const defaultLabel = sampleDefs[i]?.label || buildAutoProgressionLabel(defaultRole, 1, 1);
    const defaultColor = assignment.userColor === true
      ? (assignment.color || autoColors[file.path] || NPG_COLOR_PALETTE[i % NPG_COLOR_PALETTE.length])
      : (autoColors[file.path] || NPG_COLOR_PALETTE[i % NPG_COLOR_PALETTE.length]);

    card.innerHTML = `
      <div class="assignment-card-head">
        <label class="prog-active-toggle" title="Include this sample in Time Progression (tab only)">
          <input type="checkbox" class="prog-active" data-path="${escapeAttr(file.path)}" ${isActive ? 'checked' : ''}>
          <span class="prog-active-name" title="${escapeAttr(file.path)}">${escapeHtml(file.name)}</span>
        </label>
      </div>
      <div class="prog-role-toggle" role="group" aria-label="Role for ${escapeAttr(file.name)}">
        ${[['initial', 'Initial (t=0)', 'Initial (t=0)'], ['mid', 'Mid', 'Mid Timepoint'], ['final', 'Final', 'Overnight / Final']].map(([role, label, title]) => `
          <label title="${title}"><input type="radio" class="prog-role" name="prog-role-${i}" data-path="${escapeAttr(file.path)}" value="${role}" ${defaultRole === role ? 'checked' : ''} ${isActive ? '' : 'disabled'}><span>${label}</span></label>
        `).join('')}
      </div>
      <label>Custom Label</label>
      <div class="prog-label-row">
        <input type="text" class="prog-label" data-path="${escapeAttr(file.path)}" placeholder="${escapeAttr(file.name)}" value="${escapeAttr(defaultLabel)}" ${isActive ? '' : 'disabled'}>
        <input type="color" class="prog-color" data-path="${escapeAttr(file.path)}" value="${escapeAttr(defaultColor)}" title="Sample color" ${isActive ? '' : 'disabled'}>
      </div>
    `;
    container.appendChild(card);
  });

  container.querySelectorAll('.prog-active').forEach((el) => {
    el.addEventListener('change', () => {
      readProgressionAssignmentsFromDOM();
      renderProgressionAssignments();
      if (state.progressionData) loadProgression();
    });
  });

  container.querySelectorAll('.prog-role').forEach((el) => {
    el.addEventListener('change', () => {
      readProgressionAssignmentsFromDOM();
      renderProgressionAssignments();
    });
  });
  container.querySelectorAll('.prog-label, .prog-color').forEach((el) => {
    el.addEventListener('change', readProgressionAssignmentsFromDOM);
    if (el.classList.contains('prog-label')) {
      el.addEventListener('input', readProgressionAssignmentsFromDOM);
    }
  });
}

async function loadProgression() {
  if (state.progressionLoadInFlight) return;
  if (state.selectedFiles.length < 2) {
    toast('Select at least 2 samples', 'warning');
    return;
  }
  const assignmentsContainer = document.getElementById('progression-assignments');
  if (assignmentsContainer && assignmentsContainer.querySelectorAll('.prog-role').length === 0) {
    renderProgressionAssignments();
  }
  readProgressionAssignmentsFromDOM();
  const samples = getProgressionSamples({ activeOnly: true });
  if (samples.length < 2) {
    toast('Enable at least 2 samples in Time Progression', 'warning');
    return;
  }

  const wavelengths = getSelectedWavelengths();
  const uvSmoothing = parseInt(document.getElementById('uv-smoothing').value);
  const eicSmoothing = parseInt(document.getElementById('eic-smoothing').value);
  const mzWindow = getMzWindow();

  state.progressionLoadInFlight = true;
  showLoading('Generating progression...');
  try {
    // Fetch data for each sample in parallel
    const perSample = await Promise.all(samples.map(async (s) => {
      const result = { path: s.path, role: s.role, label: s.label };

      // UV for first selected wavelength
      if (wavelengths.length > 0) {
        try {
          result.uv = await api.getUVChromatogram(s.path, wavelengths[0], uvSmoothing);
        } catch { result.uv = null; }
      }

      // TIC
      try {
        result.tic = await api.getTIC(s.path);
      } catch { result.tic = null; }

      // EICs
      result.eics = [];
      for (const t of state.mzTargets) {
        const mz = t.mz; const polarity = t.polarity || 'positive';
        try {
          const eic = await api.getEIC(s.path, mz, mzWindow, eicSmoothing, polarity);
          result.eics.push({ mz, polarity, ...eic });
        } catch { result.eics.push({ mz, polarity, times: [], intensities: [] }); }
      }

      return result;
    }));

    // Reshape into progression format
    const data = {};

    // UV progression
    const uvData = perSample.map((s) => normalizeChromatogramSeriesBaseline(s.uv, 'last'));
    if (uvData.some(Boolean)) {
      data.uv_progression = uvData;
    }

    // TIC progression
    const ticData = perSample.map((s) => s.tic || null);
    if (ticData.some(Boolean)) {
      data.tic_progression = ticData;
    }

    // EIC progressions (one per m/z target)
    if (state.mzTargets.length > 0) {
      data.eic_progressions = state.mzTargets.map((t, mi) => ({
        mz: t.mz, polarity: t.polarity || 'positive',
        samples: perSample.map(s => s.eics[mi] || { times: [], intensities: [] }),
      }));
    }

    state.progressionData = data;
    renderProgression(data, samples);
    renderReportSummary();
    toast('Progression generated', 'success');
  } catch (err) {
    const msg = typeof err === 'object' ? (err.message || JSON.stringify(err)) : String(err);
    toast(`Progression failed: ${msg}`, 'error');
  } finally {
    state.progressionLoadInFlight = false;
    hideLoading();
  }
}

function renderProgression(data, samples) {
  const hasAnyProgression =
    Boolean(data.uv_progression) ||
    Boolean(data.tic_progression) ||
    (Array.isArray(data.eic_progressions) && data.eic_progressions.length > 0);

  if (!hasAnyProgression) {
    setProgressionEmptyState(true);
    return;
  }

  // Make plot container visible before Plotly renders to avoid first-render
  // width underestimation (half-width charts until second click).
  setProgressionEmptyState(false);
  const container = document.getElementById('progression-plots');
  container.innerHTML = '';

  const colors = {
    initial: document.getElementById('color-initial').value,
    mid: document.getElementById('color-mid').value,
    final: document.getElementById('color-final').value,
  };

  const baseTitle = getProgressionBaseTitle();
  const xRange = computeProgressionXRange(data);
  const progressionPlotIds = [];

  // UV progression
  if (data.uv_progression) {
    const div = document.createElement('div');
    div.className = 'plot-container';
    div.id = 'prog-uv-plot';
    container.appendChild(div);
    progressionPlotIds.push(div.id);

    const uvSamples = data.uv_progression.map((s, i) => ({
      times: s?.times || [],
      intensities: s?.intensities || [],
      label: samples[i]?.label || `Sample ${i + 1}`,
      role: samples[i]?.role || 'mid',
      color: samples[i]?.color,
    }));
    charts.plotProgression('prog-uv-plot', uvSamples, colors, {
      title: `${baseTitle} - UV`,
      yLabel: 'Absorbance (mAU)',
      xRange,
    });
    appendProgressionDownloadRow(container, () => exportProgressionStandardPanel('uv'));
  }

  // TIC progression
  if (data.tic_progression) {
    const hasDual = data.tic_progression.some((s) => s?.has_dual_polarity);
    if (hasDual) {
      // Positive panel
      const posDiv = document.createElement('div');
      posDiv.className = 'plot-container';
      posDiv.id = 'prog-tic-pos-plot';
      container.appendChild(posDiv);
      progressionPlotIds.push(posDiv.id);
      const ticPosSamples = data.tic_progression.map((s, i) => ({
        times: s?.times_pos || s?.times || [],
        intensities: s?.intensities_pos || s?.intensities || [],
        label: samples[i]?.label || `Sample ${i + 1}`,
        role: samples[i]?.role || 'mid',
        color: samples[i]?.color,
      }));
      charts.plotProgression('prog-tic-pos-plot', ticPosSamples, colors, {
        title: `${baseTitle} - TIC (+)`,
        yLabel: 'Intensity',
        xRange,
      });
      appendProgressionDownloadRow(container, () => exportProgressionStandardPanel('tic-pos'));

      // Negative panel
      const negDiv = document.createElement('div');
      negDiv.className = 'plot-container';
      negDiv.id = 'prog-tic-neg-plot';
      container.appendChild(negDiv);
      progressionPlotIds.push(negDiv.id);
      const ticNegSamples = data.tic_progression.map((s, i) => ({
        times: s?.times_neg || s?.times || [],
        intensities: s?.intensities_neg || s?.intensities || [],
        label: samples[i]?.label || `Sample ${i + 1}`,
        role: samples[i]?.role || 'mid',
        color: samples[i]?.color,
      }));
      charts.plotProgression('prog-tic-neg-plot', ticNegSamples, colors, {
        title: `${baseTitle} - TIC (−)`,
        yLabel: 'Intensity',
        xRange,
      });
      appendProgressionDownloadRow(container, () => exportProgressionStandardPanel('tic-neg'));
    } else {
      const div = document.createElement('div');
      div.className = 'plot-container';
      div.id = 'prog-tic-plot';
      container.appendChild(div);
      progressionPlotIds.push(div.id);
      const ticSamples = data.tic_progression.map((s, i) => ({
        times: s?.times || [],
        intensities: s?.intensities || [],
        label: samples[i]?.label || `Sample ${i + 1}`,
        role: samples[i]?.role || 'mid',
        color: samples[i]?.color,
      }));
      charts.plotProgression('prog-tic-plot', ticSamples, colors, {
        title: `${baseTitle} - TIC`,
        yLabel: 'Intensity',
        xRange,
      });
      appendProgressionDownloadRow(container, () => exportProgressionStandardPanel('tic'));
    }
  }

  // EIC progressions
  if (data.eic_progressions) {
    data.eic_progressions.forEach((eicGroup, gi) => {
      const div = document.createElement('div');
      div.className = 'plot-container';
      div.id = `prog-eic-plot-${gi}`;
      container.appendChild(div);
      progressionPlotIds.push(div.id);

      const eicSamples = eicGroup.samples.map((s, i) => ({
        times: s?.times || [],
        intensities: s?.intensities || [],
        label: samples[i]?.label || `Sample ${i + 1}`,
        role: samples[i]?.role || 'mid',
        color: samples[i]?.color,
      }));
      const polarityLabel = formatProgressionPolarityLabel(eicGroup.polarity);
      charts.plotProgression(`prog-eic-plot-${gi}`, eicSamples, colors, {
        title: `${baseTitle} - EIC m/z ${eicGroup.mz.toFixed(2)}${polarityLabel}`,
        yLabel: 'Intensity',
        xRange,
      });

      appendProgressionDownloadRow(container, () => exportProgressionEicPanel(gi));
    });
  }
  schedulePlotlyResize(progressionPlotIds);
}

async function exportProgression(format) {
  if (!state.progressionData) {
    toast('Generate progression first', 'warning');
    return;
  }
  if (String(format).toLowerCase() !== 'pdf') {
    await exportAllPlots('tab-progression', 'progression', format);
    return;
  }

  readProgressionAssignmentsFromDOM();
  const payload = buildProgressionPdfExportPayload();
  if (!payload) {
    toast('No progression panels available for export', 'warning');
    return;
  }

  const dpi = parseInt(document.getElementById('export-dpi').value, 10) || 300;
  showLoading('Exporting PDF...');
  try {
    const response = await api.exportProgressionPdf({
      ...payload,
      dpi,
    });
    const blob = await backendResponseToBlob(response);
    downloadBlob(blob, `${payload.filename_base}.pdf`);
    toast('Exported PDF', 'success');
  } catch (err) {
    toast(`Export failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

// ===== Area Calculation Tab =====
function getAreaCalculationMode(data = null) {
  const explicitMode = String(data?.mode || '').toLowerCase();
  if (explicitMode === 'uv' || explicitMode === 'eic') return explicitMode;
  return document.getElementById('eic-signal-type')?.value === 'uv' ? 'uv' : 'eic';
}

function isUvAreaCalculationMode(data = null) {
  return getAreaCalculationMode(data) === 'uv';
}

function getAreaCalculationSampleName(samplePath = '') {
  const loaded = state.loadedSamples[samplePath];
  if (loaded && String(loaded.name || '').trim()) return String(loaded.name).trim();
  const file = state.selectedFiles.find((entry) => entry.path === samplePath);
  if (file && String(file.name || '').trim()) return String(file.name).trim();
  return String(samplePath || '').split(/[\\/]/).pop() || 'Sample';
}

function getAreaCalculationWavelength(samplePath = '') {
  return preferredUvWavelength(state.loadedSamples[samplePath],getSelectedWavelengths()) ?? Number.NaN;
}

function getAreaCalculationTargetLabel(target) {
  if (target?.signal_type === 'uv') {
    const wavelength = Number(target?.wavelength);
    return Number.isFinite(wavelength) ? `UV ${wavelength.toFixed(0)} nm` : 'UV';
  }

  const mz = Number(target?.mz ?? target?.target_mz);
  const mzLabel = Number.isFinite(mz) ? mz.toFixed(2) : '?';
  const polarityLabel = target?.polarity === 'negative' ? ' (−)' : ' (+)';
  return `m/z ${mzLabel}${polarityLabel}`;
}

function getAreaCalculationItemLabel(target) {
  return target?.signal_type === 'uv' ? 'Area' : 'Peak';
}

function updateAreaCalculationModeUI() {
  const isUv = isUvAreaCalculationMode();
  const mzToolbar = document.getElementById('eic-mz-toolbar');
  const overlayWrap = document.getElementById('eic-overlay-wrap');
  const normalizeWrap = document.getElementById('eic-normalize-wrap');
  const uvAreaPdfButton = document.getElementById('btn-export-uv-area-pdf');
  const runButton = document.getElementById('btn-run-eic');
  const note = document.getElementById('eic-batch-mode-note');
  const overlay = document.getElementById('eic-overlay');
  const normalize = document.getElementById('eic-normalize');

  if (mzToolbar) mzToolbar.classList.toggle('hidden', isUv);
  if (overlayWrap) overlayWrap.classList.toggle('hidden', isUv);
  if (normalizeWrap) normalizeWrap.classList.toggle('hidden', isUv);
  if (uvAreaPdfButton) uvAreaPdfButton.classList.toggle('hidden', !isUv);
  if (overlay) overlay.disabled = isUv;
  if (normalize) normalize.disabled = isUv;
  if (runButton) runButton.textContent = isUv ? 'Load UV Area' : 'Run Area Analysis';
  if (note) {
    note.classList.toggle('hidden', !isUv);
    note.textContent = isUv
      ? 'UV mode uses a checked wavelength available in this sample, or its recorded default. Drag on the UV trace to add area windows, or add one manually and adjust start/end.'
      : '';
  }
}

function initEICBatch() {
  document.getElementById('btn-run-eic').addEventListener('click', runEICBatch);
  document.getElementById('btn-export-eic-csv').addEventListener('click', exportEICCSV);
  document.getElementById('btn-export-uv-area-pdf')?.addEventListener('click', exportUVAreaPDF);
  document.getElementById('eic-overlay').addEventListener('change', reRenderEICBatch);
  document.getElementById('eic-normalize').addEventListener('change', reRenderEICBatch);
  document.getElementById('eic-signal-type')?.addEventListener('change', () => {
    state.eicBatchData = null;
    state.eicBatchOriginalData = null;
    state.eicCollapsedSections = {};
    resetEICBatchView();
    renderReportSummary();
    updateAreaCalculationModeUI();
  });
  const eicAddBtn = document.getElementById('btn-eic-add-mz');
  const eicAddInput = document.getElementById('eic-mz-add-input');
  if (eicAddBtn && eicAddInput) {
    eicAddBtn.addEventListener('click', () => addMzTargetFromInput(eicAddInput));
    eicAddInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') addMzTargetFromInput(eicAddInput);
    });
  }
  updateAreaCalculationModeUI();
}

async function runEICBatch() {
  const samplePath = document.getElementById('eic-sample-select').value;
  const mode = getAreaCalculationMode();
  if (!samplePath) {
    toast('Select a sample first', 'warning');
    return;
  }
  if (mode === 'eic' && state.mzTargets.length === 0) {
    toast('Add target m/z values in Settings first', 'warning');
    return;
  }

  showLoading(mode === 'uv' ? 'Loading UV area trace...' : 'Running area analysis...');
  try {
    let data;
    if (mode === 'uv') {
      if(!state.loadedSamples[samplePath])await loadSampleMeta(samplePath,{silent:true});
      const wavelength = getAreaCalculationWavelength(samplePath);
      if (!Number.isFinite(wavelength)) {
        toast('This sample has no recorded UV wavelength available', 'warning');
        return;
      }

      const uvTrace = await api.getUVChromatogram(
        samplePath,
        wavelength,
        parseInt(document.getElementById('uv-smoothing').value, 10)
      );

      if (!Array.isArray(uvTrace?.times) || uvTrace.times.length === 0 || !Array.isArray(uvTrace?.intensities)) {
        throw new Error(`No UV data available at ${wavelength.toFixed(0)} nm`);
      }

      data = {
        mode: 'uv',
        sample_path: samplePath,
        sample_name: getAreaCalculationSampleName(samplePath),
        targets: [{
          signal_type: 'uv',
          wavelength,
          label: `UV ${wavelength.toFixed(0)} nm`,
          title: `UV ${wavelength.toFixed(0)} nm`,
          yLabel: 'Absorbance (mAU)',
          times: uvTrace.times || [],
          intensities: uvTrace.intensities || [],
          peaks: [],
        }],
      };
    } else {
      data = await api.runEICBatch({
        path: samplePath,
        targets: state.mzTargets,
        mz_window: getMzWindow(),
        smoothing: parseInt(document.getElementById('eic-smoothing').value, 10),
      });
      data.mode = 'eic';
      data.sample_path = samplePath;
      data.sample_name = getAreaCalculationSampleName(samplePath);
      if (Array.isArray(data?.targets)) {
        data.targets.forEach((target) => normalizeTargetAutoPeaks(target));
      }
    }

    state.eicCollapsedSections = {};
    state.eicBatchData = data;
    state.eicBatchOriginalData = deepClone(data);
    renderEICBatch(data);
    renderReportSummary();
    toast('Area analysis complete', 'success');
  } catch (err) {
    toast(`Area analysis failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

function renderEICBatch(data) {
  setEICBatchEmptyState(false);
  updateAreaCalculationModeUI();

  const isUv = isUvAreaCalculationMode(data);
  const overlay = !isUv && document.getElementById('eic-overlay').checked;
  const normalize = !isUv && document.getElementById('eic-normalize').checked;

  // Combined/overlay plot
  const plotDiv = document.getElementById('eic-combined-plot');
  plotDiv.innerHTML = '';
  plotDiv.id = 'eic-combined-plot';
  plotDiv.classList.toggle('hidden', isUv);

  if (data.targets && data.targets.length > 0) {
    if (!isUv) {
      if (overlay) {
        charts.plotEICOverlay('eic-combined-plot', data.targets, { normalize, title: 'EIC Overlay - All Targets' });
      } else {
        charts.plotEICOverlay('eic-combined-plot', data.targets, { normalize, title: 'EIC Combined View' });
      }
    }
  }

  // Per-target expandable sections
  const sectionsContainer = document.getElementById('eic-peak-sections');
  sectionsContainer.querySelectorAll('.eic-section-body').forEach((body) => {
    const match = body.id.match(/^eic-section-body-(\d+)$/);
    if (match) {
      state.eicCollapsedSections[match[1]] = body.classList.contains('collapsed');
    }
  });
  sectionsContainer.innerHTML = '';

  if (data.targets) {
    data.targets.forEach((target, ti) => {
      const section = document.createElement('div');
      section.className = 'eic-section';
      const isCollapsed = state.eicCollapsedSections[String(ti)] === true;

      const peakCount = target.peaks ? target.peaks.length : 0;
      const itemLabel = getAreaCalculationItemLabel(target);
      const targetLabel = getAreaCalculationTargetLabel(target);
      section.innerHTML = `
        <div class="eic-section-header" data-toggle="eic-section-body-${ti}">
          <span>${escapeHtml(targetLabel)} (${peakCount} ${escapeHtml(itemLabel.toLowerCase())}${peakCount !== 1 ? 's' : ''})</span>
          <span class="chevron" style="${isCollapsed ? 'transform: rotate(-90deg);' : ''}">&#9660;</span>
        </div>
        <div id="eic-section-body-${ti}" class="eic-section-body${isCollapsed ? ' collapsed' : ''}">
          <div id="eic-detail-plot-${ti}" class="plot-container" style="min-height:250px;"></div>
          <div id="eic-peaks-${ti}"></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
            <button type="button" class="btn btn-sm" data-target-idx="${ti}" style="margin-top:0;">+ Add ${escapeHtml(itemLabel)} Manually</button>
            ${target.signal_type === 'uv'
              ? `<button type="button" class="btn btn-sm" data-clear-target-idx="${ti}" style="margin-top:0;">Clear Areas</button>`
              : `<button type="button" class="btn btn-sm" data-clear-auto-target-idx="${ti}" style="margin-top:0;">Clear Auto Peaks</button>
                 <button type="button" class="btn btn-sm" data-reset-target-idx="${ti}" style="margin-top:0;">Reset to Auto Peaks</button>`}
          </div>
        </div>
      `;

      sectionsContainer.appendChild(section);

      // Toggle section
      section.querySelector('.eic-section-header').addEventListener('click', function () {
        const body = document.getElementById(`eic-section-body-${ti}`);
        body.classList.toggle('collapsed');
        state.eicCollapsedSections[String(ti)] = body.classList.contains('collapsed');
        this.querySelector('.chevron').style.transform = body.classList.contains('collapsed') ? 'rotate(-90deg)' : '';
      });

      // Render detail plot
      charts.plotEICWithPeaks(`eic-detail-plot-${ti}`, target, {
        title: target.signal_type === 'uv' ? `${targetLabel} (${escapeHtml(data.sample_name || 'Sample')})` : `EIC ${targetLabel}`,
        seriesLabel: targetLabel,
        yLabel: target.signal_type === 'uv' ? 'Absorbance (mAU)' : 'Intensity',
        baselineMode: target.signal_type === 'uv' ? 'linear-endpoints' : undefined,
        areaItemLabel: itemLabel,
        normalize,
        dragmode: target.signal_type === 'uv' ? 'select' : 'zoom',
        selectdirection: target.signal_type === 'uv' ? 'h' : undefined,
      });
      if (target.signal_type === 'uv') bindAreaCalculationDragSelection(`eic-detail-plot-${ti}`, ti);

      // Render peak rows
      renderPeakRows(ti, target);

      // Manual peak add
      section.querySelector(`button[data-target-idx="${ti}"]`).addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        addManualPeak(ti);
      });

      if (target.signal_type === 'uv') {
        section.querySelector(`button[data-clear-target-idx="${ti}"]`).addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          clearTargetAreas(ti);
        });
      } else {
        section.querySelector(`button[data-clear-auto-target-idx="${ti}"]`).addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          clearTargetAutoPeaks(ti);
        });
        section.querySelector(`button[data-reset-target-idx="${ti}"]`).addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          resetTargetToAutoPeaks(ti);
        });
      }
    });
  }

  // Results table
  renderEICResultsTable(data);
}

function findClosestTimeIndex(times, value) {
  if (!Array.isArray(times) || times.length === 0) return -1;
  const target = Number(value);
  if (!Number.isFinite(target)) return 0;

  let lo = 0;
  let hi = times.length - 1;
  if (target <= Number(times[lo])) return lo;
  if (target >= Number(times[hi])) return hi;

  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (Number(times[mid]) <= target) lo = mid;
    else hi = mid;
  }

  return Math.abs(Number(times[lo]) - target) <= Math.abs(Number(times[hi]) - target) ? lo : hi;
}

function interpolateChromatogramValue(times, intensities, timeValue) {
  if (!Array.isArray(times) || !Array.isArray(intensities) || times.length !== intensities.length || times.length === 0) {
    return 0;
  }

  const target = Number(timeValue);
  if (!Number.isFinite(target)) return Number(intensities[0]) || 0;
  if (times.length === 1) return Number(intensities[0]) || 0;

  const firstTime = Number(times[0]);
  const lastTime = Number(times[times.length - 1]);
  if (target <= firstTime) return Number(intensities[0]) || 0;
  if (target >= lastTime) return Number(intensities[intensities.length - 1]) || 0;

  let lo = 0;
  let hi = times.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (Number(times[mid]) <= target) lo = mid;
    else hi = mid;
  }

  const x0 = Number(times[lo]);
  const x1 = Number(times[hi]);
  const y0 = Number(intensities[lo]) || 0;
  const y1 = Number(intensities[hi]) || 0;
  if (!Number.isFinite(x0) || !Number.isFinite(x1) || x1 === x0) return y0;
  const t = (target - x0) / (x1 - x0);
  return y0 + ((y1 - y0) * t);
}

function buildChromatogramWindow(times, intensities, start, end) {
  if (!Array.isArray(times) || !Array.isArray(intensities) || times.length !== intensities.length || times.length === 0) {
    return { times: [], intensities: [] };
  }

  const rawStart = Number(start);
  const rawEnd = Number(end);
  if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) {
    return { times: [], intensities: [] };
  }

  const s = Math.min(rawStart, rawEnd);
  const e = Math.max(rawStart, rawEnd);
  if (!(e > s)) return { times: [], intensities: [] };

  const windowTimes = [s];
  const windowInts = [interpolateChromatogramValue(times, intensities, s)];

  for (let i = 0; i < times.length; i++) {
    const t = Number(times[i]);
    if (t > s && t < e) {
      windowTimes.push(t);
      windowInts.push(Number(intensities[i]) || 0);
    }
  }

  windowTimes.push(e);
  windowInts.push(interpolateChromatogramValue(times, intensities, e));

  return { times: windowTimes, intensities: windowInts };
}

function calculateWindowArea(windowTimes, windowInts, baselineMode = 'zero') {
  if (!Array.isArray(windowTimes) || !Array.isArray(windowInts) || windowTimes.length !== windowInts.length || windowTimes.length < 2) {
    return 0;
  }

  const startTime = Number(windowTimes[0]);
  const endTime = Number(windowTimes[windowTimes.length - 1]);
  const startInt = Number(windowInts[0]) || 0;
  const endInt = Number(windowInts[windowInts.length - 1]) || 0;
  const span = endTime - startTime;

  let area = 0;
  for (let i = 0; i < windowTimes.length - 1; i++) {
    const x0 = Number(windowTimes[i]);
    const x1 = Number(windowTimes[i + 1]);
    if (!Number.isFinite(x0) || !Number.isFinite(x1) || x1 <= x0) continue;

    let y0 = Number(windowInts[i]) || 0;
    let y1 = Number(windowInts[i + 1]) || 0;
    if (baselineMode === 'linear-endpoints' && span > 0) {
      const t0 = (x0 - startTime) / span;
      const t1 = (x1 - startTime) / span;
      const b0 = startInt + ((endInt - startInt) * t0);
      const b1 = startInt + ((endInt - startInt) * t1);
      y0 = Math.max(0, y0 - b0);
      y1 = Math.max(0, y1 - b1);
    }

    area += (x1 - x0) * (y0 + y1) / 2;
  }

  return area;
}

function findValleyIndex(intensities, leftIdx, rightIdx) {
  const n = Array.isArray(intensities) ? intensities.length : 0;
  if (n === 0) return 0;
  let left = Math.max(0, Math.min(n - 1, Math.floor(leftIdx)));
  let right = Math.max(0, Math.min(n - 1, Math.floor(rightIdx)));
  if (right < left) {
    const tmp = left;
    left = right;
    right = tmp;
  }
  let valleyIdx = left;
  let valleyVal = Number(intensities[left]) || 0;
  for (let i = left + 1; i <= right; i++) {
    const v = Number(intensities[i]) || 0;
    if (v < valleyVal) {
      valleyVal = v;
      valleyIdx = i;
    }
  }
  return valleyIdx;
}

function findThresholdEdgeIndex(intensities, apexIdx, limitIdx, threshold, direction) {
  const n = Array.isArray(intensities) ? intensities.length : 0;
  if (n === 0) return 0;
  let apex = Math.max(0, Math.min(n - 1, Math.floor(apexIdx)));
  let limit = Math.max(0, Math.min(n - 1, Math.floor(limitIdx)));
  const thr = Number.isFinite(Number(threshold)) ? Number(threshold) : 0;

  let edge = apex;
  if (direction < 0) {
    if (limit > apex) limit = apex;
    for (let i = apex; i >= limit; i--) {
      edge = i;
      const v = Number(intensities[i]) || 0;
      if (v <= thr) break;
    }
  } else {
    if (limit < apex) limit = apex;
    for (let i = apex; i <= limit; i++) {
      edge = i;
      const v = Number(intensities[i]) || 0;
      if (v <= thr) break;
    }
  }
  return edge;
}

function normalizeTargetAutoPeaks(target) {
  if (!target || !Array.isArray(target.peaks) || target.peaks.length === 0) return;
  if (target.peaks.some(p => (p.type || 'auto') !== 'auto')) return;

  const times = Array.isArray(target.times) ? target.times.map(v => Number(v)) : [];
  const intensities = Array.isArray(target.intensities) ? target.intensities.map(v => Number(v)) : [];
  if (times.length < 3 || times.length !== intensities.length) return;

  const nPts = times.length;
  const clippedInts = intensities.map(v => (Number.isFinite(v) ? Math.max(0, v) : 0));
  const maxInt = Math.max(...clippedInts, 0);
  if (maxInt <= 0) return;

  const sortedInts = [...clippedInts].sort((a, b) => a - b);
  const p10 = sortedInts[Math.floor((sortedInts.length - 1) * 0.10)] || 0;
  const noiseFloor = Math.max(p10, maxInt * 0.002);

  const peakWrappers = target.peaks.map((peak) => {
    const apexGuess = Number.isFinite(Number(peak.apex))
      ? Number(peak.apex)
      : ((Number(peak.start) + Number(peak.end)) / 2);
    let apexIdx = findClosestTimeIndex(times, apexGuess);
    if (apexIdx < 0) apexIdx = 0;

    const startIdx = findClosestTimeIndex(times, Number(peak.start));
    const endIdx = findClosestTimeIndex(times, Number(peak.end));
    if (startIdx >= 0 && endIdx >= 0) {
      const left = Math.min(startIdx, endIdx);
      const right = Math.max(startIdx, endIdx);
      let localMaxIdx = apexIdx;
      if (localMaxIdx < left || localMaxIdx > right) localMaxIdx = left;
      for (let i = left; i <= right; i++) {
        if (clippedInts[i] > clippedInts[localMaxIdx]) localMaxIdx = i;
      }
      apexIdx = localMaxIdx;
    }

    return { peak, apexIdx };
  });

  peakWrappers.sort((a, b) => {
    if (a.apexIdx !== b.apexIdx) return a.apexIdx - b.apexIdx;
    return (Number(a.peak.start) || 0) - (Number(b.peak.start) || 0);
  });

  for (let i = 1; i < peakWrappers.length; i++) {
    if (peakWrappers[i].apexIdx <= peakWrappers[i - 1].apexIdx) {
      peakWrappers[i].apexIdx = Math.min(nPts - 1, peakWrappers[i - 1].apexIdx + 1);
    }
  }

  const valleys = [];
  for (let i = 0; i < peakWrappers.length - 1; i++) {
    valleys.push(findValleyIndex(clippedInts, peakWrappers[i].apexIdx, peakWrappers[i + 1].apexIdx));
  }

  for (let i = 0; i < peakWrappers.length; i++) {
    const item = peakWrappers[i];
    const hardLeft = i === 0 ? 0 : valleys[i - 1];
    const hardRight = i === peakWrappers.length - 1 ? (nPts - 1) : valleys[i];
    const apexIdx = Math.max(hardLeft, Math.min(hardRight, item.apexIdx));
    const apexInt = clippedInts[apexIdx];
    const threshold = Math.max(noiseFloor, apexInt * 0.03);

    let startIdx = findThresholdEdgeIndex(clippedInts, apexIdx, hardLeft, threshold, -1);
    let endIdx = findThresholdEdgeIndex(clippedInts, apexIdx, hardRight, threshold, 1);

    startIdx = Math.max(hardLeft, Math.min(startIdx, hardRight));
    endIdx = Math.max(hardLeft, Math.min(endIdx, hardRight));
    if (endIdx <= startIdx) {
      startIdx = hardLeft;
      endIdx = hardRight;
    }
    if (endIdx <= startIdx) {
      endIdx = Math.min(nPts - 1, startIdx + 1);
    }

    item.peak.start = Number(times[startIdx]);
    item.peak.end = Number(times[endIdx]);
    item.peak.apex = Number(times[apexIdx]);
  }

  target.peaks = peakWrappers.map(item => item.peak);
  sortTargetPeaksByStart(target);
  enforcePeakBoundaries(target, 0, {});
  recalculateTargetPeaks(target);
}

function sortTargetPeaksByStart(target) {
  if (!target || !Array.isArray(target.peaks)) return;
  target.peaks.sort((a, b) => {
    const sa = Number.isFinite(Number(a.start)) ? Number(a.start) : Number.POSITIVE_INFINITY;
    const sb = Number.isFinite(Number(b.start)) ? Number(b.start) : Number.POSITIVE_INFINITY;
    return sa - sb;
  });
}

function recalculatePeakMetrics(target, peak) {
  const times = Array.isArray(target.times) ? target.times : [];
  const intensities = Array.isArray(target.intensities) ? target.intensities : [];
  if (times.length === 0 || intensities.length === 0 || times.length !== intensities.length) {
    peak.area = 0;
    peak.apex = Number(peak.start) || 0;
    peak.times = [];
    peak.intensities = [];
    return;
  }

  const tMin = Number(times[0]);
  const tMax = Number(times[times.length - 1]);
  let start = Number(peak.start);
  let end = Number(peak.end);
  if (!Number.isFinite(start)) start = tMin;
  if (!Number.isFinite(end)) end = start;
  start = Math.max(tMin, Math.min(tMax, start));
  end = Math.max(tMin, Math.min(tMax, end));
  if (end < start) {
    const temp = start;
    start = end;
    end = temp;
  }
  peak.start = start;
  peak.end = end;

  const window = buildChromatogramWindow(times, intensities, start, end);
  if (window.times.length < 2) {
    peak.area = 0;
    peak.apex = start;
    peak.times = [];
    peak.intensities = [];
    return;
  }

  peak.times = window.times;
  peak.intensities = window.intensities;
  peak.area = calculateWindowArea(
    window.times,
    window.intensities,
    target?.signal_type === 'uv' ? 'linear-endpoints' : 'zero'
  );

  let apexIdx = 0;
  let apexInt = Number(window.intensities[0]) || 0;
  for (let i = 1; i < window.intensities.length; i++) {
    const val = Number(window.intensities[i]) || 0;
    if (val > apexInt) {
      apexInt = val;
      apexIdx = i;
    }
  }
  peak.apex = Number(window.times[apexIdx]);
}

function recalculateTargetPeaks(target) {
  if (!target || !Array.isArray(target.peaks)) return;
  target.peaks.forEach((peak) => recalculatePeakMetrics(target, peak));
}

function enforcePeakBoundaries(target, movedIdx, changeInfo = {}) {
  if (!target || !Array.isArray(target.peaks) || target.peaks.length === 0) return;
  const peaks = target.peaks;
  const moved = peaks[movedIdx];
  if (!moved) return;

  if (changeInfo.field === 'end' && movedIdx < peaks.length - 1) {
    const next = peaks[movedIdx + 1];
    const prevNextStart = Number(changeInfo.prevNextStart);
    if (changeInfo.wasTouchingNext && Number.isFinite(prevNextStart) && moved.end > prevNextStart) {
      next.start = moved.end;
    }
  }

  for (let i = 0; i < peaks.length; i++) {
    const p = peaks[i];
    let s = Number(p.start);
    let e = Number(p.end);
    if (!Number.isFinite(s)) s = 0;
    if (!Number.isFinite(e)) e = s;
    if (e < s) e = s;
    p.start = s;
    p.end = e;
  }

  for (let i = 0; i < peaks.length - 1; i++) {
    const current = peaks[i];
    const next = peaks[i + 1];
    if (current.end > next.start) {
      if (changeInfo.field === 'end' && i === movedIdx && changeInfo.wasTouchingNext) {
        next.start = current.end;
      } else {
        current.end = next.start;
      }
    }
    if (current.end < current.start) current.end = current.start;
    if (next.start < current.end) next.start = current.end;
    if (next.end < next.start) next.end = next.start;
  }
}

function getTargetRelativeAreaContext(target) {
  const peaks = Array.isArray(target?.peaks) ? target.peaks : [];
  const includedPeaks = peaks.filter((peak) => peak?.selected !== false);
  const totalArea = includedPeaks.reduce((sum, peak) => {
    const area = Number(peak?.area);
    return Number.isFinite(area) && area > 0 ? (sum + area) : sum;
  }, 0);
  return {
    includedCount: includedPeaks.length,
    totalArea,
  };
}

function getPeakRelativeAreaPercent(target, peak) {
  if (!peak || peak.selected === false) return Number.NaN;
  const area = Number(peak.area);
  if (!Number.isFinite(area) || area < 0) return Number.NaN;
  const context = getTargetRelativeAreaContext(target);
  if (!(context.totalArea > 0)) return Number.NaN;
  return (area / context.totalArea) * 100.0;
}

function convertAreaMinutesToSeconds(area) {
  return Number.isFinite(area) ? (area * 60.0) : Number.NaN;
}

function formatAreaCalculationValue(value) {
  if (!Number.isFinite(value)) return '-';
  const absValue = Math.abs(value);
  const maximumFractionDigits = (absValue > 0 && absValue < 0.001) ? 10 : 6;
  return value.toLocaleString('en-US', {
    useGrouping: false,
    minimumFractionDigits: 0,
    maximumFractionDigits,
  });
}

function renderPeakRows(targetIdx, target) {
  const container = document.getElementById(`eic-peaks-${targetIdx}`);
  container.innerHTML = '';
  const itemLabel = getAreaCalculationItemLabel(target);

  if (!target.peaks || target.peaks.length === 0) {
    container.innerHTML = target?.signal_type === 'uv'
      ? '<p class="muted" style="padding:6px 0;">No areas selected yet. Drag on the UV trace or add one manually.</p>'
      : '<p class="muted" style="padding:6px 0;">No peaks detected</p>';
    return;
  }

  sortTargetPeaksByStart(target);
  recalculateTargetPeaks(target);

  target.peaks.forEach((peak, pi) => {
    const startVal = Number.isFinite(peak.start) ? peak.start : 0;
    const endVal = Number.isFinite(peak.end) ? peak.end : startVal;
    const areaVal = Number.isFinite(peak.area) ? peak.area : 0;
    const areaSecondsVal = convertAreaMinutesToSeconds(areaVal);
    const relAreaPct = getPeakRelativeAreaPercent(target, peak);
    const relAreaLabel = Number.isFinite(relAreaPct) ? `${relAreaPct.toFixed(1)}%` : '-';
    const row = document.createElement('div');
    row.className = 'peak-row';
    row.innerHTML = `
      <input type="checkbox" class="peak-check" data-ti="${targetIdx}" data-pi="${pi}" ${peak.selected !== false ? 'checked' : ''}>
      <span>${escapeHtml(itemLabel)} ${pi + 1}</span>
      <label style="display:flex;align-items:center;gap:4px;margin:0;">Start: <input type="number" class="peak-start" data-ti="${targetIdx}" data-pi="${pi}" value="${startVal.toFixed(3)}" step="0.01" style="width:80px;"></label>
      <label style="display:flex;align-items:center;gap:4px;margin:0;">End: <input type="number" class="peak-end" data-ti="${targetIdx}" data-pi="${pi}" value="${endVal.toFixed(3)}" step="0.01" style="width:80px;"></label>
      <span class="area-val">Area: ${formatAreaCalculationValue(areaVal)} (a.u.*min) | ${formatAreaCalculationValue(areaSecondsVal)} (a.u.*s) | Rel: ${relAreaLabel}</span>
    `;
    container.appendChild(row);

    // Peak checkbox toggle
    row.querySelector('.peak-check').addEventListener('change', (e) => {
      state.eicBatchData.targets[targetIdx].peaks[pi].selected = e.target.checked;
      reRenderEICBatch({ preserveScroll: true });
    });

    // Peak start/end edit
    row.querySelector('.peak-start').addEventListener('change', (e) => {
      const targetRef = state.eicBatchData.targets[targetIdx];
      const peaks = targetRef.peaks || [];
      const current = peaks[pi];
      if (!current) return;
      const nextVal = parseFloat(e.target.value);
      if (!Number.isFinite(nextVal)) return;
      current.start = nextVal;
      enforcePeakBoundaries(targetRef, pi, { field: 'start' });
      recalculateTargetPeaks(targetRef);
      reRenderEICBatch({ preserveScroll: true });
    });
    row.querySelector('.peak-end').addEventListener('change', (e) => {
      const targetRef = state.eicBatchData.targets[targetIdx];
      const peaks = targetRef.peaks || [];
      const current = peaks[pi];
      if (!current) return;
      const oldEnd = Number(current.end);
      const next = peaks[pi + 1];
      const oldNextStart = next ? Number(next.start) : NaN;
      const nextVal = parseFloat(e.target.value);
      if (!Number.isFinite(nextVal)) return;
      current.end = nextVal;
      enforcePeakBoundaries(targetRef, pi, {
        field: 'end',
        prevNextStart: oldNextStart,
        wasTouchingNext: Number.isFinite(oldEnd) && Number.isFinite(oldNextStart) && Math.abs(oldEnd - oldNextStart) <= 1e-6,
      });
      recalculateTargetPeaks(targetRef);
      reRenderEICBatch({ preserveScroll: true });
    });
  });
}

function bindAreaCalculationDragSelection(plotId, targetIdx) {
  const plot = document.getElementById(plotId);
  const target = state.eicBatchData?.targets?.[targetIdx];
  if (!plot || typeof plot.on !== 'function' || !target || target.signal_type !== 'uv') return;

  if (typeof plot.removeAllListeners === 'function') {
    plot.removeAllListeners('plotly_selected');
  }

  plot.on('plotly_selected', (eventData) => {
    if (!eventData) return;
    const points = Array.isArray(eventData.points) ? eventData.points : [];
    const startRaw = eventData.range?.x?.[0] ?? points[0]?.x;
    const endRaw = eventData.range?.x?.[1] ?? points[points.length - 1]?.x;
    const start = Number(startRaw);
    const end = Number(endRaw);

    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
    if ((end - start) < 0.02) return;

    addManualPeak(targetIdx, {
      start,
      end,
      silentToast: true,
    });
    toast('Area window added. Adjust start/end if needed.', 'success');
  });
}

function addManualPeak(targetIdx, options = {}) {
  const target = state.eicBatchData.targets[targetIdx];
  if (!target.peaks) target.peaks = [];

  const times = target.times;
  if (!Array.isArray(times) || times.length === 0) {
    toast(`Cannot add manual ${getAreaCalculationItemLabel(target).toLowerCase()}: no chromatogram time axis available`, 'warning');
    return;
  }

  let start = Number(options.start);
  let end = Number(options.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    const mid = times[Math.floor(times.length / 2)];
    const span = (times[times.length - 1] - times[0]) * 0.05;
    start = mid - span;
    end = mid + span;
  }

  const peak = {
    start,
    end,
    apex: (start + end) / 2,
    area: 0,
    type: 'manual',
    selected: true,
    times: [],
    intensities: [],
  };
  target.peaks.push(peak);

  sortTargetPeaksByStart(target);
  const insertedIdx = Math.max(0, target.peaks.indexOf(peak));
  enforcePeakBoundaries(target, insertedIdx, { field: 'end' });
  recalculateTargetPeaks(target);
  reRenderEICBatch({ preserveScroll: true });
  if (options.silentToast !== true) {
    const itemLabel = getAreaCalculationItemLabel(target);
    toast(`${itemLabel} window added. Adjust start/end times.`, 'info');
  }
}

function clearTargetAreas(targetIdx) {
  const target = state.eicBatchData?.targets?.[targetIdx];
  if (!target) return;
  target.peaks = [];
  reRenderEICBatch({ preserveScroll: true });
  toast('Cleared UV area windows', 'success');
}

function clearTargetAutoPeaks(targetIdx) {
  const target = state.eicBatchData?.targets?.[targetIdx];
  if (!target || target.signal_type === 'uv') return;
  target.peaks = (target.peaks || []).filter(peak => peak.type === 'manual');
  reRenderEICBatch({ preserveScroll: true });
  toast('Cleared automatic peaks', 'success');
}

function resetTargetToAutoPeaks(targetIdx) {
  const currentTarget = state.eicBatchData?.targets?.[targetIdx];
  const originalTarget = state.eicBatchOriginalData?.targets?.[targetIdx];
  if (!currentTarget || !originalTarget || !Array.isArray(originalTarget.peaks)) {
    toast('Auto peaks are not available for this target', 'warning');
    return;
  }

  currentTarget.peaks = deepClone(originalTarget.peaks);
  sortTargetPeaksByStart(currentTarget);
  enforcePeakBoundaries(currentTarget, 0, {});
  recalculateTargetPeaks(currentTarget);
  reRenderEICBatch({ preserveScroll: true });
  toast('Restored auto-calculated peaks', 'success');
}

function reRenderEICBatch(options = {}) {
  if (state.eicBatchData) {
    const preserveScroll = options.preserveScroll !== false;
    const panel = document.getElementById('tab-eic-batch');
    const prevScrollTop = (preserveScroll && panel) ? panel.scrollTop : null;
    renderEICBatch(state.eicBatchData);
    if (preserveScroll && panel && prevScrollTop != null) {
      requestAnimationFrame(() => {
        panel.scrollTop = prevScrollTop;
        requestAnimationFrame(() => {
          panel.scrollTop = prevScrollTop;
        });
      });
    }
  }
}

function renderEICResultsTable(data) {
  const container = document.getElementById('eic-results-table-container');
  container.innerHTML = '';

  if (!data.targets || data.targets.length === 0) return;

  const rows = [];
  data.targets.forEach(target => {
    if (target.peaks) {
      target.peaks.forEach((peak, pi) => {
        rows.push({
          signal: getAreaCalculationTargetLabel(target),
          itemLabel: getAreaCalculationItemLabel(target),
          itemIndex: pi + 1,
          type: peak.type || 'auto',
          apex: peak.apex,
          start: peak.start,
          end: peak.end,
          area: peak.area,
          areaSeconds: convertAreaMinutesToSeconds(Number(peak.area)),
          relativeAreaPct: getPeakRelativeAreaPercent(target, peak),
        });
      });
    }
  });

  if (rows.length === 0) {
    container.innerHTML = isUvAreaCalculationMode(data)
      ? '<p class="placeholder-msg">No areas defined yet</p>'
      : '<p class="placeholder-msg">No peaks found</p>';
    return;
  }

  let html = `<div class="data-table-wrapper"><table class="data-table">
    <thead><tr>
      <th>Signal</th><th>Item</th><th>Type</th><th>Apex (min)</th><th>Start (min)</th><th>End (min)</th><th>Area (a.u.*min)</th><th>Area (a.u.*s)</th><th>Rel. Area (%)</th>
    </tr></thead><tbody>`;

  rows.forEach(r => {
    const startVal = Number.isFinite(r.start) ? r.start.toFixed(3) : '-';
    const endVal = Number.isFinite(r.end) ? r.end.toFixed(3) : '-';
    const areaVal = formatAreaCalculationValue(r.area);
    const areaSecondsVal = formatAreaCalculationValue(r.areaSeconds);
    const relativeAreaVal = Number.isFinite(r.relativeAreaPct) ? r.relativeAreaPct.toFixed(1) : '-';
    html += `<tr>
      <td>${escapeHtml(r.signal)}</td>
      <td>${escapeHtml(r.itemLabel)} ${r.itemIndex}</td>
      <td>${r.type}</td>
      <td>${r.apex != null ? r.apex.toFixed(3) : '-'}</td>
      <td>${startVal}</td>
      <td>${endVal}</td>
      <td>${areaVal}</td>
      <td>${areaSecondsVal}</td>
      <td>${relativeAreaVal}</td>
    </tr>`;
  });

  html += '</tbody></table></div>';
  container.innerHTML = html;
}

async function exportEICCSV() {
  if (!state.eicBatchData) {
    toast('Run area analysis first', 'warning');
    return;
  }

  const rows = [['Signal', 'Item', 'Type', 'Apex (min)', 'Start (min)', 'End (min)', 'Area (a.u.*min)', 'Area (a.u.*s)', 'Rel. Area (%)']];
  state.eicBatchData.targets.forEach(target => {
    (target.peaks || []).forEach((peak, pi) => {
      const relativeAreaPct = getPeakRelativeAreaPercent(target, peak);
      const areaVal = Number(peak.area);
      const areaSecondsVal = convertAreaMinutesToSeconds(areaVal);
      rows.push([
        getAreaCalculationTargetLabel(target),
        `${getAreaCalculationItemLabel(target)} ${pi + 1}`,
        peak.type || 'auto',
        Number.isFinite(peak.apex) ? peak.apex.toFixed(3) : '',
        Number.isFinite(peak.start) ? peak.start.toFixed(3) : '',
        Number.isFinite(peak.end) ? peak.end.toFixed(3) : '',
        Number.isFinite(areaVal) ? formatAreaCalculationValue(areaVal) : '',
        Number.isFinite(areaSecondsVal) ? formatAreaCalculationValue(areaSecondsVal) : '',
        Number.isFinite(relativeAreaPct) ? relativeAreaPct.toFixed(2) : '',
      ]);
    });
  });

  const csv = rows.map(r => r.join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  downloadBlob(blob, 'area_calculation_results.csv');
  toast('CSV exported', 'success');
}

async function exportUVAreaPDF() {
  const data = state.eicBatchData;
  const target = data?.targets?.find((entry) => entry?.signal_type === 'uv');
  if (!target || !Array.isArray(target.times) || target.times.length === 0) {
    toast('Load a UV area trace first', 'warning');
    return;
  }

  const sampleName = String(data.sample_name || getAreaCalculationSampleName(data.sample_path || '') || 'sample');
  const wavelength = Number(target.wavelength);
  const wavelengthLabel = Number.isFinite(wavelength) ? `${wavelength.toFixed(0)}nm` : 'uv';
  const filenameBase = `${sanitizeFilename(sampleName.replace(/\.d$/i, ''))}_uv_${wavelengthLabel}_area`;
  const baseStyle = buildCurrentDeconvStyle();
  const dpi = parseInt(document.getElementById('export-dpi')?.value, 10) || 300;

  showLoading('Exporting UV area PDF...');
  try {
    const response = await api.exportUVArea({
      dpi,
      filename_base: filenameBase,
      sample_name: sampleName,
      wavelength: Number.isFinite(wavelength) ? wavelength : null,
      times: target.times,
      intensities: target.intensities,
      areas: (target.peaks || []).map((area) => ({
        start: area.start,
        end: area.end,
        area: area.area,
        selected: area.selected !== false,
      })),
      style: {
        fig_width: baseStyle.fig_width,
        line_width: baseStyle.line_width,
        show_grid: false,
        show_title: baseStyle.deconv_show_title !== false,
        x_axis_width_multiplier: 2.0,
      },
    });
    const blob = await backendResponseToBlob(response);
    const filename = getFilenameFromContentDisposition(
      response.headers.get('content-disposition'),
      `${filenameBase}.pdf`,
    );
    downloadBlob(blob, filename);
    toast('Exported UV area PDF', 'success');
  } catch (err) {
    toast(`UV area PDF export failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

// ===== Deconvolution Tab =====
function getGlobalDeconvMassRangeParams() {
  const massLowRaw = document.getElementById('mass-axis-min')?.value ?? '';
  const massHighRaw = document.getElementById('mass-axis-max')?.value ?? '';
  const massLow = parseFloat(massLowRaw);
  const massHigh = parseFloat(massHighRaw);
  const params = {};
  if (massLowRaw !== '' && Number.isFinite(massLow)) params.mass_range_low = massLow;
  if (massHighRaw !== '' && Number.isFinite(massHigh)) params.mass_range_high = massHigh;
  return params;
}

function getDefaultDeconvMwAlgorithmForPath(path) {
  const basePath = String(path || '').split('::')[0].trim().toLowerCase();
  return basePath.endsWith('.sirslt') ? 'centroid' : DECONV_EXPERT_DEFAULTS.mwAlgorithm;
}

function syncDeconvMwAlgorithmDefault(samplePath = '', options = {}) {
  const meta=state.loadedSamples[samplePath] || {};
  const available=meta.isotope_aware_intact===true;
  const proiq=meta.deconvolution_family==='proiq';
  const agilentAvailable=['legacy','proiq','qtof'].includes(meta.deconvolution_family) && meta.has_ms!==false;
  const expertMode=document.getElementById('expert-mode-toggle')?.checked===true;
  const select=document.getElementById('deconv-mw-algorithm');
  if(select){
    const defaultAlgorithm=getDefaultDeconvMwAlgorithmForPath(samplePath);
    const defaultKey=`${String(samplePath || '')}:${defaultAlgorithm}`;
    const qtofPreset=document.getElementById('deconv-intact-method');
    const specialised=available && qtofPreset?.dataset.samplePath===samplePath && ['isotope','profile'].includes(qtofPreset.value);
    const unavailableProfile=select.value==='charge-profile' && (!expertMode || !agilentAvailable || specialised);
    if(options.force===true || select.dataset.defaultKey!==defaultKey || select.dataset.userEdited!=='true' || unavailableProfile){
      select.value=defaultAlgorithm;
      select.dataset.userEdited='';
    }
    select.dataset.defaultKey=defaultKey;
  }
  const methodWrap=document.getElementById('deconv-method-wrap');
  if(methodWrap)methodWrap.hidden=!available;
  const method=document.getElementById('deconv-intact-method');
  if(method){
    if(options.force===true || method.dataset.samplePath!==samplePath || !available || !expertMode)method.value='envelope';
    method.dataset.samplePath=samplePath;
  }
  const isotopeAware=getIntactAnalysisMethod(samplePath)==='isotope';
  const profileFit=getIntactAnalysisMethod(samplePath)==='profile';
  const chargeProfile=getIntactAnalysisMethod(samplePath)==='charge-profile';
  const chargeProfileOption=document.getElementById('deconv-charge-profile-option');
  if(chargeProfileOption){
    chargeProfileOption.hidden=!agilentAvailable;
    chargeProfileOption.disabled=!agilentAvailable;
    chargeProfileOption.title=meta.agilent_input_kind==='profile' || (proiq && meta.charge_profile_available)
      ? 'Reconstruct from supported measured ion profiles.' : 'Reconstruct from charge-assigned measured centroid ions.';
  }
  const isotopeOption=document.getElementById('deconv-isotope-option');
  if(isotopeOption){isotopeOption.disabled=!available;isotopeOption.hidden=!available;}
  const agreementLabel=document.getElementById('deconv-agreement-label');
  if(agreementLabel)agreementLabel.textContent=chargeProfile?'Minimum profile agreement %':'Envelope R² %';
  const agreementWrap=document.getElementById('deconv-agreement-wrap');
  if(agreementWrap)agreementWrap.hidden=chargeProfile && !(meta.agilent_input_kind==='profile' || (proiq && meta.charge_profile_available));
  const centroidWrap=document.getElementById('deconv-centroid-wrap');
  if(centroidWrap)centroidWrap.hidden=!chargeProfile;
  const profileOption=document.getElementById('deconv-profile-option');
  if(profileOption){
    profileOption.disabled=!available || meta.qtof?.profile_available!==true;
    profileOption.hidden=!available;
  }
  const profileNotice=document.getElementById('deconv-profile-workflow');
  if(profileNotice)profileNotice.hidden=!profileFit;
  const isotopeNotice=document.getElementById('deconv-isotope-workflow');
  if(isotopeNotice)isotopeNotice.hidden=!isotopeAware;
  const envelopeParams=document.getElementById('expert-envelope-params');
  if(envelopeParams)envelopeParams.hidden=isotopeAware || profileFit;
}

function getIntactAnalysisMethod(samplePath) {
  const mw=document.getElementById('deconv-mw-algorithm');
  const meta=state.loadedSamples[samplePath] || {};
  if(mw?.value==='charge-profile' && mw.dataset.defaultKey===`${String(samplePath || '')}:${getDefaultDeconvMwAlgorithmForPath(samplePath)}`
    && document.getElementById('expert-mode-toggle')?.checked===true
    && ['legacy','proiq','qtof'].includes(meta.deconvolution_family) && meta.has_ms!==false)return 'charge-profile';
  const select=document.getElementById('deconv-intact-method');
  return meta.isotope_aware_intact===true
    && document.getElementById('expert-mode-toggle')?.checked===true
    && select?.dataset.samplePath===samplePath
    ? select.value==='isotope' ? 'isotope'
      : select.value==='profile' && meta.qtof?.profile_available===true ? 'profile' : 'envelope'
    : 'envelope';
}

function getDisplayedDeconvSpectrum(data=state.deconvResults) {
  if (['qtof-envelope','qtof-profile'].includes(data?.workflow?.id)) {
    const view = document.getElementById('deconv-spectrum-view')?.value;
    if (view === 'profile' && data.measured_profile) return data.measured_profile;
    if (view === 'measured' && data.measured_spectrum) return data.measured_spectrum;
  }
  return data?.spectrum;
}

function initialiseDeconvSpectrumView(data) {
  const view = document.getElementById('deconv-spectrum-view');
  if (view && data?.workflow?.id === 'qtof-envelope') {
    view.value = data.measured_spectrum ? 'measured' : 'summed';
  }
}

async function changeDeconvSpectrumView() {
  const data = state.deconvResults;
  const view = document.getElementById('deconv-spectrum-view');
  if (!data || !view) return;
  if (view.value === 'profile' && !data.measured_profile) {
    const path = state.deconvSamplePath;
    const range = data.time_range || state.deconvTimeRange;
    if (!data.profile_spectrum_available || !path || !Array.isArray(range)) {
      view.value = data.measured_spectrum ? 'measured' : 'summed';
    } else {
      view.disabled = true;
      try {
        const profile = await api.getQtofProfileSpectrum(path, range[0], range[1], data.min_input_mz);
        if (data !== state.deconvResults) return;
        data.measured_profile = profile;
      } catch (err) {
        if (data !== state.deconvResults) return;
        view.value = data.measured_spectrum ? 'measured' : 'summed';
        toast(`Measured profile unavailable: ${err.message}`, 'warning');
      } finally {
        if (data === state.deconvResults) view.disabled = false;
      }
    }
  }
  if (data === state.deconvResults) renderDeconvResults(data);
}

function getCurrentDeconvolutionParameters(samplePath = '') {
  const globalMassRange = getGlobalDeconvMassRangeParams();
  const expertMode = document.getElementById('expert-mode-toggle')?.checked === true;
  const defaultMwAlgorithm = getDefaultDeconvMwAlgorithmForPath(samplePath);

  const params = {
    min_charge: DECONV_EXPERT_DEFAULTS.minCharge,
    max_charge: DECONV_EXPERT_DEFAULTS.maxCharge,
    min_peaks: DECONV_EXPERT_DEFAULTS.minIons,
    mw_agreement: DECONV_EXPERT_DEFAULTS.mwAgreePct / 100.0,
    contig_min: DECONV_EXPERT_DEFAULTS.contigMin,
    abundance_cutoff: DECONV_EXPERT_DEFAULTS.abundancePct / 100.0,
    r2_cutoff: DECONV_EXPERT_DEFAULTS.envelopePct / 100.0,
    fwhm: DECONV_EXPERT_DEFAULTS.fwhm,
    min_input_mz: DECONV_EXPERT_DEFAULTS.minInputMz,
    mass_range_low: Number.isFinite(globalMassRange.mass_range_low) ? globalMassRange.mass_range_low : DEFAULT_DECONV_LOW_MASS_DA,
    mass_range_high: Number.isFinite(globalMassRange.mass_range_high) ? globalMassRange.mass_range_high : DEFAULT_DECONV_HIGH_MASS_DA,
    noise_cutoff: DEFAULT_DECONV_NOISE_CUTOFF,
    monoisotopic: DECONV_EXPERT_DEFAULTS.monoisotopic,
    include_singly_charged: true,
    mw_algorithm: defaultMwAlgorithm,
    intact_method: getIntactAnalysisMethod(samplePath),
  };

  if(params.intact_method==='isotope'){
    return {...params,min_charge:2,max_charge:50,min_peaks:4,min_input_mz:300,monoisotopic:true,fwhm:0};
  }

  if (!expertMode || params.intact_method==='profile') {
    return params;
  }

  const minCharge = parseInt(document.getElementById('dp-min-charge')?.value, 10);
  const maxCharge = parseInt(document.getElementById('dp-max-charge')?.value, 10);
  const minIons = parseInt(document.getElementById('dp-min-ions')?.value, 10);
  const mwAgreePct = parseFloat(document.getElementById('dp-mw-agree')?.value);
  const contigMin = parseInt(document.getElementById('dp-contig-min')?.value, 10);
  const abundancePct = parseFloat(document.getElementById('dp-abundance')?.value);
  const envelopePct = parseFloat(document.getElementById('dp-r2')?.value);
  const fwhm = parseFloat(document.getElementById('dp-fwhm')?.value);
  const minInputMz = parseFloat(document.getElementById('dp-min-input-mz')?.value);
  const massLow = parseFloat(document.getElementById('dp-mass-low')?.value);
  const massHigh = parseFloat(document.getElementById('dp-mass-high')?.value);
  const noiseCutoff = parseFloat(document.getElementById('dp-noise')?.value);
  const mwAlgorithm = document.getElementById('deconv-mw-algorithm')?.value;

  if (Number.isFinite(minCharge)) params.min_charge = minCharge;
  if (Number.isFinite(maxCharge)) params.max_charge = maxCharge;
  if (Number.isFinite(minIons)) params.min_peaks = minIons;
  if (Number.isFinite(mwAgreePct)) params.mw_agreement = mwAgreePct / 100.0;
  if (Number.isFinite(contigMin)) params.contig_min = contigMin;
  if (Number.isFinite(abundancePct)) params.abundance_cutoff = abundancePct / 100.0;
  if (Number.isFinite(envelopePct)) params.r2_cutoff = envelopePct / 100.0;
  if (Number.isFinite(fwhm)) params.fwhm = fwhm;
  if (Number.isFinite(minInputMz)) params.min_input_mz = minInputMz;
  if (Number.isFinite(massLow)) params.mass_range_low = massLow;
  if (Number.isFinite(massHigh)) params.mass_range_high = massHigh;
  if (Number.isFinite(noiseCutoff)) params.noise_cutoff = noiseCutoff;
  if (mwAlgorithm) params.mw_algorithm = mwAlgorithm;
  if(params.intact_method==='charge-profile'){
    const cutoff=Number(document.getElementById('dp-profile-centroid')?.value || 40);
    params.mw_assign_cutoff=cutoff/100;
    params.mw_algorithm='centroid';
    params.include_singly_charged=false;
  }
  params.monoisotopic = document.getElementById('dp-monoisotopic')?.checked === true;

  return params;
}

function getCurrentDeconvolutionTimeRange() {
  const start = parseFloat(document.getElementById('deconv-start')?.value);
  const end = parseFloat(document.getElementById('deconv-end')?.value);
  if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
    return [start, end];
  }
  if (Array.isArray(state.deconvTimeRange) && state.deconvTimeRange.length === 2) {
    const fallbackStart = Number(state.deconvTimeRange[0]);
    const fallbackEnd = Number(state.deconvTimeRange[1]);
    if (Number.isFinite(fallbackStart) && Number.isFinite(fallbackEnd) && fallbackEnd > fallbackStart) {
      return [fallbackStart, fallbackEnd];
    }
  }
  return null;
}

function restoreDefaultDeconvExpertSettings() {
  const idToValue = {
    'dp-min-charge': DECONV_EXPERT_DEFAULTS.minCharge,
    'dp-max-charge': DECONV_EXPERT_DEFAULTS.maxCharge,
    'dp-min-ions': DECONV_EXPERT_DEFAULTS.minIons,
    'dp-mw-agree': DECONV_EXPERT_DEFAULTS.mwAgreePct,
    'dp-contig-min': DECONV_EXPERT_DEFAULTS.contigMin,
    'dp-abundance': DECONV_EXPERT_DEFAULTS.abundancePct,
    'dp-r2': DECONV_EXPERT_DEFAULTS.envelopePct,
    'dp-profile-centroid': 40,
    'dp-fwhm': DECONV_EXPERT_DEFAULTS.fwhm,
    'dp-min-input-mz': DECONV_EXPERT_DEFAULTS.minInputMz,
    'dp-mass-low': DECONV_EXPERT_DEFAULTS.massLow,
    'dp-mass-high': DECONV_EXPERT_DEFAULTS.massHigh,
    'dp-noise': DECONV_EXPERT_DEFAULTS.noiseCutoff,
  };

  Object.entries(idToValue).forEach(([id, value]) => {
    const el = document.getElementById(id);
    if (el) el.value = value;
  });

  const monoisotopic = document.getElementById('dp-monoisotopic');
  if (monoisotopic) monoisotopic.checked = DECONV_EXPERT_DEFAULTS.monoisotopic;

  syncDeconvMwAlgorithmDefault(document.getElementById('deconv-sample-select')?.value || '', { force: true });

  const axisMin = document.getElementById('mass-axis-min');
  const axisMax = document.getElementById('mass-axis-max');
  if (axisMin) axisMin.value = DECONV_EXPERT_DEFAULTS.massLow;
  if (axisMax) axisMax.value = DECONV_EXPERT_DEFAULTS.massHigh;
}

function buildDeconvolutionRequest(path, startTime, endTime) {
  const params = {
    path,
    start_time: startTime,
    end_time: endTime,
    ion_mode: document.querySelector('input[name="ion-mode"]:checked')?.value || 'positive',
    ...getCurrentDeconvolutionParameters(path),
  };

  return params;
}

function getSelectedDeconvBackgroundPath(samplePath) {
  const selectedSamplePath = String(samplePath || '').trim();
  const rawBackgroundPath = document.getElementById('deconv-background-select')?.value || '';
  const backgroundPath = String(rawBackgroundPath).trim();
  if (!backgroundPath || backgroundPath === selectedSamplePath) return '';
  return backgroundPath;
}

function buildActiveDeconvolutionRequest(path, startTime, endTime) {
  const params = buildDeconvolutionRequest(path, startTime, endTime);
  const backgroundPath = getSelectedDeconvBackgroundPath(path);
  if (backgroundPath) {
    params.background_path = backgroundPath;
  }
  return params;
}

function formatDeconvTimeValue(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '';
  return num.toFixed(4);
}

function getDeconvContextPolarity(meta) {
  if (meta?.has_ms_pos) return 'positive';
  if (meta?.has_ms_neg) return 'negative';
  return 'positive';
}

function getBgsubDeconvTicChannel(bgsubData, meta) {
  const tic = bgsubData?.tic;
  if (!tic) return null;
  if (tic.has_dual_polarity) {
    const preferred = getDeconvContextPolarity(meta);
    if (preferred === 'negative' && Array.isArray(tic.times_neg) && Array.isArray(tic.intensities_neg)) {
      return { times: tic.times_neg, intensities: tic.intensities_neg, polarity: 'negative' };
    }
    if (Array.isArray(tic.times_pos) && Array.isArray(tic.intensities_pos)) {
      return { times: tic.times_pos, intensities: tic.intensities_pos, polarity: 'positive' };
    }
    if (Array.isArray(tic.times_neg) && Array.isArray(tic.intensities_neg)) {
      return { times: tic.times_neg, intensities: tic.intensities_neg, polarity: 'negative' };
    }
    return null;
  }
  if (Array.isArray(tic.times) && Array.isArray(tic.intensities)) {
    return { times: tic.times, intensities: tic.intensities, polarity: null };
  }
  return null;
}

function getBgsubDeconvUvChannel(bgsubData) {
  const wavelengths = Array.isArray(bgsubData?.uv?.wavelengths) ? bgsubData.uv.wavelengths : [];
  if (wavelengths.length === 0) return null;
  const first = wavelengths[0];
  if (!Array.isArray(first?.times) || !Array.isArray(first?.intensities)) return null;
  return first;
}

function getDeconvolutionRunSignature() {
  const samplePath = document.getElementById('deconv-sample-select')?.value || '';
  const start = parseFloat(document.getElementById('deconv-start')?.value);
  const end = parseFloat(document.getElementById('deconv-end')?.value);
  if (!samplePath || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return '';
  return JSON.stringify(buildActiveDeconvolutionRequest(samplePath, start, end));
}

async function autoRunDeconvolutionOnTabOpen() {
  if (state.deconvAutoRunInFlight) return;
  const samplePath = document.getElementById('deconv-sample-select')?.value || '';
  if (!samplePath) return;

  state.deconvAutoRunInFlight = true;
  try {
    if (!state.deconvResults || state.deconvSamplePath !== samplePath) {
      try {
        const data = await api.autoDetectWindow(samplePath);
        if (Number.isFinite(data.start) && Number.isFinite(data.end) && data.end > data.start) {
          document.getElementById('deconv-start').value = formatDeconvTimeValue(data.start);
          document.getElementById('deconv-end').value = formatDeconvTimeValue(data.end);
        }
      } catch (_) {
        // Keep current range if auto-detect fails.
      }
      await refreshDeconvWindowContext(samplePath);
    }

    const signature = getDeconvolutionRunSignature();
    if (!signature) return;
    if (signature === state.deconvAutoRunSignature && state.deconvResults && state.deconvSamplePath === samplePath) {
      return;
    }

    await runDeconvolution();
  } finally {
    state.deconvAutoRunInFlight = false;
  }
}

function nudgeDeconvTime(inputId, direction) {
  if (!['deconv-start', 'deconv-end'].includes(inputId) || ![-1, 1].includes(Number(direction))) return false;
  const input = document.getElementById(inputId);
  const current = parseFloat(input?.value);
  if (!Number.isFinite(current)) return false;
  const next = Math.max(0, Number((current + Number(direction) * 0.01).toFixed(4)));
  const other = parseFloat(document.getElementById(inputId === 'deconv-start' ? 'deconv-end' : 'deconv-start')?.value);
  if (next === current || (Number.isFinite(other) && (inputId === 'deconv-start' ? next >= other : next <= other))) return false;
  input.value = formatDeconvTimeValue(next);
  scheduleManualDeconvWindowUpdate();
  return true;
}

function scheduleManualDeconvWindowUpdate({ immediate = false } = {}) {
  if (state.deconvWindowEditTimer) {
    clearTimeout(state.deconvWindowEditTimer);
    state.deconvWindowEditTimer = null;
  }

  const delay = immediate ? 0 : 450;
  state.deconvWindowEditTimer = setTimeout(() => {
    state.deconvWindowEditTimer = null;
    void applyManualDeconvWindowUpdate();
  }, delay);
}

async function applyManualDeconvWindowUpdate() {
  if (state.deconvDragSelectionInFlight) return;

  const samplePath = document.getElementById('deconv-sample-select')?.value || '';
  if (!samplePath) return;

  const start = parseFloat(document.getElementById('deconv-start')?.value);
  const end = parseFloat(document.getElementById('deconv-end')?.value);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;

  const runId = state.deconvWindowEditRunId + 1;
  state.deconvWindowEditRunId = runId;

  await refreshDeconvWindowContext(samplePath);
  if (runId !== state.deconvWindowEditRunId) return;

  const hasCurrentResults = state.deconvResults && state.deconvSamplePath === samplePath;
  if (!hasCurrentResults) return;

  const signature = getDeconvolutionRunSignature();
  if (!signature || signature === state.deconvAutoRunSignature) return;

  await runDeconvolution({ useOverlay: false, silentSuccess: true });
}

function initDeconvolution() {
  if (typeof ResizeObserver !== 'undefined') {
    const widths = new WeakMap();
    const observer = new ResizeObserver((entries) => {
      const plots = [];
      entries.forEach(({ target, contentRect }) => {
        const width = Math.floor(contentRect.width);
        if (width < 80 || widths.get(target) === width) return;
        widths.set(target, width);
        const plot = target.querySelector('.deconv-plot-inner');
        if (plot?.id) plots.push(plot.id);
      });
      if (plots.length) requestAnimationFrame(() => plots.forEach(resizePlotlyById));
    });
    document.querySelectorAll('#tab-deconv .deconv-plot-card').forEach((card) => observer.observe(card));
  }
  document.getElementById('btn-auto-detect-window').addEventListener('click', autoDetectDeconvWindow);
  document.getElementById('btn-run-deconv').addEventListener('click', runDeconvolution);
  document.getElementById('deconv-intact-method')?.addEventListener('change', async () => {
    const path=document.getElementById('deconv-sample-select')?.value || '';
    syncDeconvMwAlgorithmDefault(path);
    state.deconvAutoRunSignature='';
    if(path)await runDeconvolution({useOverlay:false,silentSuccess:true});
  });
  document.getElementById('deconv-spectrum-view')?.addEventListener('change', changeDeconvSpectrumView);
  document.getElementById('btn-dense-focus')?.addEventListener('click', () => setDenseProfileView('focus'));
  document.getElementById('btn-dense-full-range')?.addEventListener('click', () => setDenseProfileView('full'));
  document.getElementById('btn-refresh-deconv')?.addEventListener('click', refreshCurrentDeconvolutionSample);
  document.getElementById('deconv-start').addEventListener('input', () => scheduleManualDeconvWindowUpdate());
  document.getElementById('deconv-end').addEventListener('input', () => scheduleManualDeconvWindowUpdate());
  document.getElementById('deconv-start').addEventListener('change', () => scheduleManualDeconvWindowUpdate({ immediate: true }));
  document.getElementById('deconv-end').addEventListener('change', () => scheduleManualDeconvWindowUpdate({ immediate: true }));
  document.querySelectorAll('.deconv-time-nudge').forEach(button => {
    button.addEventListener('click', () => nudgeDeconvTime(button.dataset.timeTarget, button.dataset.timeDirection));
  });
  document.getElementById('btn-deconv-mode-deconvolute')?.addEventListener('click', () => setDeconvInteractionMode('deconvolute'));
  document.getElementById('btn-deconv-mode-zoom')?.addEventListener('click', () => setDeconvInteractionMode('zoom'));
  document.getElementById('deconv-mw-algorithm')?.addEventListener('change', async () => {
    const mwAlgorithm = document.getElementById('deconv-mw-algorithm');
    if (mwAlgorithm) mwAlgorithm.dataset.userEdited = 'true';
    const path=document.getElementById('deconv-sample-select')?.value || '';
    syncDeconvMwAlgorithmDefault(path);
    state.deconvAutoRunSignature = '';
    if(path)await runDeconvolution({useOverlay:false,silentSuccess:true});
  });
  document.querySelectorAll('.btn-export-deconv-masses').forEach((btn) => {
    btn.addEventListener('click', () => exportDeconvMasses(btn.dataset.format));
  });
  document.getElementById('btn-export-deconv-spectrum-pdf')?.addEventListener('click', exportDeconvSpectrumPdf);
  document.querySelectorAll('.btn-export-ion-selection').forEach((btn) => {
    btn.addEventListener('click', () => exportDeconvIonSelection(btn.dataset.format));
  });
  renderDeconvInteractionModeButtons();

  // Auto-detect window when sample is selected
  const select = document.getElementById('deconv-sample-select');
  const backgroundSelect = document.getElementById('deconv-background-select');
  if (select) {
    select.addEventListener('change', async () => {
      syncDeconvBackgroundSelection();
      syncDeconvMwAlgorithmDefault(select.value || '', { force: true });
      if (select.value) {
        await autoRunDeconvolutionOnTabOpen();
      } else {
        setDeconvEmptyState(true);
      }
    });
  }
  if (backgroundSelect) {
    backgroundSelect.addEventListener('change', async () => {
      state.deconvAutoRunSignature = '';
      const samplePath = document.getElementById('deconv-sample-select')?.value || '';
      if (!samplePath) return;
      await refreshDeconvWindowContext(samplePath);
      if (state.deconvResults && state.deconvSamplePath === samplePath) {
        await runDeconvolution({ useOverlay: false, silentSuccess: true });
      }
    });
  }
}

function renderDeconvInteractionModeButtons() {
  const deconvoluteBtn = document.getElementById('btn-deconv-mode-deconvolute');
  const zoomBtn = document.getElementById('btn-deconv-mode-zoom');
  if (!deconvoluteBtn || !zoomBtn) return;

  const isDeconvolute = state.deconvInteractionMode !== 'zoom';
  deconvoluteBtn.classList.toggle('btn-primary', isDeconvolute);
  zoomBtn.classList.toggle('btn-primary', !isDeconvolute);
}

function setDeconvInteractionMode(mode) {
  state.deconvInteractionMode = mode === 'zoom' ? 'zoom' : 'deconvolute';
  localStorage.setItem('lcms-deconv-interaction-mode', state.deconvInteractionMode);
  renderDeconvInteractionModeButtons();

  const samplePath = document.getElementById('deconv-sample-select')?.value || '';
  if (samplePath) {
    refreshDeconvWindowContext(samplePath);
  }
}

function bindDeconvWindowDragSelection(divId) {
  const plot = document.getElementById(divId);
  if (!plot || typeof plot.on !== 'function') return;

  if (typeof plot.removeAllListeners === 'function') {
    plot.removeAllListeners('plotly_relayout');
    plot.removeAllListeners('plotly_selected');
  }

  if (state.deconvInteractionMode === 'zoom') return;

  plot.on('plotly_selected', async (eventData) => {
    if (!eventData || state.deconvDragSelectionInFlight) return;

    const points = Array.isArray(eventData.points) ? eventData.points : [];
    const startRaw = eventData.range?.x?.[0]
      ?? points[0]?.x;
    const endRaw = eventData.range?.x?.[1]
      ?? points[points.length - 1]?.x;
    const start = Number(startRaw);
    const end = Number(endRaw);

    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
    if ((end - start) < 0.02) return;

    await applyDraggedDeconvWindow(start, end);
  });
}

async function applyDraggedDeconvWindow(start, end) {
  const samplePath = document.getElementById('deconv-sample-select')?.value || '';
  if (!samplePath) return;

  const normalizedStart = Math.max(0, Math.min(start, end));
  const normalizedEnd = Math.max(normalizedStart, end);
  if ((normalizedEnd - normalizedStart) < 0.02) return;

  state.deconvDragSelectionInFlight = true;
  try {
    document.getElementById('deconv-start').value = formatDeconvTimeValue(normalizedStart);
    document.getElementById('deconv-end').value = formatDeconvTimeValue(normalizedEnd);
    state.deconvAutoRunSignature = '';
    await refreshDeconvWindowContext(samplePath);
    await runDeconvolution({ useOverlay: false, silentSuccess: true });
  } finally {
    state.deconvDragSelectionInFlight = false;
  }
}

function clearDeconvContextDownloads() {
  state.deconvContextLoadId += 1;
  for (const kind of ['uv', 'tic']) {
    const host = document.getElementById(`deconv-${kind}-downloads`);
    if (host) { host.innerHTML = ''; host.hidden = true; }
  }
}

function addDeconvContextDownloads(kind, trace, options) {
  const host = document.getElementById(`deconv-${kind}-downloads`);
  if (!host || !Array.isArray(trace?.times) || !Array.isArray(trace?.intensities)
      || !trace.times.length || trace.times.length !== trace.intensities.length) return;
  appendSingleChromatogramDownloads(host, {
    ...options, kind, plotId: `deconv-${kind}-plot`, deconvolution: true,
    formats: ['pdf', 'jpg', 'csv'],
    traces: [{ ...trace, times: trace.times.slice(), intensities: trace.intensities.slice(), color: kind === 'uv' ? '#1f77b4' : '#ff7f0e' }],
  });
  host.hidden = false;
}

async function refreshDeconvWindowContext(samplePath = null) {
  clearDeconvContextDownloads();
  const loadId = state.deconvContextLoadId;
  const isCurrent = () => loadId === state.deconvContextLoadId;
  const path = samplePath || document.getElementById('deconv-sample-select').value;
  const uvDiv = document.getElementById('deconv-uv-plot');
  const ticDiv = document.getElementById('deconv-tic-plot');

  if (!path) {
    setDeconvEmptyState(true);
    return;
  }
  setDeconvEmptyState(false);

  const start = parseFloat(document.getElementById('deconv-start').value);
  const end = parseFloat(document.getElementById('deconv-end').value);
  const uvSmoothing = parseInt(document.getElementById('uv-smoothing').value) || 0;
  const backgroundPath = getSelectedDeconvBackgroundPath(path);
  const loadedMeta = state.loadedSamples[path] || await loadSampleMeta(path,{silent:true});
  if (!isCurrent()) return;
  syncDeconvMwAlgorithmDefault(path);
  const downloadOptions = {
    sampleName: loadedMeta?.name || path.split(/[\\/]/).pop() || 'sample',
    backgroundSubtracted: Boolean(backgroundPath), selectionWindow: { start, end },
  };

  const preferredWavelength = preferredUvWavelength(loadedMeta,getSelectedWavelengths());

  if (backgroundPath) {
    try {
      const bgsub = await api.runBackgroundSubtraction({
        samplePath: path,
        backgroundPath,
        wavelengths: Number.isFinite(preferredWavelength) ? [preferredWavelength] : [],
        mzTargets: [],
        uvSmoothing,
      });
      if (!isCurrent()) return;
      const uv = getBgsubDeconvUvChannel(bgsub);
      if (uv) {
        const uvWave = Number.isFinite(Number(uv.nm)) ? Number(uv.nm) : preferredWavelength;
        charts.plotChromatogramWithWindow('deconv-uv-plot', uv.times, uv.intensities, {
          title: `Background-Subtracted UV (${uvWave.toFixed(0)} nm)`,
          yLabel: `UV ${uvWave.toFixed(0)} nm (mAU)`,
          color: '#1f77b4',
          start,
          end,
          startAtZero: true,
          windowColor: 'rgba(255, 215, 0, 0.25)',
          dragmode: state.deconvInteractionMode === 'zoom' ? 'zoom' : 'select',
          selectdirection: state.deconvInteractionMode === 'zoom' ? undefined : 'h',
        });
        bindDeconvWindowDragSelection('deconv-uv-plot');
        addDeconvContextDownloads('uv', { ...uv, wavelength: uvWave }, {
          ...downloadOptions, title: `Background-Subtracted UV (${uvWave.toFixed(0)} nm)`,
        });
      } else {
        uvDiv.innerHTML = '<p class="placeholder-msg">No UV data available for background-subtracted view</p>';
      }

      const tic = getBgsubDeconvTicChannel(bgsub, loadedMeta);
      if (tic) {
        const ticPolarityLabel = tic.polarity === 'negative' ? ' (-)' : tic.polarity === 'positive' ? ' (+)' : '';
        charts.plotChromatogramWithWindow('deconv-tic-plot', tic.times, tic.intensities, {
          title: `Background-Subtracted TIC${ticPolarityLabel}`,
          yLabel: 'TIC Intensity',
          color: '#ff7f0e',
          start,
          end,
          startAtZero: true,
          windowColor: 'rgba(255, 215, 0, 0.25)',
          dragmode: state.deconvInteractionMode === 'zoom' ? 'zoom' : 'select',
          selectdirection: state.deconvInteractionMode === 'zoom' ? undefined : 'h',
        });
        bindDeconvWindowDragSelection('deconv-tic-plot');
        addDeconvContextDownloads('tic', tic, { ...downloadOptions, polarity: tic.polarity, title: `Background-Subtracted TIC${ticPolarityLabel}` });
      } else {
        ticDiv.innerHTML = '<p class="placeholder-msg">No TIC data available for background-subtracted view</p>';
      }
    } catch (_) {
      if (!isCurrent()) return;
      uvDiv.innerHTML = '<p class="placeholder-msg">Background-subtracted context failed to load</p>';
      ticDiv.innerHTML = '<p class="placeholder-msg">Background-subtracted context failed to load</p>';
    }
  } else {
    try {
      if(!Number.isFinite(preferredWavelength))throw new Error('No recorded UV channel');
      const uv = await api.getUVChromatogram(path, preferredWavelength, uvSmoothing);
      if (!isCurrent()) return;
      charts.plotChromatogramWithWindow('deconv-uv-plot', uv.times, uv.intensities, {
        title: `UV Chromatogram (${preferredWavelength.toFixed(0)} nm)`,
        yLabel: `UV ${preferredWavelength.toFixed(0)} nm (mAU)`,
        color: '#1f77b4',
        start,
        end,
        startAtZero: true,
        windowColor: 'rgba(255, 215, 0, 0.25)',
        dragmode: state.deconvInteractionMode === 'zoom' ? 'zoom' : 'select',
        selectdirection: state.deconvInteractionMode === 'zoom' ? undefined : 'h',
      });
      bindDeconvWindowDragSelection('deconv-uv-plot');
      addDeconvContextDownloads('uv', { ...uv, wavelength: preferredWavelength }, {
        ...downloadOptions, title: `UV Chromatogram (${preferredWavelength.toFixed(0)} nm)`,
      });
    } catch (_) {
      if (!isCurrent()) return;
      uvDiv.innerHTML = '<p class="placeholder-msg">No UV data available for this sample</p>';
    }

    try {
      const tic = await api.getTIC(path);
      if (!isCurrent()) return;
      charts.plotChromatogramWithWindow('deconv-tic-plot', tic.times, tic.intensities, {
        title: 'Total Ion Chromatogram (TIC)',
        yLabel: 'TIC Intensity',
        color: '#ff7f0e',
        start,
        end,
        startAtZero: true,
        windowColor: 'rgba(255, 215, 0, 0.25)',
        dragmode: state.deconvInteractionMode === 'zoom' ? 'zoom' : 'select',
        selectdirection: state.deconvInteractionMode === 'zoom' ? undefined : 'h',
      });
      bindDeconvWindowDragSelection('deconv-tic-plot');
      addDeconvContextDownloads('tic', tic, { ...downloadOptions, title: 'Total Ion Chromatogram (TIC)' });
    } catch (_) {
      if (!isCurrent()) return;
      ticDiv.innerHTML = '<p class="placeholder-msg">No TIC data available for this sample</p>';
    }
  }
  schedulePlotlyResize(['deconv-uv-plot', 'deconv-tic-plot']);
}

async function autoDetectDeconvWindow() {
  const samplePath = document.getElementById('deconv-sample-select').value;
  if (!samplePath) {
    toast('Select a sample first', 'warning');
    return;
  }

  showLoading('Auto-detecting time window...');
  try {
    if (state.deconvWindowEditTimer) {
      clearTimeout(state.deconvWindowEditTimer);
      state.deconvWindowEditTimer = null;
    }
    state.deconvWindowEditRunId += 1;
    const data = await api.autoDetectWindow(samplePath);
    document.getElementById('deconv-start').value = formatDeconvTimeValue(data.start);
    document.getElementById('deconv-end').value = formatDeconvTimeValue(data.end);
    await refreshDeconvWindowContext(samplePath);
    const signature = getDeconvolutionRunSignature();
    if (signature && signature !== state.deconvAutoRunSignature) {
      await runDeconvolution({ useOverlay: false, silentSuccess: true });
    }
    toast(`Window detected: ${formatDeconvTimeValue(data.start)} - ${formatDeconvTimeValue(data.end)} min`, 'success');
  } catch (err) {
    toast(`Auto-detect failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

async function refreshCurrentDeconvolutionSample() {
  const samplePath = document.getElementById('deconv-sample-select')?.value || '';
  if (!samplePath) {
    toast('Select a sample first', 'warning');
    return;
  }

  showLoading('Refreshing sample...');
  try {
    await loadSampleMeta(samplePath, { silent: true });
    await refreshDeconvWindowContext(samplePath);
    state.deconvAutoRunSignature = '';

    if (state.deconvResults && state.deconvSamplePath === samplePath) {
      await runDeconvolution({ useOverlay: false, silentSuccess: true });
      toast('Sample refreshed and deconvolution rerun', 'success');
    } else {
      toast('Sample refreshed', 'success');
    }
  } catch (err) {
    toast(`Refresh failed: ${err.message || err}`, 'error');
  } finally {
    hideLoading();
  }
}

async function runDeconvolution(options = {}) {
  const samplePath = document.getElementById('deconv-sample-select').value;
  if (!samplePath) {
    toast('Select a sample first', 'warning');
    return;
  }

  const params = buildActiveDeconvolutionRequest(
    samplePath,
    parseFloat(document.getElementById('deconv-start').value),
    parseFloat(document.getElementById('deconv-end').value),
  );
  const requestSignature = JSON.stringify(params);
  const requestId = state.deconvRequestId = (state.deconvRequestId || 0) + 1;

  const useOverlay = options.useOverlay !== false;
  const silentSuccess = options.silentSuccess === true;
  setDeconvolutionBusy(true);
  if (useOverlay) {
    showLoading('Running deconvolution...');
  }
  try {
    const data = await api.runDeconvolution(params);
    if (requestId !== state.deconvRequestId) return;
    state.deconvResults = data;
    state.deconvDisplayComponents = filterDeconvDisplayResults(data.components || [], {
      expertMode: document.getElementById('expert-mode-toggle').checked,
      topN: DECONV_DISPLAY_TOP_N,
    });
    state.deconvSamplePath = samplePath;
    state.deconvSelectedComponentIndex = 0;
    state.deconvDenseViewMode = 'focus';
    const resultRange = Array.isArray(data.time_range) ? data.time_range : null;
    state.deconvTimeRange = [
      Number.isFinite(params.start_time) ? params.start_time : (resultRange ? resultRange[0] : null),
      Number.isFinite(params.end_time) ? params.end_time : (resultRange ? resultRange[1] : null),
    ];
    state.deconvAutoRunSignature = requestSignature;
    initialiseDeconvSpectrumView(data);
    renderDeconvResults(data);
    renderReportSummary();
    if (!silentSuccess) {
      toast('Deconvolution complete', 'success');
    }
  } catch (err) {
    if (requestId !== state.deconvRequestId) return;
    const msg = typeof err === 'object' ? (err.message || JSON.stringify(err)) : String(err);
    toast(`Deconvolution failed: ${msg}`, 'error');
  } finally {
    if (requestId === state.deconvRequestId) {
      setDeconvolutionBusy(false);
      hideLoading();
    }
  }
}

function isLikelyHalfMassAlias(component, allResults, ratioTol = 0.01) {
  const chargeStates = Array.isArray(component.charge_states) ? component.charge_states : [];
  if (chargeStates.length === 0) return false;
  if (Number(component.num_charges || 0) > 3) return false;
  if (Math.max(...chargeStates.map((z) => Number(z) || 0)) > 6) return false;

  const mass = Number(component.mass || 0);
  if (!(mass > 0)) return false;

  return allResults.some((other) => {
    if (other === component) return false;
    const otherMass = Number(other.mass || 0);
    if (!(otherMass > mass)) return false;
    return Math.abs((otherMass / mass) - 2.0) <= ratioTol;
  });
}

function filterDeconvDisplayResults(results, options = {}) {
  const expertMode = options.expertMode === true;
  const minRelIntensity = Number.isFinite(options.minRelIntensity) ? options.minRelIntensity : 0.05;
  const topN = Math.max(1, Math.min(20, parseInt(options.topN, 10) || DECONV_DISPLAY_TOP_N));

  if (!Array.isArray(results) || results.length === 0) return [];

  const ordered = [...results].sort((a, b) => (Number(b.intensity || 0) - Number(a.intensity || 0)));
  const topIntensity = Number(ordered[0]?.intensity || 0);
  if (!(topIntensity > 0)) return ordered.slice(0, topN);

  const filtered = ordered.filter((r) => Number(r.intensity || 0) >= minRelIntensity * topIntensity);
  const nonExpert = expertMode ? filtered : filtered.filter((r) => !isLikelyHalfMassAlias(r, ordered));
  if (nonExpert.length > 0) return nonExpert.slice(0, topN);
  return ordered.slice(0, topN);
}

function computeMassSpectrumGuideMzs(mzValues, components) {
  if (!Array.isArray(mzValues) || mzValues.length === 0 || !Array.isArray(components) || components.length === 0) {
    return [];
  }

  let mzMin = Number.POSITIVE_INFINITY;
  let mzMax = Number.NEGATIVE_INFINITY;
  mzValues.forEach((v) => {
    const mz = Number(v);
    if (!Number.isFinite(mz)) return;
    if (mz < mzMin) mzMin = mz;
    if (mz > mzMax) mzMax = mz;
  });
  if (!Number.isFinite(mzMin) || !Number.isFinite(mzMax) || mzMax <= mzMin) return [];

  const guides = [];
  const seen = new Set();
  const addGuide = (targetMz, componentIndex) => {
    const mz = Number(targetMz);
    if (!Number.isFinite(mz) || mz <= 0 || mz < mzMin || mz > mzMax) return;
    const key = `${componentIndex}:${mz.toFixed(6)}`;
    if (seen.has(key)) return;
    seen.add(key);
    guides.push({ mz, componentIndex, mass: Number(components[componentIndex].mass) });
  };

  const proton = 1.00784;

  // Include ion guides from all provided components (not only top component),
  // so secondary component charge states (e.g. z=4) are also highlighted.
  components.forEach((comp, componentIndex) => {
    const observedIons = Array.isArray(comp.ion_mzs) ? comp.ion_mzs.map((v) => Number(v)).filter((v) => Number.isFinite(v) && v > 0) : [];
    if (observedIons.length > 0) {
      observedIons.forEach((mz) => { addGuide(mz, componentIndex); });
      return;
    }

    const charges = Array.isArray(comp.charge_states) ? comp.charge_states : [];
    const mass = Number(comp.mass || 0);
    if (!(mass > 0) || charges.length === 0) return;

    charges.forEach((zRaw) => {
      const z = Number(zRaw);
      if (!(z > 0)) return;
      const theoMz = (mass + (z * proton)) / z;
      addGuide(theoMz, componentIndex);
    });
  });

  return guides;
}

function renderDeconvResults(data) {
  setDeconvEmptyState(false);
  const resultsDiv = document.getElementById('deconv-results');
  resultsDiv.classList.remove('hidden');
  syncDeconvBottomLayout();
  const isotopeAware=data.workflow?.id==='qtof-isotope-aware';
  const profileFit=data.workflow?.id==='qtof-profile';
  const chargeProfile=data.workflow?.id==='charge-profile';
  const chargeCentroids=chargeProfile && data.workflow?.input_kind==='centroid';
  const fitCheck=document.getElementById('deconv-profile-check');
  const fitCheckTitle=document.getElementById('deconv-profile-check-title');
  if(fitCheckTitle)fitCheckTitle.textContent=chargeProfile?'Assigned and unassigned measured signal':'Experimental profile fit: measured signal, model and signed residual';
  if(fitCheck){
    fitCheck.hidden=!profileFit && !chargeProfile;
    fitCheck.ontoggle=()=>{if(fitCheck.open && (profileFit || chargeProfile))charts.plotQtofProfileFitCheck('deconv-profile-check-plot',data.fit_check);};
    if(fitCheck.open && (profileFit || chargeProfile))charts.plotQtofProfileFitCheck('deconv-profile-check-plot',data.fit_check);
  }
  const denseViewControls = document.getElementById('dense-profile-view-controls');
  if (denseViewControls) denseViewControls.hidden = isotopeAware;
  const viewWrap=document.getElementById('deconv-spectrum-view-wrap');
  if(viewWrap)viewWrap.hidden=!['qtof-envelope','qtof-profile'].includes(data.workflow?.id);
  const view=document.getElementById('deconv-spectrum-view');
  if(view){
    for(const option of Array.from(view.options || [])){
      if(option.value==='summed')option.textContent=profileFit?'Window-mean profile':'Summed time window';
      if(option.value==='measured')option.textContent=profileFit?'Native apex profile (display selection, before blank subtraction)':'Measured centroids (unrounded, before blank subtraction)';
      if(option.value==='measured')option.disabled=!data.measured_spectrum;
      if(option.value==='profile')option.disabled=data.profile_spectrum_available!==true;
    }
    view.disabled=!data.measured_spectrum && !data.profile_spectrum_available;
    view.title=data.measured_spectrum ? '' : 'Use a narrower time window to inspect unrounded centroids (up to 500,000 points).';
    if(!data.measured_spectrum)view.value='summed';
  }
  const displayedSpectrum=getDisplayedDeconvSpectrum(data);
  const nativeProfile=displayedSpectrum===data.measured_profile && !!displayedSpectrum;
  const measuredView=nativeProfile || (displayedSpectrum===data.measured_spectrum && !!displayedSpectrum);
  const profileDescription=document.getElementById('deconv-profile-description');
  if(profileDescription){
    profileDescription.hidden=!isotopeAware && !profileFit && !chargeProfile;
    profileDescription.textContent=chargeProfile
      ? `Unassigned signal ${(data.workflow.unexplained_fraction*100).toFixed(1)}% · inspect under Profile check.`
      : profileFit
      ? `${data.workflow.description} Unexplained signal ${(data.workflow.unexplained_fraction*100).toFixed(1)}%; model overshoot ${(data.workflow.overshoot_fraction*100).toFixed(1)}%.${data.workflow.converged?'':' Fit iteration limit reached—review before use.'}`
      : isotopeAware
      ? `${data.workflow.scans_analyzed} MS1 scans fitted. ${data.workflow.description}` : '';
  }

  const components = getDeconvDisplayComponents();
  if (components.length > 0) {
    const prevIdx = Number.isInteger(state.deconvSelectedComponentIndex) ? state.deconvSelectedComponentIndex : 0;
    state.deconvSelectedComponentIndex = Math.max(0, Math.min(components.length - 1, prevIdx));
  } else {
    state.deconvSelectedComponentIndex = null;
  }

  // Mass spectrum plot with annotations from detected components
  if (displayedSpectrum) {
    // Keep mass-spectrum guide lines consistent with Ion Selection per Component.
    const guideMzs = computeMassSpectrumGuideMzs(displayedSpectrum.mz, components);
    const spectrumPlotEl = document.getElementById('deconv-spectrum-plot');
    const spectrumHeight = Number(spectrumPlotEl?.dataset?.plotHeight || 0);
    const hasBackground = Boolean(data.background_path) && !measuredView;
    const overlaySpectra = [];
    if (hasBackground && data.raw_spectrum && Array.isArray(data.raw_spectrum.mz) && data.raw_spectrum.mz.length > 0) {
      overlaySpectra.push({
        mz: data.raw_spectrum.mz,
        intensities: data.raw_spectrum.intensities || [],
        label: 'Raw',
        color: '#9aa0a6',
        opacity: 0.42,
      });
    }
    if (hasBackground && data.background_spectrum && Array.isArray(data.background_spectrum.mz) && data.background_spectrum.mz.length > 0) {
      overlaySpectra.push({
        mz: data.background_spectrum.mz,
        intensities: data.background_spectrum.intensities || [],
        label: 'Background',
        color: '#f0ad4e',
        opacity: 0.32,
      });
    }
    charts.plotMassSpectrum('deconv-spectrum-plot', displayedSpectrum.mz, displayedSpectrum.intensities, [], {
      title: nativeProfile ? `Measured profile · ${displayedSpectrum.time.toFixed(4)} min`
        : profileFit ? (measuredView
        ? `Native apex profile · ${data.measured_spectrum.time.toFixed(3)} min · display selection · before blank subtraction`
        : `Window-mean profile${hasBackground?' · blank subtracted':''} · ${data.spectrum.mz_grid_step} m/z integrated grid`)
        : measuredView ? 'Measured centroids · selected time window · before blank subtraction'
        : (hasBackground ? 'Background-Subtracted Mass Spectrum' : 'Mass Spectrum')
        + (isotopeAware ? ` · MS1 scan ${data.workflow.display_scan_id} (${data.workflow.display_time.toFixed(3)} min)` : data.spectrum.mz_grid_step ? ` · summed window · ${data.spectrum.mz_grid_step} m/z grid` : ''),
      centroidSticks:!nativeProfile && (chargeCentroids || isotopeAware || (measuredView && !profileFit)),
      breakAfter: displayedSpectrum.break_after,
      primaryLabel: hasBackground ? 'Subtracted' : 'Spectrum',
      mzGridStep: displayedSpectrum.mz_grid_step,
      primaryColor: '#1f77b4',
      overlaySpectra,
      guideMzs,
      heightPx: Number.isFinite(spectrumHeight) && spectrumHeight > 0 ? spectrumHeight : undefined,
    });
  }

  // Deconvoluted masses stem plot (vertical lines like Streamlit)
  if (components.length > 0) {
    charts.plotDeconvMasses('deconv-mass-plot', components, { onSelect: index => {
      selectDeconvComponent(index);
      showIonDetail(components[index]);
    } });
  } else {
    document.getElementById('deconv-mass-plot').innerHTML = '<p class="placeholder-msg">No masses deconvoluted</p>';
  }

  void renderDeconvDenseMassPreview();

  // Ensure both side-by-side Plotly canvases reflow to container width.
  schedulePlotlyResize(['deconv-spectrum-plot', 'deconv-mass-plot', 'deconv-dense-mass-preview']);

  // Results table
  const tableContainer = document.getElementById('deconv-results-table-container');
  tableContainer.innerHTML = '';

  if (components.length > 0) {
    const maxIntensity = Math.max(...components.map(c => Number(c.intensity || 0)));
    let html = `<div class="data-table-wrapper"><table class="data-table">
      <thead><tr>
        <th>#</th><th>${isotopeAware?'Estimated monoisotopic mass (Da)':profileFit?'Envelope reference mass (Da)':'Mass (Da)'}</th><th>Charges</th><th>Num Ions</th><th>${chargeCentroids?'Mass SD (Da)':chargeProfile?'Profile agreement':isotopeAware?'Fit score':'R&sup2;'}</th><th>Rel. Intensity (%)</th>
      </tr></thead><tbody>`;

    components.forEach((m, i) => {
      const chargeStr = m.charge_states ? m.charge_states.join(', ') : (m.ion_charges ? m.ion_charges.join(', ') : '-');
      const relInt = maxIntensity > 0 && m.intensity != null ? ((m.intensity / maxIntensity) * 100).toFixed(1) : '-';
      html += `<tr class="deconv-row" data-idx="${i}" style="cursor:pointer;">
        <td>${i + 1}</td>
        <td>${m.mass.toFixed(componentMassDecimals(m, 1))}${m.isotope_ambiguous?' *':''}</td>
        <td style="font-family:var(--font);max-width:150px;overflow:hidden;text-overflow:ellipsis;">${chargeStr}</td>
        <td>${m.peaks_found || m.num_charges || '-'}</td>
        <td>${chargeCentroids?Number(m.mass_std).toFixed(3):m.charge_profile?Number(m.profile_agreement).toFixed(3):m.isotope_aware?Number(m.fit_score).toFixed(2):m.r2 != null ? m.r2.toFixed(4) : '-'}</td>
        <td>${relInt}</td>
      </tr>`;
    });

    html += '</tbody></table></div>';
    tableContainer.innerHTML = html;
    if(isotopeAware)tableContainer.insertAdjacentHTML('beforeend','<p class="toolbar-note">* Possible alternative isotope assignment; masses are estimates, not confirmed proteoforms.</p>');
    const reviews=components.flatMap((c,i)=>(c.review_flags || []).map(note=>`Candidate ${i+1}: ${note}`));
    if(reviews.length)tableContainer.insertAdjacentHTML('beforeend',`<details class="toolbar-note"><summary>Possible charge-assignment ambiguity — review</summary>${reviews.map(note=>`<p>${escapeHtml(note)}</p>`).join('')}</details>`);

    // Row click -> show ion detail
    tableContainer.querySelectorAll('.deconv-row').forEach(row => {
      row.addEventListener('click', () => {
        const idx = parseInt(row.dataset.idx);
        selectDeconvComponent(Number.isInteger(idx) ? idx : 0);
        showIonDetail(components[idx]);
      });
    });
  }

  // Ion detail area
  const ionDetail = document.getElementById('deconv-ion-detail');
  ionDetail.innerHTML = '<p class="muted" style="padding:12px;">Click a row above to see ion detail</p>';

  renderDeconvIonSelectionGraph();
}

function buildCurrentDeconvStyle() {
  const showTitle = document.getElementById('deconv-show-title')?.checked ?? true;
  const showSubtitle = document.getElementById('deconv-show-subtitle')?.checked ?? true;
  const figWidth = parseFloat(document.getElementById('fig-width').value) || 6;
  const lineWidth = parseFloat(document.getElementById('line-width').value) || 0.8;
  const showGrid = document.getElementById('show-grid').checked;
  const axisMinInput = document.getElementById('mass-axis-min').value;
  const axisMaxInput = document.getElementById('mass-axis-max').value;
  return {
    fig_width: figWidth,
    line_width: lineWidth,
    show_grid: showGrid,
    deconv_x_min_da: axisMinInput ? parseFloat(axisMinInput) : 1000.0,
    deconv_x_max_da: axisMaxInput ? parseFloat(axisMaxInput) : 50000.0,
    deconv_show_title: showTitle,
    deconv_show_subtitle: showSubtitle,
  };
}

function applyDenseDeconvProfileStyle(style = {}, { includeView = true } = {}) {
  const params = getCurrentDeconvolutionParameters();
  style.deconv_export_variant = 'dense-profile';
  style.deconv_profile_bin_da = 0.10;
  // Use the result's instrument metadata, never a filename or a grid preference.
  const qtof = state.deconvResults?.spectrum_source === 'qtof_centroid_grid'
    || ['qtof-envelope', 'qtof-isotope-aware', 'qtof-profile'].includes(state.deconvResults?.workflow?.id);
  style.deconv_mass_decimals = qtof || state.deconvResults?.workflow?.id==='charge-profile' ? 2 : 1;
  style.deconv_profile_smooth_sigma_da = qtof ? 1.0 : 2.0;
  style.deconv_profile_min_charge = Number.isFinite(Number(params.min_charge)) ? Number(params.min_charge) : 1;
  const effectiveMaxCharge = qtof ? state.deconvResults?.effective_max_charge : null;
  style.deconv_profile_max_charge = Number.isFinite(effectiveMaxCharge) ? effectiveMaxCharge
    : Number.isFinite(Number(params.max_charge)) ? Number(params.max_charge) : 50;
  style.deconv_profile_use_monoisotopic = params.monoisotopic === true;
  const component = getSelectedDeconvComponent();
  style.deconv_profile_selected_mass = component?.mass;
  if (includeView && state.deconvDenseViewMode !== 'full' && state.deconvResults?.workflow?.id !== 'qtof-isotope-aware' && component) {
    const range = getDenseProfileFocusRange(component, [style.deconv_x_min_da, style.deconv_x_max_da]);
    style.deconv_profile_view_min_da = range[0];
    style.deconv_profile_view_max_da = range[1];
    // Keep the full calculation domain; extend it only for a selected mass
    // beyond the user's general plotting limits. Focusing itself crops no data.
    style.deconv_x_min_da = Math.min(style.deconv_x_min_da ?? 1000, range[0]);
    style.deconv_x_max_da = Math.max(style.deconv_x_max_da ?? 50000, range[1]);
  }
  style.show_grid = false;
  const fitted=state.deconvResults?.spectrum?.fitted_profile;
  if(fitted){
    [style.deconv_x_min_da,style.deconv_x_max_da]=fitted.range;
    style.deconv_profile_view_min_da=Math.max(fitted.range[0],style.deconv_profile_view_min_da ?? fitted.range[0]);
    style.deconv_profile_view_max_da=Math.min(fitted.range[1],style.deconv_profile_view_max_da ?? fitted.range[1]);
    if(style.deconv_profile_view_max_da<=style.deconv_profile_view_min_da){
      [style.deconv_profile_view_min_da,style.deconv_profile_view_max_da]=fitted.range;
    }
  }
  return style;
}

function setDenseProfileView(mode) {
  state.deconvDenseViewMode = mode === 'full' ? 'full' : 'focus';
  renderDeconvDenseMassPreview();
}

function selectDeconvComponent(index) {
  state.deconvSelectedComponentIndex = index;
  setDenseProfileView('focus');
}

function getSelectedDeconvComponent() {
  const components = getDeconvDisplayComponents();
  if (!Array.isArray(components) || components.length === 0) return null;
  const idx = Number.isInteger(state.deconvSelectedComponentIndex) ? state.deconvSelectedComponentIndex : 0;
  return components[Math.max(0, Math.min(components.length - 1, idx))] || components[0] || null;
}

function getDeconvDisplayComponents() {
  if (Array.isArray(state.deconvDisplayComponents) && state.deconvDisplayComponents.length > 0) {
    return state.deconvDisplayComponents;
  }
  const comps = state.deconvResults && Array.isArray(state.deconvResults.components) ? state.deconvResults.components : [];
  return filterDeconvDisplayResults(comps, {
    expertMode: document.getElementById('expert-mode-toggle')?.checked === true,
    topN: DECONV_DISPLAY_TOP_N,
  });
}

function resetDeconvDenseMassProfile(message = 'Run deconvolution to render the full dense mass profile.') {
  const container = document.getElementById('deconv-dense-mass-preview');
  if (!container) return;
  state.deconvDenseProfileRenderId += 1;
  try { charts.clearPlot('deconv-dense-mass-preview'); } catch (_) {}
  container.innerHTML = `<p class="placeholder-msg">${escapeHtml(message)}</p>`;
}

function renderDeconvDenseMassPreview() {
  const container = document.getElementById('deconv-dense-mass-preview');
  if (!container) return;
  for (const [id, mode] of [['btn-dense-focus', 'focus'], ['btn-dense-full-range', 'full']]) {
    const button = document.getElementById(id);
    button?.classList.toggle('btn-primary', state.deconvDenseViewMode === mode);
    button?.setAttribute('aria-pressed', String(state.deconvDenseViewMode === mode));
    if (button) button.disabled = mode === 'focus' && !getSelectedDeconvComponent();
  }

  const samplePath = state.deconvSamplePath;
  const spectrum = state.deconvResults?.spectrum || null;
  const hasSpectrum = (
    spectrum &&
    Array.isArray(spectrum.mz) &&
    spectrum.mz.length > 0 &&
    Array.isArray(spectrum.intensities) &&
    spectrum.intensities.length > 0
  );

  if (!samplePath || !hasSpectrum) {
    resetDeconvDenseMassProfile();
    return;
  }

  const renderId = state.deconvDenseProfileRenderId + 1;
  state.deconvDenseProfileRenderId = renderId;
  try { charts.clearPlot('deconv-dense-mass-preview'); } catch (_) {}
  container.innerHTML = '<p class="muted" style="padding:10px 0;">Rendering dense mass profile...</p>';

  setTimeout(() => {
    if (
      renderId !== state.deconvDenseProfileRenderId ||
      state.deconvSamplePath !== samplePath ||
      state.deconvResults?.spectrum !== spectrum
    ) {
      return;
    }
    try {
      container.innerHTML = '';
      charts.plotDenseDeconvolutedMassProfile('deconv-dense-mass-preview', spectrum, {
        style: applyDenseDeconvProfileStyle(buildCurrentDeconvStyle()),
        height: 340,
      });
      schedulePlotlyResize(['deconv-dense-mass-preview']);
    } catch (err) {
      if (renderId !== state.deconvDenseProfileRenderId) return;
      resetDeconvDenseMassProfile(`Dense plot failed: ${err.message || String(err)}`);
    }
  }, 0);
}

async function renderDeconvIonSelectionGraph() {
  const container = document.getElementById('deconv-ion-selection-plot');
  if (!container) return;

  const samplePath = state.deconvSamplePath;
  const tr = state.deconvTimeRange || (state.deconvResults && state.deconvResults.time_range);
  const components = getDeconvDisplayComponents();

  if (!samplePath || !Array.isArray(tr) || tr.length < 2 || !Number.isFinite(tr[0]) || !Number.isFinite(tr[1]) || tr[1] <= tr[0] || components.length === 0) {
    container.classList.remove('interactive-ion-selection');
    container.classList.remove('has-image');
    container.style.height = '';
    container.innerHTML = '<p class="placeholder-msg">Run deconvolution to render ion selection graph.</p>';
    return;
  }

  try {
    if (state.deconvIonSelectionObjectUrl) {
      URL.revokeObjectURL(state.deconvIonSelectionObjectUrl);
      state.deconvIonSelectionObjectUrl = null;
    }

    const spectrum = state.deconvResults && state.deconvResults.spectrum;
    const mz = spectrum && Array.isArray(spectrum.mz) ? spectrum.mz : [];
    const intensities = spectrum && Array.isArray(spectrum.intensities) ? spectrum.intensities : [];
    if (mz.length === 0 || intensities.length === 0) {
      throw new Error('No mass spectrum found for ion selection rendering');
    }

    container.classList.remove('has-image');
    container.classList.add('interactive-ion-selection');
    container.innerHTML = '';
    // Set container height based on number of subplot rows so Plotly autosize works
    const nComps = Math.max(1, Math.min(10, components.length));
    const cols = nComps > 1 ? 2 : 1;
    const ionRows = Math.ceil(nComps / cols);
    container.style.height = Math.max(400, 350 * ionRows + 70) + 'px';
    charts.plotIonSelectionInteractive('deconv-ion-selection-plot', mz, intensities, components, {
      title: 'Ion Selection per Component',
      mzGridStep: spectrum.mz_grid_step,
    });
  } catch (err) {
    container.classList.remove('interactive-ion-selection');
    container.classList.remove('has-image');
    container.style.height = '';
    const msg = err && err.message ? String(err.message) : String(err);
    const hint = msg.includes('Not Found')
      ? ' Backend is likely running old code. Restart ./start-dev.sh and hard refresh.'
      : '';
    container.innerHTML = `<p class="placeholder-msg">Ion selection graph failed: ${escapeHtml(msg + hint)}</p>`;
  }
}

async function exportDeconvIonSelection(format) {
  const samplePath = state.deconvSamplePath;
  const tr = state.deconvTimeRange || (state.deconvResults && state.deconvResults.time_range);
  const components = getDeconvDisplayComponents();

  if (!samplePath || !Array.isArray(tr) || tr.length < 2 || components.length === 0) {
    toast('Run deconvolution first', 'warning');
    return;
  }

  const dpi = parseInt(document.getElementById('export-dpi').value) || 300;
  const sampleName = state.selectedFiles.find((f) => f.path === samplePath)?.name || samplePath.split('/').pop() || 'sample';

  showLoading(`Exporting ${format.toUpperCase()}...`);
  try {
  const response = await api.exportIonSelection({
      path: samplePath,
      start: tr[0],
      end: tr[1],
      components,
      spectrum:state.deconvResults?.spectrum,
      format,
      dpi,
      style: buildCurrentDeconvStyle(),
    });
    const blob = await backendResponseToBlob(response);
    downloadBlob(blob, `${sanitizeFilename(sampleName)}_ion_selection.${format}`);
    toast(`Exported ${format.toUpperCase()} (ion selection)`, 'success');
  } catch (err) {
    toast(`Export failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

async function exportDeconvSpectrumPdf() {
  const samplePath = state.deconvSamplePath;
  const spectrum = getDisplayedDeconvSpectrum() || null;
  const hasSpectrum = spectrum
    && Array.isArray(spectrum.mz)
    && spectrum.mz.length > 0
    && Array.isArray(spectrum.intensities)
    && spectrum.intensities.length > 0;
  if (!samplePath || !hasSpectrum) {
    toast('Run deconvolution first', 'warning');
    return;
  }

  const dpi = parseInt(document.getElementById('export-dpi').value, 10) || 300;
  const sampleName = state.selectedFiles.find((f) => f.path === samplePath)?.name || samplePath.split('/').pop() || 'sample';
  const title = spectrum===state.deconvResults?.measured_profile
    ? `Measured profile (${spectrum.time.toFixed(4)} min, before blank)`
    : spectrum===state.deconvResults?.measured_spectrum
    ? state.deconvResults?.workflow?.id==='qtof-profile' ? 'Native apex profile (display selection, before blank)' : 'Centroids (before blank)'
    : state.deconvResults?.background_path
    ? 'Background-Subtracted Mass Spectrum'
    : 'Mass Spectrum';

  showLoading('Exporting mass spectrum PDF...');
  try {
    const response = await api.exportDeconvolutionSpectrum({
      sample_name: sampleName,
      spectrum,
      title,
      format: 'pdf',
      dpi,
      style: buildCurrentDeconvStyle(),
    });
    const blob = await backendResponseToBlob(response);
    downloadBlob(blob, `${sanitizeFilename(sampleName)}_mass_spectrum.pdf`);
    toast('Exported PDF (mass spectrum)', 'success');
  } catch (err) {
    toast(`Export failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

async function exportDeconvMasses(format) {
  const samplePath = state.deconvSamplePath;
  const components = getDeconvDisplayComponents();
  const spectrum = state.deconvResults?.spectrum || null;
  const requestedFormat = String(format || '').toLowerCase();
  const isDensePdf = requestedFormat === 'pdf-dense';
  if (!samplePath || (components.length === 0 && !isDensePdf)) {
    toast('Run deconvolution first', 'warning');
    return;
  }
  if (
    isDensePdf &&
    (
      !spectrum ||
      !Array.isArray(spectrum.mz) ||
      spectrum.mz.length === 0 ||
      !Array.isArray(spectrum.intensities) ||
      spectrum.intensities.length === 0
    )
  ) {
    toast('Run deconvolution first', 'warning');
    return;
  }

  const dpi = parseInt(document.getElementById('export-dpi').value) || 300;
  const sampleName = state.selectedFiles.find((f) => f.path === samplePath)?.name || samplePath.split('/').pop() || 'sample';
  const isWidePdf = requestedFormat === 'pdf-wide';
  const isSideBySidePdf = requestedFormat === 'pdf-side-by-side';
  const exportFormat = (isWidePdf || isSideBySidePdf || isDensePdf) ? 'pdf' : requestedFormat;
  const style = buildCurrentDeconvStyle();
  if (isWidePdf || isSideBySidePdf) {
    style.deconv_export_variant = isSideBySidePdf ? 'side-by-side' : 'wide-inset';
    style.deconv_selected_component = getSelectedDeconvComponent();
  }
  if (isDensePdf) {
    // Keep the PDF's existing full range; its prominent peaks now have editable
    // two-decimal Da labels and leader lines, independent of interactive zoom.
    applyDenseDeconvProfileStyle(style, { includeView: false });
    style.deconv_show_peak_labels = true;
  }

  const exportLabel = isDensePdf
    ? 'DENSE PDF'
    : isSideBySidePdf
    ? 'SIDE-BY-SIDE PDF'
    : (isWidePdf ? 'WIDE PDF' : String(exportFormat || '').toUpperCase());
  showLoading(`Exporting ${exportLabel}...`);
  try {
    const response = await api.exportDeconvolutedMasses({
      sample_name: sampleName,
      components,
      spectrum,
      format: exportFormat,
      dpi,
      variant: isDensePdf ? 'dense-profile' : (isSideBySidePdf ? 'side-by-side' : (isWidePdf ? 'wide-inset' : 'standard')),
      style,
    });
    const blob = await backendResponseToBlob(response);
    const filename = isDensePdf
      ? `${sanitizeFilename(sampleName)}_deconvoluted_masses_dense.pdf`
      : isSideBySidePdf
      ? `${sanitizeFilename(sampleName)}_deconvoluted_masses_side_by_side.pdf`
      : isWidePdf
      ? `${sanitizeFilename(sampleName)}_deconvoluted_masses_wide.pdf`
      : `${sanitizeFilename(sampleName)}_deconvoluted_masses.${exportFormat}`;
    downloadBlob(blob, filename);
    toast(`Exported ${exportLabel} (deconvoluted masses)`, 'success');
  } catch (err) {
    toast(`Export failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

function showIonDetail(component) {
  const container = document.getElementById('deconv-ion-detail');
  container.innerHTML = '';

  const card = document.createElement('div');
  card.className = 'ion-detail-card';
  card.innerHTML = `<h4>Ion Detail: ${component.mass.toFixed(componentMassDecimals(component, 1))} Da</h4>`;
  if(component.isotope_aware)card.innerHTML=`<h4>Isotope-envelope candidate: ${component.mass.toFixed(componentMassDecimals(component))} Da</h4><p class="toolbar-note">Mass spread ${Number(component.mass_std).toFixed(6)} Da across fitted envelopes. ${component.scan_count} MS1 scans. Observed m/z below is the envelope apex, not necessarily the monoisotopic peak.</p>`;
  container.appendChild(card);

  const charges = component.ion_charges || [];
  const mzs = component.ion_mzs || [];
  const intensities = component.ion_intensities || [];
  const maxIntensity = intensities.reduce((maxVal, value) => {
    const n = Number(value);
    return Number.isFinite(n) && n > maxVal ? n : maxVal;
  }, 0);

  // Also show a small table of ions
  if (charges.length > 0) {
    const PROTON = component.isotope_aware?1.007276466621:1.00784;
    let html = `<div class="data-table-wrapper ion-detail-table-wrapper"><table class="data-table ion-detail-table">
      <thead><tr><th>z</th><th>m/z Theoretical</th><th>m/z Observed</th><th>Intensity</th><th>Rel. %</th><th>&Delta; ppm</th></tr></thead><tbody>`;

    charges.forEach((z, i) => {
      const mzObs = mzs[i] || 0;
      const mzTheo = (component.mass + z * PROTON) / z;
      const int_ = intensities[i] || 0;
      const relPct = maxIntensity > 0 ? (Number(int_) / maxIntensity) * 100 : 0;
      const ppm = component.isotope_aware ? '—' : mzTheo > 0 ? (Math.abs(mzObs - mzTheo) / mzTheo * 1e6).toFixed(1) : '-';
      html += `<tr>
        <td>${z}</td>
        <td>${formatSpectrumMz(mzTheo)}</td>
        <td>${formatSpectrumMz(mzObs)}</td>
        <td>${int_.toExponential(2)}</td>
        <td>${relPct.toFixed(1)}</td>
        <td>${ppm}</td>
      </tr>`;
    });

    html += '</tbody></table></div>';
    card.insertAdjacentHTML('beforeend', html);
  } else {
    card.insertAdjacentHTML('beforeend', '<p class="muted" style="margin-top:8px;">No ion assignments available for this component.</p>');
  }
}

// ===== Batch Deconvolution Tab =====
function getBatchDeconvRunSignature() {
  if (!Array.isArray(state.selectedFiles) || state.selectedFiles.length < 2) return '';
  const fallbackStart = parseFloat(document.getElementById('deconv-start')?.value);
  const fallbackEnd = parseFloat(document.getElementById('deconv-end')?.value);
  const sampleSig = state.selectedFiles.map((f) => f.path).join('||');
  const requestSig = JSON.stringify(buildDeconvolutionRequest('__batch__', fallbackStart, fallbackEnd));
  return `${sampleSig}|${requestSig}`;
}

async function autoRunBatchDeconvolutionOnTabOpen() {
  if (state.batchDeconvAutoRunInFlight) return;
  const signature = getBatchDeconvRunSignature();
  if (!signature) return;
  if (signature === state.batchDeconvAutoRunSignature && state.batchDeconvData) return;

  state.batchDeconvAutoRunInFlight = true;
  try {
    state.batchDeconvAutoRunSignature = signature;
    await runBatchDeconvolution();
  } finally {
    state.batchDeconvAutoRunInFlight = false;
  }
}

function initBatchDeconvolution() {
  document.getElementById('btn-run-batch-deconv').addEventListener('click', runBatchDeconvolution);
  document.getElementById('btn-export-batch-deconv-csv').addEventListener('click', exportBatchDeconvCSV);
  document.getElementById('batch-deconv-top-n').addEventListener('change', () => {
    if (state.batchDeconvData) renderBatchDeconvolution(state.batchDeconvData);
  });
  document.querySelectorAll('.btn-export-batch-deconv').forEach(btn => {
    btn.addEventListener('click', () => exportAllPlots('tab-batch-deconv', 'batch_deconvolution', btn.dataset.format));
  });
}

function sanitizeFilename(name) {
  return String(name || 'sample')
    .replace(/\.[dD]$/, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 100) || 'sample';
}

function sanitizeDownloadFilename(name) {
  return String(name || 'sample')
    .replace(/\.[dD]$/, '')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180) || 'sample';
}

async function exportPlotById(plotId, filenameBase, format, options = {}) {
  const div = document.getElementById(plotId);
  if (!div || !div.classList.contains('js-plotly-plot')) {
    toast('Plot not available for export', 'warning');
    return;
  }

  const dpi = parseInt(document.getElementById('export-dpi').value) || 300;
  const scale = dpi / 96;

  showLoading(`Exporting ${format.toUpperCase()}...`);
  try {
    if (format === 'pdf') {
      await exportPlotsAsPDF([div], filenameBase, scale, options);
    } else {
      const dims = getExportDimensions(div, scale, options);
      const exportOptions = {
        ...options,
        exportPixelWidth: dims.width,
        exportPixelHeight: dims.height,
      };
      const imageDataUrl = await buildExportImage(div, format, dims.width, dims.height, exportOptions);
      downloadBlob(dataUrlToBlob(imageDataUrl), `${filenameBase}.${format}`);
    }
    toast(`Exported ${format.toUpperCase()}`, 'success');
  } catch (err) {
    toast(`Export failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

function buildBatchDeconvExportStyle() {
  const base = buildCurrentDeconvStyle();
  return {
    ...base,
    deconv_show_obs_calc: false,
    deconv_calc_mass_da: null,
    deconv_show_peak_labels: true,
  };
}

async function fetchBatchDeconvPreviewBlob(sample, displayComponents, dpi = 180) {
  const response = await api.exportDeconvolutedMasses({
    sample_name: sample.name,
    components: displayComponents,
    format: 'svg',
    dpi,
    style: buildBatchDeconvExportStyle(),
  });
  return backendResponseToBlob(response);
}

function clearBatchDeconvPreviewUrl(previewId) {
  const existingUrl = state.batchDeconvPreviewUrls[previewId];
  if (existingUrl) {
    URL.revokeObjectURL(existingUrl);
    delete state.batchDeconvPreviewUrls[previewId];
  }
}

function setBatchDeconvPreviewImage(previewId, sampleName, blob) {
  const previewEl = document.getElementById(previewId);
  if (!previewEl) return;

  clearBatchDeconvPreviewUrl(previewId);
  const url = URL.createObjectURL(blob);
  state.batchDeconvPreviewUrls[previewId] = url;

  previewEl.innerHTML = '';
  const img = document.createElement('img');
  img.src = url;
  img.alt = `${sampleName} export preview`;
  previewEl.appendChild(img);
}

async function buildBatchDeconvPreviewFallbackBlob(plotId, dpi = 180) {
  const plotDiv = document.getElementById(plotId);
  if (!plotDiv || !plotDiv.classList.contains('js-plotly-plot')) return null;
  const scale = dpi / 96;
  const dims = getExportDimensions(plotDiv, scale);
  const imageDataUrl = await buildExportImage(plotDiv, 'svg', dims.width, dims.height);
  return dataUrlToBlob(imageDataUrl);
}

async function renderBatchDeconvExportPreview(sample, displayComponents, previewId, plotId) {
  const previewEl = document.getElementById(previewId);
  if (!previewEl) return;
  previewEl.innerHTML = '<p class="muted" style="padding:10px 0;">Rendering export preview...</p>';

  try {
    const blob = await fetchBatchDeconvPreviewBlob(sample, displayComponents, 180);
    setBatchDeconvPreviewImage(previewId, sample.name, blob);
  } catch (err) {
    console.error('Batch deconvolution preview backend render failed:', err);
    try {
      const fallbackBlob = await buildBatchDeconvPreviewFallbackBlob(plotId, 180);
      if (fallbackBlob) {
        setBatchDeconvPreviewImage(previewId, sample.name, fallbackBlob);
        return;
      }
    } catch (fallbackErr) {
      console.error('Batch deconvolution preview fallback render failed:', fallbackErr);
    }
    previewEl.innerHTML = `<p class="placeholder-msg" style="padding:14px 8px;">Preview failed: ${escapeHtml(err.message || String(err))}</p>`;
  }
}

async function getBatchDeconvTic(path) {
  if (!path) return null;
  if (state.batchDeconvTicCache[path]) return state.batchDeconvTicCache[path];
  const tic = await api.getTIC(path);
  if (tic && Array.isArray(tic.times) && Array.isArray(tic.intensities) && tic.times.length > 0 && tic.intensities.length > 0) {
    state.batchDeconvTicCache[path] = tic;
    return tic;
  }
  return null;
}

async function renderBatchDeconvTicWindow(sample, ticPlotId) {
  const ticPlotEl = document.getElementById(ticPlotId);
  if (!ticPlotEl) return;

  ticPlotEl.innerHTML = '<p class="muted" style="padding:8px 4px;">Loading TIC...</p>';
  try {
    const tic = await getBatchDeconvTic(sample.path);
    if (!tic) throw new Error('No TIC data');
    ticPlotEl.innerHTML = '';
    charts.plotChromatogramWithWindow(ticPlotId, tic.times, tic.intensities, {
      title: 'TIC',
      color: '#ff7f0e',
      start: Number(sample.start),
      end: Number(sample.end),
      windowColor: 'rgba(255, 215, 0, 0.28)',
      showWindowAnnotation: false,
      compact: true,
      margin: { l: 8, r: 8, t: 28, b: 8 },
    });
  } catch (_) {
    ticPlotEl.innerHTML = '<p class="placeholder-msg" style="padding:8px 4px;">No TIC</p>';
  }
}

async function exportBatchDeconvWebappStyle(sample, displayComponents, format, plotId) {
  const dpi = parseInt(document.getElementById('export-dpi').value) || 300;
  const style = buildBatchDeconvExportStyle();

  showLoading(`Exporting ${format.toUpperCase()}...`);
  try {
    const response = await api.exportDeconvolutedMasses({
      sample_name: sample.name,
      components: displayComponents,
      format,
      dpi,
      style,
    });
    const blob = await backendResponseToBlob(response);
    const fileBase = `${sanitizeFilename(sample.name)}_batch_deconvoluted_masses`;
    downloadBlob(blob, `${fileBase}.${format}`);
    toast(`Exported ${format.toUpperCase()}`, 'success');
  } catch (err) {
    if (format === 'png') {
      const fileBase = `${sanitizeFilename(sample.name)}_batch_deconvoluted_masses`;
      const didFallback = await fallbackBatchDeconvExport(plotId, fileBase, format, dpi);
      if (didFallback) {
        toast(`Exported ${format.toUpperCase()} (frontend fallback)`, 'success');
        return;
      }
    }
    toast(`Export failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

async function fallbackBatchDeconvExport(plotId, filenameBase, format, dpi) {
  const plotDiv = document.getElementById(plotId);
  if (!plotDiv || !plotDiv.classList.contains('js-plotly-plot')) {
    return false;
  }

  const scale = dpi / 96;
  if (format === 'pdf') {
    await exportPlotsAsPDF([plotDiv], filenameBase, scale);
    return true;
  }

  const dims = getExportDimensions(plotDiv, scale);
  const imageDataUrl = await buildExportImage(plotDiv, format, dims.width, dims.height);
  downloadBlob(dataUrlToBlob(imageDataUrl), `${filenameBase}.${format}`);
  return true;
}

async function runBatchDeconvolution() {
  if (state.selectedFiles.length < 2) {
    toast('Select at least 2 samples for batch deconvolution', 'warning');
    return;
  }

  const runSignature = getBatchDeconvRunSignature();
  const fallbackStart = parseFloat(document.getElementById('deconv-start').value) || 0;
  const fallbackEnd = parseFloat(document.getElementById('deconv-end').value) || (fallbackStart + 1);

  showLoading('Running batch deconvolution...');
  try {
    const results = [];

    for (const file of state.selectedFiles) {
      let start = fallbackStart;
      let end = fallbackEnd;

      try {
        const autoWindow = await api.autoDetectWindow(file.path);
        if (Number.isFinite(autoWindow.start) && Number.isFinite(autoWindow.end) && autoWindow.end > autoWindow.start) {
          start = autoWindow.start;
          end = autoWindow.end;
        }
      } catch (_) {
        // Keep fallback start/end for this sample
      }

      try {
        const req = buildDeconvolutionRequest(file.path, start, end);
        const data = await api.runDeconvolution(req);
        results.push({
          name: file.name,
          path: file.path,
          start,
          end,
          status: 'ok',
          error: '',
          components: Array.isArray(data.components) ? data.components : [],
        });
      } catch (err) {
        results.push({
          name: file.name,
          path: file.path,
          start,
          end,
          status: 'error',
          error: err.message || String(err),
          components: [],
        });
      }
    }

    state.batchDeconvData = {
      generatedAt: new Date().toISOString(),
      samples: results,
    };
    if (runSignature) state.batchDeconvAutoRunSignature = runSignature;
    renderBatchDeconvolution(state.batchDeconvData);
    renderReportSummary();

    const okCount = results.filter(r => r.status === 'ok').length;
    toast(`Batch deconvolution complete (${okCount}/${results.length} succeeded)`, okCount > 0 ? 'success' : 'warning');
  } catch (err) {
    toast(`Batch deconvolution failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

function renderBatchDeconvolution(data) {
  const summary = document.getElementById('batch-deconv-summary');
  const tableContainer = document.getElementById('batch-deconv-table-container');
  const samplesContainer = document.getElementById('batch-deconv-samples');
  const topNInput = document.getElementById('batch-deconv-top-n');
  const topN = Math.max(1, Math.min(20, parseInt(topNInput.value) || 5));
  const expertMode = document.getElementById('expert-mode-toggle')?.checked === true;
  topNInput.value = String(topN);

  Object.values(state.batchDeconvPreviewUrls || {}).forEach((url) => {
    try {
      URL.revokeObjectURL(url);
    } catch (_) {
      // Ignore stale object URLs.
    }
  });
  state.batchDeconvPreviewUrls = {};

  summary.innerHTML = '';
  samplesContainer.innerHTML = '';
  tableContainer.innerHTML = '';

  const samples = (data.samples || []).map((sample) => ({
    ...sample,
    displayComponents: filterDeconvDisplayResults(sample.components || [], {
      expertMode,
      topN,
    }),
  }));
  if (samples.length === 0) {
    setBatchDeconvEmptyState(true);
    return;
  }
  setBatchDeconvEmptyState(false);

  const okCount = samples.filter(s => s.status === 'ok').length;
  const displayedComponents = samples.reduce((acc, s) => acc + ((s.displayComponents || []).length), 0);
  summary.innerHTML = `
    <div class="metric"><span class="dot blue"></span> Samples: ${samples.length}</div>
    <div class="metric"><span class="dot green"></span> Successful: ${okCount}</div>
    <div class="metric"><span class="dot ${okCount === samples.length ? 'green' : 'red'}"></span> Failed: ${samples.length - okCount}</div>
    <div class="metric"><span class="dot blue"></span> Mode: ${expertMode ? 'Expert' : 'Basic'}</div>
    <div class="metric"><span class="dot blue"></span> Displayed Components: ${displayedComponents}</div>
    <div class="metric"><span class="dot blue"></span> Showing Top N: ${topN}</div>
  `;

  samples.forEach((sample, idx) => {
    const section = document.createElement('div');
    section.className = 'ion-detail-card';
    const sampleTitle = sample.name.toLowerCase().endsWith('.d') ? sample.name.slice(0, -2) : sample.name;
    section.innerHTML = `
      <h4>${idx + 1}. ${escapeHtml(sampleTitle)}</h4>
      <p class="muted" style="margin-bottom:10px;">Auto window: ${Number.isFinite(sample.start) ? sample.start.toFixed(2) : '-'} - ${Number.isFinite(sample.end) ? sample.end.toFixed(2) : '-'} min</p>
    `;

    if (sample.status !== 'ok') {
      section.insertAdjacentHTML('beforeend', `<p class="placeholder-msg" style="padding:16px 10px;">${escapeHtml(sample.error || 'No masses detected for this sample.')}</p>`);
      samplesContainer.appendChild(section);
      return;
    }

    const components = sample.displayComponents || [];
    if (components.length === 0) {
      section.insertAdjacentHTML('beforeend', '<p class="placeholder-msg" style="padding:16px 10px;">No masses detected for this sample.</p>');
      samplesContainer.appendChild(section);
      return;
    }

    const plotId = `batch-deconv-sample-plot-${idx}`;
    const ticPlotId = `batch-deconv-tic-plot-${idx}`;
    const previewId = `batch-deconv-export-preview-${idx}`;
    section.insertAdjacentHTML('beforeend', `
      <div class="batch-deconv-sample-layout">
        <div class="batch-deconv-interactive">
          <div id="${plotId}" class="batch-deconv-interactive-plot" data-fixed-plot-height="340"></div>
        </div>
        <div class="batch-deconv-tic-wrap">
          <div class="batch-deconv-tic">
            <div id="${ticPlotId}" class="batch-deconv-tic-plot" data-fixed-plot-height="340">
              <p class="muted" style="padding:8px 4px;">Loading TIC...</p>
            </div>
          </div>
        </div>
        <div class="batch-deconv-preview-wrap">
          <div id="${previewId}" class="batch-deconv-preview">
            <p class="muted" style="padding:10px 0;">Rendering export preview...</p>
          </div>
        </div>
      </div>
    `);
    section.insertAdjacentHTML('beforeend', `
      <div class="batch-deconv-download-row">
        <button class="btn btn-sm" data-format="png">Download PNG</button>
        <button class="btn btn-sm" data-format="svg">Download SVG</button>
        <button class="btn btn-sm" data-format="pdf">Download PDF</button>
      </div>
    `);

    samplesContainer.appendChild(section);
    charts.plotDeconvMasses(plotId, components, { height: 320 });
    renderBatchDeconvTicWindow(sample, ticPlotId);
    renderBatchDeconvExportPreview(sample, components, previewId, plotId);

    section.querySelectorAll('button[data-format]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await exportBatchDeconvWebappStyle(sample, components, btn.dataset.format, plotId);
      });
    });
  });

  let html = `<div class="data-table-wrapper"><table class="data-table">
    <thead><tr>
      <th>Sample</th><th>Status</th><th>Window (min)</th><th>Components</th><th>Top Masses (Da)</th><th>Rel. Intensity (%)</th>
    </tr></thead><tbody>`;

  samples.forEach((sample) => {
    const windowStr = `${Number.isFinite(sample.start) ? sample.start.toFixed(2) : '-'} - ${Number.isFinite(sample.end) ? sample.end.toFixed(2) : '-'}`;
    const comps = sample.displayComponents || [];
    const topMasses = comps.map(c => c.mass.toFixed(componentMassDecimals(c, 1))).join(', ') || '-';
    const maxIntensity = Math.max(0, ...comps.map((c) => Number(c.intensity || 0)));
    const relInts = comps
      .map((c) => (maxIntensity > 0 ? ((Number(c.intensity || 0) / maxIntensity) * 100).toFixed(1) : '-'))
      .join(', ') || '-';
    html += `<tr>
      <td>${escapeHtml(sample.name)}</td>
      <td title="${escapeHtml(sample.error || '')}">${sample.status}</td>
      <td>${windowStr}</td>
      <td>${comps.length}</td>
      <td>${topMasses}</td>
      <td>${relInts}</td>
    </tr>`;
  });
  html += '</tbody></table></div>';
  tableContainer.innerHTML = html;
}

function exportBatchDeconvCSV() {
  if (!state.batchDeconvData || !state.batchDeconvData.samples || state.batchDeconvData.samples.length === 0) {
    toast('Run batch deconvolution first', 'warning');
    return;
  }

  const rows = [[
    'Sample',
    'Status',
    'Window Start (min)',
    'Window End (min)',
    'Component Index',
    'Mass (Da)',
    'Intensity',
    'R2',
    'Num Charges',
    'Error',
  ]];

  state.batchDeconvData.samples.forEach((sample) => {
    const comps = sample.components || [];
    if (comps.length === 0) {
      rows.push([
        sample.name,
        sample.status,
        Number.isFinite(sample.start) ? sample.start.toFixed(3) : '',
        Number.isFinite(sample.end) ? sample.end.toFixed(3) : '',
        '',
        '',
        '',
        '',
        '',
        sample.error || '',
      ]);
      return;
    }
    comps.forEach((c, idx) => {
      rows.push([
        sample.name,
        sample.status,
        Number.isFinite(sample.start) ? sample.start.toFixed(3) : '',
        Number.isFinite(sample.end) ? sample.end.toFixed(3) : '',
        idx + 1,
        Number.isFinite(c.mass) ? c.mass.toFixed(4) : '',
        Number.isFinite(c.intensity) ? c.intensity : '',
        Number.isFinite(c.r2) ? c.r2.toFixed(6) : '',
        Number.isFinite(c.num_charges) ? c.num_charges : '',
        sample.error || '',
      ]);
    });
  });

  const csv = rows.map(r => r.join(',')).join('\n');
  downloadBlob(new Blob([csv], { type: 'text/csv' }), 'batch_deconvolution_results.csv');
  toast('Batch deconvolution CSV exported', 'success');
}

// ===== Time Change Tab =====
function initTimeChangeMS() {
  initMzWindowControls('timechange-eic-window');
  syncTimeChangeDownloads();
  renderTimeChangeUvControls();
  renderTimeChangeReplicateControls();
  document.getElementById('timechange-average-replicates')?.addEventListener('change', (event) => {
    if (!validateTimeChangeReplicateEdit()) {
      event.target.checked = state.timeChangeAverageReplicates;
      return;
    }
    state.timeChangeAverageReplicates = event.target.checked;
    renderTimeChangeReplicateControls();
    if (state.timeChangeMSData) renderTimeChangeMS(state.timeChangeMSData);
  });
  document.getElementById('timechange-replicate-files')?.addEventListener('change', (event) => {
    const path = event.target.dataset?.replicatePath;
    if (!path) return;
    if (!validateTimeChangeReplicateEdit()) {
      event.target.value = state.timeChangeReplicateAssignments[path] || '';
      return;
    }
    const groupName = event.target.value.trim();
    event.target.value = groupName;
    if (groupName) state.timeChangeReplicateAssignments[path] = groupName;
    else delete state.timeChangeReplicateAssignments[path];
    state.timeChangeReplicateCache = null;
    renderTimeChangeReplicateControls();
    if (state.timeChangeMSData) renderTimeChangeMS(state.timeChangeMSData);
  });
  document.getElementById('btn-run-time-change-ms').addEventListener('click', () => runTimeChangeMS('ms'));
  document.getElementById('btn-run-time-change-tic')?.addEventListener('click', () => runTimeChangeMS('tic'));
  document.getElementById('btn-run-time-change-eic')?.addEventListener('click', () => runTimeChangeMS('eic'));
  document.getElementById('btn-run-time-change-uv')?.addEventListener('click', () => runTimeChangeMS('uv'));
  for (const kind of ['ms', 'tic', 'eic', 'uv']) {
    for (const bound of ['min', 'max']) {
      document.getElementById(`timechange-${kind}-y-${bound}`)?.addEventListener('change', () => {
        try {
          getTimeChangeAxisLimits(kind);
          setTimeChangeAxisError();
          if (state.timeChangeMSData && getTimeChangeSignalKind() === kind) {
            renderTimeChangeMS(state.timeChangeMSData);
          }
        } catch (err) {
          setTimeChangeAxisError(err.message);
        }
      });
    }
  }
  document.getElementById('btn-timechange-reset-axes')?.addEventListener('click', () => {
    for (const kind of ['ms', 'tic', 'eic', 'uv']) {
      for (const bound of ['min', 'max']) {
        const input = document.getElementById(`timechange-${kind}-y-${bound}`);
        if (input) input.value = '';
      }
    }
    setTimeChangeAxisError();
    if (state.timeChangeMSData) renderTimeChangeMS(state.timeChangeMSData);
  });
  document.getElementById('timechange-normalize').addEventListener('change', async () => {
    if (!state.timeChangeMSData) return;
    const panel = document.getElementById('tab-time-change-ms');
    showLoading('Updating normalization...');
    if (panel) panel.classList.add('is-busy');
    await new Promise((resolve) => requestAnimationFrame(resolve));
    try {
      renderTimeChangeMS(state.timeChangeMSData);
    } catch (err) {
      toast(`Time Change render failed: ${err.message}`, 'error');
    } finally {
      if (panel) panel.classList.remove('is-busy');
      hideLoading();
    }
  });
  document.getElementById('btn-export-timechange-ms-pdf')?.addEventListener('click', exportTimeChangeSummedMassPdf);
  document.getElementById('btn-export-timechange-tic-pdf')?.addEventListener('click', exportTimeChangeTICPdf);
  document.getElementById('btn-export-timechange-eic-pdf')?.addEventListener('click', exportTimeChangeEICPdf);
  document.getElementById('btn-export-timechange-eic-names-pdf')?.addEventListener(
    'click', exportTimeChangeEICNamesPdf,
  );
  document.getElementById('btn-export-timechange-uv-pdf')?.addEventListener('click', exportTimeChangeUVPdf);
  for (const format of ['pdf', 'jpg', 'csv']) {
    document.getElementById(`btn-export-timechange-overlap-${format}`)?.addEventListener(
      'click', () => exportTimeChangeOffset(format, { view: 'overlap' }),
    );
  }
  for (const format of ['jpg', 'csv']) {
    document.getElementById(`btn-export-timechange-offset-${format}`)?.addEventListener(
      'click', () => exportTimeChangeOffset(format),
    );
  }
}

function getTimeChangeSignalKind() {
  const kind = state.timeChangeMSData?.kind;
  return kind === 'uv' || kind === 'tic' || kind === 'eic' ? kind : 'ms';
}

function getTimeChangeReplicateResult(data = state.timeChangeMSData) {
  if (!data || !state.timeChangeAverageReplicates) return null;
  const assignments = state.timeChangeReplicateAssignments;
  const signature = JSON.stringify((data.spectra || []).map(s => [s.path, assignments[s.path] || '']));
  const cached = state.timeChangeReplicateCache;
  if (cached?.data === data && cached.signature === signature) return cached.result;
  const result = timeChangeReplicates.aggregate(data.spectra, assignments, data.kind);
  state.timeChangeReplicateCache = { data, signature, result };
  return result;
}

function validateTimeChangeReplicateEdit() {
  if (!state.timeChangeMSData) return true;
  try {
    getTimeChangeAxisLimits();
    setTimeChangeAxisError();
    return true;
  } catch (err) {
    setTimeChangeAxisError(err.message);
    return false;
  }
}

function renderTimeChangeReplicateControls() {
  const toggle = document.getElementById('timechange-average-replicates');
  const editor = document.getElementById('timechange-replicate-editor');
  const container = document.getElementById('timechange-replicate-files');
  if (toggle) toggle.checked = state.timeChangeAverageReplicates;
  if (editor) editor.hidden = !state.timeChangeAverageReplicates;
  if (!container || !state.timeChangeAverageReplicates) return;
  const displayed = state.timeChangeMSData?.spectra || [];
  const files = displayed.length ? displayed : state.selectedFiles;
  const filesSignature = JSON.stringify(files.map(file => [file.path, file.name]));
  // Keep the inputs mounted while a group is edited so Tab keeps its place.
  if (container._replicateFilesSignature !== filesSignature) {
    container._replicateFilesSignature = filesSignature;
    container.innerHTML = files.length ? `<table class="timechange-replicate-table">
    <thead><tr><th scope="col">File</th><th scope="col">Group name</th></tr></thead>
    <tbody>${files.map(file => `<tr><td title="${escapeAttr(file.path)}">${escapeHtml(file.name)}</td>
      <td><input type="text" value="${escapeAttr(state.timeChangeReplicateAssignments[file.path] || '')}"
        data-replicate-path="${escapeAttr(file.path)}" list="timechange-replicate-group-names"
        placeholder="Individual trace" aria-label="Replicate group for ${escapeAttr(file.name)}"></td></tr>`).join('')}</tbody></table>`
    : '<p class="toolbar-note">Select files to assign replicate groups.</p>';
  }
  const groupColors = new Map();
  const traces = getTimeChangeReplicateResult()?.traces;
  let nextColor = 0;
  if (traces) {
    traces.forEach((trace, index) => {
      if (trace.groupName) groupColors.set(trace.groupName, charts.getColor(index));
    });
    nextColor = traces.length;
  }
  for (const file of files) {
    const name = (state.timeChangeReplicateAssignments[file.path] || '').trim();
    if (name && !groupColors.has(name)) groupColors.set(name, charts.getColor(nextColor++));
    else if (!name && !traces) nextColor++;
  }
  for (const input of container.querySelectorAll('[data-replicate-path]')) {
    const row = input.closest('tr');
    const name = (state.timeChangeReplicateAssignments[input.dataset.replicatePath] || '').trim();
    if (name) {
      row.dataset.replicateGroup = name;
      row.style.setProperty('--replicate-group-color', groupColors.get(name));
    } else {
      delete row.dataset.replicateGroup;
      row.style.removeProperty('--replicate-group-color');
    }
  }
  const names = [...new Set(Object.values(state.timeChangeReplicateAssignments).filter(Boolean))];
  const suggestions = document.getElementById('timechange-replicate-group-names');
  if (suggestions) suggestions.innerHTML = names.map(name => `<option value="${escapeAttr(name)}"></option>`).join('');
  const context = document.getElementById('timechange-replicate-context');
  if (context) context.textContent = displayed.length
    ? 'Groups apply to the displayed files. Generate again to use a new file selection.' : '';
  const status = document.getElementById('timechange-replicate-status');
  if (status) {
    const groups = getTimeChangeReplicateResult()?.groups || [];
    status.innerHTML = groups.map(group => `<p class="${group.status === 'ok' ? '' : 'timechange-replicate-warning'}"><strong>${escapeHtml(group.label)}</strong>: ${escapeHtml(group.message)}</p>`).join('');
  }
}

function getTimeChangeSessionData() {
  if (!state.timeChangeMSData) return null;
  const data = state.timeChangeMSData;
  const assignments = Object.fromEntries((data.spectra || []).filter(s => state.timeChangeReplicateAssignments[s.path])
    .map(s => [s.path, state.timeChangeReplicateAssignments[s.path]]));
  return { ...data, replicateSettings: {
    enabled: state.timeChangeAverageReplicates,
    assignments,
    summary: 'Arithmetic mean and sample SD (n−1); singletons have no SD.',
    coordinates: 'Linear interpolation within the shared recorded range; no extrapolation or retention-time alignment.',
    normalized: document.getElementById('timechange-normalize')?.checked === true,
    normalization: 'When enabled, applied after averaging; mean and SD use the same scale factor.',
    groups: getTimeChangeReplicateResult()?.groups || [],
  } };
}

function getTimeChangeAxisLimits(kind = getTimeChangeSignalKind()) {
  const limits = ['min', 'max'].map((bound) => {
    const input = document.getElementById(`timechange-${kind}-y-${bound}`);
    const text = input?.value.trim() || '';
    const value = text === '' ? null : Number(text);
    if (input?.validity?.badInput || (value !== null && !Number.isFinite(value))) {
      throw new Error(`${kind.toUpperCase()} Y limits must be finite numbers or blank.`);
    }
    return value;
  });
  const [yMin, yMax] = limits;
  if (yMin !== null && yMax !== null && yMin >= yMax) {
    throw new Error(`${kind.toUpperCase()} Y minimum must be lower than Y maximum.`);
  }
  return { yMin, yMax };
}

function setTimeChangeAxisError(message = '') {
  const error = document.getElementById('timechange-axis-error');
  if (error) {
    error.textContent = message;
    error.hidden = !message;
  }
}

function getTimeChangeSignalLabel(kind = getTimeChangeSignalKind()) {
  if (kind === 'uv') return 'UV';
  if (kind === 'tic') return 'TIC';
  if (kind === 'eic') return 'EIC';
  return 'Mass';
}

function getTimeChangeMSWindow() {
  const startInput = document.getElementById('timechange-ms-start');
  const endInput = document.getElementById('timechange-ms-end');
  let start = parseFloat(startInput?.value);
  let end = parseFloat(endInput?.value);

  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    const fallback = getCurrentDeconvolutionTimeRange();
    if (fallback) {
      [start, end] = fallback;
      if (startInput) startInput.value = formatDeconvTimeValue(start);
      if (endInput) endInput.value = formatDeconvTimeValue(end);
    }
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return null;
  }
  return { start, end };
}

function getTimeChangeEICSettings() {
  const mz = parseFloat(document.getElementById('timechange-eic-mz')?.value);
  if (!Number.isFinite(mz) || mz <= 0) return null;
  const ionMode = document.getElementById('timechange-eic-polarity')?.value === 'negative'
    ? 'negative'
    : 'positive';
  return {
    mz,
    ionMode,
    mzWindow: getMzWindow('timechange-eic-window'),
    smoothing: parseInt(document.getElementById('eic-smoothing')?.value, 10) || 0,
  };
}

function getTimeChangeUvWavelengths() {
  let common = null;
  for (const file of state.selectedFiles) {
    const wavelengths = availableUvWavelengths(state.loadedSamples[file.path]);
    common = common === null ? wavelengths : common.filter(wl=>wavelengths.includes(wl));
  }
  return common || [];
}

function renderTimeChangeUvControls() {
  const container = document.getElementById('timechange-uv-wavelengths');
  if (!container) return;
  const wavelengths = getTimeChangeUvWavelengths();
  if (!wavelengths.includes(state.timeChangeUvWavelength) && wavelengths.length) {
    state.timeChangeUvWavelength = preferredUvWavelength({ uv_wavelengths: wavelengths }, getSelectedWavelengths());
  }
  container.innerHTML = '';
  for (const wavelength of wavelengths) {
    const label = document.createElement('label');
    label.innerHTML = `<input type="radio" name="timechange-uv-wavelength" value="${wavelength}" ${wavelength === state.timeChangeUvWavelength ? 'checked' : ''}><span>${wavelength} nm</span>`;
    label.querySelector('input').addEventListener('change', (event) => {
      if (event.target.checked) state.timeChangeUvWavelength = Number(event.target.value);
    });
    container.appendChild(label);
  }
  const generate = document.getElementById('btn-run-time-change-uv');
  if (generate) {
    generate.disabled = state.selectedFiles.length < 2 || !wavelengths.length;
    generate.title = generate.disabled ? 'Select at least two samples with a shared UV wavelength' : 'Generate UV traces at the selected wavelength';
  }
}

async function resolveTimeChangeUvWavelength() {
  for (const file of state.selectedFiles) {
    if (!state.loadedSamples[file.path]) {
      try {
        await loadSampleMeta(file.path, { silent: true });
      } catch (_) {
        // Unavailable metadata leaves this run without a shared UV channel.
      }
    }
  }
  renderTimeChangeUvControls();
  const common = getTimeChangeUvWavelengths();
  if (common.includes(state.timeChangeUvWavelength)) return state.timeChangeUvWavelength;
  return preferredUvWavelength({ uv_wavelengths: common }, getSelectedWavelengths()) ?? NaN;
}

async function runTimeChangeMS(kind = 'ms') {
  if (state.selectedFiles.length < 2) {
    toast('Select at least 2 samples for Time Change', 'warning');
    return false;
  }

  kind = kind === 'uv' || kind === 'tic' || kind === 'eic' ? kind : 'ms';
  try {
    getTimeChangeAxisLimits(kind);
    setTimeChangeAxisError();
  } catch (err) {
    setTimeChangeAxisError(err.message);
    return false;
  }
  const signalLabel = getTimeChangeSignalLabel(kind);
  const wavelength = kind === 'uv' ? await resolveTimeChangeUvWavelength() : null;
  if (kind === 'uv' && !Number.isFinite(wavelength)) {
    toast('Select a shared UV wavelength first', 'warning');
    return false;
  }
  const msWindow = kind === 'ms' ? getTimeChangeMSWindow() : null;
  if (kind === 'ms' && !msWindow) {
    toast('Enter a valid Time Change MS window where end is greater than start', 'warning');
    return false;
  }
  const eicSettings = kind === 'eic' ? getTimeChangeEICSettings() : null;
  if (kind === 'eic' && !eicSettings) {
    toast('Enter a valid positive m/z value for Time Change EIC', 'warning');
    return false;
  }

  const loadingMessage = kind === 'uv'
    ? 'Generating UV traces...'
    : (kind === 'tic'
      ? 'Generating TIC traces...'
      : (kind === 'eic' ? 'Generating EIC traces...' : 'Generating mass spectra...'));
  showLoading(loadingMessage);
  try {
    const spectra = [];
    for (const file of state.selectedFiles) {
      if (kind === 'uv') {
        try {
          const uv = await api.getUVChromatogram(
            file.path,
            wavelength,
            parseInt(document.getElementById('uv-smoothing')?.value, 10) || 0,
          );
          spectra.push({
            name: file.name,
            path: file.path,
            kind,
            wavelength,
            status: 'ok',
            error: '',
            times: uv.times || [],
            intensities: uv.intensities || [],
          });
        } catch (err) {
          spectra.push({
            name: file.name,
            path: file.path,
            kind,
            wavelength,
            status: 'error',
            error: err.message || String(err),
            times: [],
            intensities: [],
          });
        }
      } else if (kind === 'tic') {
        try {
          const tic = await api.getTIC(file.path);
          spectra.push({
            name: file.name,
            path: file.path,
            kind,
            status: 'ok',
            error: '',
            times: tic.times || [],
            intensities: tic.intensities || [],
          });
        } catch (err) {
          spectra.push({
            name: file.name,
            path: file.path,
            kind,
            status: 'error',
            error: err.message || String(err),
            times: [],
            intensities: [],
          });
        }
      } else if (kind === 'eic') {
        try {
          const eic = await api.getEIC(
            file.path,
            eicSettings.mz,
            eicSettings.mzWindow,
            eicSettings.smoothing,
            eicSettings.ionMode,
          );
          spectra.push({
            name: file.name,
            path: file.path,
            kind,
            targetMz: eicSettings.mz,
            ionMode: eicSettings.ionMode,
            mzWindow: eicSettings.mzWindow,
            status: 'ok',
            error: '',
            times: eic.times || [],
            intensities: eic.intensities || [],
          });
        } catch (err) {
          spectra.push({
            name: file.name,
            path: file.path,
            kind,
            targetMz: eicSettings.mz,
            ionMode: eicSettings.ionMode,
            mzWindow: eicSettings.mzWindow,
            status: 'error',
            error: err.message || String(err),
            times: [],
            intensities: [],
          });
        }
      } else {
        const { start, end } = msWindow;

        try {
          const summed = await api.getSummedSpectrum(file.path, start, end);
          spectra.push({
            name: file.name,
            path: file.path,
            kind,
            start,
            end,
            status: 'ok',
            error: '',
            mz: summed.mz || [],
            intensities: summed.intensities || [],
            mz_grid_step: summed.mz_grid_step ?? null,
            representation: summed.representation ?? null,
          });
        } catch (err) {
          spectra.push({
            name: file.name,
            path: file.path,
            kind,
            start,
            end,
            status: 'error',
            error: err.message || String(err),
            mz: [],
            intensities: [],
          });
        }
      }
    }

    state.timeChangeMSData = {
      generatedAt: new Date().toISOString(),
      kind,
      wavelength,
      targetMz: eicSettings?.mz ?? null,
      ionMode: eicSettings?.ionMode ?? null,
      mzWindow: eicSettings?.mzWindow ?? null,
      smoothing: eicSettings?.smoothing ?? null,
      spectra,
    };
    renderTimeChangeMS(state.timeChangeMSData);
    renderReportSummary();

    const okCount = spectra.filter(s => s.status === 'ok').length;
    toast(`Time Change ${signalLabel} complete (${okCount}/${spectra.length} succeeded)`, okCount > 0 ? 'success' : 'warning');
    return okCount > 0;
  } catch (err) {
    toast(`Time Change failed: ${err.message}`, 'error');
    return false;
  } finally {
    hideLoading();
  }
}

function getTimeChangePlotSpectra(data) {
  return getTimeChangeReplicateResult(data)?.traces || getTimeChangeRawPlotSpectra(data);
}

function getTimeChangeRawPlotSpectra(data) {
  const kind = data?.kind === 'uv' || data?.kind === 'tic' || data?.kind === 'eic' ? data.kind : 'ms';
  const isTimeSeries = kind === 'uv' || kind === 'tic' || kind === 'eic';
  return (data?.spectra || [])
    .filter((s) => {
      const xValues = isTimeSeries ? s.times : s.mz;
      return Array.isArray(xValues) && Array.isArray(s.intensities) && xValues.length > 0 && s.intensities.length > 0;
    })
    .map((s) => ({
      label: s.name,
      x: isTimeSeries ? s.times : s.mz,
      mz: isTimeSeries ? s.times : s.mz,
      intensities: s.intensities,
      maxIntensity: maxFiniteValue(s.intensities),
    }));
}

function getTimeChangeOffsetConfig(plotSpectra, normalize, kind, wavelength, targetMz = null, ionMode = null) {
  const spacingMultiplier = 3.375;
  const isTimeSeries = kind === 'uv' || kind === 'tic' || kind === 'eic';
  const xOffsetStep = (isTimeSeries ? 0.10 : 20.0) * spacingMultiplier;
  let yOffsetStep = 10.0 * spacingMultiplier;
  if (!normalize) {
    const globalYMax = plotSpectra.reduce((acc, s) => Math.max(acc, s.maxIntensity || 0), 0);
    yOffsetStep = (globalYMax > 0 ? globalYMax * 0.10 : 1.0) * spacingMultiplier;
  }
  const wavelengthLabel = Number.isFinite(Number(wavelength)) ? Number(wavelength).toFixed(0) : '';
  const targetMzLabel = Number.isFinite(Number(targetMz)) ? Number(targetMz).toFixed(2) : '?';
  const polarityLabel = ionMode === 'negative' ? '−' : '+';
  const xTitle = isTimeSeries ? 'Time (min)' : 'm/z';
  const yTitle = kind === 'uv'
    ? `Absorbance${wavelengthLabel ? ` (${wavelengthLabel} nm)` : ''}`
    : (kind === 'tic'
      ? (normalize ? 'Relative TIC Intensity + offset' : 'TIC Intensity + offset')
      : (kind === 'eic'
        ? (normalize ? 'Relative EIC Intensity + offset' : 'EIC Intensity + offset')
        : (normalize ? 'Relative Intensity + offset' : 'Intensity + offset')));
  const signalTitle = kind === 'uv'
    ? `UV ${wavelengthLabel} nm`
    : (kind === 'tic'
      ? 'Total Ion Chromatogram (TIC)'
      : (kind === 'eic' ? `EIC m/z ${targetMzLabel} (${polarityLabel})` : 'Summed Mass Spectrum'));
  const uncertaintyLabel = plotSpectra.some(s => Array.isArray(s.sd)) ? ' (mean ± SD)' : '';
  const baseTitle = signalTitle + uncertaintyLabel;
  return {
    xOffsetStep,
    yOffsetStep,
    xTitle,
    yTitle,
    overlapTitle: `${baseTitle} Overlap`,
    exportTitle: kind === 'uv' ? `Absorbance${uncertaintyLabel}` : `${baseTitle} Offset`,
    offsetTitle: `${baseTitle} (Diagonal Offset: +${xOffsetStep.toFixed(isTimeSeries ? 2 : 0)} ${xTitle}, +${normalize ? yOffsetStep.toFixed(0) : yOffsetStep.toPrecision(2)} intensity units per trace)`,
  };
}

function interpolateTimeChangeY(xValues, yValues, targetX) {
  const n = Math.min(
    Array.isArray(xValues) ? xValues.length : 0,
    Array.isArray(yValues) ? yValues.length : 0,
  );
  if (n <= 0) return 0;
  if (n === 1) return Number(yValues[0]) || 0;
  const x = Number(targetX);
  if (!Number.isFinite(x)) return Number(yValues[0]) || 0;
  const firstX = Number(xValues[0]);
  const lastX = Number(xValues[n - 1]);
  if (!Number.isFinite(firstX) || x <= firstX) return Number(yValues[0]) || 0;
  if (!Number.isFinite(lastX) || x >= lastX) return Number(yValues[n - 1]) || 0;
  for (let i = 1; i < n; i++) {
    const x0 = Number(xValues[i - 1]);
    const x1 = Number(xValues[i]);
    if (!Number.isFinite(x0) || !Number.isFinite(x1) || x1 === x0) continue;
    if (x <= x1) {
      const y0 = Number(yValues[i - 1]) || 0;
      const y1 = Number(yValues[i]) || 0;
      const t = (x - x0) / (x1 - x0);
      return y0 + ((y1 - y0) * t);
    }
  }
  return Number(yValues[n - 1]) || 0;
}

function buildTimeChangeOffsetGuideTrace(plotSpectra, offsetConfig, normalize, kind) {
  if (!Array.isArray(plotSpectra) || plotSpectra.length < 2) return null;
  const finiteStarts = plotSpectra
    .map((s) => Number(Array.isArray(s.x) && s.x.length > 0 ? s.x[0] : NaN))
    .filter((v) => Number.isFinite(v));
  if (finiteStarts.length === 0) return null;
  const anchorX = kind === 'uv' || kind === 'tic' || kind === 'eic' ? 0 : Math.min(...finiteStarts);
  const baseTrace = plotSpectra[0];
  const baseRawY = interpolateTimeChangeY(baseTrace.x || [], baseTrace.intensities || [], anchorX);
  const baseY = normalize
    ? (baseTrace.maxIntensity > 0 ? (baseRawY * (100 / baseTrace.maxIntensity)) : baseRawY)
    : baseRawY;
  const guideX = [];
  const guideY = [];
  plotSpectra.forEach((_s, i) => {
    guideX.push(anchorX + (i * offsetConfig.xOffsetStep));
    guideY.push(baseY + (i * offsetConfig.yOffsetStep));
  });
  return {
    label: 'Offset guide',
    color: '#8c8c8c',
    dash: 'dash',
    width: 1,
    showLegend: false,
    hoverInfo: 'skip',
    mz: guideX,
    intensities: guideY,
  };
}

function syncTimeChangeDownloads(data = null) {
  const ready = getTimeChangePlotSpectra(data).length > 0;
  const kind = ['tic', 'eic', 'uv'].includes(data?.kind) ? data.kind : 'ms';
  const label = kind === 'ms' ? 'Summed mass' : kind.toUpperCase();
  for (const id of ['timechange-overlap-downloads', 'timechange-offset-downloads']) {
    const row = document.getElementById(id);
    if (row) row.hidden = !ready;
  }
  for (const signal of ['ms', 'tic', 'eic', 'uv']) {
    const button = document.getElementById(`btn-export-timechange-${signal}-pdf`);
    if (button) button.hidden = !ready || signal !== kind;
  }
  const namedEicPdf = document.getElementById('btn-export-timechange-eic-names-pdf');
  if (namedEicPdf) {
    namedEicPdf.hidden = !ready || kind !== 'eic';
    if (ready && kind === 'eic') {
      const originalSize = document.getElementById('btn-export-timechange-eic-pdf')?.getBoundingClientRect?.();
      if (originalSize?.width > 0) {
        namedEicPdf.style.width = `${originalSize.width}px`;
        namedEicPdf.style.height = `${originalSize.height}px`;
        namedEicPdf.style.justifyContent = 'center';
      }
    }
  }
  for (const format of ['pdf', 'jpg', 'csv']) {
    const caption = document.getElementById(`timechange-overlap-${format}-label`);
    if (caption) caption.textContent = `${label} overlay ${format.toUpperCase()}`;
  }
  for (const format of ['jpg', 'csv']) {
    const button = document.getElementById(`btn-export-timechange-offset-${format}`);
    if (button) button.textContent = `Diagonal ${label} ${format.toUpperCase()}`;
  }
}

function renderTimeChangeMS(data) {
  syncTimeChangeDownloads(data);
  renderTimeChangeReplicateControls();
  const spectra = data.spectra || [];
  const kind = data.kind === 'uv' || data.kind === 'tic' || data.kind === 'eic' ? data.kind : 'ms';
  const axisLimits = getTimeChangeAxisLimits(kind);
  const isTimeSeries = kind === 'uv' || kind === 'tic' || kind === 'eic';
  const normalize = document.getElementById('timechange-normalize').checked;
  const plotContainer = document.getElementById('timechange-ms-plot');
  const offsetPlotContainer = document.getElementById('timechange-ms-offset-plot');
  const tableContainer = document.getElementById('timechange-ms-table-container');

  if (spectra.length === 0) {
    setTimeChangeEmptyState(true);
    return;
  }
  setTimeChangeEmptyState(false);

  const plotSpectra = getTimeChangePlotSpectra(data);

  if (plotSpectra.length === 0) {
    plotContainer.innerHTML = '<p class="placeholder-msg">No time-change data available</p>';
    offsetPlotContainer.innerHTML = '<p class="placeholder-msg">No offset data available</p>';
  } else {
    const offsetConfig = getTimeChangeOffsetConfig(
      plotSpectra,
      normalize,
      kind,
      data.wavelength,
      data.targetMz,
      data.ionMode,
    );
    const displaySpectra = normalize ? plotSpectra.map((s) => ({
      ...s,
      intensities: s.maxIntensity > 0
        ? s.intensities.map(value => value * (100 / s.maxIntensity))
        : s.intensities,
      sd: s.sd && s.maxIntensity > 0 ? s.sd.map(value => value * (100 / s.maxIntensity)) : s.sd,
    })) : plotSpectra;
    charts.plotMassSpectraOverlay('timechange-ms-plot', displaySpectra, {
      normalize: false,
      ...axisLimits,
      title: offsetConfig.overlapTitle,
      xTitle: offsetConfig.xTitle,
      yTitle: kind === 'uv'
        ? offsetConfig.yTitle
        : (kind === 'tic'
          ? (normalize ? 'Relative TIC Intensity' : 'TIC Intensity')
          : (kind === 'eic'
            ? (normalize ? 'Relative EIC Intensity' : 'EIC Intensity')
            : (normalize ? 'Relative Intensity' : 'Intensity'))),
    });

    const shifted = displaySpectra.map((s, i) => ({
      ...s,
      label: s.label,
      color: charts.getColor(i),
      mz: (s.x || []).map(v => v + i * offsetConfig.xOffsetStep),
      intensities: (s.intensities || []).map((v) => {
        const raw = Number(v);
        const base = Number.isFinite(raw) ? raw : 0;
        return base + i * offsetConfig.yOffsetStep;
      }),
    }));
    const guideTrace = buildTimeChangeOffsetGuideTrace(plotSpectra, offsetConfig, normalize, kind);
    const shiftedBackToFront = guideTrace ? [guideTrace, ...[...shifted].reverse()] : [...shifted].reverse();

    charts.plotMassSpectraOverlay('timechange-ms-offset-plot', shiftedBackToFront, {
      normalize: false,
      ...axisLimits,
      title: offsetConfig.offsetTitle,
      xTitle: offsetConfig.xTitle,
      yTitle: offsetConfig.yTitle,
    });
  }

  const contextHeading = isTimeSeries ? 'Signal' : 'Window (min)';
  let html = `<div class="data-table-wrapper"><table class="data-table">
    <thead><tr>
      <th>Sample</th><th>Status</th><th>${contextHeading}</th><th>Points</th><th>Error</th>
    </tr></thead><tbody>`;

  spectra.forEach((s) => {
    const xValues = isTimeSeries ? s.times : s.mz;
    const pointCount = Array.isArray(xValues) ? xValues.length : 0;
    const contextValue = kind === 'uv'
      ? `UV ${Number.isFinite(Number(s.wavelength)) ? Number(s.wavelength).toFixed(0) : ''} nm`
      : (kind === 'tic'
        ? 'TIC'
        : (kind === 'eic'
          ? `EIC m/z ${Number.isFinite(Number(s.targetMz)) ? Number(s.targetMz).toFixed(2) : '?'}${formatProgressionPolarityLabel(s.ionMode)}`
          : `${Number.isFinite(s.start) ? s.start.toFixed(2) : '-'} - ${Number.isFinite(s.end) ? s.end.toFixed(2) : '-'}`));
    html += `<tr>
      <td>${escapeHtml(s.name)}</td>
      <td>${s.status}</td>
      <td>${contextValue}</td>
      <td>${pointCount}</td>
      <td>${escapeHtml(s.error || '')}</td>
    </tr>`;
  });
  html += '</tbody></table></div>';
  tableContainer.innerHTML = html;
}

async function exportTimeChangeOffset(format, { view = 'offset', traceLabels = false } = {}) {
  if (!state.timeChangeMSData) {
    toast('Generate Time Change first', 'warning');
    return;
  }

  const kind = state.timeChangeMSData.kind === 'uv' || state.timeChangeMSData.kind === 'tic' || state.timeChangeMSData.kind === 'eic'
    ? state.timeChangeMSData.kind
    : 'ms';
  let axisLimits;
  try {
    axisLimits = getTimeChangeAxisLimits(kind);
    setTimeChangeAxisError();
  } catch (err) {
    setTimeChangeAxisError(err.message);
    if (format !== 'csv') return;
    axisLimits = { yMin: null, yMax: null };
  }
  const normalize = document.getElementById('timechange-normalize')?.checked === true;
  const plotSpectra = getTimeChangePlotSpectra(state.timeChangeMSData);
  if (plotSpectra.length === 0) {
    toast('No offset plot available for export', 'warning');
    return;
  }

  const dpi = parseInt(document.getElementById('export-dpi')?.value, 10) || 300;
  const offsetConfig = getTimeChangeOffsetConfig(
    plotSpectra,
    normalize,
    kind,
    state.timeChangeMSData.wavelength,
    state.timeChangeMSData.targetMz,
    state.timeChangeMSData.ionMode,
  );
  const baseStyle = buildCurrentDeconvStyle();
  const overlap = view === 'overlap';
  const filenameBase = kind === 'uv'
    ? `time_change_uv_${Number.isFinite(Number(state.timeChangeMSData.wavelength)) ? Number(state.timeChangeMSData.wavelength).toFixed(0) + 'nm' : 'offset'}`
    : (kind === 'tic'
      ? 'time_change_tic_offset'
      : (kind === 'eic'
        ? `time_change_eic_${Number(state.timeChangeMSData.targetMz).toFixed(2).replace('.', '_')}_${state.timeChangeMSData.ionMode === 'negative' ? 'neg' : 'pos'}_offset`
        : 'time_change_mass_offset'));

  let exportFilenameBase = overlap ? `${filenameBase.replace(/_offset$/, '')}_overlap` : filenameBase;
  if (traceLabels) exportFilenameBase += '_with_names';
  showLoading(`Exporting ${String(format || '').toUpperCase()}...`);
  try {
    const response = await api.exportTimeChange({
      eic_settings: kind === 'eic' ? { target_mz: state.timeChangeMSData.targetMz,
        mz_window: state.timeChangeMSData.mzWindow, ion_mode: state.timeChangeMSData.ionMode,
        smoothing: state.timeChangeMSData.smoothing } : null,
      format,
      dpi,
      filename_base: exportFilenameBase,
      traces: plotSpectra.map((trace) => ({
        label: trace.label,
        x: trace.x,
        intensities: trace.intensities,
        ...(trace.groupName ? {
          sd: trace.sd,
          replicate_count: trace.replicateCount,
          requested_replicates: trace.requestedReplicates,
          member_names: trace.memberNames,
          member_paths: trace.memberPaths,
          group_name: trace.groupName,
        } : {}),
      })),
      ...(state.timeChangeAverageReplicates ? {
        raw_traces: getTimeChangeRawPlotSpectra(state.timeChangeMSData).map(trace => ({
          label: trace.label, x: trace.x, intensities: trace.intensities,
        })),
        replicate_settings: getTimeChangeSessionData().replicateSettings,
      } : {}),
      style: {
        fig_width: baseStyle.fig_width,
        line_width: baseStyle.line_width,
        show_grid: false,
        show_title: baseStyle.deconv_show_title !== false,
        signal_kind: kind,
        ...(traceLabels ? { trace_labels: true } : {}),
        normalize,
        y_min: axisLimits.yMin,
        y_max: axisLimits.yMax,
        x_axis_width_multiplier: 2.0,
        offset_angle_degrees: overlap ? null : 45.0,
        offset_guide: !overlap,
        offset_guide_anchor_x: kind === 'uv' || kind === 'tic' || kind === 'eic' ? 0.0 : null,
        uv_wavelength_nm: Number.isFinite(Number(state.timeChangeMSData.wavelength)) ? Number(state.timeChangeMSData.wavelength) : null,
        x_offset_step: overlap ? 0 : offsetConfig.xOffsetStep,
        y_offset_step: overlap ? 0 : offsetConfig.yOffsetStep,
        title: overlap ? offsetConfig.overlapTitle : offsetConfig.exportTitle,
        x_label: offsetConfig.xTitle,
        y_label: overlap ? offsetConfig.yTitle.replace(/ \+ offset$/, '') : offsetConfig.yTitle,
      },
    });
    const blob = await backendResponseToBlob(response);
    const filename = getFilenameFromContentDisposition(
      response.headers.get('content-disposition'),
      `${sanitizeFilename(exportFilenameBase)}.${format}`
    );
    downloadBlob(blob, filename);
    toast(`Exported ${String(format || '').toUpperCase()}`, 'success');
  } catch (err) {
    toast(`Export failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

async function exportTimeChangeTICPdf() {
  if (getTimeChangeSignalKind() !== 'tic') {
    const generated = await runTimeChangeMS('tic');
    if (!generated) return;
  }
  await exportTimeChangeOffset('pdf');
}

async function exportTimeChangeEICPdf() {
  const requested = getTimeChangeEICSettings();
  if (!requested) {
    toast('Enter a valid positive m/z value for Time Change EIC', 'warning');
    return;
  }
  const current = state.timeChangeMSData;
  const matchesCurrent = current?.kind === 'eic'
    && Math.abs(Number(current.targetMz) - requested.mz) < 1e-9
    && current.ionMode === requested.ionMode
    && Math.abs(Number(current.mzWindow) - requested.mzWindow) < 1e-9
    && Number(current.smoothing) === requested.smoothing;
  if (!matchesCurrent) {
    const generated = await runTimeChangeMS('eic');
    if (!generated) return;
  }
  await exportTimeChangeOffset('pdf');
}

async function exportTimeChangeEICNamesPdf() {
  const requested = getTimeChangeEICSettings();
  if (!requested) {
    toast('Enter a valid positive m/z value for Time Change EIC', 'warning');
    return;
  }
  const current = state.timeChangeMSData;
  const matchesCurrent = current?.kind === 'eic'
    && Math.abs(Number(current.targetMz) - requested.mz) < 1e-9
    && current.ionMode === requested.ionMode
    && Math.abs(Number(current.mzWindow) - requested.mzWindow) < 1e-9
    && Number(current.smoothing) === requested.smoothing;
  if (!matchesCurrent) {
    const generated = await runTimeChangeMS('eic');
    if (!generated) return;
  }
  await exportTimeChangeOffset('pdf', { traceLabels: true });
}

async function exportTimeChangeUVPdf() {
  const wavelength = await resolveTimeChangeUvWavelength();
  if (!Number.isFinite(wavelength)) {
    toast('Select a shared UV wavelength first', 'warning');
    return;
  }
  const current = state.timeChangeMSData;
  const matchesCurrent = current?.kind === 'uv'
    && Math.abs(Number(current.wavelength) - wavelength) < 1e-9;
  if (!matchesCurrent) {
    const generated = await runTimeChangeMS('uv');
    if (!generated) return;
  }
  await exportTimeChangeOffset('pdf');
}

async function exportTimeChangeSummedMassPdf() {
  if (getTimeChangeSignalKind() !== 'ms' || !state.timeChangeMSData) {
    const generated = await runTimeChangeMS('ms');
    if (!generated) return;
  }
  await exportTimeChangeOffset('pdf');
}

// ===== Report Export Tab =====
function initReportExport() {
  document.getElementById('btn-export-session-json').addEventListener('click', exportSessionJSON);
  document.getElementById('btn-export-report-summary-csv').addEventListener('click', exportReportSummaryCSV);
  document.getElementById('btn-export-report-pdf').addEventListener('click', exportReportPDF);
  const sampleSelect = document.getElementById('report-sample-select');
  if (sampleSelect) sampleSelect.addEventListener('change', renderReportSummary);
  const includeUv = document.getElementById('report-include-uv');
  if (includeUv) includeUv.addEventListener('change', renderReportSummary);
  const includeDeconv = document.getElementById('report-include-deconv');
  if (includeDeconv) includeDeconv.addEventListener('change', renderReportSummary);
}

function renderReportSummary() {
  const container = document.getElementById('report-summary');
  if (!container) return;

  const hasAnyAnalysis = Boolean(
    state.singleSampleData ||
    state.eicBatchData ||
    state.deconvResults ||
    state.batchDeconvData ||
    state.progressionData ||
    state.timeChangeMSData ||
    state.masscalcData
  );

  if (!hasAnyAnalysis) {
    container.innerHTML = '';
    setReportEmptyState(true);
    return;
  }
  setReportEmptyState(false);

  const reportSamplePath = getCurrentReportSamplePath();
  const reportSample = state.selectedFiles.find((f) => f.path === reportSamplePath);
  const includeUv = document.getElementById('report-include-uv')?.checked ?? true;
  const includeDeconv = document.getElementById('report-include-deconv')?.checked ?? true;

  const lines = [];
  lines.push(`<p><strong>Report sample:</strong> ${reportSample ? escapeHtml(reportSample.name) : 'not selected'}</p>`);
  lines.push(`<p><strong>Report options:</strong> UV ${includeUv ? 'included' : 'excluded'}, Deconvolution ${includeDeconv ? 'included' : 'excluded'}</p>`);
  lines.push(`<p><strong>Selected samples:</strong> ${state.selectedFiles.length}</p>`);
  lines.push(`<p><strong>Single sample analysis:</strong> ${state.singleSampleData ? 'ready' : 'not run'}</p>`);
  lines.push(`<p><strong>Area calculation:</strong> ${state.eicBatchData ? 'ready' : 'not run'}</p>`);
  lines.push(`<p><strong>Deconvolution:</strong> ${state.deconvResults ? 'ready' : 'not run'}</p>`);
  lines.push(`<p><strong>Batch deconvolution:</strong> ${state.batchDeconvData ? 'ready' : 'not run'}</p>`);
  lines.push(`<p><strong>Time progression:</strong> ${state.progressionData ? 'ready' : 'not run'}</p>`);
  lines.push(`<p><strong>Time Change:</strong> ${state.timeChangeMSData ? 'ready' : 'not run'}</p>`);
  container.innerHTML = lines.join('');
}

function exportSessionJSON() {
  const payload = {
    exported_at: new Date().toISOString(),
    reference_ion_exclusions: Object.fromEntries(Object.entries(state.loadedSamples)
      .filter(([,meta])=>meta.qtof?.reference_filter).map(([path,meta])=>[path,meta.qtof.reference_filter])),
    selected_files: state.selectedFiles,
    mz_targets: state.mzTargets,
    analyses: {
      single_sample: state.singleSampleData,
      uptake_assay: state.uptakeAssayData ? { ...state.uptakeAssayData, assignments: state.uptakeAssayEntries } : null,
      progression: state.progressionData,
      area_calculation: state.eicBatchData,
      eic_batch: state.eicBatchData,
      deconvolution: state.deconvResults,
      batch_deconvolution: state.batchDeconvData,
      time_change: getTimeChangeSessionData(),
    },
  };
  downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), 'lcms_session_report.json');
  toast('Session JSON exported', 'success');
}

function exportReportSummaryCSV() {
  const rows = [['Section', 'Status', 'Detail']];
  rows.push(['Selected Samples', state.selectedFiles.length > 0 ? 'ok' : 'empty', String(state.selectedFiles.length)]);
  rows.push(['Single Sample', state.singleSampleData ? 'ok' : 'not_run', '']);
  rows.push(['Area Calculation', state.eicBatchData ? 'ok' : 'not_run', state.eicBatchData ? `${(state.eicBatchData.targets || []).length} signals` : '']);
  rows.push(['Deconvolution', state.deconvResults ? 'ok' : 'not_run', state.deconvResults ? `${(state.deconvResults.components || []).length} components` : '']);
  rows.push(['Batch Deconvolution', state.batchDeconvData ? 'ok' : 'not_run', state.batchDeconvData ? `${(state.batchDeconvData.samples || []).length} samples` : '']);
  rows.push(['Time Progression', state.progressionData ? 'ok' : 'not_run', '']);
  rows.push(['Time Change', state.timeChangeMSData ? 'ok' : 'not_run', state.timeChangeMSData ? `${(state.timeChangeMSData.spectra || []).length} traces` : '']);

  const csv = rows.map(r => r.join(',')).join('\n');
  downloadBlob(new Blob([csv], { type: 'text/csv' }), 'lcms_report_summary.csv');
  toast('Report summary CSV exported', 'success');
}

function getCurrentReportSamplePath() {
  const explicit = document.getElementById('report-sample-select')?.value;
  if (explicit) return explicit;

  const single = document.getElementById('single-sample-select')?.value;
  if (single) return single;

  const deconv = document.getElementById('deconv-sample-select')?.value;
  if (deconv) return deconv;

  return state.selectedFiles.length > 0 ? state.selectedFiles[0].path : '';
}

function getReportSettingsPayload() {
  const uvWavelengths = getSelectedWavelengths();
  const colors = {
    initial: document.getElementById('color-initial')?.value || '#808080',
    mid: document.getElementById('color-mid')?.value || '#1f77b4',
    final: document.getElementById('color-final')?.value || '#d62728',
  };
  const labels = {
    title_single: document.getElementById('label-single-title')?.value || 'Sample: {name}',
    title_progression: document.getElementById('label-prog-title')?.value || 'Time Progression Analysis',
    x_label: document.getElementById('label-x-axis')?.value || 'Time (min)',
    y_label_uv: document.getElementById('label-uv-y')?.value || 'UV {wavelength}nm (mAU)',
    y_label_tic: document.getElementById('label-tic-y')?.value || 'TIC Intensity',
    y_label_eic: document.getElementById('label-eic-y')?.value || 'EIC Intensity',
    panel_title_uv: document.getElementById('label-uv-panel')?.value || 'UV Chromatogram ({wavelength} nm)',
    panel_title_tic: document.getElementById('label-tic-panel')?.value || 'Total Ion Chromatogram (TIC)',
    panel_title_eic: document.getElementById('label-eic-panel')?.value || 'EIC m/z {mz} (±{window})',
  };

  return {
    uv_wavelengths: uvWavelengths,
    uv_smoothing: parseInt(document.getElementById('uv-smoothing')?.value) || 0,
    eic_smoothing: parseInt(document.getElementById('eic-smoothing')?.value) || 0,
    line_width: parseFloat(document.getElementById('line-width')?.value) || 0.8,
    show_grid: !!document.getElementById('show-grid')?.checked,
    deconv_x_min_da: parseFloat(document.getElementById('mass-axis-min')?.value) || 1000.0,
    deconv_x_max_da: parseFloat(document.getElementById('mass-axis-max')?.value) || 50000.0,
    colors,
    labels,
  };
}

function getFilenameFromContentDisposition(disposition, fallback) {
  if (!disposition) return fallback;
  const starMatch = disposition.match(/filename\\*=UTF-8''([^;]+)/i);
  if (starMatch && starMatch[1]) {
    try {
      return decodeURIComponent(starMatch[1].replace(/["']/g, ''));
    } catch (_) {
      return starMatch[1].replace(/["']/g, '');
    }
  }
  const match = disposition.match(/filename=\"?([^\";]+)\"?/i);
  return match && match[1] ? match[1] : fallback;
}

async function exportReportPDF() {
  const samplePath = getCurrentReportSamplePath();
  if (!samplePath) {
    toast('Select a sample for report export', 'warning');
    return;
  }

  const includeUv = document.getElementById('report-include-uv')?.checked ?? true;
  const includeDeconv = document.getElementById('report-include-deconv')?.checked ?? true;
  const payload = {
    path: samplePath,
    include_uv: includeUv,
    include_deconv: includeDeconv,
    app_version: getAppVersionLabel(),
    settings: getReportSettingsPayload(),
  };

  if (includeDeconv) {
    payload.deconv_parameters = getCurrentDeconvolutionParameters(samplePath);

    const deconvSamplePath = document.getElementById('deconv-sample-select')?.value || '';
    const currentTimeRange = getCurrentDeconvolutionTimeRange();
    const sameSampleAsDeconv = deconvSamplePath === samplePath;
    const currentSignature = (sameSampleAsDeconv && currentTimeRange)
      ? JSON.stringify(buildDeconvolutionRequest(samplePath, currentTimeRange[0], currentTimeRange[1]))
      : '';

    if (sameSampleAsDeconv && currentTimeRange) {
      payload.deconv_time_range = currentTimeRange;
    }

    if (
      sameSampleAsDeconv
      && currentSignature
      && currentSignature === state.deconvAutoRunSignature
      && state.deconvResults
      && Array.isArray(state.deconvResults.components)
    ) {
      payload.deconv_results = state.deconvResults.components;
      if (!payload.deconv_time_range) {
        const tr = state.deconvTimeRange || state.deconvResults.time_range;
        if (Array.isArray(tr) && tr.length === 2) {
          payload.deconv_time_range = tr;
        }
      }
    }
  }

  const sampleName = (state.selectedFiles.find((f) => f.path === samplePath)?.name || samplePath.split('/').pop() || 'sample');
  const dateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const fallbackFilename = `${sanitizeFilename(sampleName)}_report_${dateStamp}.pdf`;

  showLoading('Generating report PDF...');
  try {
    const response = await api.exportReportPdf(payload);
    const blob = await response.blob();
    const disposition = response.headers.get('content-disposition');
    const filename = getFilenameFromContentDisposition(disposition, fallbackFilename);
    downloadBlob(blob, filename);
    toast('Report PDF exported', 'success');
  } catch (err) {
    toast(`Report PDF failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

// ===== Mass Calculator Tab =====
const AA_MASSES = {
  G: 57.0519, A: 71.0788, V: 99.1326, L: 113.1594, I: 113.1594,
  P: 97.1167, F: 147.1766, W: 186.2132, M: 131.1926, S: 87.0782,
  T: 101.1051, C: 103.1388, Y: 163.1760, H: 137.1411, D: 115.0886,
  E: 129.1155, N: 114.1038, Q: 128.1307, K: 128.1741, R: 156.1875,
};

const WATER_MASS = 18.01524;
const AA_MONO_MASSES = {
  A: 71.037113805,
  R: 156.10111105,
  N: 114.04292747,
  D: 115.026943065,
  C: 103.009184505,
  E: 129.042593135,
  Q: 128.05857754,
  G: 57.021463735,
  H: 137.058911875,
  I: 113.084064015,
  L: 113.084064015,
  K: 128.09496305,
  M: 131.040484645,
  F: 147.068413945,
  P: 97.052763875,
  S: 87.032028435,
  T: 101.047678505,
  W: 186.07931298,
  Y: 163.063328575,
  V: 99.068413945,
};
const WATER_MONO_MASS = 18.010564684;
const DEFAULT_SEQUENCE_MOD_SEQUENCE =
  'MPSKGEELFTGVVPILVELDGDVNGHKFSVRGEGEGDATNGKLTLKFICTTGKLPVPWPTLVTTLTYGVQCFSRYPDHMKRHDFFKSAMPEGYVQERTISFKDDGTYKTRAEVKFEGDTLVNRIELKGIDFKEDGNILGHKLEYNFNSH*VYITADKQKNGIKANFKIRHNVEDGSVQLADHYQQNTPIGDGPVLLPDNHYLSTQSVLSKDPNEKRDHMVLLEFVTAAGITHGMDELYKGSHHHHHH*';
const DEFAULT_SEQUENCE_MOD_SELECTED_INDEX = 149;
const DEFAULT_SEQUENCE_MOD_SELECTED_INDICES = [DEFAULT_SEQUENCE_MOD_SELECTED_INDEX];
const SEQUENCE_MOD_LINE_LENGTH = 50;
const SEQUENCE_MOD_GROUP_SIZE = 5;
const RESIDUE_LABELS = {
  A: 'Ala',
  R: 'Arg',
  N: 'Asn',
  D: 'Asp',
  C: 'Cys',
  E: 'Glu',
  Q: 'Gln',
  G: 'Gly',
  H: 'His',
  I: 'Ile',
  L: 'Leu',
  K: 'Lys',
  M: 'Met',
  F: 'Phe',
  P: 'Pro',
  S: 'Ser',
  T: 'Thr',
  W: 'Trp',
  Y: 'Tyr',
  V: 'Val',
  '*': 'Stop',
};
const HYDROGEN_ATOM_AVG_MASS = 1.00794;
const HYDROGEN_ATOM_MONO_MASS = 1.00782503223;
const FP_MATURATION_MODELS = {
  'gfp-like': {
    label: 'GFP-like chromophore maturation',
    shortLabel: 'GFP-like maturation',
    averageDelta: -(WATER_MASS + (2 * HYDROGEN_ATOM_AVG_MASS)),
    monoDelta: -(WATER_MONO_MASS + (2 * HYDROGEN_ATOM_MONO_MASS)),
    description: 'Cyclization, dehydration, and oxidation of the canonical fluorescent-protein chromophore.',
  },
  'red-fp': {
    label: 'Red fluorescent protein maturation',
    shortLabel: 'Red FP maturation',
    averageDelta: -(WATER_MASS + (4 * HYDROGEN_ATOM_AVG_MASS)),
    monoDelta: -(WATER_MONO_MASS + (4 * HYDROGEN_ATOM_MONO_MASS)),
    description: 'Acylimine-forming red-FP maturation with one additional oxidation relative to the GFP-like chromophore.',
  },
};
const SEQUENCE_MOD_AUTO_CHEMISTRY = {
  label: 'Automatic residue insertion correction',
  shortLabel: 'Auto -H2O',
  averageDelta: -WATER_MASS,
  monoDelta: -WATER_MONO_MASS,
  description: 'Automatically subtract water so a free amino-acid-like precursor is converted into the inserted residue mass used inside the protein chain.',
};

const KNOWN_MODS = {
  'Oxidation (+O)': 15.999,
  Acetylation: 42.011,
  Phosphorylation: 79.966,
  Methylation: 14.016,
  'Met loss (-M)': -131.040,
  'Met loss + Acetyl': -89.030,
  Atto488: 572.0,
  'Ubiquitin GG': 114.043,
  'Disulfide (-2H)': -2.016,
  Deamidation: 0.984,
  'Na adduct': 21.982,
  'K adduct': 37.956,
  Glucuronidation: 176.032,
  'Formic acid adduct': 46.005,
  'TFA adduct': 113.993,
  'Unknown mod (x1)': 251.30,
  'Unknown mod (x2)': 502.60,
  'Unknown mod (x3)': 753.90,
};

const DECONV_RANK_COLORS = [
  '#2ca02c', '#1f77b4', '#ff7f0e', '#d62728', '#9467bd',
  '#8c564b', '#e377c2', '#7f7f7f', '#bcbd22', '#17becf',
];
const DEFAULT_SEQUENCE_MOD_REFERENCE = DEFAULT_SEQUENCE_MOD_SEQUENCE.replace(/\*/g, '');
const DEFAULT_GFP_CHROMOPHORE_START = (() => {
  for (let i = 0; i < DEFAULT_SEQUENCE_MOD_REFERENCE.length - 2; i += 1) {
    const triad = DEFAULT_SEQUENCE_MOD_REFERENCE.slice(i, i + 3);
    if (/^[A-Z]YG$/.test(triad)) return i;
  }
  return 65;
})();
const GFP_REFERENCE_SIMILARITY_THRESHOLD = 0.8;
const GFP_CHROMOPHORE_LOCAL_SIMILARITY_THRESHOLD = 0.55;
const SEQUENCE_MOD_SMILES_HELP_TEXT = 'Use the drawn or pasted structure as the replacement residue for the active selected site. A peptide-style residue insertion correction of -H2O is applied automatically for custom replacement residues.';

// ===== Protein Modification Mass Tab =====
function getSequenceModReplacementMode() {
  const selected = document.querySelector('input[name="seqmod-replacement-mode"]:checked');
  if (selected) {
    return selected.value === 'custom' ? 'custom' : 'standard';
  }
  return state.sequenceModReplacementMode === 'custom' ? 'custom' : 'standard';
}

function createSequenceModCustomEntry() {
  return {
    label: 'Custom residue',
    mass: '0',
    smiles: '',
    smilesResult: null,
  };
}

function getSequenceModCustomEntry(index) {
  const existing = state.sequenceModCustomMods?.[String(index)];
  return existing
    ? { ...createSequenceModCustomEntry(), ...existing }
    : createSequenceModCustomEntry();
}

function setSequenceModCustomEntry(index, entry) {
  const key = String(index);
  const normalized = {
    ...createSequenceModCustomEntry(),
    ...(entry || {}),
  };
  state.sequenceModCustomMods = {
    ...(state.sequenceModCustomMods || {}),
    [key]: normalized,
  };
  return normalized;
}

function patchSequenceModCustomEntry(index, patch) {
  return setSequenceModCustomEntry(index, {
    ...getSequenceModCustomEntry(index),
    ...(patch || {}),
  });
}

function ensureSequenceModCustomEntry(index) {
  return setSequenceModCustomEntry(index, getSequenceModCustomEntry(index));
}

function normalizeSequenceModSelectedIndices(sequenceLength) {
  const maxLength = Math.max(0, Number(sequenceLength) || 0);
  const raw = Array.isArray(state.sequenceModSelectedIndices) ? state.sequenceModSelectedIndices : [];
  const seen = new Set();
  const normalized = raw
    .map((value) => Number.parseInt(value, 10))
    .filter((value) => Number.isInteger(value) && value >= 0 && value < maxLength && !seen.has(value) && seen.add(value))
    .sort((a, b) => a - b);
  state.sequenceModSelectedIndices = normalized;

  let active = Number.isInteger(state.sequenceModActiveIndex) ? state.sequenceModActiveIndex : -1;
  if (!normalized.includes(active)) {
    active = normalized.length > 0 ? normalized[normalized.length - 1] : -1;
  }
  state.sequenceModActiveIndex = active;

  const nextCustomMods = {};
  Object.entries(state.sequenceModCustomMods || {}).forEach(([key, value]) => {
    const index = Number.parseInt(key, 10);
    if (!Number.isInteger(index) || index < 0 || index >= maxLength) return;
    nextCustomMods[String(index)] = {
      ...createSequenceModCustomEntry(),
      ...(value || {}),
    };
  });
  state.sequenceModCustomMods = nextCustomMods;

  return normalized;
}

function summarizeSequenceModTokens(tokens, maxVisible = 4) {
  const values = (Array.isArray(tokens) ? tokens : []).filter(Boolean);
  if (values.length === 0) return 'none';
  if (values.length <= maxVisible) return values.join(', ');
  return `${values.slice(0, maxVisible).join(', ')} +${values.length - maxVisible} more`;
}

function formatSequenceModSiteBaseToken(site) {
  return site ? `${site.originalResidue}${site.position}` : 'none';
}

function formatSequenceModSiteChangeToken(site) {
  if (!site) return 'None';
  if (site.hasCustomReplacement) {
    return `${site.originalResidue}${site.position}->${site.effectiveReplacementLabel}`;
  }
  if (site.replacementMode === 'standard' && site.canonicalReplacementResidue && site.canonicalReplacementResidue !== site.originalResidue) {
    return `${site.originalResidue}${site.position}${site.canonicalReplacementResidue}`;
  }
  return formatSequenceModSiteBaseToken(site);
}

function buildSequenceModSelectionChipText(context) {
  if (!context?.sequence || context.selectedSiteCount === 0) {
    return 'Selected sites: none';
  }
  const activeLabel = context.activeSite ? formatSequenceModSiteBaseToken(context.activeSite) : 'none';
  return `Selected sites: ${context.selectedSiteLabel} | Active: ${activeLabel}`;
}

function getSequenceModGlobalSmilesStatus(context) {
  if (!context?.sequence || context.selectedSiteCount === 0) {
    return {
      message: 'Select one or more residues in the viewer to create custom modification inputs.',
      tone: 'muted',
    };
  }
  if (context.activeSite?.smilesResult) {
    return buildSequenceModCustomEntryStatus(context.activeSite);
  }
  return {
    message: `Active site ${formatSequenceModSiteBaseToken(context.activeSite)}. ${SEQUENCE_MOD_SMILES_HELP_TEXT}`,
    tone: 'muted',
  };
}

function buildSequenceModCustomEntryStatus(site) {
  if (!site) {
    return {
      message: SEQUENCE_MOD_SMILES_HELP_TEXT,
      tone: 'muted',
    };
  }
  if (site.smilesResult) {
    const chargeNote = site.smilesResult.netCharge !== 0
      ? ` | normalized from formal charge ${site.smilesResult.netCharge > 0 ? `+${site.smilesResult.netCharge}` : String(site.smilesResult.netCharge)}`
      : '';
    const insertionNote = site.residueInsertionMessage ? ` | ${site.residueInsertionMessage}` : '';
    return {
      message: `${site.smilesResult.formula || 'Formula n/a'} | Average ${site.rawCustomResidueAverageMass.toFixed(5)} Da | Monoisotopic ${site.rawCustomResidueMonoMass.toFixed(5)} Da${chargeNote}${insertionNote}`,
      tone: 'success',
    };
  }
  if (Math.abs(site.rawCustomResidueAverageMass) > 0.0000001) {
    return {
      message: `${site.customResidueLabel} manual mass loaded: ${site.rawCustomResidueAverageMass.toFixed(5)} Da average. The monoisotopic value is approximated from the entered residue mass.`,
      tone: 'muted',
    };
  }
  return {
    message: `Site ${formatSequenceModSiteBaseToken(site)} is selected. Paste SMILES, draw a residue, or enter a residue mass to change this site.`,
    tone: 'muted',
  };
}

function applySequenceModToneToElement(el, tone) {
  if (!el) return;
  if (tone === 'error') {
    el.style.color = 'var(--danger)';
  } else if (tone === 'success') {
    el.style.color = 'var(--success)';
  } else {
    el.style.color = 'var(--text-muted)';
  }
}

function syncSequenceModCustomEntryStatusElement(index, context = null) {
  const el = document.querySelector(`.sequence-mod-custom-entry-status[data-index="${index}"]`);
  if (!el) return;
  const resolvedContext = context || getSequenceModContext();
  const site = (resolvedContext.siteEdits || []).find((item) => item.index === index);
  const status = buildSequenceModCustomEntryStatus(site);
  el.textContent = status.message;
  applySequenceModToneToElement(el, status.tone);
}

function syncSequenceModReplacementModeUI() {
  const mode = getSequenceModReplacementMode();
  state.sequenceModReplacementMode = mode;

  const standardPanel = document.getElementById('seqmod-standard-panel');
  const customPanel = document.getElementById('seqmod-custom-panel');
  const replacementSelect = document.getElementById('seqmod-replacement-residue');

  if (standardPanel) standardPanel.classList.toggle('hidden', mode !== 'standard');
  if (customPanel) {
    customPanel.classList.toggle('hidden', mode !== 'custom');
    customPanel.querySelectorAll('input, button, textarea, select').forEach((el) => {
      el.disabled = mode !== 'custom';
    });
  }
  if (replacementSelect) replacementSelect.disabled = mode !== 'standard';

  document.querySelectorAll('.sequence-mod-mode-card').forEach((card) => {
    const cardMode = card.dataset.mode === 'custom' ? 'custom' : 'standard';
    card.classList.toggle('is-active', cardMode === mode);
  });
}

function setSequenceModReplacementMode(mode, { render = true } = {}) {
  const normalized = mode === 'custom' ? 'custom' : 'standard';
  state.sequenceModReplacementMode = normalized;
  document.querySelectorAll('input[name="seqmod-replacement-mode"]').forEach((input) => {
    input.checked = input.value === normalized;
  });
  syncSequenceModReplacementModeUI();
  if (render) renderSequenceModTool();
}

function focusSequenceModSite(index, { addIfMissing = true, renderCustomEditors = true } = {}) {
  if (!Number.isInteger(index) || index < 0) return;
  const current = Array.isArray(state.sequenceModSelectedIndices) ? [...state.sequenceModSelectedIndices] : [];
  if (!current.includes(index) && addIfMissing) {
    current.push(index);
    current.sort((a, b) => a - b);
    state.sequenceModSelectedIndices = current;
    ensureSequenceModCustomEntry(index);
  }
  state.sequenceModActiveIndex = index;
  renderSequenceModTool({ renderCustomEditors });
}

function removeSequenceModSelectedSite(index, { render = true } = {}) {
  if (!Number.isInteger(index)) return;
  const current = Array.isArray(state.sequenceModSelectedIndices) ? state.sequenceModSelectedIndices : [];
  state.sequenceModSelectedIndices = current.filter((value) => value !== index);
  if (state.sequenceModActiveIndex === index) {
    const next = state.sequenceModSelectedIndices;
    state.sequenceModActiveIndex = next.length > 0 ? next[next.length - 1] : -1;
  }
  if (render) renderSequenceModTool();
}

function renderSequenceModCustomEditors(context) {
  const container = document.getElementById('seqmod-custom-list');
  if (!container) return;

  if (!context?.sequence || context.selectedSiteCount === 0) {
    container.innerHTML = '<p class="placeholder-msg">Select one or more residues in the viewer to create custom modification inputs.</p>';
    const status = getSequenceModGlobalSmilesStatus(context);
    setSequenceModSmilesResult(status.message, status.tone);
    return;
  }

  container.innerHTML = context.siteEdits.map((site) => {
    const status = buildSequenceModCustomEntryStatus(site);
    const isActive = site.index === context.activeIndex;
    return `
      <div class="sequence-mod-custom-entry${isActive ? ' is-active' : ''}" data-index="${site.index}">
        <div class="sequence-mod-custom-entry-header">
          <div>
            <div class="sequence-mod-custom-entry-title">Site ${escapeHtml(formatSequenceModSiteBaseToken(site))}</div>
            <div class="sequence-mod-custom-entry-subtitle">${escapeHtml(describeResidue(site.originalResidue))} at position ${site.position}${isActive ? ' | active editor' : ''}</div>
          </div>
          <div class="sequence-mod-custom-entry-actions">
            <button type="button" class="btn btn-sm btn-seqmod-clear-site" data-index="${site.index}">Clear</button>
            <button type="button" class="btn btn-sm btn-seqmod-remove-site" data-index="${site.index}">Remove Site</button>
          </div>
        </div>
        <div class="molecule-tools-row">
          <label class="sequence-mod-inline-label">Custom Residue Label
            <input type="text" class="seqmod-custom-label-input" data-index="${site.index}" value="${escapeAttr(site.customResidueLabel)}" placeholder="e.g. BocK, AzF, custom ncAA">
          </label>
          <label class="sequence-mod-inline-label">Custom Residue Mass Input (Da)
            <input type="number" class="seqmod-custom-mass-input" data-index="${site.index}" value="${escapeAttr(site.customMassInput)}" step="0.00001">
          </label>
        </div>
        <div class="molecule-tools-row">
          <label class="sequence-mod-smiles-label">SMILES For Custom Replacement Residue
            <input type="text" class="seqmod-custom-smiles-input" data-index="${site.index}" spellcheck="false" value="${escapeAttr(site.smilesInput)}" placeholder="Paste the custom residue or precursor you want to insert at this site">
          </label>
          <button type="button" class="btn btn-sm btn-primary btn-seqmod-use-site-smiles" data-index="${site.index}">Use SMILES</button>
        </div>
        <div class="sequence-mod-custom-entry-status" data-index="${site.index}">${escapeHtml(status.message)}</div>
      </div>
    `;
  }).join('');

  const status = getSequenceModGlobalSmilesStatus(context);
  setSequenceModSmilesResult(status.message, status.tone);
}

function initSequenceModTool() {
  const sequenceInput = document.getElementById('seqmod-sequence-input');
  const loadDefaultBtn = document.getElementById('btn-seqmod-load-default');
  const replacementModeInputs = Array.from(document.querySelectorAll('input[name="seqmod-replacement-mode"]'));
  const replacementSelect = document.getElementById('seqmod-replacement-residue');
  const maturationSelect = document.getElementById('seqmod-maturation-mode');
  const sketcherToggleBtn = document.getElementById('btn-seqmod-toggle-sketcher');
  const useDrawnBtn = document.getElementById('btn-seqmod-use-drawn');
  const viewer = document.getElementById('seqmod-sequence-viewer');
  const customList = document.getElementById('seqmod-custom-list');

  if (sequenceInput && !sequenceInput.value.trim()) {
    sequenceInput.value = DEFAULT_SEQUENCE_MOD_SEQUENCE;
  }
  if (replacementSelect && !replacementSelect.value) {
    replacementSelect.value = 'K';
  }
  state.sequenceModSelectedIndices = DEFAULT_SEQUENCE_MOD_SELECTED_INDICES.slice();
  state.sequenceModActiveIndex = DEFAULT_SEQUENCE_MOD_SELECTED_INDEX;
  if (replacementModeInputs.length > 0) {
    const desiredMode = state.sequenceModReplacementMode === 'custom' ? 'custom' : 'standard';
    replacementModeInputs.forEach((input) => {
      input.checked = input.value === desiredMode;
    });
  }
  syncSequenceModReplacementModeUI();

  if (loadDefaultBtn) {
    loadDefaultBtn.addEventListener('click', () => loadDefaultSequenceModSequence());
  }
  replacementModeInputs.forEach((input) => {
    input.addEventListener('change', () => {
      if (input.checked) setSequenceModReplacementMode(input.value);
    });
  });
  if (sequenceInput) {
    sequenceInput.addEventListener('input', () => {
      renderSequenceModTool();
    });
  }
  [replacementSelect, maturationSelect].forEach((el) => {
    if (!el) return;
    el.addEventListener('input', () => renderSequenceModTool({ renderCustomEditors: false }));
    el.addEventListener('change', () => renderSequenceModTool({ renderCustomEditors: false }));
  });
  if (sketcherToggleBtn) sketcherToggleBtn.addEventListener('click', () => toggleSequenceModSketcher());
  if (useDrawnBtn) useDrawnBtn.addEventListener('click', () => useDrawnStructureForSequenceMod());

  if (viewer) {
    viewer.addEventListener('click', (event) => {
      const btn = event.target.closest('.sequence-mod-residue');
      if (!btn) return;
      const idx = Number.parseInt(btn.dataset.index, 10);
      if (!Number.isFinite(idx)) return;
      if ((event.metaKey || event.ctrlKey || event.altKey) && state.sequenceModSelectedIndices.includes(idx)) {
        removeSequenceModSelectedSite(idx);
        return;
      }
      focusSequenceModSite(idx, { addIfMissing: true, renderCustomEditors: true });
    });
  }

  if (customList) {
    customList.addEventListener('focusin', (event) => {
      const entry = event.target.closest('.sequence-mod-custom-entry');
      if (!entry) return;
      const idx = Number.parseInt(entry.dataset.index, 10);
      if (!Number.isFinite(idx) || idx === state.sequenceModActiveIndex) return;
      state.sequenceModActiveIndex = idx;
      renderSequenceModTool({ renderCustomEditors: false });
    });

    customList.addEventListener('click', (event) => {
      const actionEl = event.target.closest('[data-index]');
      const entry = event.target.closest('.sequence-mod-custom-entry');
      const rawIndex = actionEl?.dataset.index || entry?.dataset.index;
      const idx = Number.parseInt(rawIndex, 10);
      if (!Number.isFinite(idx)) return;

      state.sequenceModActiveIndex = idx;

      if (event.target.closest('.btn-seqmod-remove-site')) {
        removeSequenceModSelectedSite(idx);
        return;
      }
      if (event.target.closest('.btn-seqmod-clear-site')) {
        clearSequenceModExternalModification(idx);
        return;
      }
      if (event.target.closest('.btn-seqmod-use-site-smiles')) {
        applySequenceModSmilesMass('', idx);
        return;
      }
      if (entry && !event.target.closest('input, button, textarea, select')) {
        renderSequenceModTool({ renderCustomEditors: true });
      }
    });

    customList.addEventListener('keydown', (event) => {
      const smilesInput = event.target.closest('.seqmod-custom-smiles-input');
      if (!smilesInput || event.key !== 'Enter') return;
      event.preventDefault();
      const idx = Number.parseInt(smilesInput.dataset.index, 10);
      if (!Number.isFinite(idx)) return;
      applySequenceModSmilesMass('', idx);
    });

    customList.addEventListener('input', (event) => {
      const target = event.target;
      const index = Number.parseInt(target?.dataset?.index, 10);
      if (!Number.isFinite(index)) return;
      state.sequenceModActiveIndex = index;

      if (target.matches('.seqmod-custom-label-input')) {
        patchSequenceModCustomEntry(index, { label: target.value });
        renderSequenceModTool({ renderCustomEditors: false });
        syncSequenceModCustomEntryStatusElement(index);
        return;
      }

      if (target.matches('.seqmod-custom-mass-input')) {
        const current = getSequenceModCustomEntry(index);
        const nextMass = String(target.value ?? '');
        const parsedMass = Number.parseFloat(nextMass || '0');
        const smilesResult = current.smilesResult;
        const smilesMatchesMass = Boolean(
          smilesResult
          && Number.isFinite(smilesResult.normalizedAverageMass)
          && Number.isFinite(parsedMass)
          && Math.abs(parsedMass - smilesResult.normalizedAverageMass) < 0.0001
        );
        patchSequenceModCustomEntry(index, {
          mass: nextMass,
          smilesResult: smilesMatchesMass ? smilesResult : null,
        });
        renderSequenceModTool({ renderCustomEditors: false });
        syncSequenceModCustomEntryStatusElement(index);
        return;
      }

      if (target.matches('.seqmod-custom-smiles-input')) {
        const current = getSequenceModCustomEntry(index);
        const nextSmiles = String(target.value || '').trim();
        patchSequenceModCustomEntry(index, {
          smiles: nextSmiles,
          smilesResult: current.smilesResult && nextSmiles === current.smilesResult.smiles ? current.smilesResult : null,
        });
        renderSequenceModTool({ renderCustomEditors: false });
        syncSequenceModCustomEntryStatusElement(index);
      }
    });
  }

  renderSequenceModTool();
}

function loadDefaultSequenceModSequence() {
  const sequenceInput = document.getElementById('seqmod-sequence-input');
  const replacementSelect = document.getElementById('seqmod-replacement-residue');
  const maturationSelect = document.getElementById('seqmod-maturation-mode');

  if (sequenceInput) sequenceInput.value = DEFAULT_SEQUENCE_MOD_SEQUENCE;
  if (replacementSelect) replacementSelect.value = 'K';
  if (maturationSelect) maturationSelect.value = 'auto';
  state.sequenceModSelectedIndices = DEFAULT_SEQUENCE_MOD_SELECTED_INDICES.slice();
  state.sequenceModActiveIndex = DEFAULT_SEQUENCE_MOD_SELECTED_INDEX;
  state.sequenceModReplacementMode = 'standard';
  state.sequenceModCustomMods = {};
  setSequenceModReplacementMode('standard', { render: false });
  setSequenceModSmilesResult(SEQUENCE_MOD_SMILES_HELP_TEXT, 'muted');
  renderSequenceModTool();
  toast('Default GFP sequence loaded', 'success');
}

function setSequenceModStatus(message, tone = 'muted') {
  const el = document.getElementById('seqmod-sequence-status');
  if (!el) return;
  el.textContent = message;
  applySequenceModToneToElement(el, tone);
}

function setSequenceModSmilesResult(message, tone = 'muted') {
  const el = document.getElementById('seqmod-smiles-result');
  if (!el) return;
  el.textContent = message;
  applySequenceModToneToElement(el, tone);
}

function normalizeProteinSequenceInput(rawInput) {
  return String(rawInput || '')
    .toUpperCase()
    .replace(/[^A-Z*]/g, '');
}

function getResidueMass(residue, basis = 'average') {
  if (!residue || residue === '*') return 0;
  const table = basis === 'mono' ? AA_MONO_MASSES : AA_MASSES;
  const value = table[residue];
  return Number.isFinite(value) ? Number(value) : 0;
}

function describeResidue(residue) {
  if (!residue) return 'none';
  const label = RESIDUE_LABELS[residue] || 'Unknown';
  return residue === '*' ? '* (Stop)' : `${residue} (${label})`;
}

function computeProteinSequenceMass(sequence, basis = 'average') {
  const clean = normalizeProteinSequenceInput(sequence);
  if (!clean) {
    return { mass: 0, unknownResidues: [] };
  }

  const table = basis === 'mono' ? AA_MONO_MASSES : AA_MASSES;
  const water = basis === 'mono' ? WATER_MONO_MASS : WATER_MASS;
  let total = 0;
  let residueCount = 0;
  const unknownResidues = [];

  for (const residue of clean) {
    if (residue === '*') continue;
    const value = table[residue];
    if (Number.isFinite(value)) {
      total += Number(value);
      residueCount += 1;
    } else if (!unknownResidues.includes(residue)) {
      unknownResidues.push(residue);
    }
  }

  if (residueCount > 0) {
    total += water;
  }

  return { mass: total, unknownResidues };
}

function formatSignedMass(value, decimals = 2) {
  const num = Number(value || 0);
  const sign = num > 0 ? '+' : '';
  return `${sign}${num.toFixed(decimals)}`;
}

function applySequenceResidueReplacement(sequence, index, replacementResidue = '') {
  if (!sequence || !replacementResidue || index < 0 || index >= sequence.length) return sequence;
  return `${sequence.slice(0, index)}${replacementResidue}${sequence.slice(index + 1)}`;
}

function editedSequenceStartsWithMet(context) {
  return Boolean(context && context.startsWithMet);
}

function calculateSequenceEditDistance(a, b) {
  const left = String(a || '');
  const right = String(b || '');
  if (!left) return right.length;
  if (!right) return left.length;

  let previous = Array.from({ length: right.length + 1 }, (_, idx) => idx);
  for (let i = 1; i <= left.length; i++) {
    const current = [i];
    for (let j = 1; j <= right.length; j++) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + cost
      );
    }
    previous = current;
  }
  return previous[right.length];
}

function calculateSequenceSimilarity(a, b) {
  const left = String(a || '').replace(/\*/g, '');
  const right = String(b || '').replace(/\*/g, '');
  const maxLen = Math.max(left.length, right.length);
  if (!maxLen) return 0;
  const distance = calculateSequenceEditDistance(left, right);
  return Math.max(0, 1 - (distance / maxLen));
}

function findLikelyGfpChromophore(sequence) {
  const clean = String(sequence || '').replace(/\*/g, '');
  if (clean.length < 3) return null;

  const refStart = DEFAULT_GFP_CHROMOPHORE_START;
  const refWindowStart = Math.max(0, refStart - 10);
  const refWindowEnd = Math.min(DEFAULT_SEQUENCE_MOD_REFERENCE.length, refStart + 13);
  const refWindow = DEFAULT_SEQUENCE_MOD_REFERENCE.slice(refWindowStart, refWindowEnd);
  const leftSpan = refStart - refWindowStart;
  const rightSpan = refWindowEnd - (refStart + 3);
  let best = null;

  for (let i = 0; i < clean.length - 2; i += 1) {
    const triad = clean.slice(i, i + 3);
    if (!/^[A-Z]YG$/.test(triad)) continue;

    const queryWindowStart = Math.max(0, i - leftSpan);
    const queryWindowEnd = Math.min(clean.length, i + 3 + rightSpan);
    const queryWindow = clean.slice(queryWindowStart, queryWindowEnd);
    const localSimilarity = calculateSequenceSimilarity(queryWindow, refWindow);
    const shift = i - refStart;
    const score = localSimilarity - (Math.abs(shift) * 0.002);
    const matureStart = clean.startsWith('M') ? i : i + 1;

    const candidate = {
      triad,
      start: i,
      end: i + 2,
      rawStart: i + 1,
      rawEnd: i + 3,
      matureStart,
      matureEnd: matureStart + 2,
      shift,
      localSimilarity,
      score,
    };

    if (!best || candidate.score > best.score) {
      best = candidate;
    }
  }

  return best;
}

function detectAutoSequenceModMaturationModel(sequence) {
  if (!sequence) return null;
  const similarity = calculateSequenceSimilarity(sequence, DEFAULT_SEQUENCE_MOD_REFERENCE);
  const chromophoreCandidate = findLikelyGfpChromophore(sequence);
  if (chromophoreCandidate && (
    chromophoreCandidate.localSimilarity >= GFP_CHROMOPHORE_LOCAL_SIMILARITY_THRESHOLD
    || similarity >= GFP_REFERENCE_SIMILARITY_THRESHOLD
  )) {
    const shiftNote = chromophoreCandidate.shift === 0
      ? ''
      : ` Motif shift relative to the default GFP reference: ${chromophoreCandidate.shift > 0 ? '+' : ''}${chromophoreCandidate.shift} residues.`;
    const numberingNote = chromophoreCandidate.rawStart !== chromophoreCandidate.matureStart
      ? ` Entered-sequence numbering: ${chromophoreCandidate.rawStart}-${chromophoreCandidate.rawEnd}; after initiator-Met removal this corresponds to ${chromophoreCandidate.matureStart}-${chromophoreCandidate.matureEnd}.`
      : '';
    return {
      key: 'gfp-like',
      chromophoreTriad: chromophoreCandidate.triad,
      chromophoreStart: chromophoreCandidate.rawStart,
      chromophoreEnd: chromophoreCandidate.rawEnd,
      similarity,
      localSimilarity: chromophoreCandidate.localSimilarity,
      reason: `Auto-detected fluorescent-protein chromophore motif ${chromophoreCandidate.triad} at residues ${chromophoreCandidate.rawStart}-${chromophoreCandidate.rawEnd}. Local GFP-context similarity ${(chromophoreCandidate.localSimilarity * 100).toFixed(1)}%.${shiftNote}${numberingNote}`,
    };
  }
  if (similarity >= GFP_REFERENCE_SIMILARITY_THRESHOLD) {
    return {
      key: 'gfp-like',
      chromophoreTriad: chromophoreCandidate ? chromophoreCandidate.triad : '',
      chromophoreStart: chromophoreCandidate ? chromophoreCandidate.rawStart : null,
      chromophoreEnd: chromophoreCandidate ? chromophoreCandidate.rawEnd : null,
      similarity,
      reason: `Auto-detected GFP-like sequence by ${(similarity * 100).toFixed(1)}% similarity to the default GFP reference.`,
    };
  }
  return null;
}

function resolveSequenceModMaturation(sequence, requestedMode) {
  const mode = String(requestedMode || 'auto').trim().toLowerCase();
  if (mode === 'none') {
    return {
      key: 'none',
      label: 'No maturation model',
      shortLabel: 'No maturation',
      averageDelta: 0,
      monoDelta: 0,
      description: 'No fluorescent-protein maturation mass shift applied.',
      isAuto: false,
      reason: 'No maturation model applied.',
      applies: false,
    };
  }

  if (mode === 'auto') {
    const auto = detectAutoSequenceModMaturationModel(sequence);
    if (auto) {
      const model = FP_MATURATION_MODELS[auto.key];
      return {
        key: auto.key,
        label: model.label,
        shortLabel: model.shortLabel,
        averageDelta: model.averageDelta,
        monoDelta: model.monoDelta,
        description: model.description,
        isAuto: true,
        reason: auto.reason,
        applies: true,
      };
    }
	    return {
	      key: 'none',
	      label: 'No maturation model',
	      shortLabel: 'No maturation',
	      averageDelta: 0,
	      monoDelta: 0,
	      description: 'No fluorescent-protein maturation mass shift applied.',
	      isAuto: true,
	      reason: 'Auto mode did not detect a GFP-like chromophore motif with sufficiently GFP-like local context or >=80% similarity to the default GFP reference. Set the maturation model manually if needed.',
	      applies: false,
	    };
  }

  const model = FP_MATURATION_MODELS[mode] || FP_MATURATION_MODELS['gfp-like'];
  return {
    key: mode in FP_MATURATION_MODELS ? mode : 'gfp-like',
    label: model.label,
    shortLabel: model.shortLabel,
    averageDelta: model.averageDelta,
    monoDelta: model.monoDelta,
    description: model.description,
    isAuto: false,
    reason: `Manually applied ${model.label.toLowerCase()}.`,
    applies: true,
  };
}

function resolveSequenceModChemistry(hasCustomReplacement) {
  const applies = Boolean(hasCustomReplacement);
  const idleReason = 'No custom replacement residue mass was supplied, so no automatic residue correction was applied.';
  return {
    key: 'auto-minus-water',
    label: SEQUENCE_MOD_AUTO_CHEMISTRY.label,
    shortLabel: SEQUENCE_MOD_AUTO_CHEMISTRY.shortLabel,
    averageDelta: applies ? SEQUENCE_MOD_AUTO_CHEMISTRY.averageDelta : 0,
    monoDelta: applies ? SEQUENCE_MOD_AUTO_CHEMISTRY.monoDelta : 0,
    description: SEQUENCE_MOD_AUTO_CHEMISTRY.description,
    applies,
    reason: applies ? `${SEQUENCE_MOD_AUTO_CHEMISTRY.label} applied automatically.` : idleReason,
  };
}

function getSequenceModContext() {
  const sequenceInput = document.getElementById('seqmod-sequence-input');
  const replacementSelect = document.getElementById('seqmod-replacement-residue');
  const maturationSelect = document.getElementById('seqmod-maturation-mode');

  const sequence = normalizeProteinSequenceInput(sequenceInput?.value || '');
  const replacementMode = getSequenceModReplacementMode();
  const replacementResidue = String(replacementSelect?.value || '').trim().toUpperCase();
  const maturationMode = String(maturationSelect?.value || 'auto').trim().toLowerCase();

  const selectedIndices = normalizeSequenceModSelectedIndices(sequence.length);
  const activeIndex = state.sequenceModActiveIndex;
  const selectedIndexSet = new Set(selectedIndices);
  const baseAverage = computeProteinSequenceMass(sequence, 'average');
  const baseMono = computeProteinSequenceMass(sequence, 'mono');

  const siteEdits = selectedIndices.map((index) => {
    const originalResidue = sequence[index] || '';
    const originalAverageMass = getResidueMass(originalResidue, 'average');
    const originalMonoMass = getResidueMass(originalResidue, 'mono');
    const customEntry = getSequenceModCustomEntry(index);
    const customResidueLabel = String(customEntry.label || '').trim() || 'Custom residue';
    const customMassInput = String(customEntry.mass ?? '0');
    const customResidueMassAvgInput = Number.parseFloat(customMassInput || '0');
    const safeCustomResidueMassAvg = Number.isFinite(customResidueMassAvgInput) ? customResidueMassAvgInput : 0;
    const smilesInput = String(customEntry.smiles || '').trim();
    const rawSmilesResult = customEntry.smilesResult || null;
    const smilesMatch = Boolean(
      rawSmilesResult
      && Number.isFinite(rawSmilesResult.normalizedAverageMass)
      && Math.abs(safeCustomResidueMassAvg - rawSmilesResult.normalizedAverageMass) < 0.0001
    );
    const smilesResult = smilesMatch ? rawSmilesResult : null;
    const rawCustomResidueMonoMass = smilesResult
      ? Number(smilesResult.normalizedExactMass || 0)
      : safeCustomResidueMassAvg;
    const hasCustomReplacement = replacementMode === 'custom' && (
      smilesMatch
      || Math.abs(safeCustomResidueMassAvg) > 0.0000001
    );
    const chemistry = resolveSequenceModChemistry(hasCustomReplacement);
    const customResidueNetAverageMass = safeCustomResidueMassAvg + chemistry.averageDelta;
    const customResidueNetMonoMass = rawCustomResidueMonoMass + chemistry.monoDelta;
    const canonicalReplacementResidue = replacementMode === 'standard'
      ? (replacementResidue || originalResidue)
      : originalResidue;
    const canonicalReplacementAverageMass = getResidueMass(canonicalReplacementResidue, 'average');
    const canonicalReplacementMonoMass = getResidueMass(canonicalReplacementResidue, 'mono');
    const effectiveReplacementAverageMass = hasCustomReplacement ? customResidueNetAverageMass : canonicalReplacementAverageMass;
    const effectiveReplacementMonoMass = hasCustomReplacement ? customResidueNetMonoMass : canonicalReplacementMonoMass;
    const replacementDeltaAvg = hasCustomReplacement
      ? (effectiveReplacementAverageMass - originalAverageMass)
      : (replacementMode === 'standard' ? (canonicalReplacementAverageMass - originalAverageMass) : 0);
    const replacementDeltaMono = hasCustomReplacement
      ? (effectiveReplacementMonoMass - originalMonoMass)
      : (replacementMode === 'standard' ? (canonicalReplacementMonoMass - originalMonoMass) : 0);
    const displayedResidue = replacementMode === 'standard' ? (canonicalReplacementResidue || originalResidue) : originalResidue;
    const hasSiteEdit = hasCustomReplacement || (replacementMode === 'standard' && canonicalReplacementResidue !== originalResidue);
    const residueInsertionPossible = Boolean(smilesResult?.residueInsertionPossible);
    const residueInsertionMessage = String(smilesResult?.residueInsertionMessage || '').trim();
    const effectiveReplacementLabel = hasCustomReplacement
      ? customResidueLabel
      : describeResidue(canonicalReplacementResidue || originalResidue);

    return {
      index,
      position: index + 1,
      replacementMode,
      originalResidue,
      originalAverageMass,
      originalMonoMass,
      customResidueLabel,
      customMassInput,
      smilesInput,
      smilesResult,
      rawCustomResidueAverageMass: safeCustomResidueMassAvg,
      rawCustomResidueMonoMass,
      hasCustomReplacement,
      chemistry,
      customResidueNetAverageMass,
      customResidueNetMonoMass,
      canonicalReplacementResidue,
      effectiveReplacementLabel,
      effectiveReplacementAverageMass,
      effectiveReplacementMonoMass,
      replacementDeltaAvg,
      replacementDeltaMono,
      displayedResidue,
      hasSiteEdit,
      residueInsertionPossible,
      residueInsertionMessage,
    };
  });

  const activeSite = siteEdits.find((site) => site.index === activeIndex) || null;
  const editedSites = siteEdits.filter((site) => site.hasSiteEdit);
  const selectedSiteLabel = summarizeSequenceModTokens(siteEdits.map((site) => formatSequenceModSiteBaseToken(site)));
  const editedSiteLabel = editedSites.length > 0
    ? summarizeSequenceModTokens(editedSites.map((site) => formatSequenceModSiteChangeToken(site)))
    : 'None';
  const changeToken = editedSites.length > 0
    ? editedSites.map((site) => formatSequenceModSiteChangeToken(site)).join('; ')
    : (siteEdits.length > 0 ? siteEdits.map((site) => formatSequenceModSiteBaseToken(site)).join(', ') : 'None');
  const totalReplacementDeltaAvg = siteEdits.reduce((sum, site) => sum + site.replacementDeltaAvg, 0);
  const totalReplacementDeltaMono = siteEdits.reduce((sum, site) => sum + site.replacementDeltaMono, 0);

  let editedSequence = sequence;
  if (replacementMode === 'standard' && siteEdits.length > 0) {
    const chars = sequence.split('');
    siteEdits.forEach((site) => {
      if (site.index >= 0 && site.index < chars.length) {
        chars[site.index] = site.canonicalReplacementResidue || chars[site.index];
      }
    });
    editedSequence = chars.join('');
  }

  let maturationProbeSequence = editedSequence;
  if (replacementMode === 'custom' && siteEdits.length > 0) {
    maturationProbeSequence = siteEdits.reduce((currentSequence, site) => {
      if (!site.hasCustomReplacement || site.index < 64 || site.index > 66) return currentSequence;
      return applySequenceResidueReplacement(currentSequence, site.index, '*');
    }, sequence);
  }

  const hasCustomReplacementAtStart = siteEdits.some((site) => site.hasCustomReplacement && site.index === 0);
  const editedAverageMass = baseAverage.mass + totalReplacementDeltaAvg;
  const editedMonoMass = baseMono.mass + totalReplacementDeltaMono;
  const startsWithMet = !hasCustomReplacementAtStart && editedSequence.startsWith('M');
  const initiatorMetDeltaAvg = startsWithMet ? -getResidueMass('M', 'average') : 0;
  const initiatorMetDeltaMono = startsWithMet ? -getResidueMass('M', 'mono') : 0;
  const maturation = resolveSequenceModMaturation(maturationProbeSequence, maturationMode);
  const metRemovedAverageMass = startsWithMet ? editedAverageMass + initiatorMetDeltaAvg : null;
  const metRemovedMonoMass = startsWithMet ? editedMonoMass + initiatorMetDeltaMono : null;
  const maturedAverageMass = maturation.applies ? editedAverageMass + maturation.averageDelta : null;
  const maturedMonoMass = maturation.applies ? editedMonoMass + maturation.monoDelta : null;
  const metRemovedMaturedAverageMass = (startsWithMet && maturation.applies)
    ? editedAverageMass + initiatorMetDeltaAvg + maturation.averageDelta
    : null;
  const metRemovedMaturedMonoMass = (startsWithMet && maturation.applies)
    ? editedMonoMass + initiatorMetDeltaMono + maturation.monoDelta
    : null;
  const unknownResidues = Array.from(new Set([...(baseAverage.unknownResidues || []), ...(baseMono.unknownResidues || [])]));

  let primaryTargetLabel = 'Edited Full-Length Target';
  let primaryTargetAverageMass = editedAverageMass;
  let primaryTargetMonoMass = editedMonoMass;
  if (maturation.applies && startsWithMet && Number.isFinite(metRemovedMaturedAverageMass)) {
    primaryTargetLabel = 'Edited -Initiator Met + Matured Target';
    primaryTargetAverageMass = metRemovedMaturedAverageMass;
    primaryTargetMonoMass = metRemovedMaturedMonoMass;
  } else if (maturation.applies && Number.isFinite(maturedAverageMass)) {
    primaryTargetLabel = `Edited + ${maturation.shortLabel}`;
    primaryTargetAverageMass = maturedAverageMass;
    primaryTargetMonoMass = maturedMonoMass;
  } else if (startsWithMet && Number.isFinite(metRemovedAverageMass)) {
    primaryTargetLabel = 'Edited -Initiator Met Target';
    primaryTargetAverageMass = metRemovedAverageMass;
    primaryTargetMonoMass = metRemovedMonoMass;
  }

  return {
    sequence,
    editedSequence,
    selectedIndices,
    selectedIndexSet,
    selectedSiteCount: siteEdits.length,
    editedSiteCount: editedSites.length,
    selectedSiteLabel,
    editedSiteLabel,
    siteEdits,
    activeIndex,
    activeSite,
    replacementMode,
    replacementResidue,
    maturationMode,
    maturation,
    totalReplacementDeltaAvg,
    totalReplacementDeltaMono,
    hasAnyCustomReplacement: siteEdits.some((site) => site.hasCustomReplacement),
    baseAverageMass: baseAverage.mass,
    baseMonoMass: baseMono.mass,
    fullLengthAverageMass: editedAverageMass,
    fullLengthMonoMass: editedMonoMass,
    initiatorMetDeltaAvg,
    initiatorMetDeltaMono,
    metRemovedAverageMass,
    metRemovedMonoMass,
    maturedAverageMass,
    maturedMonoMass,
    metRemovedMaturedAverageMass,
    metRemovedMaturedMonoMass,
    startsWithMet,
    primaryTargetLabel,
    primaryTargetAverageMass,
    primaryTargetMonoMass,
    changeToken,
    unknownResidues,
    selectedIndex: activeSite ? activeSite.index : -1,
    position: activeSite ? activeSite.position : 0,
    originalResidue: activeSite ? activeSite.originalResidue : '',
    editedResidue: activeSite ? activeSite.displayedResidue : '',
    canonicalReplacementResidue: activeSite ? activeSite.canonicalReplacementResidue : '',
    effectiveReplacementLabel: activeSite ? activeSite.effectiveReplacementLabel : 'None',
    effectiveReplacementAverageMass: activeSite ? activeSite.effectiveReplacementAverageMass : 0,
    effectiveReplacementMonoMass: activeSite ? activeSite.effectiveReplacementMonoMass : 0,
    hasCustomReplacement: activeSite ? activeSite.hasCustomReplacement : false,
    residueInsertionPossible: activeSite ? activeSite.residueInsertionPossible : false,
    residueInsertionMessage: activeSite ? activeSite.residueInsertionMessage : '',
    chemistry: activeSite ? activeSite.chemistry : resolveSequenceModChemistry(false),
    customResidueLabel: activeSite ? activeSite.customResidueLabel : 'Custom residue',
    rawCustomResidueAverageMass: activeSite ? activeSite.rawCustomResidueAverageMass : 0,
    rawCustomResidueMonoMass: activeSite ? activeSite.rawCustomResidueMonoMass : 0,
    originalAverageMass: activeSite ? activeSite.originalAverageMass : 0,
    originalMonoMass: activeSite ? activeSite.originalMonoMass : 0,
    replacementDeltaAvg: activeSite ? activeSite.replacementDeltaAvg : 0,
    replacementDeltaMono: activeSite ? activeSite.replacementDeltaMono : 0,
    smilesResult: activeSite ? activeSite.smilesResult : null,
  };
}

function renderSequenceModViewer(context) {
  const container = document.getElementById('seqmod-sequence-viewer');
  if (!container) return;

  if (!context.sequence) {
    container.innerHTML = '<p class="placeholder-msg">Paste or type a protein sequence to begin.</p>';
    return;
  }

  const lines = [];
  const siteByIndex = new Map((context.siteEdits || []).map((site) => [site.index, site]));
  for (let lineStart = 0; lineStart < context.sequence.length; lineStart += SEQUENCE_MOD_LINE_LENGTH) {
    const lineSequence = context.sequence.slice(lineStart, lineStart + SEQUENCE_MOD_LINE_LENGTH);
    const rulerGroups = [];
    const residueGroups = [];

    for (let groupStart = 0; groupStart < lineSequence.length; groupStart += SEQUENCE_MOD_GROUP_SIZE) {
      const groupSequence = lineSequence.slice(groupStart, groupStart + SEQUENCE_MOD_GROUP_SIZE);
      const groupEnd = lineStart + groupStart + groupSequence.length;
      rulerGroups.push(`<span class="sequence-mod-ruler-group" style="--group-residues:${groupSequence.length};"><span>${groupEnd}</span></span>`);

      const residueHtml = groupSequence.split('').map((residue, offset) => {
        const index = lineStart + groupStart + offset;
        const site = siteByIndex.get(index);
        const isSelected = context.selectedIndexSet.has(index);
        const isActive = index === context.activeIndex;
        const displayResidue = site ? site.displayedResidue : residue;
        const isEdited = Boolean(site?.hasSiteEdit);
        const classes = ['sequence-mod-residue'];
        if (displayResidue === '*') classes.push('is-stop');
        if (isEdited) classes.push('is-edited');
        if (isSelected) classes.push('is-selected');
        if (isActive) classes.push('is-active');
        const title = site
          ? (site.hasCustomReplacement
            ? `Position ${index + 1}: ${residue} -> ${site.effectiveReplacementLabel}`
            : (site.hasSiteEdit
              ? `Position ${index + 1}: ${residue} -> ${displayResidue}`
              : `Position ${index + 1}: ${displayResidue} (selected site)`))
          : `Position ${index + 1}: ${displayResidue}`;
        return `<button type="button" class="${classes.join(' ')}" data-index="${index}" title="${escapeAttr(title)}">${escapeHtml(displayResidue)}</button>`;
      }).join('');

      residueGroups.push(`<span class="sequence-mod-group">${residueHtml}</span>`);
    }

    lines.push(`
      <div class="sequence-mod-line">
        <div class="sequence-mod-line-start">${lineStart + 1}</div>
        <div class="sequence-mod-line-body">
          <div class="sequence-mod-ruler">${rulerGroups.join('')}</div>
          <div class="sequence-mod-group-row">${residueGroups.join('')}</div>
        </div>
      </div>
    `);
  }

  container.innerHTML = lines.join('');
}

function renderSequenceModSummary(context) {
  const container = document.getElementById('seqmod-summary');
  if (!container) return;

  if (!context.sequence) {
    container.innerHTML = '';
    return;
  }

  container.innerHTML = `
    <div class="metric-card">
      <span class="metric-label">Selected Sites</span>
      <span class="metric-value">${escapeHtml(context.selectedSiteCount > 0 ? context.selectedSiteLabel : 'None')}</span>
    </div>
    <div class="metric-card">
      <span class="metric-label">Applied Site Changes</span>
      <span class="metric-value">${escapeHtml(context.editedSiteCount > 0 ? context.editedSiteLabel : 'No mass-changing edits')}</span>
    </div>
    <div class="metric-card">
      <span class="metric-label">Replacement Input</span>
      <span class="metric-value">${escapeHtml(context.replacementMode === 'custom' ? 'Custom residues per selected site' : 'Standard amino acid across selected sites')}</span>
    </div>
    <div class="metric-card metric-card-primary">
      <span class="metric-label">Primary Deconv Mass</span>
      <span class="metric-value">${context.primaryTargetAverageMass.toFixed(2)}</span>
    </div>
    <div class="metric-card">
      <span class="metric-label">Processed Form</span>
      <span class="metric-value">${escapeHtml(context.primaryTargetLabel)}</span>
    </div>
  `;
}

function renderSequenceModMassTable(context) {
  const container = document.getElementById('seqmod-mass-table-container');
  const siteChip = document.getElementById('seqmod-selected-site');
  if (!container || !siteChip) return;

  if (!context.sequence) {
    siteChip.textContent = 'Selected sites: none';
    container.innerHTML = '<p class="placeholder-msg">Load a sequence to see the mass breakdown.</p>';
    return;
  }

  siteChip.textContent = buildSequenceModSelectionChipText(context);

  const replacementDescription = context.replacementMode === 'custom'
    ? (context.hasAnyCustomReplacement
      ? `Custom residue mode is active with ${context.editedSiteCount} mass-changing site-specific edit${context.editedSiteCount === 1 ? '' : 's'} loaded`
      : 'Custom residue mode is active, but no selected site has a loaded custom residue mass yet')
    : (context.selectedSiteCount > 0
      ? `Using the standard amino-acid dropdown with ${describeResidue(context.replacementResidue || context.activeSite?.canonicalReplacementResidue)} across ${context.selectedSiteCount} selected site${context.selectedSiteCount === 1 ? '' : 's'}`
      : 'No sites selected yet');
  const chemistryDescription = context.hasAnyCustomReplacement
    ? 'Automatic residue insertion correction (-H2O) is applied independently to each custom residue with a loaded mass.'
    : 'No custom replacement residue mass was supplied, so no automatic residue correction was applied.';
  const monoDescription = context.hasAnyCustomReplacement
    ? 'Monoisotopic total uses SMILES-derived exact masses for custom sites where available; manual custom entries use the entered residue mass as an approximation.'
    : 'Monoisotopic total follows the current site-replacement model.';
  let primaryDescription = `${context.primaryTargetLabel}.`;
  if (context.primaryTargetLabel === 'Edited -Initiator Met + Matured Target') {
    primaryDescription += ' This processed target is shown first because it is usually the best mass to match in deconvolution.';
  } else if (context.primaryTargetLabel === 'Edited -Initiator Met Target') {
    primaryDescription += ' Initiator-methionine removal is applied and shown first because that processed species is often what deconvolution sees.';
  } else if (context.primaryTargetLabel.startsWith('Edited + ')) {
    primaryDescription += ' Maturation is applied and shown first because that processed species is often what deconvolution sees.';
  } else {
    primaryDescription += ' No additional processing model is applied, so the full-length edited construct is shown first.';
  }
  if (context.maturation.reason) {
    primaryDescription += ` ${context.maturation.reason}`;
  }

  const overviewRows = [
    {
      term: 'Selected Sites',
      value: context.selectedSiteCount > 0 ? context.selectedSiteLabel : 'None',
      description: context.selectedSiteCount > 0
        ? `Currently tracking ${context.selectedSiteCount} selected site${context.selectedSiteCount === 1 ? '' : 's'}. Click residues in the viewer to add more sites or remove them from the custom editor list.`
        : 'No sites selected yet. Click one or more residues in the viewer to add editable positions.',
    },
    {
      term: 'Applied Site Changes',
      value: context.editedSiteCount > 0 ? context.changeToken : 'No mass-changing edits',
      description: context.editedSiteCount > 0
        ? `Mass-changing edits are currently applied at ${context.editedSiteCount} site${context.editedSiteCount === 1 ? '' : 's'}.`
        : 'Selected sites are tracked, but none of them currently changes the theoretical mass.',
    },
    {
      term: 'Replacement Input',
      value: context.replacementMode === 'custom' ? 'Custom residues per site' : 'Standard amino acid',
      description: `${replacementDescription}. ${context.replacementMode === 'custom' ? chemistryDescription : 'Each selected site uses the same canonical residue chosen in the dropdown.'}`,
    },
    {
      term: 'Combined Site Delta',
      value: formatSignedMass(context.totalReplacementDeltaAvg, 2),
      description: `${context.editedSiteCount > 0 ? `Summed delta across ${context.editedSiteCount} edited site${context.editedSiteCount === 1 ? '' : 's'}.` : 'No summed site delta yet because no mass-changing edit is loaded.'} ${chemistryDescription}`,
    },
    {
      term: 'Primary Theoretical Deconv Mass',
      value: context.primaryTargetAverageMass.toFixed(2),
      description: primaryDescription,
      isPrimary: true,
    },
    {
      term: 'Primary Reference Mono Mass',
      value: context.primaryTargetMonoMass.toFixed(5),
      description: monoDescription,
    },
  ];
  if (context.activeSite?.smilesResult) {
    overviewRows.splice(3, 0, {
      term: 'Active Site Insertability',
      value: context.activeSite.residueInsertionPossible ? 'Likely Yes' : 'Needs Review',
      description: context.activeSite.residueInsertionMessage || 'No residue-insertability assessment was returned for the active-site SMILES.',
    });
  }

  const detailRows = [
    {
      term: 'Base Sequence Mass',
      avgValue: context.baseAverageMass.toFixed(5),
      monoValue: context.baseMonoMass.toFixed(5),
      description: 'Average intact protein mass from the current sequence. Any * characters are shown in the viewer but contribute 0 Da until replaced.',
      final: false,
    },
    ...context.siteEdits.map((site) => {
      let description = `${describeResidue(site.originalResidue)} at position ${site.position}. `;
      if (site.hasCustomReplacement) {
        description += site.smilesResult
          ? `${site.effectiveReplacementLabel} loaded from SMILES${site.smilesResult.formula ? ` (${site.smilesResult.formula})` : ''}. Net inserted mass ${site.effectiveReplacementAverageMass.toFixed(5)} Da average / ${site.effectiveReplacementMonoMass.toFixed(5)} Da mono.`
          : `${site.effectiveReplacementLabel} loaded from manual residue mass. Net inserted mass ${site.effectiveReplacementAverageMass.toFixed(5)} Da average / ${site.effectiveReplacementMonoMass.toFixed(5)} Da mono.`;
      } else if (context.replacementMode === 'custom') {
        description += 'Selected but unchanged. Load a custom residue mass or SMILES for this site to change the mass.';
      } else if (site.hasSiteEdit) {
        description += `Replaced with ${describeResidue(site.canonicalReplacementResidue)} across the standard-mode selection.`;
      } else {
        description += `Selected but unchanged because the current dropdown leaves this site as ${describeResidue(site.canonicalReplacementResidue)}.`;
      }
      return {
        term: `Site ${formatSequenceModSiteBaseToken(site)} Delta`,
        avgValue: formatSignedMass(site.replacementDeltaAvg, 5),
        monoValue: formatSignedMass(site.replacementDeltaMono, 5),
        description,
        final: false,
      };
    }),
    {
      term: 'Combined Site Delta',
      avgValue: formatSignedMass(context.totalReplacementDeltaAvg, 5),
      monoValue: formatSignedMass(context.totalReplacementDeltaMono, 5),
      description: 'Summed mass shift from all selected site edits.',
      final: false,
    },
    {
      term: 'Edited Full-Length Target',
      avgValue: context.fullLengthAverageMass.toFixed(2),
      monoValue: context.fullLengthMonoMass.toFixed(5),
      description: `Edited construct before initiator-methionine processing or fluorescent-protein maturation. Raw average mass: ${context.fullLengthAverageMass.toFixed(5)} Da.`,
      final: context.primaryTargetLabel === 'Edited Full-Length Target',
    },
  ];

  if (editedSequenceStartsWithMet(context)) {
    detailRows.push({
      term: 'Edited -Initiator Met Target',
      avgValue: context.metRemovedAverageMass.toFixed(2),
      monoValue: context.metRemovedMonoMass.toFixed(5),
      description: `Common N-terminal processing when the initiator methionine is removed. Delta: ${formatSignedMass(context.initiatorMetDeltaAvg, 5)} Da average / ${formatSignedMass(context.initiatorMetDeltaMono, 5)} Da mono.`,
      final: context.primaryTargetLabel === 'Edited -Initiator Met Target',
    });
  }

  if (context.maturation.applies && Number.isFinite(context.maturedAverageMass)) {
    detailRows.push({
      term: `Edited + ${context.maturation.shortLabel}`,
      avgValue: context.maturedAverageMass.toFixed(2),
      monoValue: context.maturedMonoMass.toFixed(5),
      description: `${context.maturation.description} Delta: ${formatSignedMass(context.maturation.averageDelta, 5)} Da average / ${formatSignedMass(context.maturation.monoDelta, 5)} Da mono. ${context.maturation.reason}`,
      final: context.primaryTargetLabel === `Edited + ${context.maturation.shortLabel}`,
    });
  }

  if (editedSequenceStartsWithMet(context) && context.maturation.applies && Number.isFinite(context.metRemovedMaturedAverageMass)) {
    detailRows.push({
      term: 'Edited -Initiator Met + Matured Target',
      avgValue: context.metRemovedMaturedAverageMass.toFixed(2),
      monoValue: context.metRemovedMaturedMonoMass.toFixed(5),
      description: `Combined initiator-methionine removal plus ${context.maturation.label.toLowerCase()}. This is often the most relevant processed intact-mass target for deconvolution.`,
      final: context.primaryTargetLabel === 'Edited -Initiator Met + Matured Target',
    });
  }

  let html = `<div class="sequence-mod-primary-intro">Showing the processed mass first. Expand the dropdown for site recognition, replacement details, raw full-length, methionine-processing, and intermediate maturation values.</div>`;
  html += `<details class="sequence-mod-details"><summary>Show full mass breakdown</summary>`;
  html += `<div class="data-table-wrapper"><table class="data-table sequence-mod-primary-table">
    <thead><tr><th>Component</th><th>Value</th><th>Description</th></tr></thead><tbody>`;
  overviewRows.forEach((row) => {
    html += `<tr${row.isPrimary ? ' class="sequence-mod-primary-row"' : ''}>
      <td>${escapeHtml(row.term)}</td>
      <td>${escapeHtml(row.value)}</td>
      <td>${escapeHtml(row.description)}</td>
    </tr>`;
  });
  html += '</tbody></table></div>';
  html += `<div class="data-table-wrapper"><table class="data-table sequence-mod-mass-table">
    <thead><tr><th>Component</th><th>Average (Da)</th><th>Monoisotopic (Da)</th><th>Description</th></tr></thead><tbody>`;
  detailRows.forEach((row) => {
    html += `<tr${row.final ? ' class="sequence-mod-final-row"' : ''}>
      <td>${escapeHtml(row.term)}</td>
      <td>${escapeHtml(row.avgValue)}</td>
      <td>${escapeHtml(row.monoValue)}</td>
      <td>${escapeHtml(row.description)}</td>
    </tr>`;
  });
  html += '</tbody></table></div></details>';

  if (context.unknownResidues.length > 0) {
    html += `<div class="sequence-mod-inline-note">Unknown residues ignored in mass calculation: ${escapeHtml(context.unknownResidues.join(', '))}</div>`;
  }
  if (context.hasAnyCustomReplacement) {
    html += `<div class="sequence-mod-inline-note">Custom replacement residue mode is active. ${escapeHtml(chemistryDescription)}</div>`;
  } else if (context.replacementMode === 'custom') {
    html += '<div class="sequence-mod-inline-note">Custom residue mode is selected. Load site-specific SMILES, drawn residues, or manual residue masses to change the selected sites.</div>';
  }
  if (context.activeSite?.smilesResult && context.activeSite.residueInsertionMessage) {
    html += `<div class="sequence-mod-inline-note">Active site ${escapeHtml(formatSequenceModSiteBaseToken(context.activeSite))}: ${escapeHtml(context.activeSite.residueInsertionMessage)}</div>`;
  }
  if (!context.maturation.applies) {
    html += `<div class="sequence-mod-inline-note">${escapeHtml(context.maturation.reason)}</div>`;
  }
  container.innerHTML = html;
}

function renderSequenceModTool(options = {}) {
  const context = getSequenceModContext();
  if (options.renderCustomEditors !== false) {
    renderSequenceModCustomEditors(context);
  } else if (context.replacementMode === 'custom') {
    const status = getSequenceModGlobalSmilesStatus(context);
    setSequenceModSmilesResult(status.message, status.tone);
  }
  renderSequenceModViewer(context);
  renderSequenceModSummary(context);
  renderSequenceModMassTable(context);

  if (!context.sequence) {
    setSequenceModStatus('Paste a sequence to start. Use * for stop codons or placeholder edit sites.', 'muted');
    return;
  }

  if (context.unknownResidues.length > 0) {
    setSequenceModStatus(`Sequence loaded with unknown residues ignored in mass calculations: ${context.unknownResidues.join(', ')}`, 'error');
    return;
  }

  const chemistryStatus = context.hasAnyCustomReplacement
    ? ' Automatic residue insertion correction is applied to each custom residue with a loaded mass.'
    : '';
  const insertionStatus = context.activeSite?.smilesResult && context.activeSite.residueInsertionMessage
    ? ` Active site ${formatSequenceModSiteBaseToken(context.activeSite)}: ${context.activeSite.residueInsertionMessage}`
    : '';
  const maturationStatus = ` ${context.maturation.reason}`;
  const selectionStatus = context.selectedSiteCount > 0
    ? ` Selected ${context.selectedSiteCount} site${context.selectedSiteCount === 1 ? '' : 's'}: ${context.selectedSiteLabel}.`
    : ' No edit sites selected yet.';
  const editStatus = context.editedSiteCount > 0
    ? ` ${context.editedSiteCount} site-specific edit${context.editedSiteCount === 1 ? '' : 's'} currently change the theoretical mass.`
    : ' No mass-changing site edits are currently loaded.';
  const replacementModeStatus = context.replacementMode === 'custom'
    ? (context.selectedSiteCount > 0
      ? ' Custom residue mode is active with one editor row per selected site.'
      : ' Custom residue mode is selected. Click residues in the viewer to create per-site editors.')
    : (context.selectedSiteCount > 0
      ? ' Standard amino-acid dropdown mode is active across the selected sites.'
      : ' Standard amino-acid dropdown mode is active, but no site is selected.');
  const status = `${context.sequence.length} sequence characters loaded.${selectionStatus}${editStatus} Terminal or internal * sites stay at 0 Da until replaced.${replacementModeStatus}${chemistryStatus}${insertionStatus}${maturationStatus}`;
  setSequenceModStatus(status, 'success');
}

async function applySequenceModSmilesMass(smilesOverride = '', targetIndex = null) {
  const context = getSequenceModContext();
  const resolvedIndex = Number.isInteger(targetIndex) ? targetIndex : context.activeIndex;
  if (!Number.isInteger(resolvedIndex) || resolvedIndex < 0) {
    toast('Select a target residue first', 'warning');
    return;
  }

  const smilesInput = document.querySelector(`.seqmod-custom-smiles-input[data-index="${resolvedIndex}"]`);
  const modDeltaInput = document.querySelector(`.seqmod-custom-mass-input[data-index="${resolvedIndex}"]`);
  const modLabelInput = document.querySelector(`.seqmod-custom-label-input[data-index="${resolvedIndex}"]`);
  const currentEntry = getSequenceModCustomEntry(resolvedIndex);
  const smiles = String(smilesOverride || smilesInput?.value || currentEntry.smiles || '').trim();
  if (!smiles) {
    toast('Enter a SMILES string for the replacement residue first', 'warning');
    return;
  }

  showLoading('Calculating replacement residue mass...');
  try {
    if (getSequenceModReplacementMode() !== 'custom') {
      setSequenceModReplacementMode('custom', { render: false });
    }
    state.sequenceModActiveIndex = resolvedIndex;
    const props = await api.computeSmiles(smiles);
    const formula = String(props.formula || '');
    const exactMass = Number(props.exact_mass);
    const averageMass = Number(props.average_mass);
    const netCharge = Number(props.net_charge || 0);
    const freeCarboxylCount = Number(props.free_carboxyl_count || 0);
    const freeAmineCount = Number(props.free_amine_count || 0);
    const residueInsertionPossible = Boolean(props.residue_insertion_possible);
    const residueInsertionMessage = String(props.residue_insertion_message || '').trim();
    if (!Number.isFinite(exactMass) || exactMass <= 0 || !Number.isFinite(averageMass) || averageMass <= 0) {
      throw new Error('Unable to calculate replacement residue mass from this SMILES');
    }

    const normalizedAverageMass = normalizeMassForFormalCharge(averageMass, netCharge);
    const normalizedExactMass = normalizeMassForFormalCharge(exactMass, netCharge);
    const nextLabel = (!String(currentEntry.label || '').trim() || String(currentEntry.label || '').trim() === 'Custom residue')
      ? (formula || 'SMILES residue')
      : String(currentEntry.label || '').trim();

    const nextEntry = patchSequenceModCustomEntry(resolvedIndex, {
      label: nextLabel,
      mass: normalizedAverageMass.toFixed(5),
      smiles,
      smilesResult: {
        smiles,
        formula,
        exactMass,
        averageMass,
        normalizedAverageMass,
        normalizedExactMass,
        netCharge,
        freeCarboxylCount,
        freeAmineCount,
        residueInsertionPossible,
        residueInsertionMessage,
      },
    });

    if (smilesInput) smilesInput.value = smiles;
    if (modDeltaInput) modDeltaInput.value = nextEntry.mass;
    if (modLabelInput) modLabelInput.value = nextEntry.label;

    renderSequenceModTool();
    const chargeNote = netCharge !== 0
      ? ` | normalized from formal charge ${netCharge > 0 ? `+${netCharge}` : String(netCharge)}`
      : '';
    const insertionNote = residueInsertionMessage ? ` | ${residueInsertionMessage}` : '';
    setSequenceModSmilesResult(
      `Active site ${(context.sequence?.[resolvedIndex] || '')}${resolvedIndex + 1}: ${formula || 'Formula n/a'} | Average ${normalizedAverageMass.toFixed(5)} Da | Monoisotopic ${normalizedExactMass.toFixed(5)} Da${chargeNote}${insertionNote}`,
      'success'
    );
    toast(`Loaded replacement residue mass ${normalizedAverageMass.toFixed(2)} Da from SMILES`, 'success');
  } catch (err) {
    patchSequenceModCustomEntry(resolvedIndex, {
      smiles,
      smilesResult: null,
    });
    renderSequenceModTool({ renderCustomEditors: false });
    syncSequenceModCustomEntryStatusElement(resolvedIndex);
    setSequenceModSmilesResult(`SMILES calculation failed: ${err.message}`, 'error');
    toast(`SMILES calculation failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

function clearSequenceModExternalModification(targetIndex = null, { render = true } = {}) {
  const context = getSequenceModContext();
  const resolvedIndex = Number.isInteger(targetIndex) ? targetIndex : context.activeIndex;
  if (!Number.isInteger(resolvedIndex) || resolvedIndex < 0) return;

  patchSequenceModCustomEntry(resolvedIndex, createSequenceModCustomEntry());
  if (render) {
    renderSequenceModTool();
  } else {
    syncSequenceModCustomEntryStatusElement(resolvedIndex);
  }
  const siteLabel = `${context.sequence?.[resolvedIndex] || ''}${resolvedIndex + 1}`;
  setSequenceModSmilesResult(`Active site ${siteLabel}. ${SEQUENCE_MOD_SMILES_HELP_TEXT}`, 'muted');
}

function initMassCalc() {
  const runBtn = document.getElementById('btn-run-masscalc');
  if (runBtn) runBtn.addEventListener('click', runMassCalculator);

  const input = document.getElementById('masscalc-input');
  if (input) {
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') runMassCalculator();
    });
  }

  document.querySelectorAll('.btn-export-masscalc').forEach((btn) => {
    btn.addEventListener('click', () => {
      exportMasscalcFigure(btn.dataset.target, btn.dataset.format);
    });
  });
}

function parseMasscalcInput(rawInput) {
  const raw = (rawInput || '').trim();
  if (!raw) return { masses: [], mode: 'empty', unknownResidues: [] };

  const parts = raw.split(',').map((p) => p.trim()).filter(Boolean);
  const numbers = [];
  let allNumeric = true;
  for (const p of parts) {
    const v = Number(p);
    if (!Number.isFinite(v) || v <= 0) {
      allNumeric = false;
      break;
    }
    numbers.push(v);
  }

  if (allNumeric && numbers.length > 0) {
    return { masses: numbers.slice(0, 10), mode: 'numbers', unknownResidues: [] };
  }

  const seq = raw.toUpperCase().replace(/[^A-Z]/g, '');
  if (!seq) return { masses: [], mode: 'invalid', unknownResidues: [] };

  let mass = WATER_MASS;
  const unknown = [];
  for (const aa of seq) {
    if (AA_MASSES[aa] != null) {
      mass += AA_MASSES[aa];
    } else if (!unknown.includes(aa)) {
      unknown.push(aa);
    }
  }

  return { masses: [mass], mode: 'sequence', unknownResidues: unknown };
}

async function getDeconvForMasscalc(samplePath) {
  const deconvSelectedPath = document.getElementById('deconv-sample-select')?.value || '';
  const shouldUseCached =
    state.deconvResults &&
    Array.isArray(state.deconvResults.components) &&
    state.deconvResults.components.length > 0 &&
    (
      state.deconvSamplePath === samplePath ||
      (state.deconvSamplePath == null && deconvSelectedPath === samplePath)
    );

  if (shouldUseCached) {
    const tr = state.deconvTimeRange || state.deconvResults.time_range;
    if (state.deconvSamplePath == null && deconvSelectedPath === samplePath) {
      state.deconvSamplePath = samplePath;
    }
    return { data: state.deconvResults, timeRange: tr };
  }

  const auto = await api.autoDetectWindow(samplePath);
  const massRange = getGlobalDeconvMassRangeParams();
  const req = {
    path: samplePath,
    start_time: auto.start,
    end_time: auto.end,
    ...massRange,
  };
  const deconvData = await api.runDeconvolution(req);

  return { data: deconvData, timeRange: [auto.start, auto.end] };
}

function annotateMassMatch(obsMass, theoreticalMasses, tolerance) {
  const bestRef = theoreticalMasses.reduce((best, m) => (
    Math.abs(obsMass - m) < Math.abs(obsMass - best) ? m : best
  ), theoreticalMasses[0]);
  const delta = obsMass - bestRef;

  // If this observed mass directly matches any theoretical mass, keep the
  // annotation unambiguous: report only "Observed".
  for (const tm of theoreticalMasses) {
    if (Math.abs(obsMass - tm) <= tolerance) {
      return { bestRef, delta, annotations: ['Observed'] };
    }
  }

  const annotations = [];
  for (const tm of theoreticalMasses) {
    const d = obsMass - tm;
    for (const [name, modMass] of Object.entries(KNOWN_MODS)) {
      if (Math.abs(d - modMass) <= tolerance) {
        annotations.push(modMass >= 0 ? `+${name}` : name);
      }
      if (Math.abs(d + modMass) <= tolerance) {
        annotations.push(modMass >= 0 ? `-${name}` : `+${name.replace(/^-/, '')}`);
      }
    }
  }

  const unique = [];
  const seen = new Set();
  for (const a of annotations) {
    if (!seen.has(a)) {
      seen.add(a);
      unique.push(a);
    }
  }

  return { bestRef, delta, annotations: unique };
}

function buildMasscalcStyle(theoreticalMasses, clean = false) {
  const axisMinInput = document.getElementById('mass-axis-min').value;
  const axisMaxInput = document.getElementById('mass-axis-max').value;
  const showTitle = document.getElementById('deconv-show-title')?.checked ?? true;
  const showSubtitle = document.getElementById('deconv-show-subtitle')?.checked ?? true;
  return {
    fig_width: parseFloat(document.getElementById('fig-width').value) || 6,
    show_grid: false,
    deconv_x_min_da: axisMinInput ? parseFloat(axisMinInput) : 1000.0,
    deconv_x_max_da: axisMaxInput ? parseFloat(axisMaxInput) : 50000.0,
    deconv_show_title: showTitle,
    deconv_show_subtitle: showSubtitle,
    deconv_show_obs_calc: true,
    deconv_calc_mass_da: theoreticalMasses.length > 1 ? theoreticalMasses : theoreticalMasses[0],
    deconv_show_peak_labels: !clean,
  };
}

async function fetchMasscalcFigureBlob(target = 'main', format = 'png', dpi = null) {
  if (!state.masscalcData) throw new Error('Run Mass Calculator first');
  const calc = state.masscalcData;
  const clean = target === 'clean';
  const payload = {
    sample_name: calc.sampleName,
    components: calc.displayResults,
    format,
    dpi: dpi || (parseInt(document.getElementById('export-dpi').value) || 300),
    style: buildMasscalcStyle(calc.theoreticalMasses, clean),
  };
  const response = await api.exportDeconvolutedMasses(payload);
  return backendResponseToBlob(response);
}

function setMasscalcFigureImage(target, blob) {
  const container = document.getElementById(target === 'clean' ? 'masscalc-figure-clean' : 'masscalc-figure-main');
  if (!container) return;

  if (state.masscalcFigureUrls[target]) {
    URL.revokeObjectURL(state.masscalcFigureUrls[target]);
    state.masscalcFigureUrls[target] = null;
  }

  const url = URL.createObjectURL(blob);
  state.masscalcFigureUrls[target] = url;

  container.innerHTML = '';
  container.classList.add('has-image');
  const img = document.createElement('img');
  img.src = url;
  img.alt = target === 'clean' ? 'Mass calculator clean figure' : 'Mass calculator figure';
  img.style.width = 'auto';
  img.style.maxWidth = '100%';
  img.style.maxHeight = '390px';
  img.style.height = 'auto';
  img.style.display = 'block';
  img.style.margin = '0 auto';
  container.appendChild(img);
}

async function renderMasscalcFigures() {
  if (!state.masscalcData) return;
  try {
    const [mainBlob, cleanBlob] = await Promise.all([
      fetchMasscalcFigureBlob('main', 'png', 240),
      fetchMasscalcFigureBlob('clean', 'png', 240),
    ]);
    setMasscalcFigureImage('main', mainBlob);
    setMasscalcFigureImage('clean', cleanBlob);
  } catch (err) {
    const main = document.getElementById('masscalc-figure-main');
    const clean = document.getElementById('masscalc-figure-clean');
    if (main) {
      main.classList.remove('has-image');
      main.innerHTML = `<p class="placeholder-msg">Figure rendering failed: ${escapeHtml(err.message || String(err))}</p>`;
    }
    if (clean) {
      clean.classList.remove('has-image');
      clean.innerHTML = `<p class="placeholder-msg">Figure rendering failed: ${escapeHtml(err.message || String(err))}</p>`;
    }
  }
}

async function exportMasscalcFigure(target, format) {
  if (!state.masscalcData) {
    toast('Run Mass Calculator first', 'warning');
    return;
  }

  showLoading(`Exporting ${format.toUpperCase()}...`);
  try {
    const blob = await fetchMasscalcFigureBlob(target, format);
    const suffix = target === 'clean' ? 'masscalc_clean' : 'masscalc';
    const filename = `${sanitizeFilename(state.masscalcData.sampleName)}_${suffix}.${format}`;
    downloadBlob(blob, filename);
    toast(`Exported ${format.toUpperCase()}`, 'success');
  } catch (err) {
    toast(`Export failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

function renderMasscalcTables(calcData) {
  const summary = document.getElementById('masscalc-summary');
  const modContainer = document.getElementById('masscalc-mod-table-container');
  const compareContainer = document.getElementById('masscalc-compare-table-container');

  summary.innerHTML = `
    <div class="metric"><span class="dot blue"></span> Sample: ${escapeHtml(calcData.sampleName)}</div>
    <div class="metric"><span class="dot blue"></span> Input mass(es): ${calcData.theoreticalMasses.length}</div>
    <div class="metric"><span class="dot ${calcData.matches > 0 ? 'green' : 'red'}"></span> Matches: ${calcData.matches}</div>
    <div class="metric"><span class="dot blue"></span> Tolerance: ${calcData.tolerance.toFixed(1)} Da</div>
  `;

  const modRows = Object.entries(KNOWN_MODS).flatMap(([name, mass]) => ([
    { mod: mass >= 0 ? `+${name}` : name, delta: mass, expected: calcData.theoreticalMasses[0] + mass },
    { mod: mass >= 0 ? `-${name}` : `+${name.replace(/^-/, '')}`, delta: -mass, expected: calcData.theoreticalMasses[0] - mass },
  ]));

  let modHtml = `<div class="data-table-wrapper" style="max-height:220px;overflow-y:auto;"><table class="data-table">
    <thead><tr><th>Modification</th><th>Δm (Da)</th><th>Expected Mass</th></tr></thead><tbody>`;
  modRows.forEach((r) => {
    modHtml += `<tr>
      <td>${escapeHtml(r.mod)}</td>
      <td>${r.delta >= 0 ? '+' : ''}${r.delta.toFixed(3)}</td>
      <td>${r.expected.toFixed(2)}</td>
    </tr>`;
  });
  modHtml += '</tbody></table></div>';
  modContainer.innerHTML = modHtml;

  let cmpHtml = `<div class="data-table-wrapper"><table class="data-table">
    <thead><tr><th>Rank</th><th>Observed (Da)</th><th>Ref. Mass</th><th>Δm (Da)</th><th>Rel. Intensity</th><th>Match</th></tr></thead><tbody>`;
  calcData.rows.forEach((r, i) => {
    const rankColor = DECONV_RANK_COLORS[i % DECONV_RANK_COLORS.length];
    const hasMatch = !!r.matchText && r.matchText !== '-' && r.matchText !== '—';
    const rowColor = hasMatch ? rankColor : '#666666';
    const rowWeight = hasMatch ? '700' : '400';
    const cellStyle = `color:${rowColor};font-weight:${rowWeight};`;
    cmpHtml += `<tr>
      <td style="${cellStyle}">${r.rank}</td>
      <td style="${cellStyle}">${r.observed.toFixed(2)}</td>
      <td style="${cellStyle}">${r.refMass.toFixed(2)}</td>
      <td style="${cellStyle}">${r.delta >= 0 ? '+' : ''}${r.delta.toFixed(2)}</td>
      <td style="${cellStyle}">${r.relIntensity.toFixed(1)}%</td>
      <td style="${cellStyle}">${escapeHtml(r.matchText)}</td>
    </tr>`;
  });
  cmpHtml += '</tbody></table></div>';
  compareContainer.innerHTML = cmpHtml;
}

async function runMassCalculator() {
  const input = document.getElementById('masscalc-input').value;
  const parsed = parseMasscalcInput(input);
  if (!parsed.masses.length) {
    toast('Enter valid mass value(s) or amino acid sequence', 'warning');
    return;
  }
  if (parsed.unknownResidues.length > 0) {
    toast(`Unknown residues ignored: ${parsed.unknownResidues.join(', ')}`, 'warning');
  }

  const samplePath = document.getElementById('masscalc-sample-select').value || (state.selectedFiles[0] && state.selectedFiles[0].path);
  if (!samplePath) {
    toast('Select a sample for mass comparison', 'warning');
    return;
  }

  const tolerance = parseFloat(document.getElementById('masscalc-tol').value) || 2.0;
  const topN = Math.max(1, Math.min(20, parseInt(document.getElementById('masscalc-top-n').value) || 5));

  showLoading('Running mass calculator...');
  try {
    const { data: deconvData } = await getDeconvForMasscalc(samplePath);
    const rawComponents = Array.isArray(deconvData.components) ? deconvData.components : [];
    const components = filterDeconvDisplayResults(rawComponents, {
      expertMode: false,
      topN: 20,
    });
    if (components.length === 0) {
      throw new Error('No deconvolution components available for selected sample');
    }

    const sampleName = state.selectedFiles.find((f) => f.path === samplePath)?.name || samplePath.split('/').pop() || 'sample';
    const displayResults = components.slice(0, Math.min(topN, components.length));
    const baseIntensity = displayResults[0]?.intensity || 1;

    const rows = [];
    let matches = 0;
    displayResults.forEach((comp, idx) => {
      const observed = Number(comp.mass) || 0;
      const ann = annotateMassMatch(observed, parsed.masses, tolerance);
      const matchText = ann.annotations.length > 0 ? ann.annotations.join(', ') : '-';
      if (ann.annotations.length > 0) matches += 1;
      rows.push({
        rank: idx + 1,
        observed,
        refMass: ann.bestRef,
        delta: ann.delta,
        relIntensity: baseIntensity > 0 ? (Number(comp.intensity || 0) / baseIntensity) * 100 : 0,
        matchText,
      });
    });

    state.masscalcData = {
      samplePath,
      sampleName,
      theoreticalMasses: parsed.masses,
      tolerance,
      displayResults,
      rows,
      matches,
    };

    setMasscalcEmptyState(false);
    renderMasscalcTables(state.masscalcData);
    await renderMasscalcFigures();
    toast('Mass calculator updated', 'success');
  } catch (err) {
    toast(`Mass calculator failed: ${err.message}`, 'error');
  } finally {
    hideLoading();
  }
}

// ===== Restore State =====
function restoreState() {
  normalizeMzTargets();
  syncProgressionAssignmentsToSelectedFiles();
  syncUptakeAssayEntriesToSelectedFiles();
  renderSelectedFiles();
  updateSampleDropdowns();
  renderMzTargets();

  initializeBrowsePath();

  // Re-load metadata for already selected files
  state.selectedFiles.forEach(file => {
    loadSampleMeta(file.path);
  });

  // Render progression assignments when switching to that tab
  const progressionTabBtn = document.querySelector('[data-tab="tab-progression"]');
  if (progressionTabBtn) {
    progressionTabBtn.addEventListener('click', () => {
      renderProgressionAssignments();
    });
  }

  const uptakeAssayTabBtn = document.querySelector('[data-tab="tab-uptake-assay-cc"]');
  if (uptakeAssayTabBtn) {
    uptakeAssayTabBtn.addEventListener('click', () => {
      renderUptakeAssayEntries();
    });
  }

  const deconvTabBtn = document.querySelector('[data-tab="tab-deconv"]');
  if (deconvTabBtn) {
    deconvTabBtn.addEventListener('click', () => {
      autoRunDeconvolutionOnTabOpen();
    });
  }

  const batchDeconvTabBtn = document.querySelector('[data-tab="tab-batch-deconv"]');
  if (batchDeconvTabBtn) {
    batchDeconvTabBtn.addEventListener('click', () => {
      autoRunBatchDeconvolutionOnTabOpen();
    });
  }

  const reportTabBtn = document.querySelector('[data-tab="tab-report"]');
  if (reportTabBtn) {
    reportTabBtn.addEventListener('click', () => {
      renderReportSummary();
    });
  }

  renderReportSummary();
}

// ===== Transfer Router =====
function syncRunRouterInputsFromState() {
  const settings = state.runRouterSettings || {};
  const sourceInput = document.getElementById('router-source-path');
  const initialsInput = document.getElementById('router-initials-root');
  const pollInput = document.getElementById('router-poll-seconds');
  const lookbackInput = document.getElementById('router-monitor-lookback-days');
  const recursiveInput = document.getElementById('router-recursive');
  const autoCopyInput = document.getElementById('router-auto-copy');

  if (sourceInput) sourceInput.value = settings.sourcePath || '';
  if (initialsInput) initialsInput.value = settings.initialsRoot || '';
  if (pollInput) pollInput.value = String(settings.pollSeconds || 15);
  if (lookbackInput) lookbackInput.value = String(
    Number.isFinite(settings.monitorLookbackDays)
      ? settings.monitorLookbackDays
      : RUN_ROUTER_DEFAULT_MONITOR_LOOKBACK_DAYS
  );
  if (recursiveInput) recursiveInput.checked = settings.recursive !== false;
  if (autoCopyInput) autoCopyInput.checked = settings.autoCopy !== false;
}

function updateRunRouterSettingsFromInputs() {
  const sourcePath = normalizeEnteredPath(document.getElementById('router-source-path')?.value || '');
  const initialsRoot = normalizeEnteredPath(document.getElementById('router-initials-root')?.value || '');
  const destinationRoot = initialsRoot;
  const pollSeconds = Math.max(5, Math.min(3600, parseInt(document.getElementById('router-poll-seconds')?.value, 10) || 15));
  const monitorLookbackDays = Math.max(
    0,
    Math.min(
      30,
      parseInt(
        document.getElementById('router-monitor-lookback-days')?.value,
        10,
      ) || RUN_ROUTER_DEFAULT_MONITOR_LOOKBACK_DAYS
    ),
  );
  const recursive = document.getElementById('router-recursive')?.checked !== false;
  const autoCopy = document.getElementById('router-auto-copy')?.checked !== false;

  state.runRouterSettings = {
    sourcePath,
    initialsRoot,
    destinationRoot,
    recursive,
    autoCopy,
    pollSeconds,
    monitorLookbackDays,
  };
  saveRunRouterSettings();
  return state.runRouterSettings;
}

function buildRunRouterPayload(extra = {}) {
  const settings = updateRunRouterSettingsFromInputs();
  const monitoring = extra.forMonitoring === true;
  const payload = {
    source_path: settings.sourcePath,
    initials_root: settings.initialsRoot,
    destination_root: settings.destinationRoot || settings.initialsRoot,
    recursive: settings.recursive,
    limit: 200,
    ...extra,
  };
  delete payload.forMonitoring;
  if (monitoring) {
    payload.monitor_recent_days = settings.monitorLookbackDays ?? RUN_ROUTER_DEFAULT_MONITOR_LOOKBACK_DAYS;
  }
  return payload;
}

function formatRunRouterTimestamp(value) {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString();
}

function getRunRouterStatusMeta(status, routeMode = '') {
  const normalized = String(status || '').toLowerCase();
  if (normalized === 'ready-unnamed') {
    return { className: 'router-status router-status-unnamed', label: 'Ready -> Unnamed' };
  }
  if (normalized === 'running') {
    return { className: 'router-status router-status-running', label: 'Running' };
  }
  if (normalized === 'waiting-completion') {
    return { className: 'router-status router-status-waiting', label: 'Waiting' };
  }
  if (normalized === 'already-copied') {
    return { className: 'router-status router-status-already-copied', label: 'Already There' };
  }
  if (normalized === 'copied') {
    return { className: 'router-status router-status-copied', label: 'Copied' };
  }
  if (normalized === 'copying') {
    return { className: 'router-status router-status-copying', label: 'Copying' };
  }
  if (normalized === 'ready') {
    return routeMode === 'unnamed'
      ? { className: 'router-status router-status-unnamed', label: 'Ready -> Unnamed' }
      : { className: 'router-status router-status-ready', label: 'Ready' };
  }
  if (normalized === 'exists') {
    return { className: 'router-status router-status-exists', label: 'Already There' };
  }
  if (normalized === 'scanning') {
    return { className: 'router-status router-status-scanning', label: 'Scanning' };
  }
  if (normalized === 'skipped') {
    return { className: 'router-status router-status-skipped', label: 'Not Transferred' };
  }
  if (normalized === 'failed') {
    return { className: 'router-status router-status-error', label: 'Failed' };
  }
  if (normalized === 'error') {
    return { className: 'router-status router-status-error', label: 'Error' };
  }
  return { className: 'router-status router-status-unmatched', label: 'Unmatched' };
}

function upsertRunRouterLogEntry(entry) {
  const normalized = {
    timestamp: new Date().toISOString(),
    runName: String(entry.runName || ''),
    sourcePath: String(entry.sourcePath || ''),
    destinationPath: String(entry.destinationPath || ''),
    status: String(entry.status || 'scanned'),
    detail: String(entry.detail || ''),
  };
  const key = normalized.sourcePath || `${normalized.runName}|${normalized.destinationPath}`;
  const existing = Array.isArray(state.runRouterRecentLog) ? state.runRouterRecentLog : [];
  const current = existing.find((item) => {
    const itemKey = item.sourcePath || `${item.runName}|${item.destinationPath}`;
    return itemKey === key;
  });
  if (
    current
    && current.status === normalized.status
    && current.detail === normalized.detail
    && current.destinationPath === normalized.destinationPath
  ) {
    return;
  }
  const filtered = existing.filter((item) => {
    const itemKey = item.sourcePath || `${item.runName}|${item.destinationPath}`;
    return itemKey !== key;
  });
  state.runRouterRecentLog = [normalized, ...filtered].slice(0, 50);
  saveRunRouterRecentLog();
  renderRunRouterLog();
}

function renderRunRouterSummary() {
  const summary = state.runRouterSummary || {};
  const readyEl = document.getElementById('router-ready-count');
  const copiedEl = document.getElementById('router-copied-count');
  const unnamedEl = document.getElementById('router-unnamed-count');
  const inProgressEl = document.getElementById('router-inprogress-count');
  if (readyEl) readyEl.textContent = String(summary.ready || 0);
  if (copiedEl) copiedEl.textContent = String(summary.already_copied || 0);
  if (unnamedEl) unnamedEl.textContent = String(summary.unnamed || 0);
  if (inProgressEl) inProgressEl.textContent = String(summary.in_progress || 0);
}

function renderRunRouterResults() {
  const container = document.getElementById('router-results-table-container');
  if (!container) return;

  const rows = Array.isArray(state.runRouterResults) ? state.runRouterResults : [];
  if (rows.length === 0) {
    container.innerHTML = '<p class="placeholder-msg">Scan a source folder to list finished runs and their transfer targets.</p>';
    return;
  }

  let html = `<div class="data-table-wrapper"><table class="data-table">
    <thead><tr>
      <th>Status</th><th>Step</th><th>Route</th><th>Run</th><th>Last Activity</th><th>Source</th><th>Destination</th>
    </tr></thead><tbody>`;

  rows.forEach((row) => {
    const statusMeta = getRunRouterStatusMeta(row.status, row.route_mode);
    const routeLabel = row.status === 'running'
      ? (row.route_mode === 'unnamed' ? 'Will go to Unnamed' : (row.initials ? `Will go to ${row.initials}` : 'Waiting'))
      : row.status === 'waiting-completion'
      ? (row.route_mode === 'unnamed' ? 'Waiting for completion log, then Unnamed' : (row.initials ? `Waiting for completion log, then ${row.initials}` : 'Waiting for completion log'))
      : row.route_mode === 'unnamed'
      ? 'Fallback to Unnamed'
      : (row.initials || 'No match');
    const stepLabel = row.run_log_last_line || '-';
    html += `<tr>
      <td><span class="${statusMeta.className}">${escapeHtml(statusMeta.label)}</span></td>
      <td><span class="router-step" title="${escapeAttr(stepLabel)}">${escapeHtml(stepLabel)}</span></td>
      <td>${escapeHtml(routeLabel)}</td>
      <td><span class="router-run-name">${escapeHtml(row.name || '')}</span></td>
      <td>${escapeHtml(formatRunRouterTimestamp(row.latest_mtime_iso))}</td>
      <td><span class="router-path" title="${escapeAttr(row.path || '')}">${escapeHtml(row.path || '')}</span></td>
      <td><span class="router-path" title="${escapeAttr(row.destination_path || '')}">${escapeHtml(row.destination_path || '-')}</span></td>
    </tr>`;
  });

  html += '</tbody></table></div>';
  container.innerHTML = html;
}

function renderRunRouterLog() {
  const container = document.getElementById('router-log-table-container');
  if (!container) return;

  const rows = Array.isArray(state.runRouterRecentLog) ? state.runRouterRecentLog : [];
  if (rows.length === 0) {
    container.innerHTML = '<p class="placeholder-msg">No transfer activity yet.</p>';
    return;
  }

  let html = `<div class="data-table-wrapper"><table class="data-table">
    <thead><tr>
      <th>Time</th><th>Status</th><th>Run</th><th>Detail</th><th>Destination</th>
    </tr></thead><tbody>`;

  rows.forEach((row) => {
    const statusMeta = getRunRouterStatusMeta(row.status, row.status === 'ready-unnamed' ? 'unnamed' : '');
    const statusLabel = row.status === 'ready-unnamed' ? 'Ready -> Unnamed' : statusMeta.label;
    html += `<tr>
      <td>${escapeHtml(formatRunRouterTimestamp(row.timestamp))}</td>
      <td><span class="${statusMeta.className}">${escapeHtml(statusLabel)}</span></td>
      <td><span class="router-run-name">${escapeHtml(row.runName || '-')}</span></td>
      <td>${escapeHtml(row.detail || '-')}</td>
      <td><span class="router-path" title="${escapeAttr(row.destinationPath || '')}">${escapeHtml(row.destinationPath || '-')}</span></td>
    </tr>`;
  });

  html += '</tbody></table></div>';
  container.innerHTML = html;
}

function renderRunRouterBackendLogPath() {
  const el = document.getElementById('router-debug-log-path');
  if (!el) return;
  if (state.runRouterBackendLogPath) {
    el.textContent = `Debug log file: ${state.runRouterBackendLogPath}`;
  } else {
    el.textContent = 'Debug log file will appear here after the first scan or copy.';
  }
}

function updateRunRouterMonitorState() {
  const btn = document.getElementById('btn-router-toggle');
  const dot = document.getElementById('router-status-dot');
  const text = document.getElementById('router-status-text');
  if (!btn || !dot || !text) return;

  if (state.runRouterInterval) {
    btn.textContent = 'Stop Monitoring';
    dot.style.display = 'inline-block';
    const lookbackDays = Math.max(
      0,
      parseInt(state.runRouterSettings?.monitorLookbackDays, 10) || RUN_ROUTER_DEFAULT_MONITOR_LOOKBACK_DAYS,
    );
    text.textContent = lookbackDays > 0
      ? `Monitoring every ${state.runRouterSettings?.pollSeconds || 15}s (today + previous ${lookbackDays} days)`
      : `Monitoring every ${state.runRouterSettings?.pollSeconds || 15}s (today only)`;
  } else {
    btn.textContent = 'Start Monitoring';
    dot.style.display = 'none';
    text.textContent = 'Idle';
  }
}

async function scanRunRouter(options = {}) {
  const payload = buildRunRouterPayload({
    forMonitoring: options.forMonitoring === true,
  });
  if (!payload.source_path || !payload.initials_root) {
    if (!options.silent) toast('Enter source and initials root folders first', 'warning');
    return null;
  }

  if (options.showLoading !== false) showLoading('Scanning finished runs...');
  try {
    const data = await api.runRouterScan(payload);
    state.runRouterResults = Array.isArray(data.items) ? data.items : [];
    state.runRouterSummary = data.summary || null;

    if (data.source_path) {
      state.runRouterSettings.sourcePath = normalizeEnteredPath(data.source_path);
      state.runRouterSettings.initialsRoot = normalizeEnteredPath(data.initials_root || payload.initials_root);
      state.runRouterSettings.destinationRoot = normalizeEnteredPath(data.destination_root || payload.destination_root);
      saveRunRouterSettings();
      syncRunRouterInputsFromState();
      rememberCustomMountPath(state.runRouterSettings.sourcePath, payload.source_path);
      rememberCustomMountPath(state.runRouterSettings.initialsRoot, payload.initials_root);
      rememberCustomMountPath(state.runRouterSettings.destinationRoot, payload.destination_root);
    }
    state.runRouterBackendLogPath = String(data.log_path || state.runRouterBackendLogPath || '');

    state.runRouterResults.forEach((item) => {
      const detail = item.status === 'running'
        ? (item.run_log_last_line || (
          item.route_mode === 'unnamed'
            ? 'Run still active, will route to Unnamed when finished'
            : (item.initials ? `Run still active, will route to ${item.initials}` : 'Run still active')
        ))
        : item.status === 'failed'
          ? (item.run_log_last_line || 'Run was aborted or failed')
        : item.status === 'waiting-completion'
          ? (item.run_log_last_line || (
            item.route_mode === 'unnamed'
              ? 'No completion marker yet, waiting before routing to Unnamed'
              : (item.initials ? `No completion marker yet, waiting before routing to ${item.initials}` : 'No completion marker yet')
          ))
        : item.status === 'ready' || item.status === 'ready-unnamed' || item.status === 'already-copied'
          ? (item.run_log_last_line || (item.route_mode === 'unnamed' ? 'Method completed, routing to Unnamed' : (item.initials ? `Method completed, matched ${item.initials}` : 'Method completed')))
        : item.route_mode === 'unnamed'
          ? 'No recognizable initials, routing to Unnamed'
          : (item.initials ? `Matched ${item.initials}` : 'No transfer target');
      upsertRunRouterLogEntry({
        runName: item.name,
        sourcePath: item.path,
        destinationPath: item.destination_path,
        status: item.route_mode === 'unnamed' && item.status === 'ready' ? 'ready-unnamed' : item.status,
        detail,
      });
    });

    renderRunRouterSummary();
    renderRunRouterResults();
    renderRunRouterBackendLogPath();
    if (!options.silent) {
      toast(`Router scan complete: ${state.runRouterResults.length} runs shown`, 'success');
    }
    return data;
  } catch (err) {
    if (!options.silent) toast(`Transfer scan failed: ${err.message}`, 'error');
    return null;
  } finally {
    if (options.showLoading !== false) hideLoading();
  }
}

async function copyRunRouterRuns(runPaths = null, options = {}) {
  const payload = buildRunRouterPayload({
    forMonitoring: options.forMonitoring === true,
    run_paths: Array.isArray(runPaths) ? runPaths : undefined,
  });
  const displayedReadyPaths = (state.runRouterResults || [])
    .filter((item) => item.status === 'ready')
    .map((item) => item.path);
  const readyPaths = Array.isArray(runPaths)
    ? runPaths
    : displayedReadyPaths;

  if (Array.isArray(runPaths) && readyPaths.length === 0) {
    if (!options.silent) toast('No ready runs to copy', 'warning');
    return null;
  }

  readyPaths.forEach((path) => {
    const item = (state.runRouterResults || []).find((row) => row.path === path);
    upsertRunRouterLogEntry({
      runName: item?.name || getPathLeafName(path),
      sourcePath: path,
      destinationPath: item?.destination_path || '',
      status: 'copying',
      detail: 'Copy in progress',
    });
  });

  if (options.showLoading !== false) showLoading('Copying finished runs...');
  try {
    const copyPayload = { ...payload };
    if (Array.isArray(runPaths)) {
      copyPayload.run_paths = readyPaths;
    } else {
      delete copyPayload.run_paths;
    }
    const data = await api.runRouterCopy(copyPayload);
    state.runRouterBackendLogPath = String(data.log_path || state.runRouterBackendLogPath || '');

    const items = Array.isArray(data.items) ? data.items : [];
    items.forEach((item) => {
      upsertRunRouterLogEntry({
        runName: item.name,
        sourcePath: item.path,
        destinationPath: item.destination_path,
        status: item.status,
        detail: item.detail || (item.status === 'copied' ? 'Copied to destination' : ''),
      });
    });

    if (!options.skipRefresh) {
      await scanRunRouter({
        silent: true,
        showLoading: false,
        forMonitoring: options.forMonitoring === true,
      });
    }
    renderRunRouterBackendLogPath();

    if (!options.silent) {
      const summary = data.summary || {};
      toast(
        `Copied ${summary.copied || 0}, already there ${summary.exists || 0}, skipped ${summary.skipped || 0}`,
        'success'
      );
    }
    return data;
  } catch (err) {
    if (!options.silent) toast(`Transfer copy failed: ${err.message}`, 'error');
    return null;
  } finally {
    if (options.showLoading !== false) hideLoading();
  }
}

async function runRunRouterCycle(options = {}) {
  if (state.runRouterCycleInFlight) return;
  state.runRouterCycleInFlight = true;
  try {
    const scanData = await scanRunRouter({
      forMonitoring: options.forMonitoring === true,
      silent: options.silent !== false,
      showLoading: options.showLoading === true,
    });
    if (!scanData) return;

    const shouldAutoCopy = state.runRouterSettings?.autoCopy !== false;
    const readyCount = Number(scanData.summary?.ready || 0);

    if (shouldAutoCopy && readyCount > 0) {
      await copyRunRouterRuns(null, {
        silent: options.silent !== false,
        showLoading: false,
        forMonitoring: options.forMonitoring === true,
      });
    }
  } finally {
    state.runRouterCycleInFlight = false;
  }
}

async function startRunRouterMonitoring() {
  updateRunRouterSettingsFromInputs();
  await runRunRouterCycle({ silent: false, showLoading: true, forMonitoring: true });
  if (state.runRouterInterval) clearInterval(state.runRouterInterval);
  state.runRouterInterval = setInterval(() => {
    runRunRouterCycle({ silent: true, showLoading: false, forMonitoring: true });
  }, (state.runRouterSettings?.pollSeconds || 15) * 1000);
  updateRunRouterMonitorState();
}

function stopRunRouterMonitoring() {
  if (state.runRouterInterval) {
    clearInterval(state.runRouterInterval);
    state.runRouterInterval = null;
  }
  updateRunRouterMonitorState();
}

function initRunRouter() {
  syncRunRouterInputsFromState();
  renderRunRouterSummary();
  renderRunRouterResults();
  renderRunRouterLog();
  renderRunRouterBackendLogPath();
  updateRunRouterMonitorState();

  document.getElementById('btn-router-use-current')?.addEventListener('click', () => {
    const sourceInput = document.getElementById('router-source-path');
    if (!sourceInput) return;
    sourceInput.value = state.currentPath || '';
    updateRunRouterSettingsFromInputs();
  });

  document.getElementById('btn-router-scan')?.addEventListener('click', () => {
    scanRunRouter({ silent: false, showLoading: true });
  });

  document.getElementById('btn-router-copy')?.addEventListener('click', () => {
    copyRunRouterRuns(null, { silent: false, showLoading: true });
  });

  document.getElementById('btn-router-toggle')?.addEventListener('click', async () => {
    if (state.runRouterInterval) {
      stopRunRouterMonitoring();
      return;
    }
    await startRunRouterMonitoring();
  });

  ['router-source-path', 'router-initials-root', 'router-poll-seconds', 'router-monitor-lookback-days'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('change', () => {
      updateRunRouterSettingsFromInputs();
      if (state.runRouterInterval) {
        stopRunRouterMonitoring();
      }
    });
  });

  ['router-recursive', 'router-auto-copy'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('change', () => {
      updateRunRouterSettingsFromInputs();
    });
  });
}

// ===== Watch Folder =====
function initWatchFolder() {
  const toggleBtn = document.getElementById('btn-watch-toggle');
  const pathInput = document.getElementById('watch-path-input');

  toggleBtn.addEventListener('click', () => {
    if (state.watchInterval) {
      stopWatching();
    } else {
      const p = pathInput.value.trim() || state.currentPath;
      pathInput.value = p;
      startWatching(p);
    }
  });

  // pre-fill with current browse path when input is focused empty
  pathInput.addEventListener('focus', () => {
    if (!pathInput.value) pathInput.value = state.currentPath;
  });
}

async function startWatching(watchPath) {
  const toggleBtn = document.getElementById('btn-watch-toggle');
  const dot = document.getElementById('watch-status-dot');
  const statusText = document.getElementById('watch-status-text');
  const log = document.getElementById('watch-log');
  const pathInput = document.getElementById('watch-path-input');
  const sourcePath = normalizeEnteredPath(watchPath);
  let resolvedWatchPath = sourcePath;

  // Seed known paths (don't auto-select existing .D folders)
  try {
    const data = await api.browse(sourcePath, { includeState: true });
    const items = Array.isArray(data.items) ? data.items : [];
    resolvedWatchPath = data.path || sourcePath;
    if (pathInput) pathInput.value = resolvedWatchPath;
    rememberCustomMountPath(resolvedWatchPath, sourcePath);
    state.watchKnownPaths = new Set(
      items
        .filter((item) => item.is_d_folder && !item.run_in_progress && !item.is_wash_position)
        .map((item) => item.path),
    );
  } catch (e) {
    toast(`Watch: cannot access ${sourcePath}`, 'error');
    return;
  }

  toggleBtn.textContent = 'Stop Watching';
  dot.style.display = 'inline-block';
  statusText.textContent = 'Watching…';
  log.innerHTML = '';

  state.watchInterval = setInterval(async () => {
    try {
      const data = await api.browse(resolvedWatchPath, { includeState: true });
      const dFolders = (Array.isArray(data.items) ? data.items : []).filter((item) => item.is_d_folder);
      for (const item of dFolders) {
        if (item.run_in_progress) continue;
        if (item.run_failed) continue;
        if (!item.run_complete) continue;
        if (item.is_wash_position) continue;
        if (!state.watchKnownPaths.has(item.path)) {
          state.watchKnownPaths.add(item.path);
          selectFile(item);
          toast(`New run: ${item.name}`, 'success');
          const entry = document.createElement('div');
          entry.textContent = `${new Date().toLocaleTimeString()} — ${item.name}`;
          log.prepend(entry);
        }
      }
    } catch (e) {
      // silently skip if path momentarily unavailable
    }
  }, 5000);
}

function stopWatching() {
  if (state.watchInterval) {
    clearInterval(state.watchInterval);
    state.watchInterval = null;
  }
  state.watchKnownPaths.clear();
  document.getElementById('btn-watch-toggle').textContent = 'Start Watching';
  document.getElementById('watch-status-dot').style.display = 'none';
  document.getElementById('watch-status-text').textContent = 'Off';
}

// ===== Utility =====
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function backendResponseToBlob(response) {
  if (!response || typeof response.blob !== 'function') {
    throw new Error('Invalid download response');
  }
  const contentType = String(response.headers?.get('content-type') || '').toLowerCase();
  if (contentType.includes('image/svg+xml')) {
    const text = await response.text();
    return new Blob([text], { type: 'image/svg+xml;charset=utf-8' });
  }
  return response.blob();
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function escapeAttr(str) {
  return str.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
