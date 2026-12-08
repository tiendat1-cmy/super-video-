/**
 * Super Video Assistant - Popup Controller (ES Module)
 */

import {
  DEFAULT_SETTINGS,
  getSettings,
  updateSettings,
  resetSettings,
  normalizeDomain
} from './utils/storage.js';

const Shortcuts = globalThis.__SVA__ && globalThis.__SVA__.Shortcuts;

const state = {
  activeTab: null,
  settings: null,
  tabInfo: null,
  selectedVideoTarget: 'all',
  ocrImageDataUrl: '',
  lastAnalysis: null,
  manualMode: false
};

const el = {};

function cacheElements() {
  const ids = [
    'currentHostLabel', 'globalStatusPill', 'globalStatusText',
    'currentSpeedValue', 'speedDownBtn', 'speedResetBtn', 'speedUpBtn',
    'videoSelector', 'videoCountBadge', 'videoDetectionBadge', 'videoWarningBanner',
    'speedPresetGrid', 'saveAsDefaultSpeedBtn',
    'seekBackBtn', 'togglePlayBtn', 'seekForwardBtn', 'toggleMuteBtn',
    'videoShortcutSummary',
    'aiProctorBanner', 'readPageQuestionBtn', 'captureOcrBtn', 'uploadOcrBtn',
    'toggleManualModeBtn', 'ocrFileInput', 'ocrImagePreviewRow', 'clearOcrImageBtn',
    'aiStatusBanner', 'questionSourceBadge', 'questionInput', 'optionsEditor',
    'analyzeQuizBtn', 'aiResultCard', 'confidenceBadge', 'aiInsufficientAlert',
    'resultQuestionText', 'resultOptionsSection', 'resultOptionsList',
    'resultSuggestedAnswer', 'resultExplanationText', 'reanalyzeBtn', 'copyAnswerBtn',
    'adFilterEnabledToggle', 'adFilterSiteStatus', 'adFilterModeSelect',
    'includedSiteInput', 'addIncludedSiteBtn', 'addCurrentToIncludedBtn', 'includedSitesList',
    'excludedSiteInput', 'addExcludedSiteBtn', 'addCurrentToExcludedBtn', 'excludedSitesList',
    'geminiApiKeyInput', 'toggleApiKeyVisBtn', 'geminiModelSelect',
    'saveApiSettingsBtn', 'testApiKeyBtn', 'apiTestBanner',
    'defaultSpeedSelect', 'autoApplySpeedToggle', 'autoPauseOnTabLeaveToggle', 'enableSeekControlsToggle', 'showSpeedHudToggle',
    'darkModeToggle', 'debugLoggingToggle', 'shortcutsEditorList',
    'resetShortcutsBtn', 'resetAllSettingsBtn', 'toast'
  ];
  for (const id of ids) {
    el[id] = document.getElementById(id);
  }
}

function showToast(message) {
  if (!el.toast) return;
  el.toast.textContent = message;
  el.toast.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    el.toast.classList.add('hidden');
  }, 2400);
}

function setBanner(element, text, kind = 'info') {
  if (!element) return;
  if (!text) {
    element.classList.add('hidden');
    element.textContent = '';
    return;
  }
  element.className = `alert alert-${kind}`;
  element.textContent = text;
  element.classList.remove('hidden');
}

function applyTheme(darkMode) {
  document.documentElement.setAttribute('data-theme', darkMode ? 'dark' : 'light');
}

function sendRuntimeMessage(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(response || { ok: false });
    });
  });
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs && tabs[0] ? tabs[0] : null;
}

function getSelectedVideoTarget() {
  const val = el.videoSelector.value;
  if (!val || val === 'all') return { targetFrameId: null, videoId: null };
  const [frameStr, videoId] = val.split('::');
  const frameId = Number(frameStr);
  return {
    targetFrameId: Number.isInteger(frameId) ? frameId : null,
    videoId: videoId || null
  };
}

function renderVideoState(tabInfo) {
  state.tabInfo = tabInfo;
  const videos = (tabInfo && Array.isArray(tabInfo.videos)) ? tabInfo.videos : [];
  const site = tabInfo && tabInfo.site;

  // Header status
  let hostname = '';
  if (site && site.hostname) {
    hostname = site.hostname;
  } else if (state.activeTab && state.activeTab.url) {
    try {
      hostname = new URL(state.activeTab.url).hostname;
    } catch (_e) {
      hostname = 'Trang hệ thống';
    }
  }
  el.currentHostLabel.textContent = hostname || 'Tab hiện tại';

  if (!tabInfo || !tabInfo.ok) {
    el.globalStatusPill.classList.add('offline');
    el.globalStatusText.textContent = 'Chưa kết nối';
  } else if (videos.length > 0) {
    el.globalStatusPill.classList.remove('offline');
    el.globalStatusText.textContent = `${videos.length} video`;
  } else {
    el.globalStatusPill.classList.remove('offline');
    el.globalStatusText.textContent = site && site.isYouTube ? 'YouTube' : 'Sẵn sàng';
  }

  el.videoCountBadge.textContent = String(videos.length);
  if (el.videoDetectionBadge) {
    if (!tabInfo || !tabInfo.ok) {
      el.videoDetectionBadge.className = 'badge badge-low';
      el.videoDetectionBadge.textContent = 'Không kết nối được';
    } else if (videos.length > 0) {
      el.videoDetectionBadge.className = 'badge badge-high';
      el.videoDetectionBadge.textContent = `Đã tìm thấy ${videos.length} video`;
    } else {
      el.videoDetectionBadge.className = 'badge badge-medium';
      el.videoDetectionBadge.textContent = 'Chưa tìm thấy video';
    }
  }

  // Preserve selection if still present
  const prevSelection = el.videoSelector.value;
  el.videoSelector.innerHTML = '<option value="all">Tất cả video trên trang</option>';
  videos.forEach((v, idx) => {
    const opt = document.createElement('option');
    opt.value = `${v.frameId}::${v.videoId}`;
    const frameTag = v.isTopFrame ? 'Chính' : `Iframe${v.frameHost ? `: ${v.frameHost}` : ''}`;
    const resTag = v.width && v.height ? ` • ${v.width}x${v.height}` : '';
    opt.textContent = `Video ${idx + 1} (${frameTag}${resTag}) - ${v.playbackRate}x`;
    el.videoSelector.appendChild(opt);
  });
  if (Array.from(el.videoSelector.options).some((o) => o.value === prevSelection)) {
    el.videoSelector.value = prevSelection;
  }

  // Active speed display
  const target = getSelectedVideoTarget();
  const activeVideo = target.videoId
    ? videos.find((v) => v.frameId === target.targetFrameId && v.videoId === target.videoId)
    : videos[0];

  const displaySpeed = activeVideo
    ? Number(activeVideo.playbackRate || 1)
    : Number(state.settings ? state.settings.defaultSpeed : 1);

  el.currentSpeedValue.textContent = displaySpeed.toFixed(2).replace(/\.00$/, '');

  // Highlight matching preset button
  el.speedPresetGrid.querySelectorAll('.preset-btn').forEach((btn) => {
    const preset = Number(btn.dataset.speed);
    btn.classList.toggle('active', Math.abs(preset - displaySpeed) < 0.01);
  });

  // Warnings
  if (!tabInfo || !tabInfo.ok) {
    setBanner(
      el.videoWarningBanner,
      'Không kết nối được với trang này (có thể là trang chrome:// hoặc trang hệ thống hạn chế quyền). Hãy thử tải lại trang web.',
      'warning'
    );
  } else if (videos.length === 0) {
    setBanner(
      el.videoWarningBanner,
      tabInfo.noVideoReason || 'Chưa phát hiện thẻ video HTML5 nào trên trang hiện tại.',
      tabInfo.noVideoReason && tabInfo.noVideoReason.includes('sandbox') ? 'warning' : 'info'
    );
  } else if (tabInfo.warning) {
    setBanner(el.videoWarningBanner, tabInfo.warning, 'warning');
  } else {
    setBanner(el.videoWarningBanner, '');
  }

  // Ad filter site status
  renderAdFilterStatus();
}

function renderAdFilterStatus() {
  const af = state.tabInfo && state.tabInfo.adFilter;
  const site = state.tabInfo && state.tabInfo.site;
  if (!state.settings || !state.settings.adFilter.enabled) {
    setBanner(el.adFilterSiteStatus, 'Lọc quảng cáo đang TẮT.', 'info');
    return;
  }
  if (site && site.isYouTube) {
    setBanner(
      el.adFilterSiteStatus,
      'YouTube: Không chặn quảng cáo video hoặc vượt kiểm tra nền tảng để tuân thủ chính sách YouTube.',
      'warning'
    );
    return;
  }
  if (af) {
    setBanner(el.adFilterSiteStatus, af.reason, af.active ? 'info' : 'warning');
  } else {
    setBanner(el.adFilterSiteStatus, 'Mở một website thông thường để áp dụng bộ lọc.', 'info');
  }
}

function renderShortcutSummary() {
  if (!Shortcuts || !state.settings) return;
  const map = state.settings.shortcuts;
  const items = [
    ['Tăng', map.speedUp],
    ['Giảm', map.speedDown],
    ['1x', map.speedReset],
    ['Play', map.togglePlay]
  ];
  el.videoShortcutSummary.innerHTML = '';
  items.forEach(([label, combo]) => {
    const span = document.createElement('span');
    span.className = 'shortcut-pill';
    span.textContent = `${label}: ${Shortcuts.formatCombo(combo)}`;
    el.videoShortcutSummary.appendChild(span);
  });
}

function renderSiteChipList(container, sites, listType) {
  container.innerHTML = '';
  if (!sites || sites.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'helper-note';
    empty.textContent = 'Chưa có tên miền nào.';
    container.appendChild(empty);
    return;
  }

  sites.forEach((domain) => {
    const chip = document.createElement('span');
    chip.className = 'site-chip';
    const label = document.createElement('span');
    label.textContent = domain;
    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.textContent = '×';
    removeBtn.title = `Xóa ${domain}`;
    removeBtn.addEventListener('click', async () => {
      const nextList = state.settings.adFilter[listType].filter((d) => d !== domain);
      await saveAdFilterUpdate({ [listType]: nextList });
    });
    chip.appendChild(label);
    chip.appendChild(removeBtn);
    container.appendChild(chip);
  });
}

function renderShortcutsEditor() {
  if (!Shortcuts || !state.settings) return;
  el.shortcutsEditorList.innerHTML = '';
  const labels = Shortcuts.SHORTCUT_LABELS;

  Object.keys(DEFAULT_SETTINGS.shortcuts).forEach((action) => {
    const row = document.createElement('div');
    row.className = 'shortcut-row';

    const label = document.createElement('span');
    label.textContent = labels[action] || action;

    const input = document.createElement('input');
    input.type = 'text';
    input.readOnly = true;
    input.className = 'text-input shortcut-key-input';
    input.value = Shortcuts.formatCombo(state.settings.shortcuts[action]);
    input.title = 'Nhấn để ghi phím tắt mới';

    input.addEventListener('focus', () => {
      input.classList.add('recording');
      input.value = 'Nhấn tổ hợp phím...';
    });

    input.addEventListener('blur', () => {
      input.classList.remove('recording');
      input.value = Shortcuts.formatCombo(state.settings.shortcuts[action]);
    });

    input.addEventListener('keydown', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const combo = Shortcuts.normalizeEventCombo(event);
      if (!combo) return;

      state.settings = await updateSettings({
        shortcuts: { [action]: combo }
      });
      input.classList.remove('recording');
      input.blur();
      renderShortcutsEditor();
      renderShortcutSummary();
      showToast(`Đã cập nhật phím tắt: ${Shortcuts.formatCombo(combo)}`);
    });

    row.appendChild(label);
    row.appendChild(input);
    el.shortcutsEditorList.appendChild(row);
  });
}

function renderSettingsUI() {
  const s = state.settings;
  if (!s) return;

  applyTheme(s.darkMode);
  el.adFilterEnabledToggle.checked = s.adFilter.enabled;
  el.adFilterModeSelect.value = s.adFilter.mode;
  renderSiteChipList(el.includedSitesList, s.adFilter.includedSites, 'includedSites');
  renderSiteChipList(el.excludedSitesList, s.adFilter.excludedSites, 'excludedSites');

  el.geminiApiKeyInput.value = s.geminiApiKey || '';
  el.geminiModelSelect.value = s.geminiModel || 'gemini-2.5-flash';
  el.defaultSpeedSelect.value = String(s.defaultSpeed || 1);
  el.autoApplySpeedToggle.checked = Boolean(s.autoApplySpeed);
  if (el.autoPauseOnTabLeaveToggle) {
    el.autoPauseOnTabLeaveToggle.checked = Boolean(s.autoPauseOnTabLeave);
  }
  if (el.enableSeekControlsToggle) {
    el.enableSeekControlsToggle.checked = Boolean(s.enableSeekControls);
  }
  if (el.seekBackBtn && el.seekForwardBtn) {
    el.seekBackBtn.classList.toggle('hidden', !s.enableSeekControls);
    el.seekForwardBtn.classList.toggle('hidden', !s.enableSeekControls);
  }
  el.showSpeedHudToggle.checked = Boolean(s.showSpeedHud);
  el.darkModeToggle.checked = Boolean(s.darkMode);
  el.debugLoggingToggle.checked = Boolean(s.debugLogging);

  renderShortcutSummary();
  renderShortcutsEditor();
}

async function refreshTabState() {
  if (!state.activeTab || !Number.isInteger(state.activeTab.id)) return;
  const tabInfo = await sendRuntimeMessage({
    type: 'SVA_AGGREGATE_TAB_STATE',
    payload: { tabId: state.activeTab.id }
  });
  renderVideoState(tabInfo);
}

async function dispatchVideo(commandType, extra = {}) {
  if (!state.activeTab || !Number.isInteger(state.activeTab.id)) return;
  const target = getSelectedVideoTarget();
  const res = await sendRuntimeMessage({
    type: 'SVA_DISPATCH_VIDEO_COMMAND',
    payload: {
      tabId: state.activeTab.id,
      commandType,
      targetFrameId: target.targetFrameId,
      videoId: target.videoId,
      ...extra
    }
  });
  if (res && res.tabState) {
    renderVideoState(res.tabState);
  } else {
    await refreshTabState();
  }
  if (res && res.warning) {
    setBanner(el.videoWarningBanner, res.warning, 'warning');
  }
}

async function saveAdFilterUpdate(partialAdFilter) {
  state.settings = await updateSettings({ adFilter: partialAdFilter });
  renderSettingsUI();
  if (state.activeTab && Number.isInteger(state.activeTab.id)) {
    chrome.tabs.sendMessage(state.activeTab.id, { type: 'SVA_APPLY_AD_FILTER' }, () => {
      void chrome.runtime.lastError;
      refreshTabState();
    });
  }
}

function getEditorOptions() {
  const options = [];
  el.optionsEditor.querySelectorAll('.opt-field').forEach((input) => {
    const val = input.value.trim();
    if (val) {
      options.push({ label: input.dataset.label, text: val });
    }
  });
  return options;
}

function populateQuestionEditor({ question = '', options = [], source = 'manual', imageDataUrl = '' }) {
  el.questionInput.value = question;
  el.optionsEditor.querySelectorAll('.opt-field').forEach((input) => {
    const label = input.dataset.label;
    const found = options.find((o) => String(o.label).toUpperCase() === label);
    input.value = found ? found.text : '';
  });

  const sourceLabels = {
    dom: 'Đọc từ DOM',
    selection: 'Vùng bôi đen',
    ocr: 'OCR hình ảnh',
    ocr_candidate: 'Ảnh phát hiện',
    manual: 'Nhập thủ công'
  };
  el.questionSourceBadge.textContent = sourceLabels[source] || source;

  if (imageDataUrl) {
    state.ocrImageDataUrl = imageDataUrl;
    el.ocrImagePreviewRow.classList.remove('hidden');
  }
}

function renderAnalysisResult(analysis) {
  state.lastAnalysis = analysis;
  el.aiResultCard.classList.remove('hidden');

  const confMap = {
    high: `Tin cậy cao (${analysis.confidencePercent}%)`,
    medium: `Trung bình (${analysis.confidencePercent}%)`,
    low: `Thấp (${analysis.confidencePercent}%)`,
    insufficient: 'Không đủ dữ liệu'
  };
  el.confidenceBadge.className = `badge badge-${analysis.confidence}`;
  el.confidenceBadge.textContent = confMap[analysis.confidence] || analysis.confidence;

  if (analysis.insufficientData) {
    setBanner(
      el.aiInsufficientAlert,
      `AI không đủ dữ liệu để kết luận: ${analysis.missingInfo || analysis.explanation}`,
      'warning'
    );
  } else {
    setBanner(el.aiInsufficientAlert, '');
  }

  el.resultQuestionText.textContent = analysis.question || '(Không có nội dung)';
  el.resultOptionsList.innerHTML = '';

  const opts = Array.isArray(analysis.options) ? analysis.options : [];
  el.resultOptionsSection.classList.toggle('hidden', opts.length === 0);
  opts.forEach((opt) => {
    const li = document.createElement('li');
    li.textContent = `${opt.label}. ${opt.text}`;
    if (
      analysis.suggestedAnswer &&
      (String(analysis.suggestedAnswer).toUpperCase() === String(opt.label).toUpperCase() ||
        String(analysis.suggestedAnswer).toUpperCase().startsWith(`${String(opt.label).toUpperCase()}.`))
    ) {
      li.classList.add('is-suggested');
    }
    el.resultOptionsList.appendChild(li);
  });

  el.resultSuggestedAnswer.textContent = analysis.suggestedAnswer || 'Chưa thể kết luận';
  el.resultExplanationText.textContent = analysis.explanation || 'Không có giải thích bổ sung.';
}

async function handleReadFromPage() {
  if (!state.activeTab || !Number.isInteger(state.activeTab.id)) return;
  setBanner(el.aiProctorBanner, '');
  setBanner(el.aiStatusBanner, 'Đang đọc câu hỏi trên trang...', 'info');

  const res = await sendRuntimeMessage({
    type: 'SVA_DISPATCH_READ_QUESTION',
    payload: { tabId: state.activeTab.id }
  });

  if (res && res.blocked) {
    setBanner(el.aiStatusBanner, '');
    setBanner(el.aiProctorBanner, res.reason, 'danger');
    return;
  }

  if (res && res.ok) {
    populateQuestionEditor({
      question: res.question || '',
      options: res.options || [],
      source: res.source || 'dom',
      imageDataUrl: res.ocrCandidate && res.ocrCandidate.imageDataUrl ? res.ocrCandidate.imageDataUrl : ''
    });

    if (res.needsOcr) {
      setBanner(
        el.aiStatusBanner,
        res.reason || 'Phát hiện câu hỏi dạng hình ảnh/canvas. Hãy nhấn "OCR màn hình" hoặc "Phân tích với Gemini AI".',
        'warning'
      );
    } else {
      setBanner(el.aiStatusBanner, 'Đã trích xuất nội dung câu hỏi. Kiểm tra lại và nhấn "Phân tích với Gemini AI".', 'info');
    }
  } else {
    setBanner(
      el.aiStatusBanner,
      (res && res.reason) || 'Không tìm thấy câu hỏi trên trang. Hãy thử OCR màn hình hoặc nhập thủ công.',
      'warning'
    );
  }
}

async function handleCaptureScreenOcr() {
  if (!state.activeTab) return;
  setBanner(el.aiProctorBanner, '');
  setBanner(el.aiStatusBanner, 'Đang chụp màn hình và nhận diện chữ (OCR) bằng Gemini...', 'info');
  el.captureOcrBtn.disabled = true;

  try {
    const res = await sendRuntimeMessage({
      type: 'SVA_CAPTURE_VISIBLE_OCR',
      payload: {
        windowId: state.activeTab.windowId,
        tabId: state.activeTab.id
      }
    });

    if (res && res.blocked) {
      setBanner(el.aiStatusBanner, '');
      setBanner(el.aiProctorBanner, res.error, 'danger');
      return;
    }

    if (!res || !res.ok) {
      setBanner(el.aiStatusBanner, (res && res.error) || 'OCR thất bại.', 'danger');
      return;
    }

    const ocr = res.ocr || {};
    populateQuestionEditor({
      question: ocr.question || '',
      options: ocr.options || [],
      source: 'ocr',
      imageDataUrl: res.imageDataUrl || ''
    });

    if (!ocr.question && ocr.unreadableReason) {
      setBanner(el.aiStatusBanner, `OCR chưa đọc được rõ: ${ocr.unreadableReason}`, 'warning');
    } else {
      setBanner(el.aiStatusBanner, 'Đã trích xuất văn bản bằng OCR. Bạn có thể chỉnh sửa rồi nhấn Phân tích.', 'info');
    }
  } finally {
    el.captureOcrBtn.disabled = false;
  }
}

async function handleOcrImageDataUrl(dataUrl) {
  if (!dataUrl) return;
  setBanner(el.aiStatusBanner, 'Đang chạy OCR trên hình ảnh...', 'info');
  const res = await sendRuntimeMessage({
    type: 'SVA_OCR_IMAGE',
    payload: { imageDataUrl: dataUrl }
  });

  if (!res || !res.ok) {
    setBanner(el.aiStatusBanner, (res && res.error) || 'OCR hình ảnh thất bại.', 'danger');
    return;
  }
  const ocr = res.ocr || {};
  populateQuestionEditor({
    question: ocr.question || '',
    options: ocr.options || [],
    source: 'ocr',
    imageDataUrl: dataUrl
  });
  setBanner(
    el.aiStatusBanner,
    ocr.unreadableReason || 'Đã nhận diện nội dung từ ảnh. Nhấn "Phân tích với Gemini AI" để giải thích.',
    ocr.unreadableReason ? 'warning' : 'info'
  );
}

async function handleAnalyzeQuiz() {
  const question = el.questionInput.value.trim();
  const options = getEditorOptions();
  if (!question && !state.ocrImageDataUrl) {
    setBanner(el.aiStatusBanner, 'Vui lòng đọc câu hỏi từ trang, dùng OCR, hoặc nhập câu hỏi trước khi phân tích.', 'warning');
    return;
  }

  el.analyzeQuizBtn.disabled = true;
  el.reanalyzeBtn.disabled = true;
  setBanner(el.aiStatusBanner, 'Gemini AI đang phân tích câu hỏi...', 'info');

  try {
    const res = await sendRuntimeMessage({
      type: 'SVA_ANALYZE_QUIZ',
      payload: {
        question,
        options,
        pageTitle: state.activeTab ? state.activeTab.title : '',
        imageDataUrl: state.ocrImageDataUrl || ''
      }
    });

    if (!res || !res.ok) {
      setBanner(el.aiStatusBanner, (res && res.error) || 'Không thể phân tích câu hỏi.', 'danger');
      return;
    }

    setBanner(el.aiStatusBanner, '');
    renderAnalysisResult(res.analysis);
  } finally {
    el.analyzeQuizBtn.disabled = false;
    el.reanalyzeBtn.disabled = false;
  }
}

function bindEvents() {
  // Tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetTab = btn.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach((b) => {
        const active = b.dataset.tab === targetTab;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      });
      document.querySelectorAll('.tab-panel').forEach((panel) => {
        panel.classList.toggle('active', panel.id === `panel-${targetTab}`);
      });
    });
  });

  // Video Controls
  el.speedPresetGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('.preset-btn');
    if (!btn) return;
    dispatchVideo('SVA_SET_SPEED', { speed: Number(btn.dataset.speed) });
  });

  el.speedUpBtn.addEventListener('click', () => dispatchVideo('SVA_STEP_SPEED', { direction: 1 }));
  el.speedDownBtn.addEventListener('click', () => dispatchVideo('SVA_STEP_SPEED', { direction: -1 }));
  el.speedResetBtn.addEventListener('click', () => dispatchVideo('SVA_SET_SPEED', { speed: 1 }));
  el.videoSelector.addEventListener('change', () => renderVideoState(state.tabInfo));

  el.saveAsDefaultSpeedBtn.addEventListener('click', async () => {
    const current = Number(el.currentSpeedValue.textContent) || 1;
    state.settings = await updateSettings({ defaultSpeed: current });
    renderSettingsUI();
    showToast(`Đã lưu tốc độ mặc định: ${state.settings.defaultSpeed}x`);
  });

  el.togglePlayBtn.addEventListener('click', () => dispatchVideo('SVA_CONTROL_PLAYBACK', { action: 'togglePlay' }));
  el.toggleMuteBtn.addEventListener('click', () => dispatchVideo('SVA_CONTROL_PLAYBACK', { action: 'toggleMute' }));
  el.seekBackBtn.addEventListener('click', () => dispatchVideo('SVA_CONTROL_PLAYBACK', { action: 'seekBy', value: -10 }));
  el.seekForwardBtn.addEventListener('click', () => dispatchVideo('SVA_CONTROL_PLAYBACK', { action: 'seekBy', value: 10 }));

  // AI Quiz
  el.readPageQuestionBtn.addEventListener('click', handleReadFromPage);
  el.captureOcrBtn.addEventListener('click', handleCaptureScreenOcr);
  el.uploadOcrBtn.addEventListener('click', () => el.ocrFileInput.click());

  el.ocrFileInput.addEventListener('change', () => {
    const file = el.ocrFileInput.files && el.ocrFileInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => handleOcrImageDataUrl(String(reader.result || ''));
    reader.readAsDataURL(file);
    el.ocrFileInput.value = '';
  });

  // Allow pasting screenshot directly into Popup AI tab!
  document.addEventListener('paste', (event) => {
    const items = event.clipboardData && event.clipboardData.items;
    if (!items) return;
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        const blob = item.getAsFile();
        if (!blob) continue;
        const reader = new FileReader();
        reader.onload = () => handleOcrImageDataUrl(String(reader.result || ''));
        reader.readAsDataURL(blob);
        break;
      }
    }
  });

  el.clearOcrImageBtn.addEventListener('click', () => {
    state.ocrImageDataUrl = '';
    el.ocrImagePreviewRow.classList.add('hidden');
  });

  el.toggleManualModeBtn.addEventListener('click', () => {
    state.manualMode = !state.manualMode;
    el.questionSourceBadge.textContent = 'Nhập thủ công';
    el.questionInput.focus();
    showToast('Chế độ nhập câu hỏi thủ công đang sẵn sàng');
  });

  el.analyzeQuizBtn.addEventListener('click', handleAnalyzeQuiz);
  el.reanalyzeBtn.addEventListener('click', handleAnalyzeQuiz);

  el.copyAnswerBtn.addEventListener('click', async () => {
    if (!state.lastAnalysis) return;
    const a = state.lastAnalysis;
    const text = [
      `Câu hỏi: ${a.question}`,
      `Đáp án đề xuất: ${a.suggestedAnswer || 'Không đủ dữ liệu'}`,
      `Độ tin cậy: ${a.confidence} (${a.confidencePercent}%)`,
      `Giải thích: ${a.explanation}`
    ].join('\n');
    await navigator.clipboard.writeText(text);
    showToast('Đã sao chép câu trả lời vào clipboard');
  });

  // Ad Filtering
  el.adFilterEnabledToggle.addEventListener('change', () => {
    saveAdFilterUpdate({ enabled: el.adFilterEnabledToggle.checked });
  });

  el.adFilterModeSelect.addEventListener('change', () => {
    saveAdFilterUpdate({ mode: el.adFilterModeSelect.value });
  });

  async function addDomainToList(listType, rawInput) {
    const domain = normalizeDomain(rawInput);
    if (!domain) {
      showToast('Tên miền không hợp lệ (vd: example.com)');
      return;
    }
    const existing = state.settings.adFilter[listType];
    if (!existing.includes(domain)) {
      await saveAdFilterUpdate({ [listType]: [...existing, domain] });
      showToast(`Đã thêm ${domain}`);
    }
  }

  el.addIncludedSiteBtn.addEventListener('click', () => {
    addDomainToList('includedSites', el.includedSiteInput.value);
    el.includedSiteInput.value = '';
  });

  el.addExcludedSiteBtn.addEventListener('click', () => {
    addDomainToList('excludedSites', el.excludedSiteInput.value);
    el.excludedSiteInput.value = '';
  });

  el.addCurrentToIncludedBtn.addEventListener('click', () => {
    const host = (state.tabInfo && state.tabInfo.site && state.tabInfo.site.hostname) ||
      (state.activeTab && state.activeTab.url) || '';
    addDomainToList('includedSites', host);
  });

  el.addCurrentToExcludedBtn.addEventListener('click', () => {
    const host = (state.tabInfo && state.tabInfo.site && state.tabInfo.site.hostname) ||
      (state.activeTab && state.activeTab.url) || '';
    addDomainToList('excludedSites', host);
  });

  // Settings
  el.toggleApiKeyVisBtn.addEventListener('click', () => {
    const isPassword = el.geminiApiKeyInput.type === 'password';
    el.geminiApiKeyInput.type = isPassword ? 'text' : 'password';
    el.toggleApiKeyVisBtn.textContent = isPassword ? 'Ẩn' : 'Hiện';
  });

  el.saveApiSettingsBtn.addEventListener('click', async () => {
    state.settings = await updateSettings({
      geminiApiKey: el.geminiApiKeyInput.value.trim(),
      geminiModel: el.geminiModelSelect.value
    });
    showToast('Đã lưu cấu hình Gemini AI');
  });

  el.testApiKeyBtn.addEventListener('click', async () => {
    const apiKey = el.geminiApiKeyInput.value.trim();
    const model = el.geminiModelSelect.value;
    setBanner(el.apiTestBanner, 'Đang kiểm tra kết nối Gemini API...', 'info');
    const res = await sendRuntimeMessage({
      type: 'SVA_TEST_GEMINI_KEY',
      payload: { apiKey, model }
    });
    if (res && res.ok) {
      setBanner(el.apiTestBanner, `Kết nối thành công tới ${model}!`, 'info');
    } else {
      setBanner(el.apiTestBanner, (res && res.error) || 'Kết nối thất bại.', 'danger');
    }
  });

  el.defaultSpeedSelect.addEventListener('change', async () => {
    state.settings = await updateSettings({ defaultSpeed: Number(el.defaultSpeedSelect.value) });
    showToast(`Đã đặt tốc độ mặc định ${state.settings.defaultSpeed}x`);
  });

  el.autoApplySpeedToggle.addEventListener('change', async () => {
    state.settings = await updateSettings({ autoApplySpeed: el.autoApplySpeedToggle.checked });
  });

  if (el.autoPauseOnTabLeaveToggle) {
    el.autoPauseOnTabLeaveToggle.addEventListener('change', async () => {
      state.settings = await updateSettings({ autoPauseOnTabLeave: el.autoPauseOnTabLeaveToggle.checked });
      showToast(
        el.autoPauseOnTabLeaveToggle.checked
          ? 'Đã bật tạm dừng video khi ẩn tab'
          : 'Đã tắt tự động tạm dừng video khi ẩn tab'
      );
    });
  }

  if (el.enableSeekControlsToggle) {
    el.enableSeekControlsToggle.addEventListener('change', async () => {
      state.settings = await updateSettings({ enableSeekControls: el.enableSeekControlsToggle.checked });
      renderSettingsUI();
      showToast(
        el.enableSeekControlsToggle.checked
          ? 'Đã bật nút tua video (-10s / +10s)'
          : 'Đã tắt nút tua video để tránh cảnh báo website'
      );
    });
  }

  el.showSpeedHudToggle.addEventListener('change', async () => {
    state.settings = await updateSettings({ showSpeedHud: el.showSpeedHudToggle.checked });
  });

  el.darkModeToggle.addEventListener('change', async () => {
    state.settings = await updateSettings({ darkMode: el.darkModeToggle.checked });
    applyTheme(state.settings.darkMode);
  });

  el.debugLoggingToggle.addEventListener('change', async () => {
    state.settings = await updateSettings({ debugLogging: el.debugLoggingToggle.checked });
  });

  el.resetShortcutsBtn.addEventListener('click', async () => {
    state.settings = await updateSettings({ shortcuts: { ...DEFAULT_SETTINGS.shortcuts } });
    renderShortcutsEditor();
    renderShortcutSummary();
    showToast('Đã khôi phục phím tắt mặc định');
  });

  el.resetAllSettingsBtn.addEventListener('click', async () => {
    state.settings = await resetSettings();
    renderSettingsUI();
    await refreshTabState();
    showToast('Đã khôi phục cài đặt gốc');
  });
}

async function init() {
  cacheElements();
  bindEvents();

  state.settings = await getSettings();
  renderSettingsUI();

  state.activeTab = await getActiveTab();
  await refreshTabState();

  if (chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message) => {
      if (
        message &&
        message.type === 'SVA_POPUP_STATE_SYNC' &&
        message.payload &&
        state.activeTab &&
        message.payload.tabId === state.activeTab.id &&
        message.payload.tabState
      ) {
        renderVideoState(message.payload.tabState);
      }
    });
  }

  // Check if MutationObserver cached a recent question for this tab
  if (state.activeTab && Number.isInteger(state.activeTab.id)) {
    const cachedRes = await sendRuntimeMessage({
      type: 'SVA_GET_LAST_QUESTION',
      payload: { tabId: state.activeTab.id }
    });
    if (cachedRes && cachedRes.cached && cachedRes.cached.ok && cachedRes.cached.question && !el.questionInput.value) {
      populateQuestionEditor({
        question: cachedRes.cached.question,
        options: cachedRes.cached.options || [],
        source: cachedRes.cached.source || 'dom'
      });
    }
  }
}

document.addEventListener('DOMContentLoaded', init);
