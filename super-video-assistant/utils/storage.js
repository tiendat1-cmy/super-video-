/**
 * Super Video Assistant - Chrome Storage & Settings Manager (ES Module)
 * Manages settings, API key, default video speed, shortcuts, and Ad Filtering site lists.
 */

export const SPEED_PRESETS = [0.5, 1, 1.5, 2, 5, 10, 20, 50];
export const MIN_SPEED = 0.25;
export const MAX_SPEED = 50;

export const DEFAULT_SHORTCUTS = {
  speedUp: 'Shift+Period',
  speedDown: 'Shift+Comma',
  speedReset: 'Shift+KeyR',
  togglePlay: 'Alt+KeyP',
  analyzeQuiz: 'Alt+KeyQ'
};

export const DEFAULT_AD_FILTER = {
  enabled: false,
  mode: 'all_except_excluded', // 'all_except_excluded' | 'only_included'
  includedSites: [],
  excludedSites: ['accounts.google.com', 'paypal.com', 'stripe.com']
};

export const DEFAULT_SETTINGS = {
  defaultSpeed: 1,
  autoApplySpeed: true,
  autoPauseOnTabLeave: false,
  enableSeekControls: false,
  showSpeedHud: true,
  darkMode: true,
  debugLogging: false,
  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',
  shortcuts: { ...DEFAULT_SHORTCUTS },
  adFilter: {
    ...DEFAULT_AD_FILTER,
    includedSites: [...DEFAULT_AD_FILTER.includedSites],
    excludedSites: [...DEFAULT_AD_FILTER.excludedSites]
  }
};

const STORAGE_KEY = 'sva_settings_v1';

function getStorageArea() {
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    return chrome.storage.local;
  }
  return null;
}

export function clampSpeed(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 1;
  return Math.min(MAX_SPEED, Math.max(MIN_SPEED, Math.round(num * 100) / 100));
}

export function normalizeDomain(input) {
  if (typeof input !== 'string') return '';
  let value = input.trim().toLowerCase();
  if (!value) return '';
  value = value.replace(/^https?:\/\//, '');
  value = value.split('/')[0];
  value = value.split(':')[0];
  value = value.replace(/^www\./, '');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(value) && value !== 'localhost') {
    return '';
  }
  return value;
}

export function isDomainInList(hostname, list) {
  const cleanHost = normalizeDomain(hostname);
  if (!cleanHost || !Array.isArray(list)) return false;
  return list.some((entry) => {
    const cleanEntry = normalizeDomain(entry);
    if (!cleanEntry) return false;
    return cleanHost === cleanEntry || cleanHost.endsWith(`.${cleanEntry}`);
  });
}

export function shouldFilterHostname(hostname, adFilterConfig) {
  const config = adFilterConfig || DEFAULT_AD_FILTER;
  if (!config.enabled) return false;
  const cleanHost = normalizeDomain(hostname);
  if (!cleanHost) return false;

  if (isDomainInList(cleanHost, config.excludedSites)) {
    return false;
  }

  if (config.mode === 'only_included') {
    return isDomainInList(cleanHost, config.includedSites);
  }

  return true;
}

export function mergeWithDefaults(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const rawShortcuts = source.shortcuts && typeof source.shortcuts === 'object' ? source.shortcuts : {};
  const rawAdFilter = source.adFilter && typeof source.adFilter === 'object' ? source.adFilter : {};

  const includedSites = Array.isArray(rawAdFilter.includedSites)
    ? Array.from(new Set(rawAdFilter.includedSites.map(normalizeDomain).filter(Boolean)))
    : [...DEFAULT_AD_FILTER.includedSites];

  const excludedSites = Array.isArray(rawAdFilter.excludedSites)
    ? Array.from(new Set(rawAdFilter.excludedSites.map(normalizeDomain).filter(Boolean)))
    : [...DEFAULT_AD_FILTER.excludedSites];

  return {
    defaultSpeed: clampSpeed(source.defaultSpeed ?? DEFAULT_SETTINGS.defaultSpeed),
    autoApplySpeed: source.autoApplySpeed !== undefined ? Boolean(source.autoApplySpeed) : DEFAULT_SETTINGS.autoApplySpeed,
    autoPauseOnTabLeave: Boolean(source.autoPauseOnTabLeave),
    enableSeekControls: Boolean(source.enableSeekControls),
    showSpeedHud: source.showSpeedHud !== undefined ? Boolean(source.showSpeedHud) : DEFAULT_SETTINGS.showSpeedHud,
    darkMode: source.darkMode !== undefined ? Boolean(source.darkMode) : DEFAULT_SETTINGS.darkMode,
    debugLogging: Boolean(source.debugLogging),
    geminiApiKey: typeof source.geminiApiKey === 'string' ? source.geminiApiKey.trim() : '',
    geminiModel: typeof source.geminiModel === 'string' && source.geminiModel.trim()
      ? source.geminiModel.trim()
      : DEFAULT_SETTINGS.geminiModel,
    shortcuts: {
      speedUp: typeof rawShortcuts.speedUp === 'string' && rawShortcuts.speedUp ? rawShortcuts.speedUp : DEFAULT_SHORTCUTS.speedUp,
      speedDown: typeof rawShortcuts.speedDown === 'string' && rawShortcuts.speedDown ? rawShortcuts.speedDown : DEFAULT_SHORTCUTS.speedDown,
      speedReset: typeof rawShortcuts.speedReset === 'string' && rawShortcuts.speedReset ? rawShortcuts.speedReset : DEFAULT_SHORTCUTS.speedReset,
      togglePlay: typeof rawShortcuts.togglePlay === 'string' && rawShortcuts.togglePlay ? rawShortcuts.togglePlay : DEFAULT_SHORTCUTS.togglePlay,
      analyzeQuiz: typeof rawShortcuts.analyzeQuiz === 'string' && rawShortcuts.analyzeQuiz ? rawShortcuts.analyzeQuiz : DEFAULT_SHORTCUTS.analyzeQuiz
    },
    adFilter: {
      enabled: Boolean(rawAdFilter.enabled),
      mode: rawAdFilter.mode === 'only_included' ? 'only_included' : 'all_except_excluded',
      includedSites,
      excludedSites
    }
  };
}

export async function getSettings() {
  const area = getStorageArea();
  if (!area) {
    return mergeWithDefaults({});
  }
  const result = await area.get(STORAGE_KEY);
  return mergeWithDefaults(result ? result[STORAGE_KEY] : {});
}

export async function saveSettings(nextSettings) {
  const sanitized = mergeWithDefaults(nextSettings);
  const area = getStorageArea();
  if (area) {
    await area.set({ [STORAGE_KEY]: sanitized });
  }
  return sanitized;
}

export async function updateSettings(partial) {
  const current = await getSettings();
  const merged = {
    ...current,
    ...partial,
    shortcuts: {
      ...current.shortcuts,
      ...(partial && partial.shortcuts ? partial.shortcuts : {})
    },
    adFilter: {
      ...current.adFilter,
      ...(partial && partial.adFilter ? partial.adFilter : {})
    }
  };
  return saveSettings(merged);
}

export async function resetSettings() {
  return saveSettings(DEFAULT_SETTINGS);
}

export { STORAGE_KEY };
