# Super Video Assistant
**All-in-One Video Controller, AI Quiz Assistant (Gemini + OCR) & Policy-Compliant Ad Filtering**

Tiện ích mở rộng Google Chrome (Manifest V3) giúp điều khiển tốc độ video HTML5, hỗ trợ đọc và giải thích câu hỏi học tập bằng Gemini AI (kèm OCR hình ảnh), và lọc quảng cáo hiển thị trong phạm vi tuân thủ chính sách nền tảng.

---

## 1. Kiến trúc & Cấu trúc thư mục

```text
super-video-assistant/
├── manifest.json               # Cấu hình Chrome Extension Manifest V3 (quyền tối thiểu)
├── popup.html                  # Giao diện quản lý Popup (Dark Mode xanh tím & đen)
├── popup.css                   # CSS3 responsive, hỗ trợ Dark/Light Mode
├── popup.js                    # Controller Popup (ES Module)
├── background/
│   └── service-worker.js       # Background Service Worker (quản lý frame, gọi Gemini API, OCR tab)
├── content/
│   ├── site-detector.js        # Nhận diện nền tảng, trang thanh toán/đăng nhập & bài thi có giám sát
│   ├── video-controller.js     # Điều khiển HTML5 <video>, Shadow DOM, xác minh playbackRate thực tế
│   ├── question-reader.js      # Đọc câu hỏi A/B/C/D từ DOM (chỉ đọc) + phát hiện ảnh/canvas cần OCR
│   ├── ad-filter.js            # Lọc hiển thị quảng cáo tĩnh cục bộ tuân thủ chính sách
│   └── content.js              # Điều phối Content Script, phím tắt & MutationObserver
├── ai/
│   ├── prompt-builder.js       # Xây dựng prompt chuẩn JSON & bộ phân tích phản hồi
│   └── gemini-service.js       # Kết nối Gemini REST API (phân tích câu hỏi & Vision OCR)
├── utils/
│   ├── storage.js              # Quản lý Chrome Storage API, domain list, cài đặt mặc định
│   ├── shortcuts.js            # Chuẩn hóa và khớp phím tắt an toàn
│   └── logger.js               # Ghi log có phân cấp phục vụ debug
├── assets/
│   └── icons/                  # Bộ icon 16x16, 32x32, 48x48, 128x128
├── tests/
│   └── extension.test.mjs      # Bộ kiểm thử tự động Node.js (node:test)
└── README.md
```

---

## 2. Hướng dẫn cài đặt (Chrome Developer Mode)

1. Mở trình duyệt **Google Chrome** và truy cập địa chỉ: `chrome://extensions/`
2. Bật công tắc **Developer mode** (Chế độ dành cho nhà phát triển) ở góc trên bên phải.
3. Nhấn nút **Load unpacked** (Tải tiện ích đã giải nén).
4. Chọn đúng thư mục **`super-video-assistant`** (thư mục chứa trực tiếp file `manifest.json`, ví dụ: `...\tools\super-video-assistant`), **không** chọn thư mục cha `tools`.
5. Ghim biểu tượng **Super Video Assistant** lên thanh công cụ để sử dụng nhanh.

> **Lưu ý:** Nếu một tab trang web đã mở trước khi bạn cài hoặc tải lại tiện ích, hãy nhấn **F5 (tải lại trang)** để Content Script gắn vào trang đó.

---

## 3. Hướng dẫn sử dụng các Module

### Module 1: Video Speed Controller
- Mở tab **Video** trong Popup để xem số lượng video HTML5 phát hiện trên trang (bao gồm cả video nằm trong Shadow DOM và các iframe cho phép).
- Chọn nhanh tốc độ: `0.5x`, `1x`, `1.5x`, `2x`, `5x`, `10x`, `20x`, `50x` hoặc dùng nút `+` / `-`.
- Có thể chọn điều khiển **Tất cả video trên trang** hoặc **từng video cụ thể**.
- Phím tắt mặc định (có thể tùy chỉnh trong tab **Settings**):
  - `Shift + >`: Tăng tốc độ
  - `Shift + <`: Giảm tốc độ
  - `Shift + R`: Đặt lại `1x`
  - `Alt + P`: Phát / Tạm dừng video
- **Giới hạn kỹ thuật thực tế:**
  - Tiện ích gán `video.playbackRate` và kiểm tra lại giá trị `playbackRate` thực tế (kể cả sau khi trình phát custom chạy sự kiện `ratechange`).
  - Nhiều trình duyệt (như Chromium) giới hạn `playbackRate` tối đa khoảng `16x` hoặc một số website sẽ đặt lại tốc độ; mức `50x` **không đảm bảo hoạt động trên mọi trình phát**. Khi bị giới hạn, giao diện sẽ hiển thị cảnh báo với tốc độ thực tế.
  - Tiện ích không can thiệp vào hệ thống theo dõi tiến độ hay điều kiện hoàn thành khóa học.

### Module 2: AI Quiz Assistant & OCR
1. Vào tab **Settings**, nhập **Gemini API Key** của bạn (lấy tại Google AI Studio) và nhấn **Lưu cấu hình AI** (có thể nhấn **Kiểm tra kết nối**). API Key chỉ lưu cục bộ trong `chrome.storage.local`, không hardcode trong mã nguồn.
2. Tại tab **AI Quiz**:
   - **Đọc từ trang**: Tự động trích xuất câu hỏi và phương án `A, B, C, D` từ DOM (hoặc đoạn văn bản bạn vừa bôi đen).
   - **OCR màn hình**: Chụp vùng hiển thị tab hiện tại (`activeTab`) và gửi tới Gemini Vision để đọc nội dung chữ từ hình ảnh/canvas.
   - **Tải ảnh OCR / Dán ảnh (Ctrl+V)**: Tải file ảnh hoặc dán ảnh chụp màn hình trực tiếp vào Popup để OCR.
   - **Nhập thủ công**: Nhập hoặc chỉnh sửa trực tiếp câu hỏi và các phương án trước khi phân tích.
3. Nhấn **Phân tích với Gemini AI** để xem: nội dung câu hỏi, các phương án, đáp án đề xuất, giải thích chi tiết và mức độ tự tin. Hỗ trợ **Phân tích lại** và **Sao chép câu trả lời**.
- **Cam kết an toàn & liêm chính:**
  - Tiện ích **chỉ đọc** nội dung, **không tự động chọn đáp án** và **không tự nộp bài**.
  - Tự động **từ chối** trích xuất/OCR trên các trang phát hiện công cụ giám sát thi (Proctorio, Honorlock, Respondus, Examity, Safe Exam Browser...).
  - Khi thiếu dữ liệu hoặc hình ảnh mờ, AI sẽ thông báo rõ thay vì suy đoán.

### Module 3: Ad Filtering (Tuân thủ chính sách)
- Bật/tắt tại tab **Ad Filter**.
- Hỗ trợ 2 chế độ: **Áp dụng tất cả website (trừ ngoại lệ)** hoặc **Chỉ áp dụng trên website được thêm**, kèm quản lý danh sách website áp dụng & danh sách ngoại lệ.
- Chỉ dùng bộ chọn CSS hiển thị tĩnh cục bộ cho các khung quảng cáo hiển thị phổ biến; **không tải mã lọc từ bên ngoài**, **không thu thập dữ liệu cá nhân**, **không can thiệp vào trang đăng nhập, xác thực hay thanh toán**.
- **Trên YouTube:** Tiện ích **không chặn quảng cáo video**, **không tua/bỏ qua quảng cáo** và **không né tránh cơ chế kiểm tra của YouTube**, đồng thời cung cấp liên kết tới [YouTube Premium](https://www.youtube.com/premium).

---

## 4. Kiểm thử

Chạy bộ kiểm thử tự động (Node.js 20+):

```bash
node --test tests/extension.test.mjs
```
