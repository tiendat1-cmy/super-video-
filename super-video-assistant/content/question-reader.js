/**
 * Super Video Assistant - Read-Only DOM Question & Options Reader + OCR Bridge
 * Extracts quiz questions and A/B/C/D options from DOM without interacting with inputs or submitting forms.
 * Refuses automatic extraction on proctored/supervised exam environments.
 */
(function initQuestionReader(root) {
  'use strict';

  const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

  function cleanText(text) {
    if (typeof text !== 'string') return '';
    return text.replace(/\s+/g, ' ').trim();
  }

  function isElementVisible(el) {
    if (!el) return false;
    if (el.hidden) return false;
    if (typeof getComputedStyle === 'function') {
      try {
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
          return false;
        }
      } catch (_e) {
        // Ignore in non-browser mocks
      }
    }
    return true;
  }

  function stripOptionPrefix(text) {
    return cleanText(text).replace(/^[A-F]\s*[.):\-]\s+/i, '').trim();
  }

  function normalizeOptions(rawOptions) {
    const unique = [];
    const seenTexts = new Set();

    for (const raw of rawOptions) {
      const cleaned = stripOptionPrefix(typeof raw === 'string' ? raw : (raw && raw.text) || '');
      if (!cleaned || seenTexts.has(cleaned.toLowerCase())) continue;
      seenTexts.add(cleaned.toLowerCase());
      const index = unique.length;
      if (index >= OPTION_LETTERS.length) break;
      unique.push({
        label: OPTION_LETTERS[index],
        text: cleaned
      });
    }
    return unique;
  }

  function extractLabelForInput(doc, inputEl) {
    if (!inputEl) return '';
    if (inputEl.id && doc && typeof doc.querySelector === 'function') {
      try {
        const explicitLabel = doc.querySelector(`label[for="${CSS.escape ? CSS.escape(inputEl.id) : inputEl.id}"]`);
        if (explicitLabel) return cleanText(explicitLabel.textContent || explicitLabel.innerText);
      } catch (_e) {
        // fallback
      }
    }
    if (typeof inputEl.closest === 'function') {
      const parentLabel = inputEl.closest('label');
      if (parentLabel) return cleanText(parentLabel.textContent || parentLabel.innerText);
      const roleOption = inputEl.closest('[role="radio"], [role="checkbox"], li, .answer, .option');
      if (roleOption) return cleanText(roleOption.textContent || roleOption.innerText);
    }
    return cleanText(inputEl.getAttribute && (inputEl.getAttribute('aria-label') || inputEl.value) || '');
  }

  function extractFromContainer(doc, container) {
    if (!container) return null;

    // 1. Try finding question prompt inside container
    const promptSelectors = [
      '.qtext',
      '.question-text',
      '.question_text',
      '.quiz-question-text',
      '[data-testid*="question" i]',
      '[role="heading"]',
      'legend',
      'h1, h2, h3, h4',
      'p'
    ];

    let questionText = '';
    for (const sel of promptSelectors) {
      const candidate = container.querySelector ? container.querySelector(sel) : null;
      if (candidate && isElementVisible(candidate)) {
        const t = cleanText(candidate.textContent || candidate.innerText);
        if (t && t.length >= 6) {
          questionText = t;
          break;
        }
      }
    }

    // 2. Try extracting options via inputs or role="radio"/"option" or list items
    const optionTexts = [];
    if (typeof container.querySelectorAll === 'function') {
      const inputs = container.querySelectorAll('input[type="radio"], input[type="checkbox"]');
      for (const inp of inputs) {
        if (!isElementVisible(inp) && inp.type !== 'radio' && inp.type !== 'checkbox') continue;
        const labelText = extractLabelForInput(doc, inp);
        if (labelText) optionTexts.push(labelText);
      }

      if (optionTexts.length < 2) {
        const roleOptions = container.querySelectorAll('[role="radio"], [role="checkbox"], [role="option"], .answer label, .option, .choice');
        for (const opt of roleOptions) {
          if (!isElementVisible(opt)) continue;
          const t = cleanText(opt.textContent || opt.innerText);
          if (t && t !== questionText) optionTexts.push(t);
        }
      }

      if (optionTexts.length < 2) {
        const listItems = container.querySelectorAll('li');
        for (const li of listItems) {
          if (!isElementVisible(li)) continue;
          const t = cleanText(li.textContent || li.innerText);
          if (t && t !== questionText) optionTexts.push(t);
        }
      }
    }

    const options = normalizeOptions(optionTexts);
    if (!questionText && options.length < 2) {
      return null;
    }

    // Check if container has images/canvas that might hold the actual question or diagram
    const mediaEl = container.querySelector ? container.querySelector('img, canvas, svg') : null;
    return {
      question: questionText,
      options,
      hasVisualMedia: Boolean(mediaEl),
      container
    };
  }

  function extractInlineTextPattern(doc) {
    if (!doc || !doc.body) return null;
    const rawText = (doc.body.innerText || doc.body.textContent || '').trim();
    if (!rawText) return null;

    const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const optionMatches = [];
    let firstOptionIdx = -1;

    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^([A-D])\s*[.):\-]\s+(.+)$/i);
      if (m) {
        if (firstOptionIdx === -1) firstOptionIdx = i;
        optionMatches.push({ label: m[1].toUpperCase(), text: cleanText(m[2]) });
      }
    }

    if (optionMatches.length >= 2 && firstOptionIdx > 0) {
      // Take up to 3 lines immediately preceding the first option as question context
      const startIdx = Math.max(0, firstOptionIdx - 3);
      const qText = cleanText(lines.slice(startIdx, firstOptionIdx).join(' '));
      return {
        question: qText,
        options: normalizeOptions(optionMatches),
        hasVisualMedia: false,
        container: doc.body
      };
    }
    return null;
  }

  function tryImageToDataUrl(doc, mediaEl) {
    if (!doc || !mediaEl) return null;
    try {
      const tag = (mediaEl.tagName || '').toUpperCase();
      if (tag === 'CANVAS' && typeof mediaEl.toDataURL === 'function') {
        return mediaEl.toDataURL('image/png');
      }
      if (tag === 'IMG' && mediaEl.complete && (mediaEl.naturalWidth || 0) > 40) {
        const canvas = doc.createElement('canvas');
        canvas.width = mediaEl.naturalWidth;
        canvas.height = mediaEl.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(mediaEl, 0, 0);
        return canvas.toDataURL('image/png');
      }
    } catch (_err) {
      // Tainted canvas (cross-origin image) -> fall back to tab screenshot OCR
      return null;
    }
    return null;
  }

  function findCandidateVisualQuiz(doc) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return null;
    const candidates = Array.from(doc.querySelectorAll('img, canvas'));
    let best = null;
    let bestArea = 0;

    for (const el of candidates) {
      if (!isElementVisible(el)) continue;
      const rect = typeof el.getBoundingClientRect === 'function'
        ? el.getBoundingClientRect()
        : { width: el.width || 0, height: el.height || 0, left: 0, top: 0 };
      const area = (rect.width || 0) * (rect.height || 0);
      if (rect.width >= 150 && rect.height >= 60 && area > bestArea) {
        bestArea = area;
        best = { element: el, rect };
      }
    }

    if (!best) return null;
    const imageDataUrl = tryImageToDataUrl(doc, best.element);
    return {
      imageDataUrl,
      needsScreenshotOcr: !imageDataUrl,
      rect: {
        left: Math.round(best.rect.left || 0),
        top: Math.round(best.rect.top || 0),
        width: Math.round(best.rect.width || 0),
        height: Math.round(best.rect.height || 0)
      }
    };
  }

  function createQuestionReader(options = {}) {
    const doc = options.document || (typeof document !== 'undefined' ? document : null);
    const win = options.window || (typeof window !== 'undefined' ? window : null);
    const siteDetector = options.siteDetector || (root.__SVA__ && root.__SVA__.SiteDetector) || null;
    const logger = options.logger || (root.__SVA__ && root.__SVA__.Logger
      ? root.__SVA__.Logger.createScopedLogger('QuestionReader')
      : console);

    let observer = null;

    function readCurrentQuestion() {
      // 1. Proctored / supervised exam guard
      if (siteDetector && typeof siteDetector.detectProctoredEnvironment === 'function') {
        const proctorCheck = siteDetector.detectProctoredEnvironment(doc, win);
        if (proctorCheck.isProctored) {
          logger.warn('Blocked quiz extraction due to proctored environment', proctorCheck.reasons);
          return {
            ok: false,
            blocked: true,
            reason: `Phát hiện bài kiểm tra có giám sát (${proctorCheck.reasons.join('; ')}). Tiện ích từ chối tự động đọc nội dung để đảm bảo tính liêm chính học thuật.`,
            question: '',
            options: [],
            source: 'blocked'
          };
        }
      }

      if (!doc) {
        return {
          ok: false,
          blocked: false,
          reason: 'Không truy cập được tài liệu trang web.',
          question: '',
          options: [],
          source: 'none'
        };
      }

      // 2. Check user text selection first (high signal if user highlighted a question!)
      const selectionText = win && typeof win.getSelection === 'function'
        ? cleanText(String(win.getSelection() || ''))
        : '';

      // 3. Structured quiz containers
      const containerSelectors = [
        '.que', // Moodle
        '.question_holder .question', // Canvas
        '.Qr7Oae', // Google Forms
        '[role="radiogroup"]',
        'fieldset',
        '[class*="quiz-question" i]',
        '[class*="question-container" i]',
        '[class*="question-card" i]',
        '.question',
        'form'
      ];

      let bestMatch = null;
      for (const sel of containerSelectors) {
        if (typeof doc.querySelectorAll !== 'function') break;
        const nodes = doc.querySelectorAll(sel);
        for (const node of nodes) {
          if (!isElementVisible(node)) continue;
          const extracted = extractFromContainer(doc, node);
          if (extracted && (extracted.question || extracted.options.length >= 2)) {
            if (!bestMatch || extracted.options.length > bestMatch.options.length) {
              bestMatch = extracted;
            }
          }
        }
        if (bestMatch && bestMatch.question && bestMatch.options.length >= 2) {
          break;
        }
      }

      if (!bestMatch) {
        bestMatch = extractInlineTextPattern(doc);
      }

      if (bestMatch && (bestMatch.question || bestMatch.options.length >= 2)) {
        const visualInfo = bestMatch.hasVisualMedia ? findCandidateVisualQuiz(doc) : null;
        return {
          ok: true,
          blocked: false,
          source: 'dom',
          question: bestMatch.question || selectionText,
          options: bestMatch.options,
          hasVisualMedia: bestMatch.hasVisualMedia,
          ocrCandidate: visualInfo,
          needsOcr: !bestMatch.question && Boolean(visualInfo)
        };
      }

      // 4. If selection text exists without structured options
      if (selectionText && selectionText.length >= 10) {
        return {
          ok: true,
          blocked: false,
          source: 'selection',
          question: selectionText,
          options: [],
          hasVisualMedia: false,
          needsOcr: false
        };
      }

      // 5. Visual / Image OCR candidate fallback
      const visualFallback = findCandidateVisualQuiz(doc);
      if (visualFallback) {
        return {
          ok: true,
          blocked: false,
          source: 'ocr_candidate',
          question: '',
          options: [],
          hasVisualMedia: true,
          ocrCandidate: visualFallback,
          needsOcr: true,
          reason: 'Không đọc được câu hỏi dạng chữ từ DOM, phát hiện hình ảnh/canvas có thể dùng OCR.'
        };
      }

      return {
        ok: false,
        blocked: false,
        source: 'none',
        question: '',
        options: [],
        hasVisualMedia: false,
        needsOcr: false,
        reason: 'Không tìm thấy câu hỏi rõ ràng trên trang. Bạn có thể bôi đen câu hỏi, dùng OCR màn hình, hoặc nhập thủ công.'
      };
    }

    function watchQuestionChanges(onChange) {
      if (!doc || typeof MutationObserver === 'undefined' || observer) return;
      const targetRoot = doc.body || doc.documentElement;
      if (!targetRoot) return;

      let lastSignature = '';
      let timer = null;

      observer = new MutationObserver(() => {
        if (win && typeof win.clearTimeout === 'function' && timer) {
          win.clearTimeout(timer);
        }
        const run = () => {
          const result = readCurrentQuestion();
          const sig = `${result.question}|${(result.options || []).map((o) => o.text).join('|')}`;
          if (sig !== lastSignature && (result.question || (result.options && result.options.length > 0))) {
            lastSignature = sig;
            if (typeof onChange === 'function') {
              onChange(result);
            }
          }
        };
        if (win && typeof win.setTimeout === 'function') {
          timer = win.setTimeout(run, 350);
        } else {
          run();
        }
      });

      observer.observe(targetRoot, {
        childList: true,
        subtree: true
      });
    }

    function destroy() {
      if (observer) {
        observer.disconnect();
        observer = null;
      }
    }

    return {
      readCurrentQuestion,
      watchQuestionChanges,
      destroy
    };
  }

  const QuestionReader = {
    OPTION_LETTERS,
    cleanText,
    normalizeOptions,
    createQuestionReader
  };

  root.__SVA__ = root.__SVA__ || {};
  root.__SVA__.QuestionReader = QuestionReader;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = QuestionReader;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
