/**
 * Super Video Assistant - Gemini Prompt Builder & Response Parser (ES Module)
 */

export function buildQuizAnalysisPrompt({ question, options = [], pageTitle = '', extraNotes = '' }) {
  const cleanQuestion = String(question || '').trim();
  const formattedOptions = Array.isArray(options) && options.length > 0
    ? options
        .map((opt) => `${opt.label || '?'}. ${String(opt.text || '').trim()}`)
        .filter((line) => line.length > 3)
        .join('\n')
    : 'Không có danh sách phương án trắc nghiệm cố định (câu hỏi tự luận hoặc người dùng chưa nhập phương án).';

  return [
    'Bạn là trợ lý học tập AI chính xác, khách quan và trung thực.',
    'Nhiệm vụ: Phân tích câu hỏi và các phương án dưới đây, sau đó trả lời CHỈ BẰNG MỘT ĐỐI TƯỢNG JSON HỢP LỆ (không thêm text ngoài JSON).',
    '',
    'Quy tắc bắt buộc:',
    '1. Nếu câu hỏi bị thiếu dữ liệu, bị cắt cụt, thiếu hình vẽ/biểu đồ tham chiếu mà không có ảnh đính kèm, hoặc không đủ căn cứ để kết luận chính xác, BẮT BUỘC đặt "insufficientData": true, "suggestedAnswer": null, "confidence": "insufficient", "confidencePercent": 0, và giải thích rõ phần thông tin còn thiếu trong "missingInfo" và "explanation".',
    '2. Không bịa đặt thông tin hoặc đoán bừa khi thiếu dữ kiện.',
    '3. Giải thích ngắn gọn, rõ ràng, dễ hiểu bằng tiếng Việt.',
    '',
    pageTitle ? `Ngữ cảnh trang: ${pageTitle}` : '',
    extraNotes ? `Ghi chú bổ sung: ${extraNotes}` : '',
    `Câu hỏi:\n${cleanQuestion || '(Không có văn bản câu hỏi - hãy đọc từ hình ảnh đính kèm nếu có)'}`,
    '',
    `Các phương án:\n${formattedOptions}`,
    '',
    'Cấu trúc JSON bắt buộc:',
    '{',
    '  "question": "Nội dung câu hỏi đã chuẩn hóa",',
    '  "options": [{"label": "A", "text": "..."}],',
    '  "suggestedAnswer": "A (hoặc nội dung đáp án ngắn gọn, hoặc null nếu thiếu dữ liệu)",',
    '  "explanation": "Giải thích chi tiết lý do chọn đáp án hoặc lý do không đủ dữ liệu",',
    '  "confidence": "high | medium | low | insufficient",',
    '  "confidencePercent": 85,',
    '  "insufficientData": false,',
    '  "missingInfo": ""',
    '}'
  ]
    .filter((line) => line !== '')
    .join('\n');
}

export function buildOcrExtractionPrompt() {
  return [
    'Bạn là công cụ OCR chính xác cho câu hỏi trắc nghiệm và bài tập trên màn hình.',
    'Hãy trích xuất nguyên văn nội dung câu hỏi và các phương án A, B, C, D (nếu có) từ hình ảnh được cung cấp.',
    'Trả về CHỈ MỘT ĐỐI TƯỢNG JSON HỢP LỆ:',
    '{',
    '  "question": "Nội dung câu hỏi đọc được từ ảnh (để trống nếu không đọc được)",',
    '  "options": [{"label": "A", "text": "..."}],',
    '  "hasDiagram": false,',
    '  "unreadableReason": ""',
    '}',
    'Không tự ý bịa thêm chữ nếu ảnh bị mờ hoặc không chứa câu hỏi; ghi rõ vào "unreadableReason".'
  ].join('\n');
}

export function parseGeminiJsonResponse(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new Error('Phản hồi từ Gemini API trống.');
  }

  let cleaned = rawText.trim();
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  }

  // Try direct parse first
  try {
    return JSON.parse(cleaned);
  } catch (_e) {
    // Attempt extracting outermost JSON object
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const slice = cleaned.slice(firstBrace, lastBrace + 1);
      return JSON.parse(slice);
    }
    throw new Error('Không thể phân tích định dạng JSON từ phản hồi Gemini.');
  }
}
