# HƯỚNG DẪN BUILD APK ANDROID – VĨ LƯƠNG Ai BUSINESS (`com.viluong.ai.business`)

## 1. Yêu cầu môi trường build APK
- **Node.js**: >= 20.x (`npm` >= 10.x)
- **JDK**: Java 17 hoặc Java 21 (khuyến nghị **JDK 21** khớp `sourceCompatibility/targetCompatibility` hoặc kiểm tra `android/app/build.gradle`)
- **Android SDK**: Android SDK Platform 35 (hoặc đúng `compileSdkVersion` trong `android/variables.gradle`) + Android SDK Build-Tools + Android Platform-Tools (`adb`)
- **Gradle Wrapper**: có sẵn trong `android/gradlew` (Linux/macOS) hoặc `android/gradlew.bat` (Windows)

---

## 2. Cấu trúc các tệp Native quan trọng đã nâng cấp
- `android/app/src/main/java/com/viluong/ai/business/AudioCoordinator.java`  
  Quản lý duy nhất (Single Owner) `AudioRecord` / `SpeechRecognizer` / Native TTS (`TextToSpeech` + `AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK`), phát Native PCM chime **"Ting Ting"** (`playNativeTingChime`) kèm chống vọng 520ms & chống trùng 1400ms, ưu tiên `SpeechRecognizer.createOnDeviceSpeechRecognizer` trên Android 13+ khi không có mạng.
- `android/app/src/main/java/com/viluong/ai/business/AiForegroundService.java`  
  Foreground Service `mediaPlayback|microphone` giữ vòng nghe từ khóa nền (`"OK trợ lý"`, `"Hey Vĩ Lương"`), ZCR Pre-VAD, phát hiện OS cắt micro (`AudioRecord` toàn 0 frame), đồng bộ trạng thái master `wakeWordMasterEnabled` (tắt dịch vụ nghe từ khóa **không ảnh hưởng** `NotificationReaderService`).
- `android/app/src/main/java/com/viluong/ai/business/FloatingBubbleService.java`  
  Bong bóng nổi 3D duy nhất ngoài app & trên màn hình khóa, phát `"Ting Ting"` trực tiếp qua `AudioCoordinator` rồi mở nghe câu lệnh ngay, hỗ trợ mở app nhanh và trả lời qua Native TTS.
- `android/app/src/main/java/com/viluong/ai/business/QuickAssistantTileService.java`  
  Quick Settings Tile 2 chiều trên thanh trạng thái Android, đồng bộ tức thời với Tab Cài đặt & Tab Trợ lý (`wakeAssistantState`), kiểm tra quyền Micro thực tế và không bật trạng thái giả.
- `android/app/src/main/java/com/viluong/ai/business/AdaptiveVoiceDiagnosticProbe.java`  
  Kiểm tra phần cứng/quyền theo Public Android SDK (`PackageManager`, `SpeechRecognizer`, `AudioRecord`, `PowerManager`, `KeyguardManager`, `NotificationReaderService`), tuyệt đối không dùng `@SystemApi`/`@hide`.
- `android/app/src/main/java/com/viluong/ai/business/ViLuongBridgePlugin.java`  
  Cầu nối Capacitor cho TypeScript <-> Android Native (`getWakeAssistantStatus`, `getVoiceDiagnosticProbe`, `setWakeAssistantEnabled`, `playNativeTing`, `startWakeWordService`, `stopWakeWordService`).

---

## 3. Các bước build APK (Terminal)

### Bước 1: Giải nén dự án & cài thư viện JS
```bash
unzip vi-luong-ai-business-complete.zip -d vi-luong-ai-business
cd vi-luong-ai-business
npm install
```

### Bước 2: Build giao diện Web & đồng bộ sang Android (`dist/` -> `android/app/src/main/assets/public`)
```bash
npm run build
npx cap sync android
```

> Lưu ý: Trong gói ZIP này, `android/app/src/main/assets/public` đã được đồng bộ sẵn từ bản `npm run build` mới nhất, tuy nhiên nên chạy lại `npm run build && npx cap sync android` sau mọi chỉnh sửa mới ở `src/`.

### Bước 3: Cấp quyền thực thi cho Gradle Wrapper (trên Linux/macOS)
```bash
chmod +x android/gradlew
```

### Bước 4: Build file APK Debug (hoặc Release)
```bash
cd android
./gradlew clean assembleDebug
```
- **Windows PowerShell / CMD**:
```bat
cd android
gradlew.bat clean assembleDebug
```

File APK kết quả nằm tại:
```
android/app/build/outputs/apk/debug/app-debug.apk
```

### Bước 5: Cài trực tiếp lên máy HONOR WIN qua ADB (nếu cắm cáp USB)
```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

---

## 4. Build bằng Android Studio (GUI)
1. Chạy `npm install && npm run build && npx cap sync android`.
2. Mở **Android Studio** -> **Open** -> chọn thư mục `android/`.
3. Chờ Gradle Sync hoàn tất.
4. Chọn **Build -> Build Bundle(s) / APK(s) -> Build APK(s)**.
5. Copy `app-debug.apk` vào điện thoại HONOR WIN và cài đặt.
