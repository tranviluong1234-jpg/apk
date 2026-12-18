# HƯỚNG DẪN TEST THỰC TẾ TRÊN ĐIỆN THOẠI HONOR WIN (MagicOS / Android)

> Tài liệu này liệt kê đúng quy trình cấp quyền đặc thù trên HONOR MagicOS và bảng kiểm tra thực tế bắt buộc khi cầm máy **HONOR WIN** trên tay (vì trong môi trường build web không có thiết bị HONOR WIN thật hay `adb` kết nối trực tiếp).

---

## 1. Cấu hình quyền bắt buộc trên HONOR WIN trước khi test

1. **Quyền Micro (`RECORD_AUDIO`)**:
   - Vào **Cài đặt -> Ứng dụng -> VĨ LƯƠNG Ai BUSINESS -> Quyền -> Micrô -> Cho phép khi dùng ứng dụng / Luôn cho phép**.
2. **Quyền Hiển thị trên ứng dụng khác (`SYSTEM_ALERT_WINDOW`)**:
   - Trong app -> **Tab Cài đặt -> Bật Trợ lý nền** hoặc **Cài đặt Android -> Ứng dụng -> Quyền truy cập đặc biệt -> Hiển thị trên ứng dụng khác -> VĨ LƯƠNG Ai BUSINESS -> BẬT**.
3. **Tắt tối ưu pin & khóa tiến trình trên HONOR MagicOS** *(rất quan trọng với HONOR)*:
   - Vào **Cài đặt -> Pin -> Khởi chạy ứng dụng (App launch)**:
     - Tìm **VĨ LƯƠNG Ai BUSINESS** -> Tắt **Quản lý tự động**.
     - Bật cả 3 công tắc thủ công: **Tự khởi chạy (Auto-launch)**, **Khởi chạy phụ (Secondary launch)**, **Chạy ngầm (Run in background)**.
   - Vào **Đa nhiệm (Recent Apps)** -> Kéo thẻ **VĨ LƯƠNG Ai BUSINESS** xuống (hoặc chạm biểu tượng ổ khóa) để **Khóa ứng dụng trong RAM**.
4. **Quyền Đọc thông báo (`NotificationListenerService`)**:
   - **Tab Thông báo** hoặc **Cài đặt -> Quyền truy cập thông báo -> VĨ LƯƠNG Ai BUSINESS -> BẬT**.
5. **Quyền Google Speech / Ngôn ngữ Tiếng Việt Offline**:
   - Kiểm tra **Cài đặt -> Hệ thống -> Ngôn ngữ & Nhập liệu -> Nhận dạng giọng nói / Chuyển văn bản thành giọng nói (Google TTS)** đã tải gói `vi-VN` (Vietnamese).
6. **Thêm Quick Settings Tile "OK Trợ lý"**:
   - Vuốt thanh trạng thái HONOR xuống hết -> bấm **Sửa (Edit)** -> kéo tile **OK Trợ lý (Vĩ Lương)** lên vùng kích hoạt nhanh.

---

## 2. Kịch bản kiểm tra 4 trạng thái nhận diện "OK trợ lý" / "Hey Vĩ Lương"

| # | Trạng thái thiết bị | Thao tác test | Kết quả kỳ vọng |
|---|---|---|---|
| 1 | **Đang mở app (Foreground)** | Nói `"OK trợ lý, mở bài Thấm Thoát."` (hoặc `"Hey Vĩ Lương"`) | Có tiếng **Ting Ting** sạch (chỉ 1 lần, không ting liên tục); TTS xác nhận ngắn `"Dạ, em đang tìm mở bài Thấm Thoát."` -> mở phát nhạc -> TTS đọc kết quả phát thực tế, **không chặn nhạc đang phát**. |
| 2 | **Đang chuyển sang app khác** *(YouTube, Zalo, Chrome...)* | Bấm Home hoặc chuyển sang app khác, giữ công tắc nền **BẬT**, nói `"OK trợ lý"` | `AiForegroundService` (`foregroundServiceType=microphone`) bắt wake word -> phát **Ting Ting** -> bung **Bong bóng 3D nổi** `"Nghe đây anh Lương"` đè trên app khác -> nghe lệnh -> xử lý & đọc Native TTS. |
| 3 | **Màn hình đang khóa (Lock Screen)** | Nhấn nút nguồn tắt màn hình (màn hình khóa bật sáng hoặc chờ AOD), nói `"OK trợ lý"` | Không hiện overlay đen che kín; chỉ bung bong bóng 3D nổi trên màn hình khóa; câu hỏi an toàn trả lời ngay qua TTS; câu lệnh đơn hàng/tiền/tin nhắn nhắc mở khóa trung thực; tắt màn hình / thu bong bóng xong trả lại trạng thái chờ từ khóa. |
| 4 | **Thoát giao diện (Vuốt tắt Recents) khi dịch vụ nền BẬT** | Bật Trợ lý nền -> vuốt đóng UI khỏi Recents (nếu Honor không kill cứng service nhờ App Launch thủ công) -> nói `"OK trợ lý"` | Nếu service vẫn giữ micro nền, nghe được từ khóa & mở bong bóng; kiểm tra trong notification bar thấy thông báo nền `Đang chờ từ khóa` còn tồn tại. *(Lưu ý: nếu người dùng bấm "Buộc dừng / Force Stop" trong Cài đặt thì Android OS sẽ dừng mọi service theo chính sách hệ điều hành.)* |

---

## 3. Kiểm tra đồng bộ BẬT/TẮT 2 chiều & Đọc thông báo độc lập

1. **Tab Cài đặt <-> Tab Trợ lý <-> Quick Settings Tile**:
   - Tắt công tắc từ **Quick Settings Tile** trên thanh trạng thái -> Mở lại **Tab Cài đặt** & **Tab Trợ lý**: cả 2 giao diện phải chuyển ngay sang **ĐÃ TẮT** (`Service bị dừng` / `Đã tắt`).
   - Bật lại từ **Tab Cài đặt** -> Mở **Tab Trợ lý** & kéo **Quick Settings Tile**: đều hiện **Đang chờ từ khóa** / **Đang bật**.
   - Thử thu hồi quyền Micrô trong Cài đặt Android rồi bấm BẬT -> App **TUYỆT ĐỐI KHÔNG** hiện ON giả, phải báo trung thực `Mất quyền microphone` và tự trả công tắc về OFF.
2. **Đọc thông báo độc lập hoàn toàn**:
   - Tắt công tắc Wake-word (`OK trợ lý`) ở cả Quick Tile / Cài đặt / Tab Trợ lý.
   - Nhắn tin thử từ máy khác vào **Zalo / Messenger / SMS / Biến động số dư ngân hàng**.
   - Kỳ vọng: Vẫn ghi nhật ký thông báo và đọc thông báo bằng Native TTS bình thường, không bị tắt theo Mic Wake-word.
3. **Diagnostic Probe trên HONOR WIN**:
   - Vào **Tab Cài đặt -> Điều khiển Micro & Chế độ chờ "OK Trợ lý" -> Chạy Diagnostic Probe**.
   - Xác nhận:
     - `hardwareDspHotwordAvailable = false` kèm lý do minh bạch (app phổ thông không dùng `@SystemApi` hotword).
     - `audioRecordSilentZeros = false` khi nói gần mic (nếu Honor chặn mic ở app nền sẽ chuyển `true` và hiện cảnh báo trung thực `AudioRecord lỗi`).
     - `lastSampleDb > 0` phản ánh âm lượng micro thực tế.
