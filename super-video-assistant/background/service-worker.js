/**
 * Super Video Assistant - Background Service Worker (Manifest V3 ES Module)
 * Coordinates all-frame discovery (same-origin & cross-origin), on-demand script injection,
 * Gemini AI requests, OCR screenshot capture, and session state.
 */

import { getSettings } from '../utils/storage.js';
import {
  analyzeQuiz,
  extractQuizFromImage,
  testApiKey
} from '../ai/gemini-service.js';

const FRAME_REGISTRY_KEY = 'sva_frame_registry';
const QUESTION_CACHE_KEY = 'sva_question_cache';

const CONTENT_SCRIPT_FILES = [
  'utils/logger.js',
  'utils/shortcuts.js',
  'content/site-detector.js',
  'content/video-controller.js',
  'content/question-reader.js',
  'content/ad-filter.js',
  'content/content.js'
];

async function getSessionMap(key) {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.session) return {};
  const data = await chrome.storage.session.get(key);
  return (data && data[key]) ? data[key] : {};
}

async function setSessionMap(key, value) {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.session) return;
  await chrome.storage.session.set({ [key]: value });
}

async function registerFrame(tabId, frameId, info) {
  if (!Number.isInteger(tabId) || !Number.isInteger(frameId)) return;
  const registry = await getSessionMap(FRAME_REGISTRY_KEY);
  const tabKey = String(tabId);
  const tabFrames = registry[tabKey] || {};
  tabFrames[String(frameId)] = {
    frameId,
    url: info.url || '',
    hostname: info.hostname || '',
    isTopFrame: Boolean(info.isTopFrame),
    videoCount: Number(info.videoCount || 0),
    updatedAt: Date.now()
  };
  registry[tabKey] = tabFrames;
  await setSessionMap(FRAME_REGISTRY_KEY, registry);
}

async function getKnownFrameIds(tabId) {
  const registry = await getSessionMap(FRAME_REGISTRY_KEY);
  const tabFrames = registry[String(tabId)] || {};
  const ids = new Set([0]);
  for (const key of Object.keys(tabFrames)) {
    const idNum = Number(key);
    if (Number.isInteger(idNum) && idNum >= 0) {
      ids.add(idNum);
    }
  }
  return Array.from(ids).sort((a, b) => a - b);
}

function isInjectableUrl(url) {
  if (!url || typeof url !== 'string') return false;
  return /^(https?:\/\/|about:blank|about:srcdoc)/i.test(url);
}

async function discoverAllFrames(tabId) {
  const knownIds = await getKnownFrameIds(tabId);
  const frameMap = new Map();
  knownIds.forEach((fid) => frameMap.set(fid, { frameId: fid, url: '' }));

  if (typeof chrome !== 'undefined' && chrome.webNavigation && chrome.webNavigation.getAllFrames) {
    try {
      const navFrames = await chrome.webNavigation.getAllFrames({ tabId });
      if (Array.isArray(navFrames)) {
        for (const f of navFrames) {
          if (f.errorOccurred) continue;
          if (f.frameId === 0 || isInjectableUrl(f.url)) {
            frameMap.set(f.frameId, { frameId: f.frameId, url: f.url || '' });
          }
        }
      }
    } catch (_err) {
      // Fallback to registered frames if webNavigation fails on restricted tabs
    }
  }

  return Array.from(frameMap.values()).sort((a, b) => a.frameId - b.frameId);
}

function sendMessageToFrame(tabId, frameId, message) {
  return new Promise((resolve) => {
    try {
      chrome.tabs.sendMessage(tabId, message, { frameId }, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, unreachable: true, error: chrome.runtime.lastError.message, frameId });
          return;
        }
        resolve({ ...(response || { ok: false }), frameId });
      });
    } catch (err) {
      resolve({ ok: false, unreachable: true, error: err ? err.message : 'Send failed', frameId });
    }
  });
}

async function tryInjectFrame(tabId, frameId) {
  if (typeof chrome === 'undefined' || !chrome.scripting || !chrome.scripting.executeScript) {
    return { injected: false, error: 'Scripting API unavailable' };
  }
  try {
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      files: CONTENT_SCRIPT_FILES
    });
    return { injected: true };
  } catch (err) {
    return { injected: false, error: err && err.message ? err.message : 'Frame blocked' };
  }
}

export function buildNoVideoDiagnosticMessage(diagnosticsList = [], blockedFrames = []) {
  const crossOrigin = [];
  const sandboxed = [];
  let customCanvas = 0;
  let legacyEmbeds = 0;

  for (const d of diagnosticsList) {
    if (!d) continue;
    if (Array.isArray(d.crossOriginPlayerIframes)) crossOrigin.push(...d.crossOriginPlayerIframes);
    if (Array.isArray(d.sandboxedIframes)) sandboxed.push(...d.sandboxedIframes);
    customCanvas += Number(d.customCanvasPlayers || 0);
    legacyEmbeds += Number(d.legacyEmbeds || 0);
  }

  if (blockedFrames.length > 0 || sandboxed.length > 0) {
    const hosts = Array.from(new Set([...sandboxed, ...blockedFrames.map((b) => b.host).filter(Boolean)]));
    return `Phát hiện iframe bị sandbox hoặc bị hạn chế quyền truy cập (${hosts.slice(0, 2).join(', ') || 'iframe bảo mật'}) nên trình duyệt không cho phép đọc thẻ video bên trong.`;
  }

  if (customCanvas > 0 || legacyEmbeds > 0) {
    return 'Website đang sử dụng trình phát tùy chỉnh (Canvas/Embed) thay vì thẻ <video> HTML5 tiêu chuẩn nên không thể điều chỉnh playbackRate trực tiếp.';
  }

  if (crossOrigin.length > 0) {
    return `Chưa tìm thấy thẻ <video> HTML5 trong các khung hình truy cập được (phát hiện iframe ngoài: ${crossOrigin.slice(0, 2).join(', ')} — có thể video chưa khởi tạo hoặc bị giới hạn cross-origin).`;
  }

  return 'Chưa phát hiện thẻ video HTML5 nào trên trang hiện tại.';
}

export function mergeFrameResponses(responses = [], blockedFrames = []) {
  let topSite = null;
  let adFilterStatus = null;
  const allVideos = [];
  const warnings = [];
  const diagnosticsList = [];
  let reachableFrames = 0;

  for (const res of responses) {
    if (!res || !res.ok || !res.state) continue;
    reachableFrames += 1;
    const { site, video, adFilter } = res.state;
    if (res.frameId === 0 || (!topSite && site && site.isTopFrame)) {
      topSite = site;
      adFilterStatus = adFilter;
    }
    if (video && Array.isArray(video.videos)) {
      if (video.videos.length > 0 && video.warning) {
        warnings.push(video.warning);
      }
      if (video.diagnostics) {
        diagnosticsList.push(video.diagnostics);
      }
      for (const v of video.videos) {
        allVideos.push({
          ...v,
          frameId: res.frameId,
          isTopFrame: Boolean(site && site.isTopFrame),
          frameHost: site ? site.hostname : ''
        });
      }
    }
  }

  const noVideoReason = allVideos.length === 0 && reachableFrames > 0
    ? buildNoVideoDiagnosticMessage(diagnosticsList, blockedFrames)
    : '';

  return {
    ok: reachableFrames > 0,
    reachableFrames,
    site: topSite,
    adFilter: adFilterStatus,
    videos: allVideos,
    warning: allVideos.length > 0 ? (warnings[0] || '') : '',
    noVideoReason,
    blockedFrames
  };
}

async function aggregateTabState(tabId) {
  const frames = await discoverAllFrames(tabId);
  let responses = await Promise.all(
    frames.map((f) => sendMessageToFrame(tabId, f.frameId, { type: 'SVA_GET_FRAME_STATE' }))
  );

  // Attempt on-demand injection into unreachable HTTP/HTTPS/about:blank frames (e.g. tabs open prior to install)
  const blockedFrames = [];
  const retryFrames = [];

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const r = responses[i];
    if ((!r || r.unreachable) && (f.frameId === 0 || isInjectableUrl(f.url))) {
      const inj = await tryInjectFrame(tabId, f.frameId);
      if (inj.injected) {
        retryFrames.push(f.frameId);
      } else {
        let host = '';
        try {
          host = f.url ? new URL(f.url).hostname : '';
        } catch (_e) {
          host = '';
        }
        if (f.frameId !== 0) {
          blockedFrames.push({ frameId: f.frameId, host, error: inj.error });
        }
      }
    }
  }

  if (retryFrames.length > 0) {
    const retried = await Promise.all(
      retryFrames.map((fid) => sendMessageToFrame(tabId, fid, { type: 'SVA_GET_FRAME_STATE' }))
    );
    const retryMap = new Map(retried.map((r) => [r.frameId, r]));
    responses = responses.map((r) => retryMap.get(r.frameId) || r);
  }

  return mergeFrameResponses(responses, blockedFrames);
}

export function summarizeDispatchResults(results = [], tabState = { videos: [], warning: '', noVideoReason: '' }) {
  const activeResults = results.filter((r) => r && !r.noVideoInFrame && !r.unreachable);
  const effectiveWarning = activeResults.find((r) => r.warning)?.warning
    || (tabState.videos.length > 0 ? tabState.warning : tabState.noVideoReason)
    || '';

  return {
    ok: activeResults.some((r) => r.ok) || tabState.videos.length > 0,
    warning: effectiveWarning,
    results,
    tabState
  };
}

async function dispatchVideoCommand(tabId, payload) {
  const { commandType, targetFrameId, videoId, speed, direction, action, value } = payload || {};
  const frames = Number.isInteger(targetFrameId)
    ? [{ frameId: targetFrameId }]
    : await discoverAllFrames(tabId);

  const msg = {
    type: commandType,
    payload: { videoId: videoId || null, speed, direction, action, value }
  };

  const results = await Promise.all(frames.map((f) => sendMessageToFrame(tabId, f.frameId, msg)));
  const tabState = await aggregateTabState(tabId);
  return summarizeDispatchResults(results, tabState);
}

async function dispatchReadQuestion(tabId) {
  const frames = await discoverAllFrames(tabId);
  const responses = await Promise.all(
    frames.map((f) => sendMessageToFrame(tabId, f.frameId, { type: 'SVA_READ_QUESTION' }))
  );

  // If ANY frame reports a proctored exam environment, block immediately!
  const blocked = responses.find((r) => r && r.blocked);
  if (blocked) {
    return blocked;
  }

  const withDom = responses.find((r) => r && r.ok && (r.question || (r.options && r.options.length >= 2)));
  if (withDom) return withDom;

  const withOcrCandidate = responses.find((r) => r && r.ok && r.needsOcr);
  if (withOcrCandidate) return withOcrCandidate;

  return responses.find((r) => r && !r.unreachable) || {
    ok: false,
    blocked: false,
    question: '',
    options: [],
    reason: 'Không thể kết nối với trang web. Hãy tải lại trang và thử lại.'
  };
}

async function captureVisibleTabPng(windowId) {
  return new Promise((resolve, reject) => {
    chrome.tabs.captureVisibleTab(windowId, { format: 'png' }, (dataUrl) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!dataUrl) {
        reject(new Error('Không thể chụp ảnh tab hiện tại.'));
        return;
      }
      resolve(dataUrl);
    });
  });
}

if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.onRemoved) {
  chrome.tabs.onRemoved.addListener(async (tabId) => {
    const registry = await getSessionMap(FRAME_REGISTRY_KEY);
    if (registry[String(tabId)]) {
      delete registry[String(tabId)];
      await setSessionMap(FRAME_REGISTRY_KEY, registry);
    }
    const qCache = await getSessionMap(QUESTION_CACHE_KEY);
    if (qCache[String(tabId)]) {
      delete qCache[String(tabId)];
      await setSessionMap(QUESTION_CACHE_KEY, qCache);
    }
  });
}

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message.type !== 'string') return false;

    (async () => {
      try {
        switch (message.type) {
          case 'SVA_FRAME_REGISTER': {
            if (sender && sender.tab && Number.isInteger(sender.tab.id)) {
              await registerFrame(sender.tab.id, sender.frameId ?? 0, message.payload || {});
            }
            sendResponse({ ok: true });
            break;
          }

          case 'SVA_VIDEO_STATE_PUSH': {
            const tabId = sender && sender.tab ? sender.tab.id : null;
            if (Number.isInteger(tabId)) {
              const tabState = await aggregateTabState(tabId);
              try {
                chrome.runtime.sendMessage({
                  type: 'SVA_POPUP_STATE_SYNC',
                  payload: { tabId, tabState }
                }, () => void chrome.runtime.lastError);
              } catch (_e) {
                // Popup may not be open
              }
            }
            sendResponse({ ok: true });
            break;
          }

          case 'SVA_SHORTCUT_COMMAND': {
            const tabId = sender && sender.tab ? sender.tab.id : null;
            const action = message.payload && message.payload.action;
            if (!Number.isInteger(tabId) || !action) {
              sendResponse({ ok: false });
              break;
            }
            const map = {
              speedUp: { commandType: 'SVA_STEP_SPEED', direction: 1 },
              speedDown: { commandType: 'SVA_STEP_SPEED', direction: -1 },
              speedReset: { commandType: 'SVA_SET_SPEED', speed: 1 },
              togglePlay: { commandType: 'SVA_CONTROL_PLAYBACK', action: 'togglePlay' }
            };
            const cmd = map[action];
            if (!cmd) {
              sendResponse({ ok: false });
              break;
            }
            const res = await dispatchVideoCommand(tabId, cmd);
            sendResponse(res);
            break;
          }

          case 'SVA_CACHE_LAST_QUESTION': {
            if (sender && sender.tab && Number.isInteger(sender.tab.id)) {
              const qCache = await getSessionMap(QUESTION_CACHE_KEY);
              qCache[String(sender.tab.id)] = {
                ...(message.payload || {}),
                updatedAt: Date.now()
              };
              await setSessionMap(QUESTION_CACHE_KEY, qCache);
            }
            sendResponse({ ok: true });
            break;
          }

          case 'SVA_GET_LAST_QUESTION': {
            const tabId = message.payload && message.payload.tabId;
            const qCache = await getSessionMap(QUESTION_CACHE_KEY);
            sendResponse({ ok: true, cached: qCache[String(tabId)] || null });
            break;
          }

          case 'SVA_AGGREGATE_TAB_STATE': {
            const tabId = message.payload && message.payload.tabId;
            const state = await aggregateTabState(tabId);
            sendResponse(state);
            break;
          }

          case 'SVA_DISPATCH_VIDEO_COMMAND': {
            const tabId = message.payload && message.payload.tabId;
            const res = await dispatchVideoCommand(tabId, message.payload);
            sendResponse(res);
            break;
          }

          case 'SVA_DISPATCH_READ_QUESTION': {
            const tabId = message.payload && message.payload.tabId;
            const res = await dispatchReadQuestion(tabId);
            sendResponse(res);
            break;
          }

          case 'SVA_CAPTURE_VISIBLE_OCR': {
            const { windowId, tabId } = message.payload || {};
            if (Number.isInteger(tabId)) {
              const check = await dispatchReadQuestion(tabId);
              if (check && check.blocked) {
                sendResponse({ ok: false, blocked: true, error: check.reason });
                break;
              }
            }
            const settings = await getSettings();
            const imageDataUrl = await captureVisibleTabPng(windowId);
            const ocrResult = await extractQuizFromImage({
              apiKey: settings.geminiApiKey,
              model: settings.geminiModel,
              imageDataUrl
            });
            sendResponse({ ok: true, imageDataUrl, ocr: ocrResult });
            break;
          }

          case 'SVA_OCR_IMAGE': {
            const { imageDataUrl } = message.payload || {};
            const settings = await getSettings();
            const ocrResult = await extractQuizFromImage({
              apiKey: settings.geminiApiKey,
              model: settings.geminiModel,
              imageDataUrl
            });
            sendResponse({ ok: true, ocr: ocrResult });
            break;
          }

          case 'SVA_ANALYZE_QUIZ': {
            const { question, options, pageTitle, extraNotes, imageDataUrl } = message.payload || {};
            const settings = await getSettings();
            const analysis = await analyzeQuiz({
              apiKey: settings.geminiApiKey,
              model: settings.geminiModel,
              question,
              options,
              pageTitle,
              extraNotes,
              imageDataUrl
            });
            sendResponse({ ok: true, analysis });
            break;
          }

          case 'SVA_TEST_GEMINI_KEY': {
            const { apiKey, model } = message.payload || {};
            const settings = await getSettings();
            const result = await testApiKey({
              apiKey: apiKey !== undefined ? apiKey : settings.geminiApiKey,
              model: model || settings.geminiModel
            });
            sendResponse({ ok: true, result });
            break;
          }

          default:
            sendResponse({ ok: false, error: `Unknown message type: ${message.type}` });
        }
      } catch (err) {
        sendResponse({
          ok: false,
          error: err && err.message ? err.message : 'Lỗi xử lý không xác định trong Service Worker.'
        });
      }
    })();

    return true;
  });
}
