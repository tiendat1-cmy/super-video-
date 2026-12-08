/**
 * Super Video Assistant - Keyboard Shortcuts Utility
 * Normalizes, validates, and matches keyboard shortcuts safely without interfering with text inputs.
 */
(function initShortcuts(root) {
  'use strict';

  const DEFAULT_SHORTCUTS = {
    speedUp: 'Shift+Period',
    speedDown: 'Shift+Comma',
    speedReset: 'Shift+KeyR',
    togglePlay: 'Alt+KeyP',
    analyzeQuiz: 'Alt+KeyQ'
  };

  const SHORTCUT_LABELS = {
    speedUp: 'Tăng tốc độ video',
    speedDown: 'Giảm tốc độ video',
    speedReset: 'Đặt lại tốc độ 1x',
    togglePlay: 'Phát / Tạm dừng video',
    analyzeQuiz: 'Đọc câu hỏi trên trang'
  };

  const MODIFIER_KEYS = new Set([
    'Shift', 'ShiftLeft', 'ShiftRight',
    'Control', 'ControlLeft', 'ControlRight',
    'Alt', 'AltLeft', 'AltRight',
    'Meta', 'MetaLeft', 'MetaRight'
  ]);

  const CODE_DISPLAY_MAP = {
    Period: '>',
    Comma: '<',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    Space: 'Space',
    BracketRight: ']',
    BracketLeft: '[',
    Equal: '=',
    Minus: '-'
  };

  function isEditableTarget(target) {
    if (!target || typeof target !== 'object') return false;
    const tag = (target.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      return true;
    }
    if (target.isContentEditable) {
      return true;
    }
    if (typeof target.closest === 'function') {
      const editableAncestor = target.closest('[contenteditable=""], [contenteditable="true"], [role="textbox"]');
      if (editableAncestor) return true;
    }
    return false;
  }

  function normalizeEventCombo(event) {
    if (!event) return '';
    const code = event.code || '';
    const key = event.key || '';
    if (MODIFIER_KEYS.has(code) || MODIFIER_KEYS.has(key)) {
      return '';
    }

    const parts = [];
    if (event.ctrlKey) parts.push('Ctrl');
    if (event.altKey) parts.push('Alt');
    if (event.shiftKey) parts.push('Shift');
    if (event.metaKey) parts.push('Meta');

    const primary = code || normalizeKeyName(key);
    if (!primary) return '';
    parts.push(primary);
    return parts.join('+');
  }

  function normalizeKeyName(key) {
    if (!key) return '';
    if (key.length === 1) {
      if (/[a-z]/i.test(key)) return `Key${key.toUpperCase()}`;
      if (/[0-9]/.test(key)) return `Digit${key}`;
      if (key === '.') return 'Period';
      if (key === ',') return 'Comma';
      if (key === ' ') return 'Space';
    }
    return key;
  }

  function validateCombo(combo) {
    if (typeof combo !== 'string') return false;
    const trimmed = combo.trim();
    if (!trimmed) return false;
    const parts = trimmed.split('+').filter(Boolean);
    if (parts.length === 0) return false;
    const keyPart = parts[parts.length - 1];
    return !['Ctrl', 'Alt', 'Shift', 'Meta'].includes(keyPart);
  }

  function formatCombo(combo) {
    if (!combo || typeof combo !== 'string') return 'Chưa gán';
    return combo
      .split('+')
      .map((part) => {
        if (part.startsWith('Key')) return part.slice(3);
        if (part.startsWith('Digit')) return part.slice(5);
        return CODE_DISPLAY_MAP[part] || part;
      })
      .join(' + ');
  }

  function matchShortcut(event, shortcutsMap) {
    if (!event || !shortcutsMap || isEditableTarget(event.target)) {
      return null;
    }
    const combo = normalizeEventCombo(event);
    if (!combo) return null;

    for (const [action, boundCombo] of Object.entries(shortcutsMap)) {
      if (typeof boundCombo === 'string' && boundCombo.toLowerCase() === combo.toLowerCase()) {
        return action;
      }
    }
    return null;
  }

  function sanitizeShortcuts(input) {
    const clean = { ...DEFAULT_SHORTCUTS };
    if (!input || typeof input !== 'object') return clean;
    for (const key of Object.keys(DEFAULT_SHORTCUTS)) {
      if (validateCombo(input[key])) {
        clean[key] = input[key].trim();
      }
    }
    return clean;
  }

  const Shortcuts = {
    DEFAULT_SHORTCUTS,
    SHORTCUT_LABELS,
    isEditableTarget,
    normalizeEventCombo,
    validateCombo,
    formatCombo,
    matchShortcut,
    sanitizeShortcuts
  };

  root.__SVA__ = root.__SVA__ || {};
  root.__SVA__.Shortcuts = Shortcuts;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Shortcuts;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
