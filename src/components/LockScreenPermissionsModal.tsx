import React, { useEffect, useState } from 'react';
import { AppSettings } from '../types/app';
import { requestAecMicrophone } from '../utils/assistantEngine';
import { getBridge, isNativeAndroid } from '../utils/capacitorBridge';
import { Icon3D } from './Icon3D';

interface LockScreenPermissionsModalProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onClose: () => void;
  onSpeakText: (text: string) => void;
}

export const LockScreenPermissionsModal: React.FC<LockScreenPermissionsModalProps> = ({
  settings,
  onUpdateSettings,
  onClose,
  onSpeakText,
}) => {
  const [stepStatus, setStepStatus] = useState<{
    overlay: boolean;
    battery: boolean;
    mic: boolean;
    defaultAssistant: boolean;
  }>({
    overlay: Boolean(settings.permissions.overlay),
    battery: Boolean(settings.permissions.background247 && settings.permissions.batteryUnrestricted),
    mic: Boolean(settings.permissions.microphone),
    defaultAssistant: false,
  });
  const [isHonorDevice, setIsHonorDevice] = useState(false);
  const [note, setNote] = useState('');

  const refreshRealStatuses = async () => {
    const bridge = getBridge();
    if (!bridge) return;
    try {
      const [ov, bat, mic, defAssist] = await Promise.all([
        bridge.isOverlayPermissionGranted?.().catch(() => ({ granted: false })),
        bridge.isBatteryOptimizationIgnored?.().catch(() => ({ ignored: false })),
        bridge.isMicrophoneGranted?.().catch(() => ({ granted: false })),
        bridge.isDefaultAssistant?.().catch(() => null),
      ]);
      const overlayOk = Boolean(ov && 'granted' in ov ? ov.granted : false);
      const batteryOk = Boolean(bat && 'ignored' in bat ? bat.ignored : false);
      const micOk = Boolean(mic && 'granted' in mic ? mic.granted : false);
      const defaultOk = Boolean(defAssist && 'isDefault' in defAssist ? defAssist.isDefault : false);

      if (defAssist && 'isHonorOrHuawei' in defAssist) {
        setIsHonorDevice(Boolean(defAssist.isHonorOrHuawei));
      }
      setStepStatus({
        overlay: overlayOk,
        battery: batteryOk,
        mic: micOk,
        defaultAssistant: defaultOk,
      });
      onUpdateSettings({
        permissions: {
          ...settings.permissions,
          overlay: overlayOk,
          lockScreen: overlayOk,
          background247: batteryOk,
          batteryUnrestricted: batteryOk,
          microphone: micOk,
        },
      });
    } catch {
      // Keep last known UI state on bridge read failure
    }
  };

  useEffect(() => {
    void refreshRealStatuses();
    const bridge = getBridge();
    let permHandle: { remove: () => Promise<void> } | null = null;
    if (bridge?.addListener) {
      void bridge
        .addListener('permissionsMayHaveChanged', () => {
          void refreshRealStatuses();
        })
        .then((h) => {
          permHandle = h;
        })
        .catch(() => {});
    }
    const onFocus = () => {
      void refreshRealStatuses();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      if (permHandle) {
        void permHandle.remove().catch(() => {});
      }
    };
  }, []);

  const handleEnableStep1Overlay = async () => {
    const bridge = getBridge();
    if (!isNativeAndroid() || !bridge?.requestOverlayPermission) {
      setNote('Quyền bong bóng nổi (Hiển thị trên ứng dụng khác) chỉ khả dụng trên ứng dụng Android APK.');
      return;
    }
    try {
      const res = await bridge.requestOverlayPermission();
      const granted = Boolean(res?.granted);
      setStepStatus((p) => ({ ...p, overlay: granted }));
      onUpdateSettings({
        lockScreenAssistantEnabled: granted ? true : settings.lockScreenAssistantEnabled,
        permissions: { ...settings.permissions, overlay: granted, lockScreen: granted },
      });
      if (granted) {
        setNote('Đã xác nhận quyền Hiển thị trên ứng dụng khác ✓');
        onSpeakText('Đã bật quyền bong bóng nổi trên ứng dụng khác.');
      } else if (res?.opened) {
        setNote(
          res.usedFallback
            ? 'Đã mở Thông tin ứng dụng. Anh tìm mục "Hiển thị trên ứng dụng khác" → Cho phép rồi quay lại, trạng thái sẽ tự cập nhật.'
            : 'Đã mở Cài đặt bong bóng nổi. Anh gạt bật "Cho phép hiển thị trên ứng dụng khác" rồi quay lại để xác nhận.'
        );
      } else {
        setNote('Không mở được màn hình cài đặt tự động. Anh vào Cài đặt Android → Ứng dụng → VĨ LƯƠNG Ai BUSINESS → Hiển thị trên ứng dụng khác.');
      }
    } catch {
      setNote('Không thể kiểm tra quyền bong bóng nổi lúc này. Anh mở Cài đặt Android để cấp thủ công.');
    }
  };

  const handleEnableStep2Background = async () => {
    const bridge = getBridge();
    if (!isNativeAndroid() || !bridge) {
      setNote('Quyền miễn tối ưu hóa pin chỉ khả dụng khi cài đặt bản APK trên Android.');
      return;
    }
    try {
      await bridge.startWakeWordService?.();
      const res = await bridge.requestIgnoreBatteryOptimization?.();
      const ignored = Boolean(res?.ignored);
      setStepStatus((p) => ({ ...p, battery: ignored }));
      onUpdateSettings({
        backgroundAssistantEverywhere: true,
        wakeWordEnabled: true,
        permissions: {
          ...settings.permissions,
          background247: ignored,
          batteryUnrestricted: ignored,
        },
      });
      if (ignored) {
        setNote('Đã xác nhận miễn tối ưu hóa pin (Không được phép) ✓. Lưu ý: Android/OEM vẫn có thể tạm dừng nền trong tình huống tiết kiệm pin cực đoan.');
        onSpeakText('Ứng dụng đã được miễn tối ưu hóa pin.');
      } else if (res?.opened) {
        setNote(
          isHonorDevice
            ? 'Anh chọn "Cho phép" rồi quay lại. Trên HONOR/MagicOS, nên mở thêm Quản lý khởi chạy ứng dụng → Tắt tự động và bật Tự khởi chạy / Chạy nền.'
            : 'Anh chọn "Cho phép" (Không tối ưu hóa pin) trong hộp thoại vừa mở rồi quay lại để tự cập nhật trạng thái.'
        );
      } else {
        setNote('Vui lòng vào Cài đặt Android → Pin → Tối ưu hóa pin → Chọn VĨ LƯƠNG Ai BUSINESS → Không được phép.');
      }
    } catch {
      setNote('Không mở được hộp thoại tối ưu hóa pin. Anh mở Cài đặt Android → Tối ưu hóa pin để chỉnh thủ công.');
    }
  };

  const handleEnableStep3Mic = async () => {
    const bridge = getBridge();
    let granted = false;
    if (isNativeAndroid() && bridge?.requestMicrophonePermission) {
      try {
        const res = await bridge.requestMicrophonePermission();
        granted = Boolean(res?.granted);
        if (granted) {
          await bridge.startWakeWordService?.();
        }
      } catch {
        granted = false;
      }
    } else {
      granted = await requestAecMicrophone();
    }
    setStepStatus((p) => ({ ...p, mic: granted }));
    onUpdateSettings({
      wakeWordEnabled: granted ? true : settings.wakeWordEnabled,
      antiSelfAudioEnabled: true,
      noiseFilterMinDb: settings.noiseFilterMinDb ?? 40,
      permissions: {
        ...settings.permissions,
        microphone: granted,
      },
    });
    setNote(
      granted
        ? 'Đã xác nhận quyền Micro ✓ và bộ lọc ồn 40dB chống nhận nhầm tiếng TV.'
        : 'Micro chưa được cấp quyền. Anh chọn Cho phép Micro (hoặc vào Cài đặt ứng dụng → Quyền → Micro) để dùng trợ lý giọng nói.'
    );
    if (granted) {
      onSpeakText('Bước 3 đã bật Micro và bộ lọc ồn 40 đề xi ben.');
    }
  };

  const handleEnableStep4DefaultAssistant = async () => {
    const bridge = getBridge();
    if (!isNativeAndroid() || !bridge?.requestDefaultAssistantRole) {
      setNote('Tính năng đặt Trợ lý mặc định chỉ hoạt động khi cài đặt APK trên điện thoại Android.');
      return;
    }
    try {
      const res = await bridge.requestDefaultAssistantRole();
      if (res?.isDefault) {
        setStepStatus((p) => ({ ...p, defaultAssistant: true }));
        setNote('Đã đặt VĨ LƯƠNG Ai BUSINESS làm Trợ lý kỹ thuật số mặc định của Android.');
        onSpeakText('Đã đặt Vĩ Lương làm trợ lý mặc định Android.');
      } else {
        await bridge.openDefaultAssistantSettings?.();
        setNote(
          isHonorDevice
            ? 'Trên HONOR MagicOS, anh vào Mục Ứng dụng trợ lý mặc định và chọn Trợ lý Vĩ Lương AI.'
            : 'Anh chọn Trợ lý Vĩ Lương AI trong màn hình Cài đặt Trợ lý mặc định vừa mở.'
        );
      }
    } catch {
      await bridge.openDefaultAssistantSettings?.().catch(() => null);
    }
  };

  const allDone = stepStatus.overlay && stepStatus.battery && stepStatus.mic;

  const handleFinish = () => {
    onUpdateSettings({
      lockScreenPermissionsDone: true,
      lockScreenAssistantEnabled: true,
      wakeWordEnabled: true,
      backgroundAssistantEverywhere: true,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[65] bg-slate-950/55 backdrop-blur-md flex items-end sm:items-center justify-center p-3 sm:p-5">
      <div className="app-card max-w-lg w-full p-5 sm:p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <Icon3D name="shield" size={48} className="shrink-0" />
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-extrabold">
                Bật quyền Trợ lý &amp; Màn hình khóa
              </h2>
              <p className="text-xs app-text-muted">
                Thiết lập 1 lần để gọi &ldquo;OK Trợ lý&rdquo;, &ldquo;Hey Vĩ Lương&rdquo; hoặc giữ nút nguồn là lên ngay
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleFinish}
            className="btn-glass-secondary min-h-[34px] px-2.5 text-xs font-bold cursor-pointer shrink-0"
          >
            Đóng
          </button>
        </div>

        <div className="space-y-3">
          {/* Step 1 */}
          <div className="app-card-muted p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border border-white/70">
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-xs font-extrabold">
                Bước 1: Hiện trên màn hình khóa &amp; ứng dụng khác
              </p>
              <p className="text-[11px] app-text-muted leading-relaxed">
                Cho phép bong bóng &ldquo;Nghe đây anh Lương&rdquo; nổi lên khi gọi, vẫn ẩn đơn hàng &amp; tiền.
              </p>
            </div>
            <button
              type="button"
              onClick={handleEnableStep1Overlay}
              className={`${
                stepStatus.overlay ? 'btn-glass-secondary text-emerald-700 dark:text-emerald-300' : 'btn-glass-3d'
              } min-h-[38px] px-3.5 text-xs font-extrabold self-start sm:self-auto shrink-0 cursor-pointer whitespace-nowrap`}
            >
              {stepStatus.overlay ? 'Đã bật ✓' : 'Bật ngay'}
            </button>
          </div>

          {/* Step 2 */}
          <div className="app-card-muted p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border border-white/70">
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-xs font-extrabold">
                Bước 2: Chạy nền 24/7 &amp; Tắt tối ưu pin
              </p>
              <p className="text-[11px] app-text-muted leading-relaxed">
                Giữ Foreground Service nghe lệnh ổn định, không bị máy tắt ngầm khi khóa màn hình.
              </p>
            </div>
            <button
              type="button"
              onClick={handleEnableStep2Background}
              className={`${
                stepStatus.battery ? 'btn-glass-secondary text-emerald-700 dark:text-emerald-300' : 'btn-glass-3d'
              } min-h-[38px] px-3.5 text-xs font-extrabold self-start sm:self-auto shrink-0 cursor-pointer whitespace-nowrap`}
            >
              {stepStatus.battery ? 'Đã bật ✓' : 'Bật ngay'}
            </button>
          </div>

          {/* Step 3 */}
          <div className="app-card-muted p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border border-white/70">
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-xs font-extrabold">
                Bước 3: Mic luôn bật &amp; Lọc tiếng ồn dưới 40dB
              </p>
              <p className="text-[11px] app-text-muted leading-relaxed">
                Chỉ nhận đúng &ldquo;OK Trợ lý&rdquo; / &ldquo;Hey Vĩ Lương&rdquo;, chặn tiếng TV xung quanh.
              </p>
            </div>
            <button
              type="button"
              onClick={handleEnableStep3Mic}
              className={`${
                stepStatus.mic ? 'btn-glass-secondary text-emerald-700 dark:text-emerald-300' : 'btn-glass-3d'
              } min-h-[38px] px-3.5 text-xs font-extrabold self-start sm:self-auto shrink-0 cursor-pointer whitespace-nowrap`}
            >
              {stepStatus.mic ? 'Đã bật ✓' : 'Bật ngay'}
            </button>
          </div>

          {/* Step 4 */}
          <div className="app-card-muted p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border border-white/70">
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-xs font-extrabold">
                Bước 4: Đặt làm Trợ lý kỹ thuật số mặc định
              </p>
              <p className="text-[11px] app-text-muted leading-relaxed">
                Cho phép gọi Vĩ Lương bằng cử chỉ vuốt góc / giữ nút nguồn ngay cả khi khóa màn hình (do anh chọn).
              </p>
            </div>
            <button
              type="button"
              onClick={handleEnableStep4DefaultAssistant}
              className={`${
                stepStatus.defaultAssistant ? 'btn-glass-secondary text-emerald-700 dark:text-emerald-300' : 'btn-glass-3d'
              } min-h-[38px] px-3.5 text-xs font-extrabold self-start sm:self-auto shrink-0 cursor-pointer whitespace-nowrap`}
            >
              {stepStatus.defaultAssistant ? 'Mặc định ✓' : 'Chọn ngay'}
            </button>
          </div>
        </div>

        {note && (
          <p className="text-xs font-bold text-violet-800 dark:text-violet-200 bg-white/50 dark:bg-white/10 rounded-xl px-3 py-2">
            {note}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={handleFinish}
            className="btn-glass-secondary min-h-[42px] px-4 text-xs font-bold cursor-pointer"
          >
            Để sau
          </button>
          <button
            type="button"
            onClick={handleFinish}
            className="btn-glass-3d min-h-[42px] px-5 text-xs font-extrabold cursor-pointer"
          >
            {allDone ? 'Hoàn tất ngay' : 'Lưu & Bắt đầu dùng'}
          </button>
        </div>
      </div>
    </div>
  );
};
