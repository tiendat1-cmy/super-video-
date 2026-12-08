/**
 * Super Video Assistant - Gemini API Service (ES Module)
 * Handles text & multimodal OCR calls to Gemini REST API without hardcoding keys or using eval().
 */

import {
  buildQuizAnalysisPrompt,
  buildOcrExtractionPrompt,
  parseGeminiJsonResponse
} from './prompt-builder.js';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const DEFAULT_MODEL = 'gemini-2.5-flash';
const REQUEST_TIMEOUT_MS = 30000;

export function parseDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) return null;
  return {
    mimeType: match[1],
    data: match[2]
  };
}

function mapHttpError(status, bodyText) {
  let detail = '';
  try {
    const parsed = JSON.parse(bodyText);
    detail = parsed && parsed.error && parsed.error.message ? parsed.error.message : '';
  } catch (_e) {
    detail = '';
  }

  if (status === 400) {
    return `Yêu cầu không hợp lệ (400): ${detail || 'Kiểm tra lại dữ liệu đầu vào hoặc tên model.'}`;
  }
  if (status === 401 || status === 403) {
    return `API Key Gemini không hợp lệ hoặc không có quyền truy cập (${status}). ${detail}`;
  }
  if (status === 404) {
    return `Không tìm thấy model Gemini được chọn (404). ${detail}`;
  }
  if (status === 429) {
    return `Vượt giới hạn tần suất Gemini API (429). Vui lòng đợi giây lát rồi thử lại.`;
  }
  if (status >= 500) {
    return `Máy chủ Gemini đang gặp sự cố (${status}). Vui lòng thử lại sau.`;
  }
  return `Lỗi Gemini API (${status}): ${detail || 'Không xác định'}`;
}

async function callGemini({ apiKey, model = DEFAULT_MODEL, parts, fetchImpl = fetch, responseMimeType = 'application/json' }) {
  const trimmedKey = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!trimmedKey) {
    throw new Error('Chưa cấu hình Gemini API Key. Vui lòng nhập API Key trong tab Cài đặt.');
  }

  const targetModel = typeof model === 'string' && model.trim() ? model.trim() : DEFAULT_MODEL;
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(targetModel)}:generateContent`;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller
    ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    : null;

  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': trimmedKey
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType
        }
      }),
      signal: controller ? controller.signal : undefined
    });

    if (!response.ok) {
      const errorBody = await response.text().catch(() => '');
      throw new Error(mapHttpError(response.status, errorBody));
    }

    const payload = await response.json();
    const candidate = payload && payload.candidates && payload.candidates[0];
    if (!candidate) {
      const blockReason = payload && payload.promptFeedback && payload.promptFeedback.blockReason;
      throw new Error(blockReason
        ? `Yêu cầu bị bộ lọc an toàn của Gemini từ chối (${blockReason}).`
        : 'Gemini API không trả về kết quả nào.');
    }

    const textParts = candidate.content && Array.isArray(candidate.content.parts)
      ? candidate.content.parts.map((p) => p.text || '').join('\n').trim()
      : '';

    if (!textParts) {
      throw new Error('Gemini API trả về nội dung rỗng.');
    }

    return textParts;
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error('Hết thời gian chờ phản hồi từ Gemini API (30 giây).');
    }
    throw err;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

export async function testApiKey({ apiKey, model = DEFAULT_MODEL, fetchImpl = fetch }) {
  const raw = await callGemini({
    apiKey,
    model,
    fetchImpl,
    responseMimeType: 'application/json',
    parts: [{ text: 'Trả lời JSON: {"ok": true, "message": "Connected"}' }]
  });
  const parsed = parseGeminiJsonResponse(raw);
  return {
    ok: Boolean(parsed && parsed.ok !== false),
    model
  };
}

export async function extractQuizFromImage({ apiKey, model = DEFAULT_MODEL, imageDataUrl, fetchImpl = fetch }) {
  const parsedImage = parseDataUrl(imageDataUrl);
  if (!parsedImage) {
    throw new Error('Dữ liệu hình ảnh OCR không hợp lệ (cần định dạng data:image/...;base64,...).');
  }

  const prompt = buildOcrExtractionPrompt();
  const rawText = await callGemini({
    apiKey,
    model,
    fetchImpl,
    parts: [
      { text: prompt },
      {
        inlineData: {
          mimeType: parsedImage.mimeType,
          data: parsedImage.data
        }
      }
    ]
  });

  const parsed = parseGeminiJsonResponse(rawText);
  return {
    question: typeof parsed.question === 'string' ? parsed.question.trim() : '',
    options: Array.isArray(parsed.options) ? parsed.options : [],
    hasDiagram: Boolean(parsed.hasDiagram),
    unreadableReason: typeof parsed.unreadableReason === 'string' ? parsed.unreadableReason.trim() : ''
  };
}

export async function analyzeQuiz({
  apiKey,
  model = DEFAULT_MODEL,
  question,
  options = [],
  pageTitle = '',
  extraNotes = '',
  imageDataUrl = '',
  fetchImpl = fetch
}) {
  const cleanQuestion = typeof question === 'string' ? question.trim() : '';
  const parsedImage = imageDataUrl ? parseDataUrl(imageDataUrl) : null;

  if (!cleanQuestion && !parsedImage) {
    return {
      question: '',
      options: [],
      suggestedAnswer: null,
      explanation: 'Không đủ dữ liệu để phân tích: Chưa có nội dung câu hỏi hoặc hình ảnh đính kèm.',
      confidence: 'insufficient',
      confidencePercent: 0,
      insufficientData: true,
      missingInfo: 'Thiếu nội dung câu hỏi và hình ảnh.'
    };
  }

  const prompt = buildQuizAnalysisPrompt({
    question: cleanQuestion,
    options,
    pageTitle,
    extraNotes
  });

  const parts = [{ text: prompt }];
  if (parsedImage) {
    parts.push({
      inlineData: {
        mimeType: parsedImage.mimeType,
        data: parsedImage.data
      }
    });
  }

  const rawText = await callGemini({
    apiKey,
    model,
    fetchImpl,
    parts
  });

  const parsed = parseGeminiJsonResponse(rawText);
  const insufficient = Boolean(parsed.insufficientData) || parsed.confidence === 'insufficient';

  return {
    question: typeof parsed.question === 'string' && parsed.question.trim() ? parsed.question.trim() : cleanQuestion,
    options: Array.isArray(parsed.options) && parsed.options.length > 0 ? parsed.options : options,
    suggestedAnswer: insufficient ? null : (parsed.suggestedAnswer ? String(parsed.suggestedAnswer).trim() : null),
    explanation: typeof parsed.explanation === 'string' ? parsed.explanation.trim() : '',
    confidence: ['high', 'medium', 'low', 'insufficient'].includes(parsed.confidence)
      ? parsed.confidence
      : (insufficient ? 'insufficient' : 'medium'),
    confidencePercent: Number.isFinite(Number(parsed.confidencePercent))
      ? Math.max(0, Math.min(100, Math.round(Number(parsed.confidencePercent))))
      : (insufficient ? 0 : 70),
    insufficientData: insufficient,
    missingInfo: typeof parsed.missingInfo === 'string' ? parsed.missingInfo.trim() : ''
  };
}
