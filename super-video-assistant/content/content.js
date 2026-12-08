/**
 * Super Video Assistant - Content Script Orchestrator
 * Coordinates VideoController, QuestionReader, AdFilter, shortcuts, and messaging with Service Worker/Popup.
 */
(function initContentScript(root) {
  'use strict';

  if (root.__SVA_CONTENT_INITIALIZED__) {
    return;
  }
  root.__SVA_CONTENT_INITIALIZED__ = true;

  const STORAGE_KEY = 'sva_settings_v1';
  const SVA = root.__SVA__ || {};

  const Logger = SVA.Logger;
  const Shortcuts = SVA.Shortcuts;
  const SiteDetector = SVA.SiteDetector;
  const VideoController = SVA.VideoController;
  const QuestionReader = SVA.QuestionReader;
  const AdFilter = SVA.AdFilter;

  if (!SiteDetector || !VideoController || !QuestionReader || !AdFilter) {
    return;
  }

  const log = Logger ? Logger.createScopedLogger('Content') : console;

  let currentSettings = {
    defaultSpeed: 1,
    autoApplySpeed: true,
    autoPauseOnTabLeave: false, // Disabled by default: never auto-pause videos unexpectedly
    enableSeekControls: false,  // Disabled by default: never trigger website seek restrictions
    showSpeedHud: true,
    debugLogging: false,
    shortcuts: Shortcuts ? { ...Shortcuts.DEFAULT_SHORTCUTS } : {},
    adFilter: {
      enabled: false,
      mode: 'all_except_excluded',
      includedSites: [],
      excludedSites: []
    }
  };

  const siteContext = SiteDetector.getSiteContext(document, window);

  const videoController = VideoController.createVideoController({
    document,
    window,
    defaultSpeed: currentSettings.defaultSpeed,
    autoApplySpeed: currentSettings.autoApplySpeed,
    seekEnabled: currentSettings.enableSeekControls,
    showHud: currentSettings.showSpeedHud
  });

  const questionReader = QuestionReader.createQuestionReader({
    document,
    window,
    siteDetector: SiteDetector
  });

  const adFilter = AdFilter.createAdFilter({ document });

  function getFullFrameState() {
    const freshSiteContext = SiteDetector.getSiteContext(document, window);
    return {
      site: freshSiteContext,
      video: videoController.getStatus(),
      adFilter: adFilter.getStatus()
    };
  }

  function registerFrameWithBackground() {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) {
      return;
    }
    try {
      const state = getFullFrameState();
      chrome.runtime.sendMessage({
        type: 'SVA_FRAME_REGISTER',
        payload: {
          url: state.site.url,
          hostname: state.site.hostname,
          isTopFrame: state.site.isTopFrame,
          videoCount: state.video.videoCount
        }
      }, () => {
        void chrome.runtime.lastError;
      });
    } catch (_e) {
      // Ignore context invalidated errors after extension reload
    }
  }

  function applySettings(raw) {
    if (!raw || typeof raw !== 'object') return;
    currentSettings = {
      ...currentSettings,
      ...raw,
      autoPauseOnTabLeave: Boolean(raw.autoPauseOnTabLeave),
      enableSeekControls: Boolean(raw.enableSeekControls),
      shortcuts: {
        ...currentSettings.shortcuts,
        ...(raw.shortcuts || {})
      },
      adFilter: {
        ...currentSettings.adFilter,
        ...(raw.adFilter || {})
      }
    };

    if (Logger) {
      Logger.setLevel(currentSettings.debugLogging ? 'debug' : 'info');
    }

    videoController.updateConfig({
      defaultSpeed: currentSettings.defaultSpeed,
      autoApplySpeed: currentSettings.autoApplySpeed,
      seekEnabled: currentSettings.enableSeekControls,
      showHud: currentSettings.showSpeedHud
    });

    const freshSite = SiteDetector.getSiteContext(document, window);
    adFilter.apply(freshSite, currentSettings.adFilter);
  }

  function loadInitialSettings() {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(STORAGE_KEY, (result) => {
        if (chrome.runtime && chrome.runtime.lastError) return;
        if (result && result[STORAGE_KEY]) {
          applySettings(result[STORAGE_KEY]);
        } else {
          adFilter.apply(siteContext, currentSettings.adFilter);
        }
        registerFrameWithBackground();
      });

      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === 'local' && changes[STORAGE_KEY]) {
          applySettings(changes[STORAGE_KEY].newValue);
        }
      });
    } else {
      adFilter.apply(siteContext, currentSettings.adFilter);
    }
  }

  function setupOptionalTabVisibilityPause() {
    // Only pauses when user explicitly enables autoPauseOnTabLeave in Settings (default OFF).
    // Never spoofs visibilityState, blur, focus, or course progress.
    document.addEventListener('visibilitychange', () => {
      if (!currentSettings.autoPauseOnTabLeave) return;
      if (document.hidden) {
        videoController.pausePlayingVideos();
      }
    });
  }

  function setupKeyboardShortcuts() {
    if (!Shortcuts) return;
    document.addEventListener('keydown', (event) => {
      const action = Shortcuts.matchShortcut(event, currentSettings.shortcuts);
      if (!action) return;

      const isVideoAction = ['speedUp', 'speedDown', 'speedReset', 'togglePlay'].includes(action);
      const hasVideos = videoController.getVideos().length > 0;

      if (isVideoAction) {
        if (hasVideos) {
          event.preventDefault();
          if (action === 'speedUp') videoController.stepSpeed(1);
          else if (action === 'speedDown') videoController.stepSpeed(-1);
          else if (action === 'speedReset') videoController.setSpeed(1);
          else if (action === 'togglePlay') videoController.controlPlayback('togglePlay');
        } else if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
          // Forward shortcut to background so videos inside iframes also respond without opening popup
          event.preventDefault();
          chrome.runtime.sendMessage({
            type: 'SVA_SHORTCUT_COMMAND',
            payload: { action }
          }, () => void chrome.runtime.lastError);
        }
      } else if (action === 'analyzeQuiz' && siteContext.isTopFrame) {
        event.preventDefault();
        const extracted = questionReader.readCurrentQuestion();
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
          chrome.runtime.sendMessage({
            type: 'SVA_CACHE_LAST_QUESTION',
            payload: extracted
          }, () => void chrome.runtime.lastError);
        }
      }
    }, true);
  }

  function setupMessageListener() {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.onMessage) {
      return;
    }

    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message.type !== 'string') return false;

      switch (message.type) {
        case 'SVA_PING':
        case 'SVA_GET_FRAME_STATE': {
          sendResponse({ ok: true, state: getFullFrameState() });
          return false;
        }
        case 'SVA_SET_SPEED': {
          const speed = message.payload && message.payload.speed;
          const videoId = message.payload && message.payload.videoId ? message.payload.videoId : null;
          const res = videoController.setSpeed(speed, videoId);
          registerFrameWithBackground();
          sendResponse({ ...res, state: getFullFrameState() });
          return false;
        }
        case 'SVA_STEP_SPEED': {
          const direction = message.payload && message.payload.direction ? message.payload.direction : 1;
          const videoId = message.payload && message.payload.videoId ? message.payload.videoId : null;
          const res = videoController.stepSpeed(direction, videoId);
          sendResponse({ ...res, state: getFullFrameState() });
          return false;
        }
        case 'SVA_CONTROL_PLAYBACK': {
          const action = message.payload && message.payload.action;
          const value = message.payload && message.payload.value;
          const videoId = message.payload && message.payload.videoId ? message.payload.videoId : null;
          const res = videoController.controlPlayback(action, value, videoId);
          sendResponse(res);
          return false;
        }
        case 'SVA_READ_QUESTION': {
          const extracted = questionReader.readCurrentQuestion();
          sendResponse(extracted);
          return false;
        }
        case 'SVA_APPLY_AD_FILTER': {
          const freshSite = SiteDetector.getSiteContext(document, window);
          const status = adFilter.apply(freshSite, currentSettings.adFilter);
          sendResponse({ ok: true, status });
          return false;
        }
        default:
          return false;
      }
    });
  }

  videoController.startObserving((_status, meta) => {
    registerFrameWithBackground();
    if (meta && meta.rateReverted && typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({
        type: 'SVA_VIDEO_STATE_PUSH'
      }, () => void chrome.runtime.lastError);
    }
  });

  if (siteContext.isTopFrame) {
    questionReader.watchQuestionChanges((questionData) => {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage({
          type: 'SVA_CACHE_LAST_QUESTION',
          payload: questionData
        }, () => void chrome.runtime.lastError);
      }
    });
  }

  loadInitialSettings();
  setupOptionalTabVisibilityPause();
  setupKeyboardShortcuts();
  setupMessageListener();
  log.debug('Content script initialized', { hostname: siteContext.hostname, isTopFrame: siteContext.isTopFrame });
})(typeof globalThis !== 'undefined' ? globalThis : self);
