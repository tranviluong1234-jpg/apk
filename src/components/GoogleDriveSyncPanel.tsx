import React, { useEffect, useState } from 'react';
import {
  getCurrentGoogleUser,
  getGoogleAccessToken,
  getSavedGoogleProfile,
  googleSignIn,
  googleSignOut,
  initGoogleAuth,
} from '../services/googleAuth';
import {
  DEFAULT_DRIVE_FOLDER_NAME,
  deleteDriveBackup,
  downloadBackupEntryToDisk,
  downloadLocalExport,
  DriveBackupFile,
  fetchDriveBackupPayload,
  getLocalBackupFiles,
  listDriveBackups,
  LocalDatabaseSnapshot,
  overwriteLocalDatabase,
  parseBackupSnapshotText,
  PHONE_BACKUP_DIR,
  uploadBackupToDrive,
} from '../services/googleDriveSync';
import {
  AppSettings,
  Customer,
  GoogleUserProfile,
  InventoryItem,
  LocalBackupFileEntry,
  Order,
} from '../types/app';
import { dispatchActionTtsEvent } from '../utils/tts';
import { Icon3D } from './Icon3D';
import { LiquidToggle } from './LiquidControls';

interface GoogleDriveSyncPanelProps {
  settings?: AppSettings;
  onUpdateSettings?: (patch: Partial<AppSettings>) => void;
  onRestoreBackup: (data: LocalDatabaseSnapshot | {
    orders?: Order[];
    customers?: Customer[];
    inventory?: InventoryItem[];
    settings?: Partial<AppSettings>;
  }) => void;
  onSpeakText: (text: string) => void;
  onSignedInProfile?: (profile: GoogleUserProfile) => void;
  onSignedOutProfile?: () => void;
  onRunSmartBackupNow?: () => Promise<void>;
  onOpenRestoreModal?: (step: 'ask_restore' | 'phone_picker') => void;
}

type ConfirmAction =
  | {
      type: 'restore';
      file: DriveBackupFile;
      preview: LocalDatabaseSnapshot;
    }
  | {
      type: 'overwrite';
      file: DriveBackupFile;
      format: 'json' | 'csv';
    }
  | {
      type: 'delete';
      file: DriveBackupFile;
    };

export const GoogleDriveSyncPanel: React.FC<GoogleDriveSyncPanelProps> = ({
  settings,
  onUpdateSettings,
  onRestoreBackup,
  onSpeakText,
  onSignedInProfile,
  onSignedOutProfile,
  onRunSmartBackupNow,
  onOpenRestoreModal,
}) => {
  const [needsAuth, setNeedsAuth] = useState<boolean>(() => !getGoogleAccessToken());
  const [googleUser, setGoogleUser] = useState<GoogleUserProfile | null>(() => getCurrentGoogleUser());
  const [savedProfile, setSavedProfile] = useState<GoogleUserProfile | null>(() =>
    getSavedGoogleProfile()
  );
  const [signingIn, setSigningIn] = useState(false);

  const [folderName, setFolderName] = useState(DEFAULT_DRIVE_FOLDER_NAME);
  const [uploadFormat, setUploadFormat] = useState<'json' | 'csv'>('json');
  const [files, setFiles] = useState<DriveBackupFile[]>([]);
  const [localFiles, setLocalFiles] = useState<LocalBackupFileEntry[]>(() =>
    getLocalBackupFiles()
  );
  const [showFilesModal, setShowFilesModal] = useState(false);
  const [loadingList, setLoadingList] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [confirmModal, setConfirmModal] = useState<ConfirmAction | null>(null);

  useEffect(() => {
    const unsub = initGoogleAuth(
      (profile, token) => {
        setGoogleUser(profile);
        setSavedProfile(profile);
        setNeedsAuth(!token);
      },
      () => {
        setNeedsAuth(!getGoogleAccessToken());
      }
    );
    return () => unsub();
  }, []);

  const refreshFiles = async (targetFolder = folderName) => {
    if (!getGoogleAccessToken()) {
      setNeedsAuth(true);
      return;
    }
    setLoadingList(true);
    setStatusMessage(null);
    try {
      const res = await listDriveBackups(targetFolder);
      setFiles(res.files);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi tải danh sách file Google Drive';
      if (msg === 'AUTH_REQUIRED') {
        setNeedsAuth(true);
      } else {
        setStatusMessage({ kind: 'err', text: msg });
      }
    } finally {
      setLoadingList(false);
    }
  };

  const handleSignIn = async () => {
    setSigningIn(true);
    setStatusMessage(null);
    try {
      const res = await googleSignIn();
      setGoogleUser(res.user);
      setSavedProfile(res.profile);
      const hasDriveToken = Boolean(res.accessToken || getGoogleAccessToken());
      setNeedsAuth(!hasDriveToken);
      onSignedInProfile?.(res.profile);
      if (hasDriveToken) {
        onSpeakText('Đăng nhập thành công rồi anh Lương ơi');
        await refreshFiles(folderName);
      } else {
        setStatusMessage({
          kind: 'err',
          text: `Đã đăng nhập Google (${res.profile.email || 'tài khoản Google'}), nhưng chưa nhận được token Google Drive/Calendar. Nếu dùng Gmail khác tài khoản tạo Firebase khi OAuth Consent Screen đang ở chế độ Testing, hãy thêm Gmail đó vào mục Test Users hoặc Publish Consent Screen.`,
        });
      }
    } catch (err: unknown) {
      setStatusMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Đăng nhập Google Drive thất bại.',
      });
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await googleSignOut();
    setGoogleUser(null);
    setSavedProfile(null);
    setNeedsAuth(true);
    setFiles([]);
    onSignedOutProfile?.();
    setStatusMessage({ kind: 'ok', text: 'Đã ngắt kết nối Google Drive.' });
  };

  const handleUploadNew = async () => {
    setBusyAction('upload');
    setStatusMessage(null);
    try {
      const result = await uploadBackupToDrive({
        folderName,
        format: uploadFormat,
      });
      setStatusMessage({
        kind: 'ok',
        text: `Đã tải lên "${result.file.name}" vào thư mục "${result.folderName}" trên Google Drive.`,
      });
      dispatchActionTtsEvent('save', {
        entity: 'sao lưu Google Drive',
        message: `Đã sao lưu dữ liệu ${uploadFormat.toUpperCase()} lên Google Drive`,
      });
      await refreshFiles(folderName);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi tải file lên Google Drive';
      if (msg === 'AUTH_REQUIRED') setNeedsAuth(true);
      else setStatusMessage({ kind: 'err', text: msg });
    } finally {
      setBusyAction(null);
    }
  };

  const handlePrepareRestore = async (file: DriveBackupFile) => {
    setBusyAction(`prep-${file.id}`);
    setStatusMessage(null);
    try {
      const preview = await fetchDriveBackupPayload(file.id);
      setConfirmModal({ type: 'restore', file, preview });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Không đọc được file sao lưu';
      if (msg === 'AUTH_REQUIRED') setNeedsAuth(true);
      else setStatusMessage({ kind: 'err', text: msg });
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmAction = async () => {
    if (!confirmModal) return;
    const action = confirmModal;
    setConfirmModal(null);
    setBusyAction('confirm');
    setStatusMessage(null);

    try {
      if (action.type === 'restore') {
        const applied = overwriteLocalDatabase(action.preview);
        onRestoreBackup(applied);
        setStatusMessage({
          kind: 'ok',
          text: `Đã khôi phục thành công từ "${action.file.name}" (${applied.orders.length} đơn, ${applied.customers.length} khách, ${applied.inventory.length} máy).`,
        });
      } else if (action.type === 'overwrite') {
        const res = await uploadBackupToDrive({
          folderName,
          format: action.format,
          overwriteFileId: action.file.id,
        });
        setStatusMessage({
          kind: 'ok',
          text: `Đã cập nhật đè file "${res.file.name}" trên Google Drive.`,
        });
        dispatchActionTtsEvent('update', {
          entity: 'sao lưu Google Drive',
          message: 'Đã cập nhật file sao lưu trên Google Drive',
        });
        await refreshFiles(folderName);
      } else if (action.type === 'delete') {
        await deleteDriveBackup(action.file.id);
        setStatusMessage({
          kind: 'ok',
          text: `Đã xóa file "${action.file.name}" khỏi Google Drive.`,
        });
        dispatchActionTtsEvent('delete', {
          entity: 'bản sao lưu Google Drive',
          message: 'Đã xóa bản sao lưu trên Google Drive',
        });
        await refreshFiles(folderName);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Thao tác thất bại';
      if (msg === 'AUTH_REQUIRED') setNeedsAuth(true);
      else setStatusMessage({ kind: 'err', text: msg });
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="app-card p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <Icon3D name="drive" size={48} />
          <div>
            <h2 className="text-base font-extrabold">
              Đồng bộ Google Drive (JSON / CSV & Khôi phục)
            </h2>
            <p className="text-xs app-text-muted mt-0.5">
              Xuất dữ liệu cửa hàng ra JSON hoặc CSV, tải lên thư mục riêng trên Google Drive và khôi phục về máy khi cần.
            </p>
          </div>
        </div>

        {(!needsAuth || savedProfile) && (googleUser || savedProfile) && (
          <div className="flex items-center gap-2 shrink-0">
            {(googleUser?.photoURL || savedProfile?.photoURL) && (
              <img
                src={googleUser?.photoURL || savedProfile?.photoURL}
                alt="Avatar Google"
                className="w-8 h-8 rounded-full border border-white/80 object-cover"
                referrerPolicy="no-referrer"
              />
            )}
            <span className="text-xs font-bold truncate max-w-[180px] px-3 py-1.5 rounded-xl bg-white/40 border border-white/70">
              {googleUser?.email || savedProfile?.email || googleUser?.displayName || savedProfile?.displayName}
            </span>
            <button
              type="button"
              onClick={handleSignOut}
              className="btn-glass-secondary min-h-[38px] px-3 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              Thoát
            </button>
          </div>
        )}
      </div>

      {/* Part 4: Auto-Backup 23:00 Status Bar (Exact format + zero trash files) */}
      <div className="app-card-muted p-4 space-y-3 border border-white/75">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-1 min-w-0">
            <p className="text-xs sm:text-sm font-extrabold">
              Sao lưu tự động: {settings?.autoBackupEnabled !== false ? 'BẬT' : 'TẮT'} - 23:00 mỗi ngày - File mới nhất:{' '}
              <span className="text-violet-700 dark:text-violet-300">
                {settings?.lastBackupFileName || localFiles[0]?.fileName || 'Chưa sao lưu hôm nay'}
              </span>{' '}
              - {settings?.lastBackupTime || (localFiles[0] ? new Date(localFiles[0].updatedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : '--:--')}
            </p>
            <p className="text-[11px] app-text-muted">
              Điện thoại: <span className="font-mono">{PHONE_BACKUP_DIR}</span> · Drive:{' '}
              <span className="font-mono">{DEFAULT_DRIVE_FOLDER_NAME}/</span> · Tự ghi đè trong ngày, giữ 7 ngày + ngày 01 đầu tháng.
            </p>
          </div>
          {onUpdateSettings && (
            <LiquidToggle
              checked={settings?.autoBackupEnabled !== false}
              onChange={() =>
                onUpdateSettings({
                  autoBackupEnabled: settings?.autoBackupEnabled === false,
                })
              }
              ariaLabel="Bật tắt sao lưu tự động 23:00 mỗi ngày"
            />
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={async () => {
              setBusyAction('smart-backup');
              try {
                if (onRunSmartBackupNow) {
                  await onRunSmartBackupNow();
                }
                setLocalFiles(getLocalBackupFiles());
                if (getGoogleAccessToken()) {
                  await refreshFiles(folderName);
                }
              } finally {
                setBusyAction(null);
              }
            }}
            disabled={busyAction !== null}
            className="btn-glass-3d min-h-[38px] px-3.5 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Icon3D name="sync" size={28} />
            <span>{busyAction === 'smart-backup' ? 'Đang sao lưu...' : 'Sao lưu ngay'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setLocalFiles(getLocalBackupFiles());
              if (onOpenRestoreModal) {
                onOpenRestoreModal('ask_restore');
              } else {
                setShowFilesModal(true);
              }
            }}
            className="btn-glass-secondary min-h-[38px] px-3.5 text-xs font-extrabold cursor-pointer"
          >
            Khôi phục dữ liệu
          </button>

          <button
            type="button"
            onClick={() => {
              setLocalFiles(getLocalBackupFiles());
              setShowFilesModal(true);
              if (getGoogleAccessToken()) refreshFiles(folderName);
            }}
            className="btn-glass-secondary min-h-[38px] px-3.5 text-xs font-extrabold cursor-pointer"
          >
            Xem file
          </button>
        </div>
      </div>

      {/* Local JSON / CSV Export Buttons */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={() => {
            const { fileName } = downloadLocalExport('json');
            setStatusMessage({ kind: 'ok', text: `Đã xuất file ${fileName} về thiết bị.` });
            onSpeakText('Đã xuất file JSON về thiết bị');
          }}
          className="btn-glass-secondary min-h-[44px] px-4 text-xs font-bold flex items-center gap-2 cursor-pointer"
        >
          <Icon3D name="save" size={28} />
          <span>Xuất JSON (Full)</span>
        </button>
        <button
          type="button"
          onClick={() => {
            const { fileName } = downloadLocalExport('csv');
            setStatusMessage({ kind: 'ok', text: `Đã xuất file ${fileName} về thiết bị.` });
            onSpeakText('Đã xuất bảng tính CSV về thiết bị');
          }}
          className="btn-glass-secondary min-h-[44px] px-4 text-xs font-bold flex items-center gap-2 cursor-pointer"
        >
          <Icon3D name="pdf" size={28} />
          <span>Xuất CSV (Excel/Sheets)</span>
        </button>
      </div>

      {/* Google Sign-In or Connected Drive Folder Controls */}
      {needsAuth ? (
        <div className="app-card-muted p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Icon3D name="google" size={36} />
            <div className="space-y-0.5">
              <p className="text-sm font-extrabold">Kết nối tài khoản Google Drive</p>
              <p className="text-xs app-text-muted">
                Đăng nhập Google để tải file JSON/CSV lên thư mục sao lưu và khôi phục dữ liệu từ Drive.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSignIn}
            disabled={signingIn}
            className="min-h-[44px] px-4 py-2 rounded-2xl bg-white/90 text-[#1f1f1f] border border-white hover:bg-white font-bold text-sm flex items-center justify-center gap-2.5 shadow-[0_8px_20px_rgba(0,0,0,0.12)] shrink-0 cursor-pointer transition-transform duration-300 active:scale-95 disabled:opacity-60"
          >
            <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
              <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
              <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
              <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
              <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
            </svg>
            <span>{signingIn ? 'Đang đăng nhập...' : 'Sign in with Google'}</span>
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div className="space-y-1 sm:col-span-1">
              <label className="text-xs font-bold">Thư mục trên Google Drive</label>
              <input
                type="text"
                value={folderName}
                onChange={(e) => setFolderName(e.target.value)}
                placeholder="VĨ LƯƠNG BUSINESS Backups"
                className="w-full min-h-[44px] px-3.5 text-sm app-input"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold">Định dạng tải lên</label>
              <select
                value={uploadFormat}
                onChange={(e) => setUploadFormat(e.target.value as 'json' | 'csv')}
                className="w-full min-h-[44px] px-3.5 text-sm app-input cursor-pointer"
              >
                <option value="json">JSON (Khôi phục đầy đủ)</option>
                <option value="csv">CSV (Báo cáo bảng tính)</option>
              </select>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleUploadNew}
                disabled={busyAction !== null}
                className="btn-glass-3d flex-1 min-h-[44px] px-3.5 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                <Icon3D name="sync" size={28} />
                <span>{busyAction === 'upload' ? 'Đang tải...' : 'Tải lên Drive'}</span>
              </button>

              <button
                type="button"
                onClick={() => refreshFiles(folderName)}
                disabled={loadingList}
                aria-label="Làm mới danh sách Drive"
                className="btn-glass-secondary min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer"
              >
                <Icon3D name="sync" size={28} className={loadingList ? 'animate-spin' : ''} />
              </button>
            </div>
          </div>

          {/* Backups List */}
          <div className="app-card-muted p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold">
                Bản sao lưu trong thư mục "{folderName}" ({files.length})
              </span>
              {loadingList && <span className="text-xs app-text-muted">Đang tải...</span>}
            </div>

            {files.length === 0 ? (
              <p className="text-xs app-text-muted py-3 text-center">
                Chưa có file nào trong thư mục này. Bấm "Tải lên Drive" để tạo bản sao lưu đầu tiên.
              </p>
            ) : (
              <div className="divide-y divide-white/40 max-h-60 overflow-y-auto">
                {files.map((file) => {
                  const isJson = file.name.toLowerCase().endsWith('.json') || file.mimeType.includes('json');
                  return (
                    <div
                      key={file.id}
                      className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold truncate">{file.name}</p>
                        <p className="text-[11px] app-text-muted">
                          {file.modifiedTime
                            ? new Date(file.modifiedTime).toLocaleString('vi-VN')
                            : 'Vừa cập nhật'}
                          {file.size ? ` · ${(Number(file.size) / 1024).toFixed(1)} KB` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {isJson && (
                          <button
                            type="button"
                            onClick={() => handlePrepareRestore(file)}
                            disabled={busyAction !== null}
                            className="btn-glass-3d min-h-[36px] px-3 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
                          >
                            <Icon3D name="drive" size={28} />
                            <span>{busyAction === `prep-${file.id}` ? 'Đang đọc...' : 'Khôi phục'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmModal({
                              type: 'overwrite',
                              file,
                              format: isJson ? 'json' : 'csv',
                            })
                          }
                          disabled={busyAction !== null}
                          className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold cursor-pointer whitespace-nowrap"
                        >
                          Ghi đè
                        </button>
                        {file.webViewLink && (
                          <a
                            href={file.webViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label="Mở trên Google Drive"
                            className="btn-glass-secondary min-h-[36px] px-2.5 text-xs font-bold flex items-center justify-center"
                          >
                            Mở
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => setConfirmModal({ type: 'delete', file })}
                          aria-label={`Xóa ${file.name}`}
                          className="btn-glass-secondary min-h-[36px] min-w-[36px] flex items-center justify-center cursor-pointer"
                        >
                          <Icon3D name="trash" size={28} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {statusMessage && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-bold flex items-center gap-2.5 backdrop-blur-md ${
            statusMessage.kind === 'ok'
              ? 'bg-emerald-500/18 border-emerald-400/50 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-500/18 border-red-400/50 text-red-700 dark:text-red-200'
          }`}
        >
          <Icon3D name="shield" size={28} />
          <span>{statusMessage.text}</span>
        </div>
      )}

      {/* Explicit Confirmation Modal for Mutating / Destructive Operations */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-md flex items-center justify-center p-4">
          <div className="app-card max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center gap-3">
              <Icon3D name={confirmModal.type === 'delete' ? 'trash' : 'shield'} size={36} />
              <h3 className="text-base font-extrabold">
                {confirmModal.type === 'restore'
                  ? 'Xác nhận Khôi phục & Ghi đè dữ liệu máy?'
                  : confirmModal.type === 'overwrite'
                    ? 'Xác nhận cập nhật file trên Google Drive?'
                    : 'Xác nhận xóa file trên Google Drive?'}
              </h3>
            </div>

            {confirmModal.type === 'restore' && (
              <div className="text-xs space-y-2 leading-relaxed">
                <p>
                  Thao tác này sẽ lấy dữ liệu từ file <strong>{confirmModal.file.name}</strong> và{' '}
                  <strong>ghi đè toàn bộ cơ sở dữ liệu hiện tại</strong> trên thiết bị:
                </p>
                <div className="app-card-muted p-3 font-mono space-y-1">
                  <p>Đơn hàng: {confirmModal.preview.orders.length} đơn</p>
                  <p>Khách hàng: {confirmModal.preview.customers.length} khách</p>
                  <p>Kho máy: {confirmModal.preview.inventory.length} sản phẩm</p>
                  <p>Ngày xuất: {new Date(confirmModal.preview.exportedAt).toLocaleString('vi-VN')}</p>
                </div>
              </div>
            )}

            {confirmModal.type === 'overwrite' && (
              <p className="text-xs leading-relaxed">
                Nội dung của file <strong>{confirmModal.file.name}</strong> trong thư mục{' '}
                <strong>{folderName}</strong> trên Google Drive sẽ bị ghi đè bằng dữ liệu hiện tại trên máy.
              </p>
            )}

            {confirmModal.type === 'delete' && (
              <p className="text-xs leading-relaxed">
                Bạn có chắc chắn muốn xóa vĩnh viễn file <strong>{confirmModal.file.name}</strong> khỏi Google Drive không?
              </p>
            )}

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="btn-glass-secondary min-h-[42px] px-4 text-xs font-bold cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleConfirmAction}
                className="btn-glass-3d min-h-[42px] px-4 text-xs font-bold cursor-pointer"
              >
                {confirmModal.type === 'restore'
                  ? 'Xác nhận ghi đè & Khôi phục'
                  : confirmModal.type === 'overwrite'
                    ? 'Xác nhận ghi đè Drive'
                    : 'Xóa file'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Part 4: Backup Files Viewer Modal (/Download/ViLuongBUSINESS/Backup/ & Drive) */}
      {showFilesModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-md flex items-center justify-center p-4">
          <div className="app-card max-w-lg w-full p-5 space-y-4 shadow-2xl max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <Icon3D name="drive" size={36} />
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-extrabold truncate">
                    Danh sách file sao lưu chuẩn (Không file rác)
                  </h3>
                  <p className="text-[11px] font-mono app-text-muted truncate">
                    {PHONE_BACKUP_DIR} · Drive: {DEFAULT_DRIVE_FOLDER_NAME}/
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowFilesModal(false)}
                className="btn-glass-secondary px-3 py-1.5 text-xs font-bold cursor-pointer shrink-0"
              >
                Đóng
              </button>
            </div>

            <div className="overflow-y-auto space-y-3 pr-1">
              <div className="app-card-muted p-3 space-y-2">
                <p className="text-xs font-extrabold">
                  Trên điện thoại ({PHONE_BACKUP_DIR}) — {localFiles.length} file
                </p>
                {localFiles.length === 0 ? (
                  <p className="text-xs app-text-muted">Chưa có file nào. Bấm &ldquo;Sao lưu ngay&rdquo; để tạo.</p>
                ) : (
                  <div className="space-y-2">
                    {localFiles.map((f) => (
                      <div
                        key={f.fileName}
                        className="p-2.5 rounded-xl bg-white/55 border border-white/75 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-extrabold truncate">{f.fileName}</p>
                          <p className="text-[11px] app-text-muted">
                            {new Date(f.updatedAt).toLocaleString('vi-VN')} ·{' '}
                            {(f.sizeBytes / 1024).toFixed(1)} KB
                            {f.isFirstOfMonth ? ' · Lưu đầu tháng' : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              const snap = parseBackupSnapshotText(f.snapshotJson);
                              overwriteLocalDatabase(snap);
                              onRestoreBackup(snap);
                              setShowFilesModal(false);
                              onSpeakText(`Đã khôi phục dữ liệu từ file ${f.fileName}`);
                            }}
                            className="btn-glass-3d min-h-[32px] px-2.5 text-[11px] font-bold cursor-pointer"
                          >
                            Khôi phục
                          </button>
                          <button
                            type="button"
                            onClick={() => downloadBackupEntryToDisk(f)}
                            className="btn-glass-secondary min-h-[32px] px-2.5 text-[11px] font-bold cursor-pointer"
                          >
                            Tải file
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {files.length > 0 && (
                <div className="app-card-muted p-3 space-y-2">
                  <p className="text-xs font-extrabold">
                    Trên Google Drive ({DEFAULT_DRIVE_FOLDER_NAME}/) — {files.length} file
                  </p>
                  <div className="space-y-1.5">
                    {files.map((df) => (
                      <div
                        key={df.id}
                        className="p-2 rounded-xl bg-white/50 border border-white/70 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-bold truncate">{df.name}</p>
                          <p className="text-[11px] app-text-muted">
                            {df.modifiedTime ? new Date(df.modifiedTime).toLocaleString('vi-VN') : ''}
                            {df.size ? ` · ${(Number(df.size) / 1024).toFixed(1)} KB` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setShowFilesModal(false);
                            handlePrepareRestore(df);
                          }}
                          className="btn-glass-3d min-h-[30px] px-2.5 text-[11px] font-bold cursor-pointer shrink-0"
                        >
                          Khôi phục
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
