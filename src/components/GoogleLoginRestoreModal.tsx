import React, { useEffect, useState } from 'react';
import { getGoogleAccessToken, googleSignIn } from '../services/googleAuth';
import {
  DEFAULT_DRIVE_FOLDER_NAME,
  DriveBackupFile,
  fetchDriveBackupPayload,
  getLocalBackupFiles,
  listDriveBackups,
  LocalDatabaseSnapshot,
  overwriteLocalDatabase,
  parseBackupSnapshotText,
  PHONE_BACKUP_DIR,
} from '../services/googleDriveSync';
import { GoogleUserProfile, LocalBackupFileEntry, TabId } from '../types/app';
import { formatVND } from '../utils/format';
import { Icon3D } from './Icon3D';

export type OnboardingRestoreStep =
  | 'login'
  | 'checking'
  | 'ask_restore'
  | 'no_data'
  | 'phone_picker'
  | 'restoring'
  | 'restored_summary';

interface RestoredSummary {
  ordersCount: number;
  inventoryCount: number;
  customersCount: number;
  totalRevenue: number;
  sourceLabel: string;
}

interface GoogleLoginRestoreModalProps {
  initialStep: OnboardingRestoreStep;
  onClose: () => void;
  onDeferLogin: () => void;
  onSignedIn: (profile: GoogleUserProfile) => void;
  onApplySnapshot: (snapshot: LocalDatabaseSnapshot) => void;
  onNavigateTab: (tab: TabId) => void;
  onSpeakUrgent: (text: string) => void;
}

export const GoogleLoginRestoreModal: React.FC<GoogleLoginRestoreModalProps> = ({
  initialStep,
  onClose,
  onDeferLogin,
  onSignedIn,
  onApplySnapshot,
  onNavigateTab,
  onSpeakUrgent,
}) => {
  const [step, setStep] = useState<OnboardingRestoreStep>(initialStep);
  const [signingIn, setSigningIn] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [driveFiles, setDriveFiles] = useState<DriveBackupFile[]>([]);
  const [phoneFiles, setPhoneFiles] = useState<LocalBackupFileEntry[]>(() =>
    getLocalBackupFiles()
  );
  const [progress, setProgress] = useState(0);
  const [summary, setSummary] = useState<RestoredSummary | null>(null);

  const scanAvailableBackups = async () => {
    setStep('checking');
    setErrorMsg(null);
    const localList = getLocalBackupFiles();
    setPhoneFiles(localList);

    let remoteJsonFiles: DriveBackupFile[] = [];
    if (getGoogleAccessToken()) {
      try {
        const res = await listDriveBackups(DEFAULT_DRIVE_FOLDER_NAME);
        remoteJsonFiles = res.files.filter(
          (f) => f.name.toLowerCase().endsWith('.json') || f.mimeType.includes('json')
        );
        setDriveFiles(remoteJsonFiles);
      } catch {
        // Ignore Drive scan failure if offline; fall back to local files
      }
    }

    if (remoteJsonFiles.length > 0 || localList.length > 0) {
      setStep('ask_restore');
      onSpeakUrgent(
        'Anh Lương ơi, em thấy anh đã có dữ liệu đồng bộ lần trước, anh có muốn khôi phục lại không?'
      );
    } else {
      setStep('no_data');
      onSpeakUrgent('Em không thấy dữ liệu cũ nào, em tạo app mới cho anh nhé');
    }
  };

  useEffect(() => {
    if (initialStep === 'checking') {
      scanAvailableBackups();
    } else if (initialStep === 'phone_picker') {
      setPhoneFiles(getLocalBackupFiles());
    }
  }, [initialStep]);

  const handleGoogleLoginClick = async () => {
    setSigningIn(true);
    setErrorMsg(null);
    try {
      const res = await googleSignIn();
      onSignedIn(res.profile);
      onSpeakUrgent('Đăng nhập thành công rồi anh Lương ơi');
      await scanAvailableBackups();
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Chưa hoàn tất đăng nhập Google, anh thử lại nhé.';
      setErrorMsg(msg);
      onSpeakUrgent(msg);
    } finally {
      setSigningIn(false);
    }
  };

  const applySnapshotWithProgress = async (
    loader: () => Promise<LocalDatabaseSnapshot>,
    sourceLabel: string
  ) => {
    setStep('restoring');
    setErrorMsg(null);
    setProgress(25);

    const timer1 = window.setTimeout(() => setProgress(55), 180);
    const timer2 = window.setTimeout(() => setProgress(80), 380);

    try {
      const snapshot = await loader();
      setProgress(95);
      const applied = overwriteLocalDatabase(snapshot);
      onApplySnapshot(applied);

      const totalRevenue = applied.orders.reduce((s, o) => s + (o.totalPrice || 0), 0);
      const result: RestoredSummary = {
        ordersCount: applied.orders.length,
        inventoryCount: applied.inventory.length,
        customersCount: applied.customers.length,
        totalRevenue,
        sourceLabel,
      };
      setProgress(100);
      setSummary(result);
      setStep('restored_summary');
      onSpeakUrgent(
        `Đã khôi phục xong rồi anh, có ${result.ordersCount} đơn hàng, ${result.inventoryCount} máy trong kho, ${result.customersCount} khách hàng`
      );
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Khôi phục dữ liệu chưa thành công, anh thử lại nhé.'
      );
      setStep('ask_restore');
    } finally {
      window.clearTimeout(timer1);
      window.clearTimeout(timer2);
    }
  };

  const handleRestoreLatestFromDrive = async () => {
    let targetFile = driveFiles[0];
    if (!targetFile) {
      if (!getGoogleAccessToken()) {
        try {
          const res = await googleSignIn();
          onSignedIn(res.profile);
        } catch {
          setErrorMsg('Cần đăng nhập Google trước khi tải file từ Google Drive.');
          return;
        }
      }
      try {
        const list = await listDriveBackups(DEFAULT_DRIVE_FOLDER_NAME);
        const jsons = list.files.filter(
          (f) => f.name.toLowerCase().endsWith('.json') || f.mimeType.includes('json')
        );
        setDriveFiles(jsons);
        targetFile = jsons[0];
      } catch (err: unknown) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Không tải được danh sách file từ Google Drive.'
        );
        return;
      }
    }

    if (!targetFile) {
      setStep('no_data');
      onSpeakUrgent('Em không thấy dữ liệu cũ nào, em tạo app mới cho anh nhé');
      return;
    }

    await applySnapshotWithProgress(
      () => fetchDriveBackupPayload(targetFile.id),
      `Google Drive (${targetFile.name})`
    );
  };

  const handleRestorePhoneEntry = async (entry: LocalBackupFileEntry) => {
    await applySnapshotWithProgress(
      async () => parseBackupSnapshotText(entry.snapshotJson),
      `${PHONE_BACKUP_DIR}${entry.fileName}`
    );
  };

  const handleRestorePickedJsonFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      applySnapshotWithProgress(async () => parseBackupSnapshotText(content), file.name);
    };
    reader.readAsText(file);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-md flex items-center justify-center p-4">
      <div className="app-card max-w-md w-full p-5 sm:p-6 space-y-4 shadow-2xl border-2 border-white/80">
        {step === 'login' && (
          <>
            <div className="flex items-center gap-3.5">
              <Icon3D name="google" size={48} />
              <div>
                <h2 className="text-base sm:text-lg font-extrabold">
                  Chào anh, anh đăng nhập Google để đồng bộ dữ liệu nhé?
                </h2>
                <p className="text-xs app-text-muted mt-0.5">
                  Tự động chọn tài khoản Google trên máy, không cần gõ mật khẩu trong app.
                </p>
              </div>
            </div>

            <div className="app-card-muted p-3.5 text-xs space-y-1 leading-relaxed">
              <p className="font-bold">Quyền yêu cầu tối thiểu:</p>
              <p className="app-text-muted">
                • Xem email, tên &amp; ảnh đại diện tài khoản Google
              </p>
              <p className="app-text-muted">
                • Đồng bộ sao lưu vào thư mục <strong className="text-current">ViLuongBUSINESS/Backup</strong> trên Google Drive &amp; nhắc bảo hành Google Lịch
              </p>
            </div>

            {errorMsg && (
              <p className="text-xs font-bold text-rose-600 bg-rose-500/15 px-3 py-2 rounded-xl border border-rose-300/70">
                {errorMsg}
              </p>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <button
                type="button"
                onClick={handleGoogleLoginClick}
                disabled={signingIn}
                className="min-h-[46px] flex-1 px-4 py-2 rounded-2xl bg-white/95 text-[#1f1f1f] border border-white hover:bg-white font-extrabold text-sm flex items-center justify-center gap-2.5 shadow-[0_10px_24px_rgba(0,0,0,0.16)] cursor-pointer transition-transform duration-300 active:scale-95 disabled:opacity-60"
              >
                <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                </svg>
                <span>{signingIn ? 'Đang mở chọn tài khoản...' : 'Đăng nhập bằng Google'}</span>
              </button>

              <button
                type="button"
                onClick={onDeferLogin}
                className="btn-glass-secondary min-h-[46px] px-4 text-xs font-extrabold cursor-pointer"
              >
                Để sau
              </button>
            </div>
          </>
        )}

        {step === 'checking' && (
          <div className="py-6 text-center space-y-3">
            <div className="flex justify-center">
              <Icon3D name="drive" size={48} className="animate-pulse" />
            </div>
            <p className="text-sm font-extrabold">
              Đang kiểm tra bản sao lưu trên Google Drive &amp; điện thoại...
            </p>
            <p className="text-xs app-text-muted">
              Tìm trong thư mục ViLuongBUSINESS/Backup
            </p>
          </div>
        )}

        {step === 'ask_restore' && (
          <>
            <div className="flex items-center gap-3">
              <Icon3D name="drive" size={48} />
              <div>
                <h2 className="text-base font-extrabold">
                  Anh Lương ơi, em thấy anh đã có dữ liệu đồng bộ lần trước, anh có muốn khôi phục lại không?
                </h2>
                <p className="text-xs app-text-muted mt-1">
                  {driveFiles[0]
                    ? `Google Drive: ${driveFiles[0].name}`
                    : phoneFiles[0]
                      ? `Trong máy: ${phoneFiles[0].fileName}`
                      : 'Khôi phục đầy đủ đơn hàng, kho, khách, cài đặt & thói quen.'}
                </p>
              </div>
            </div>

            {errorMsg && (
              <p className="text-xs font-bold text-rose-600 bg-rose-500/15 px-3 py-2 rounded-xl border border-rose-300/70">
                {errorMsg}
              </p>
            )}

            <div className="flex flex-col gap-2.5 pt-1">
              <button
                type="button"
                onClick={handleRestoreLatestFromDrive}
                className="btn-glass-3d min-h-[44px] px-4 text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Icon3D name="drive" size={28} />
                <span>Có - Khôi phục từ Google Drive</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPhoneFiles(getLocalBackupFiles());
                  setStep('phone_picker');
                }}
                className="btn-glass-secondary min-h-[44px] px-4 text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Icon3D name="save" size={28} />
                <span>Khôi phục từ file trong điện thoại</span>
              </button>

              <button
                type="button"
                onClick={onClose}
                className="btn-glass-secondary min-h-[42px] px-4 text-xs font-bold cursor-pointer"
              >
                Không - Dùng app mới
              </button>
            </div>
          </>
        )}

        {step === 'no_data' && (
          <>
            <div className="flex items-center gap-3">
              <Icon3D name="sparkle" size={48} />
              <div>
                <h2 className="text-base font-extrabold">
                  Em không thấy dữ liệu cũ nào, em tạo app mới cho anh nhé
                </h2>
                <p className="text-xs app-text-muted mt-1">
                  Tài khoản Google đã được lưu để tự động sao lưu lúc 23:00 mỗi ngày.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="btn-glass-3d flex-1 min-h-[44px] px-4 text-xs font-extrabold cursor-pointer"
              >
                OK - Vào app
              </button>
              <label className="btn-glass-secondary min-h-[44px] px-3.5 text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                <span>Chọn file từ máy</span>
                <input
                  type="file"
                  accept=".json"
                  onChange={handleRestorePickedJsonFile}
                  className="hidden"
                />
              </label>
            </div>
          </>
        )}

        {step === 'phone_picker' && (
          <>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <Icon3D name="save" size={36} />
                <div className="min-w-0">
                  <h2 className="text-sm font-extrabold truncate">
                    Chọn file sao lưu trong điện thoại
                  </h2>
                  <p className="text-[11px] font-mono app-text-muted truncate">
                    {PHONE_BACKUP_DIR}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setStep('ask_restore')}
                className="btn-glass-secondary px-2.5 py-1 text-xs font-bold cursor-pointer shrink-0"
              >
                Quay lại
              </button>
            </div>

            {phoneFiles.length === 0 ? (
              <p className="app-card-muted p-4 text-xs text-center app-text-muted">
                Chưa có bản lưu tự động trong {PHONE_BACKUP_DIR}. Anh có thể chọn trực tiếp file .json bên dưới.
              </p>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {phoneFiles.map((file) => (
                  <div
                    key={file.fileName}
                    className="app-card-muted p-3 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold truncate">{file.fileName}</p>
                      <p className="text-[11px] app-text-muted">
                        {new Date(file.updatedAt).toLocaleString('vi-VN')} ·{' '}
                        {(file.sizeBytes / 1024).toFixed(1)} KB
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRestorePhoneEntry(file)}
                      className="btn-glass-3d min-h-[34px] px-3 text-xs font-bold cursor-pointer shrink-0"
                    >
                      Khôi phục
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              <label className="btn-glass-3d flex-1 min-h-[42px] px-3 text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer">
                <Icon3D name="drive" size={28} />
                <span>Chọn file .json từ điện thoại</span>
                <input
                  type="file"
                  accept=".json"
                  onChange={handleRestorePickedJsonFile}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={onClose}
                className="btn-glass-secondary min-h-[42px] px-3.5 text-xs font-bold cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </>
        )}

        {step === 'restoring' && (
          <div className="py-5 space-y-3 text-center">
            <div className="flex justify-center">
              <Icon3D name="sync" size={48} className="animate-spin" />
            </div>
            <p className="text-sm font-extrabold">Đang khôi phục... {progress}%...</p>
            <div className="w-full h-3 rounded-full bg-white/40 overflow-hidden border border-white/70">
              <div
                className="h-full bg-gradient-to-r from-indigo-500 via-purple-500 to-pink-500 transition-all duration-300"
                style={{ width: `${progress}%` }}
              />
            </div>
            <p className="text-xs app-text-muted">
              Đang nạp lại đơn hàng, kho máy, khách hàng, cài đặt, ngân hàng, lịch sử thông báo &amp; thói quen...
            </p>
          </div>
        )}

        {step === 'restored_summary' && summary && (
          <>
            <div className="flex items-center gap-3">
              <Icon3D name="shield" size={48} />
              <div>
                <h2 className="text-base font-extrabold text-emerald-700 dark:text-emerald-300">
                  Khôi phục dữ liệu thành công ✓
                </h2>
                <p className="text-[11px] app-text-muted truncate">
                  Nguồn: {summary.sourceLabel}
                </p>
              </div>
            </div>

            <div className="app-card-muted p-4 space-y-1.5 text-xs font-bold">
              <p className="text-sm font-extrabold leading-relaxed">
                Đã khôi phục xong: {summary.ordersCount} đơn - {summary.inventoryCount} máy -{' '}
                {summary.customersCount} khách - Tổng doanh thu {formatVND(summary.totalRevenue)}
              </p>
              <p className="text-[11px] app-text-muted font-semibold">
                Đã phục hồi đầy đủ Cài đặt (Tên shop, STK, Ngân hàng, Logo, Mẫu phiếu), Kho máy giày da/dây nịt/ba lô/in nhiệt/chặt/dập, Lịch sử thông báo, Bảo hành &amp; Thói quen đã học.
              </p>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateTab('orders');
                }}
                className="btn-glass-secondary flex-1 min-h-[40px] px-3 text-xs font-extrabold cursor-pointer"
              >
                Xem đơn hàng
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateTab('inventory');
                }}
                className="btn-glass-secondary flex-1 min-h-[40px] px-3 text-xs font-extrabold cursor-pointer"
              >
                Xem kho
              </button>
              <button
                type="button"
                onClick={onClose}
                className="btn-glass-3d flex-1 min-h-[40px] px-3 text-xs font-extrabold cursor-pointer"
              >
                OK
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
