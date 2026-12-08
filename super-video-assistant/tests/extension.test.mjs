import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

// Import ES modules
import {
  SPEED_PRESETS,
  DEFAULT_SETTINGS,
  clampSpeed,
  normalizeDomain,
  isDomainInList,
  shouldFilterHostname,
  mergeWithDefaults,
  getSettings,
  saveSettings,
  updateSettings,
  resetSettings
} from '../utils/storage.js';

import {
  buildQuizAnalysisPrompt,
  buildOcrExtractionPrompt,
  parseGeminiJsonResponse
} from '../ai/prompt-builder.js';

import {
  parseDataUrl,
  testApiKey,
  extractQuizFromImage,
  analyzeQuiz
} from '../ai/gemini-service.js';

import {
  buildNoVideoDiagnosticMessage,
  mergeFrameResponses,
  summarizeDispatchResults
} from '../background/service-worker.js';

// Load UMD/classic modules via CJS require
const Logger = require('../utils/logger.js');
const Shortcuts = require('../utils/shortcuts.js');
const SiteDetector = require('../content/site-detector.js');
const VideoController = require('../content/video-controller.js');
const QuestionReader = require('../content/question-reader.js');
const AdFilter = require('../content/ad-filter.js');

// --- Helper: Minimal DOM Mock ---
function createMockElement(tagName, props = {}) {
  const listeners = {};
  const attributes = { ...(props.attributes || {}) };
  const children = [];
  const el = {
    tagName: tagName.toUpperCase(),
    id: props.id || '',
    className: props.className || '',
    type: props.type || '',
    value: props.value || '',
    textContent: props.textContent || '',
    innerText: props.innerText || props.textContent || '',
    hidden: Boolean(props.hidden),
    isContentEditable: Boolean(props.isContentEditable),
    style: {},
    children,
    parentNode: null,
    shadowRoot: props.shadowRoot || null,
    checked: false,
    clicked: false,
    _playbackRate: props.playbackRate ?? 1,
    _clampedMaxRate: props.clampedMaxRate ?? null,
    _throwOnHighRate: Boolean(props.throwOnHighRate),
    paused: props.paused ?? true,
    muted: false,
    currentTime: props.currentTime ?? 0,
    duration: props.duration ?? 120,
    videoWidth: props.videoWidth ?? 1280,
    videoHeight: props.videoHeight ?? 720,
    src: props.src || '',
    currentSrc: props.src || '',
    get playbackRate() {
      return this._playbackRate;
    },
    set playbackRate(val) {
      if (this._throwOnHighRate && val > 16) {
        const err = new Error('The provided playback rate is not in the supported playback range.');
        err.name = 'NotSupportedError';
        throw err;
      }
      if (this._clampedMaxRate && val > this._clampedMaxRate) {
        this._playbackRate = this._clampedMaxRate;
        return;
      }
      this._playbackRate = val;
    },
    play() {
      this.paused = false;
      return Promise.resolve();
    },
    pause() {
      this.paused = true;
    },
    click() {
      this.clicked = true;
    },
    appendChild(child) {
      child.parentNode = this;
      children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx !== -1) children.splice(idx, 1);
      child.parentNode = null;
    },
    getAttribute(name) {
      if (name === 'id') return this.id;
      if (name === 'class') return this.className;
      return attributes[name] ?? null;
    },
    setAttribute(name, val) {
      attributes[name] = String(val);
    },
    addEventListener(evt, cb) {
      listeners[evt] = listeners[evt] || [];
      listeners[evt].push(cb);
    },
    dispatchEvent(evtName) {
      (listeners[evtName] || []).forEach((cb) => cb({ type: evtName, target: this }));
    },
    closest(selector) {
      let cur = this;
      while (cur) {
        if (matchesSimpleSelector(cur, selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
    querySelectorAll(selector) {
      const results = [];
      const selectors = selector.split(',').map((s) => s.trim()).filter(Boolean);
      function walk(node) {
        for (const child of node.children) {
          if (selectors.some((s) => matchesSimpleSelector(child, s))) {
            results.push(child);
          }
          walk(child);
        }
      }
      walk(this);
      return results;
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
  };
  return el;
}

function matchesSimpleSelector(el, sel) {
  if (!el || !sel) return false;
  if (sel === '*') return true;
  if (sel.startsWith('#')) return el.id === sel.slice(1);
  if (sel.startsWith('.')) return (el.className || '').split(/\s+/).includes(sel.slice(1));
  if (sel === 'ins.adsbygoogle') return el.tagName === 'INS' && (el.className || '').includes('adsbygoogle');
  if (sel === 'input[type="radio"]') return el.tagName === 'INPUT' && el.type === 'radio';
  if (sel === 'input[type="checkbox"]') return el.tagName === 'INPUT' && el.type === 'checkbox';
  if (sel === '[role="radiogroup"]') return el.getAttribute('role') === 'radiogroup';
  if (sel === '[role="radio"]') return el.getAttribute('role') === 'radio';
  if (sel === '[role="heading"]') return el.getAttribute('role') === 'heading';
  if (sel === '[data-proctor]') return el.getAttribute('data-proctor') !== null;
  if (sel === 'label[for]') return el.tagName === 'LABEL' && Boolean(el.getAttribute('for'));
  if (sel.startsWith('label[for="') && sel.endsWith('"]')) {
    const idVal = sel.slice(11, -2);
    return el.tagName === 'LABEL' && el.getAttribute('for') === idVal;
  }
  if (/^[a-z0-9]+$/i.test(sel)) return el.tagName === sel.toUpperCase();
  return false;
}

function createMockDocument(url = 'https://example.com/lesson') {
  const html = createMockElement('html');
  const head = createMockElement('head');
  const body = createMockElement('body');
  html.appendChild(head);
  html.appendChild(body);

  return {
    URL: url,
    title: 'Sample Page',
    documentElement: html,
    head,
    body,
    createElement: (tag) => createMockElement(tag),
    getElementById: (id) => html.querySelector(`#${id}`),
    querySelector: (sel) => html.querySelector(sel),
    querySelectorAll: (sel) => html.querySelectorAll(sel)
  };
}

// =========================================================================
// 1. MANIFEST V3, SECURITY & SYNTAX VERIFICATION
// =========================================================================
test('Manifest V3 validity, required files exist, and security rules pass', () => {
  const manifestPath = path.join(ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'Super Video Assistant');
  assert.ok(manifest.permissions.includes('storage'));
  assert.ok(manifest.permissions.includes('activeTab'));
  assert.ok(manifest.permissions.includes('scripting'));
  assert.ok(manifest.permissions.includes('webNavigation'));
  assert.ok(!manifest.permissions.includes('eval'));
  assert.ok(manifest.host_permissions.includes('http://*/*'));
  assert.ok(manifest.host_permissions.includes('https://*/*'));
  assert.ok(manifest.host_permissions.includes('https://generativelanguage.googleapis.com/*'));

  // Verify icons & popup & background & content_scripts exist
  for (const iconPath of Object.values(manifest.icons)) {
    const full = path.join(ROOT, iconPath);
    assert.ok(fs.existsSync(full), `Missing icon: ${iconPath}`);
    assert.ok(fs.statSync(full).size > 50, `Icon too small: ${iconPath}`);
  }

  assert.ok(fs.existsSync(path.join(ROOT, manifest.action.default_popup)));
  assert.ok(fs.existsSync(path.join(ROOT, manifest.background.service_worker)));
  assert.equal(manifest.background.type, 'module');

  for (const cs of manifest.content_scripts) {
    assert.equal(cs.all_frames, true);
    assert.equal(cs.match_about_blank, true);
    assert.equal(cs.match_origin_as_fallback, true);
    for (const jsRel of cs.js) {
      const fullJs = path.join(ROOT, jsRel);
      assert.ok(fs.existsSync(fullJs), `Missing content script: ${jsRel}`);
      const code = fs.readFileSync(fullJs, 'utf8');
      // Classic content scripts must parse cleanly with vm.Script (no top-level import/export)
      new vm.Script(code, { filename: jsRel });
      assert.ok(!/\beval\s*\(/.test(code), `Forbidden eval() in ${jsRel}`);
      assert.ok(!/\bnew\s+Function\s*\(/.test(code), `Forbidden new Function() in ${jsRel}`);
      assert.ok(!/fastSeek\s*\(/.test(code), `Forbidden fastSeek() in ${jsRel}`);
      assert.ok(!/AIza[0-9A-Za-z_-]{20,}/.test(code), `Hardcoded API key detected in ${jsRel}`);
    }
  }

  // Check popup.html has no inline scripts or remote scripts
  const popupHtml = fs.readFileSync(path.join(ROOT, 'popup.html'), 'utf8');
  assert.ok(!/<script[^>]+src=["']https?:/i.test(popupHtml), 'Remote script in popup.html');
  assert.ok(!/<script(?![^>]*src=)[^>]*>[\s\S]*?\S/i.test(popupHtml), 'Inline script in popup.html');
});

// =========================================================================
// 2. STORAGE & DOMAIN HELPERS
// =========================================================================
test('Storage utilities clamp speed, normalize domains, and persist settings', async () => {
  assert.deepEqual(SPEED_PRESETS, [0.5, 1, 1.5, 2, 5, 10, 20, 50]);
  assert.equal(clampSpeed(0.1), 0.25);
  assert.equal(clampSpeed(100), 50);
  assert.equal(clampSpeed('abc'), 1);

  assert.equal(normalizeDomain('https://www.Example.COM/path?x=1'), 'example.com');
  assert.equal(normalizeDomain('sub.coursera.org:443'), 'sub.coursera.org');
  assert.equal(normalizeDomain('invalid domain!'), '');

  assert.equal(isDomainInList('mail.google.com', ['google.com']), true);
  assert.equal(isDomainInList('evilgoogle.com', ['google.com']), false);

  assert.equal(
    shouldFilterHostname('news.example.com', {
      enabled: true,
      mode: 'all_except_excluded',
      includedSites: [],
      excludedSites: ['example.com']
    }),
    false
  );
  assert.equal(
    shouldFilterHostname('blog.org', {
      enabled: true,
      mode: 'only_included',
      includedSites: ['blog.org'],
      excludedSites: []
    }),
    true
  );

  // Mock chrome.storage.local
  const memStore = {};
  globalThis.chrome = {
    storage: {
      local: {
        async get(key) {
          return { [key]: memStore[key] };
        },
        async set(obj) {
          Object.assign(memStore, obj);
        }
      }
    }
  };

  const initial = await getSettings();
  assert.equal(initial.defaultSpeed, DEFAULT_SETTINGS.defaultSpeed);
  assert.equal(initial.autoPauseOnTabLeave, false);
  assert.equal(initial.enableSeekControls, false);
  assert.equal(initial.darkMode, true);

  const updated = await updateSettings({ defaultSpeed: 2, geminiApiKey: 'test-key-123' });
  assert.equal(updated.defaultSpeed, 2);
  assert.equal(updated.geminiApiKey, 'test-key-123');

  const reloaded = await getSettings();
  assert.equal(reloaded.defaultSpeed, 2);

  const reset = await resetSettings();
  assert.equal(reset.defaultSpeed, 1);
  assert.equal(reset.geminiApiKey, '');
  delete globalThis.chrome;
});

// =========================================================================
// 3. SHORTCUTS & LOGGER
// =========================================================================
test('Shortcuts ignore editable inputs and match combos accurately', () => {
  const inputTarget = { tagName: 'INPUT', isContentEditable: false };
  const divTarget = { tagName: 'DIV', isContentEditable: false };
  assert.equal(Shortcuts.isEditableTarget(inputTarget), true);
  assert.equal(Shortcuts.isEditableTarget(divTarget), false);

  const evt = {
    shiftKey: true,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    code: 'Period',
    key: '>',
    target: divTarget
  };
  assert.equal(Shortcuts.normalizeEventCombo(evt), 'Shift+Period');
  assert.equal(Shortcuts.matchShortcut(evt, Shortcuts.DEFAULT_SHORTCUTS), 'speedUp');
  assert.equal(Shortcuts.matchShortcut({ ...evt, target: inputTarget }, Shortcuts.DEFAULT_SHORTCUTS), null);
  assert.equal(Shortcuts.formatCombo('Shift+Period'), 'Shift + >');

  const log = Logger.createScopedLogger('Test');
  Logger.clearHistory();
  Logger.setLevel('error');
  log.info('Hidden info');
  log.error('Visible error');
  assert.equal(Logger.getHistory().length, 2);
});

// =========================================================================
// 4. SITE DETECTOR
// =========================================================================
test('SiteDetector identifies YouTube, sensitive auth/payment, and proctored exams', () => {
  const doc = createMockDocument('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  const ctxYt = SiteDetector.getSiteContext(doc, { location: { href: doc.URL }, top: null });
  assert.equal(ctxYt.isYouTube, true);
  assert.equal(ctxYt.isProctored, false);

  assert.equal(SiteDetector.isSensitiveAuthOrPayment('https://checkout.stripe.com/pay/123', null), true);
  assert.equal(SiteDetector.isSensitiveAuthOrPayment('https://example.com/login', null), true);
  assert.equal(SiteDetector.isSensitiveAuthOrPayment('https://example.com/videos/1', null), false);

  const proctorDoc = createMockDocument('https://lms.edu/quiz');
  proctorDoc.title = 'Midterm Exam - Proctorio Active';
  const proctorCheck = SiteDetector.detectProctoredEnvironment(proctorDoc, { navigator: { userAgent: 'Chrome' } });
  assert.equal(proctorCheck.isProctored, true);
  assert.ok(proctorCheck.reasons.length > 0);
});

// =========================================================================
// 5. VIDEO SPEED CONTROLLER
// =========================================================================
test('VideoController controls multiple videos, Shadow DOM, speed clamping & warnings', () => {
  const doc = createMockDocument('https://example.com/watch');
  const video1 = createMockElement('video', { src: 'a.mp4' });
  const shadowHost = createMockElement('div');
  const shadowRoot = createMockElement('div');
  const video2 = createMockElement('video', { src: 'b.mp4', clampedMaxRate: 16 });
  shadowRoot.appendChild(video2);
  shadowHost.shadowRoot = shadowRoot;

  doc.body.appendChild(video1);
  doc.body.appendChild(shadowHost);

  const controller = VideoController.createVideoController({
    document: doc,
    window: { setTimeout: () => {}, clearTimeout: () => {} },
    defaultSpeed: 1,
    showHud: false
  });

  const status0 = controller.getStatus();
  assert.equal(status0.videoCount, 2);

  // Set 2x across all videos
  const res2x = controller.setSpeed(2);
  assert.equal(res2x.ok, true);
  assert.equal(video1.playbackRate, 2);
  assert.equal(video2.playbackRate, 2);

  // Set 50x: video1 accepts 50x, video2 clamps to 16x -> honest warning!
  const res50x = controller.setSpeed(50);
  assert.equal(video1.playbackRate, 50);
  assert.equal(video2.playbackRate, 16);
  assert.ok(res50x.warning.length > 0);

  // Step down from 50x -> 20x on video1
  const stepDown = controller.stepSpeed(-1, res2x.results[0].videoId);
  assert.equal(stepDown.actualRate, 20);

  // Auto-apply speed when video switches (loadedmetadata)
  video1._playbackRate = 1; // simulate browser resetting rate on new src
  video1.dispatchEvent('loadedmetadata');
  assert.equal(video1.playbackRate, 20);

  // Playback control & seek isolation (seek disabled by default)
  assert.equal(video1.paused, true);
  controller.controlPlayback('togglePlay', 0, res2x.results[0].videoId);
  assert.equal(video1.paused, false);

  // Speed changes never touch currentTime
  assert.equal(video1.currentTime, 0);

  // Seeking is blocked by default when seekEnabled is false
  const blockedSeek = controller.controlPlayback('seekBy', 15, res2x.results[0].videoId);
  assert.equal(blockedSeek.ok, false);
  assert.equal(blockedSeek.seekDisabled, true);
  assert.equal(video1.currentTime, 0);

  // Only when user explicitly enables seekEnabled does seekVideo adjust currentTime
  controller.updateConfig({ seekEnabled: true });
  const allowedSeek = controller.seekVideo(15, res2x.results[0].videoId);
  assert.equal(allowedSeek.ok, true);
  assert.equal(video1.currentTime, 15);

  // No video case
  const emptyDoc = createMockDocument('https://example.com/empty');
  const emptyCtrl = VideoController.createVideoController({ document: emptyDoc, showHud: false });
  const emptyRes = emptyCtrl.setSpeed(2);
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.noVideoInFrame, true);
  assert.equal(emptyRes.videoCount, 0);
  assert.ok(emptyRes.warning.includes('Không tìm thấy video'));

  // Same-origin iframe video detection & NotSupportedError honest handling
  const hostDoc = createMockDocument('https://lms.example.com/course');
  const sameOriginIframe = createMockElement('iframe');
  const iframeDoc = createMockDocument('https://lms.example.com/player');
  const iframeVideo = createMockElement('video', { src: 'lesson.mp4', throwOnHighRate: true });
  iframeDoc.body.appendChild(iframeVideo);
  sameOriginIframe.contentDocument = iframeDoc;
  hostDoc.body.appendChild(sameOriginIframe);

  const iframeCtrl = VideoController.createVideoController({ document: hostDoc, showHud: false });
  assert.equal(iframeCtrl.getStatus().videoCount, 1);

  const ok2x = iframeCtrl.setSpeed(2);
  assert.equal(ok2x.ok, true);
  assert.equal(iframeVideo.playbackRate, 2);

  // When browser throws NotSupportedError on 50x, playbackRate stays at actual 2x and never fakes 50x
  const rejected50x = iframeCtrl.setSpeed(50);
  assert.equal(rejected50x.ok, false);
  assert.equal(rejected50x.actualRate, 2);
  assert.equal(iframeVideo.playbackRate, 2);
  assert.ok(rejected50x.warning.includes('2x'));

  // Diagnostics for custom canvas player & cross-origin sandboxed iframe
  const customDoc = createMockDocument('https://custom.example.com/watch');
  const sandboxFrame = createMockElement('iframe', {
    attributes: { src: 'https://player.vimeo.com/video/123', sandbox: 'allow-scripts' }
  });
  const canvasPlayer = createMockElement('canvas', { className: 'vjs-tech player-canvas' });
  customDoc.body.appendChild(sandboxFrame);
  customDoc.body.appendChild(canvasPlayer);
  const diag = VideoController.inspectUnavailablePlayers(customDoc);
  assert.equal(diag.sandboxedIframes.length, 1);
  assert.equal(diag.customCanvasPlayers, 1);
});

test('Multi-frame aggregation suppresses false empty-frame warnings when iframe has video', () => {
  const frame0 = {
    ok: true,
    frameId: 0,
    state: {
      site: { hostname: 'course.example.com', isTopFrame: true },
      video: { videoCount: 0, videos: [], warning: '' },
      adFilter: { active: false, reason: 'Tắt' }
    }
  };
  const frame5 = {
    ok: true,
    frameId: 5,
    state: {
      site: { hostname: 'player.example.com', isTopFrame: false },
      video: {
        videoCount: 1,
        videos: [{ videoId: 'v_1', playbackRate: 5, paused: false, width: 1280, height: 720 }],
        warning: ''
      },
      adFilter: { active: false, reason: 'Tắt' }
    }
  };

  const tabState = mergeFrameResponses([frame0, frame5], []);
  assert.equal(tabState.videos.length, 1);
  assert.equal(tabState.videos[0].frameId, 5);
  assert.equal(tabState.warning, '');

  const dispatchSummary = summarizeDispatchResults(
    [
      { ok: false, noVideoInFrame: true, videoCount: 0, warning: 'Không tìm thấy video HTML5 nào trên khung hình hiện tại.' },
      { ok: true, videoCount: 1, actualRate: 5, warning: '' }
    ],
    tabState
  );
  assert.equal(dispatchSummary.ok, true);
  assert.equal(dispatchSummary.warning, '');

  const diagMsg = buildNoVideoDiagnosticMessage(
    [{ crossOriginPlayerIframes: [], sandboxedIframes: ['cdn.player.io'], customCanvasPlayers: 0, legacyEmbeds: 0 }],
    []
  );
  assert.ok(diagMsg.includes('sandbox'));
});

// =========================================================================
// 6. QUESTION READER (DOM, PROCTOR GUARD, OCR FALLBACK)
// =========================================================================
test('QuestionReader extracts DOM question & options read-only and blocks proctored tests', () => {
  const doc = createMockDocument('https://quiz.example.com/q1');
  const fieldset = createMockElement('fieldset');
  const legend = createMockElement('legend', { textContent: 'Thủ đô của Việt Nam là thành phố nào?' });
  fieldset.appendChild(legend);

  const opts = ['TP. Hồ Chí Minh', 'Hà Nội', 'Đà Nẵng', 'Huế'];
  const inputs = [];
  opts.forEach((txt, i) => {
    const label = createMockElement('label', { textContent: `${String.fromCharCode(65 + i)}. ${txt}` });
    const radio = createMockElement('input', { type: 'radio' });
    inputs.push(radio);
    label.appendChild(radio);
    fieldset.appendChild(label);
  });
  doc.body.appendChild(fieldset);

  const reader = QuestionReader.createQuestionReader({
    document: doc,
    window: { getSelection: () => '' },
    siteDetector: SiteDetector
  });

  const result = reader.readCurrentQuestion();
  assert.equal(result.ok, true);
  assert.equal(result.blocked, false);
  assert.equal(result.source, 'dom');
  assert.equal(result.question, 'Thủ đô của Việt Nam là thành phố nào?');
  assert.equal(result.options.length, 4);
  assert.deepEqual(result.options[1], { label: 'B', text: 'Hà Nội' });

  // Verify strictly read-only: no input clicked or checked!
  assert.ok(inputs.every((inp) => !inp.checked && !inp.clicked));

  // Proctored exam blocks extraction
  doc.title = 'Final Exam - Honorlock Proctoring';
  const blockedRes = reader.readCurrentQuestion();
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.blocked, true);

  // Canvas OCR candidate fallback
  const ocrDoc = createMockDocument('https://quiz.example.com/img-quiz');
  const canvas = createMockElement('canvas', { attributes: {} });
  canvas.width = 400;
  canvas.height = 200;
  canvas.getBoundingClientRect = () => ({ width: 400, height: 200, left: 10, top: 20 });
  canvas.toDataURL = () => 'data:image/png;base64,iVBORw0KGgo=';
  ocrDoc.body.appendChild(canvas);

  const ocrReader = QuestionReader.createQuestionReader({
    document: ocrDoc,
    window: { getSelection: () => '' },
    siteDetector: SiteDetector
  });
  const ocrRes = ocrReader.readCurrentQuestion();
  assert.equal(ocrRes.ok, true);
  assert.equal(ocrRes.needsOcr, true);
  assert.equal(ocrRes.ocrCandidate.imageDataUrl, 'data:image/png;base64,iVBORw0KGgo=');
});

// =========================================================================
// 7. AD FILTERING POLICY COMPLIANCE
// =========================================================================
test('AdFilter respects site lists, skips auth/payment, and enforces YouTube policy', () => {
  const doc = createMockDocument('https://news.example.com/article');
  const adBanner = createMockElement('ins', { className: 'adsbygoogle' });
  doc.body.appendChild(adBanner);

  const filter = AdFilter.createAdFilter({ document: doc });

  // Disabled by default
  const offStatus = filter.apply(
    { hostname: 'news.example.com', isYouTube: false, isSensitiveAuthOrPayment: false },
    { enabled: false, mode: 'all_except_excluded', includedSites: [], excludedSites: [] }
  );
  assert.equal(offStatus.active, false);

  // Enabled on normal site -> injects cosmetic style
  const onStatus = filter.apply(
    { hostname: 'news.example.com', isYouTube: false, isSensitiveAuthOrPayment: false },
    { enabled: true, mode: 'all_except_excluded', includedSites: [], excludedSites: [] }
  );
  assert.equal(onStatus.active, true);
  assert.equal(onStatus.hiddenCount, 1);
  assert.ok(doc.getElementById('sva-cosmetic-ad-filter-style'));

  // Excluded site removes style
  const excludedStatus = filter.apply(
    { hostname: 'news.example.com', isYouTube: false, isSensitiveAuthOrPayment: false },
    { enabled: true, mode: 'all_except_excluded', includedSites: [], excludedSites: ['example.com'] }
  );
  assert.equal(excludedStatus.active, false);
  assert.equal(doc.getElementById('sva-cosmetic-ad-filter-style'), null);

  // YouTube policy compliance
  const ytStatus = filter.apply(
    { hostname: 'youtube.com', isYouTube: true, isSensitiveAuthOrPayment: false },
    { enabled: true, mode: 'all_except_excluded', includedSites: ['youtube.com'], excludedSites: [] }
  );
  assert.equal(ytStatus.active, false);
  assert.equal(ytStatus.youtubePolicyMode, true);

  // Payment/auth safety
  const payStatus = filter.apply(
    { hostname: 'stripe.com', isYouTube: false, isSensitiveAuthOrPayment: true },
    { enabled: true, mode: 'all_except_excluded', includedSites: [], excludedSites: [] }
  );
  assert.equal(payStatus.active, false);
});

// =========================================================================
// 8. GEMINI AI SERVICE & PROMPT BUILDER
// =========================================================================
test('Gemini service handles quiz analysis, insufficient data, OCR, and API errors', async () => {
  const prompt = buildQuizAnalysisPrompt({
    question: '2 + 2 = ?',
    options: [{ label: 'A', text: '3' }, { label: 'B', text: '4' }]
  });
  assert.ok(prompt.includes('2 + 2 = ?'));
  assert.ok(prompt.includes('insufficientData'));

  assert.ok(buildOcrExtractionPrompt().includes('OCR'));
  assert.deepEqual(parseGeminiJsonResponse('```json\n{"ok":true}\n```'), { ok: true });
  assert.deepEqual(parseDataUrl('data:image/png;base64,AAAA'), { mimeType: 'image/png', data: 'AAAA' });

  // Missing API key throws clear error
  await assert.rejects(
    () => analyzeQuiz({ apiKey: '', question: 'Test?' }),
    /Chưa cấu hình Gemini API Key/
  );

  // Empty question without image returns insufficientData without calling API
  const emptyAnalysis = await analyzeQuiz({ apiKey: 'fake-key', question: '' });
  assert.equal(emptyAnalysis.insufficientData, true);
  assert.equal(emptyAnalysis.suggestedAnswer, null);

  // Mocked successful Gemini response
  const mockFetchSuccess = async (url, init) => {
    assert.ok(url.includes('gemini-2.5-flash:generateContent'));
    assert.equal(init.headers['x-goog-api-key'], 'fake-key');
    return {
      ok: true,
      async json() {
        return {
          candidates: [{
            content: {
              parts: [{
                text: JSON.stringify({
                  question: '2 + 2 = ?',
                  options: [{ label: 'A', text: '3' }, { label: 'B', text: '4' }],
                  suggestedAnswer: 'B',
                  explanation: 'Phép cộng cơ bản: 2 + 2 = 4.',
                  confidence: 'high',
                  confidencePercent: 99,
                  insufficientData: false,
                  missingInfo: ''
                })
              }]
            }
          }]
        };
      }
    };
  };

  const res = await analyzeQuiz({
    apiKey: 'fake-key',
    question: '2 + 2 = ?',
    options: [{ label: 'A', text: '3' }, { label: 'B', text: '4' }],
    fetchImpl: mockFetchSuccess
  });
  assert.equal(res.suggestedAnswer, 'B');
  assert.equal(res.confidence, 'high');
  assert.equal(res.confidencePercent, 99);
  assert.equal(res.insufficientData, false);

  // Mocked OCR response
  const mockFetchOcr = async () => ({
    ok: true,
    async json() {
      return {
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                question: 'HTML viết tắt của gì?',
                options: [{ label: 'A', text: 'HyperText Markup Language' }],
                hasDiagram: false,
                unreadableReason: ''
              })
            }]
          }
        }]
      };
    }
  });

  const ocrRes = await extractQuizFromImage({
    apiKey: 'fake-key',
    imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    fetchImpl: mockFetchOcr
  });
  assert.equal(ocrRes.question, 'HTML viết tắt của gì?');
  assert.equal(ocrRes.options.length, 1);

  // Mocked HTTP 429 rate limit error
  const mockFetch429 = async () => ({
    ok: false,
    status: 429,
    async text() { return JSON.stringify({ error: { message: 'Quota exceeded' } }); }
  });
  await assert.rejects(
    () => testApiKey({ apiKey: 'fake-key', fetchImpl: mockFetch429 }),
    /429/
  );
});
