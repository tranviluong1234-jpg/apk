import { Loader2, Search, Settings } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppSettings,
  MonitoredApp,
  NotificationItem,
  NotificationLogEntry,
  NotificationReadMode,
  WeatherState,
} from '../types/app';
import { audioTaskManager } from '../services/audioTaskManager';
import {
  loadGpsPermissionPreference,
  saveGpsPermissionPreference,
} from '../services/shopLocationService';
import { registerBackModalHandler } from '../utils/backNavigation';
import {
  getBridge,
  isNativeAndroid,
  nativeGetCurrentGps,
  nativeOpenAppSettings,
  nativeSetNotificationPlaybackPaused,
  nativeSyncNotificationTtsConfig,
} from '../utils/capacitorBridge';
import { dispatchActionTtsEvent } from '../utils/tts';
import { Icon3D, Icon3DName } from './Icon3D';
import { LiquidCheckbox, LiquidToggle } from './LiquidControls';

const AppIconBadge: React.FC<{ app: MonitoredApp; size: 28 | 32 }> = ({ app, size }) => {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [app.iconBase64, app.packageName]);

  if (app.iconBase64 && !imgFailed) {
    return (
      <img
        src={app.iconBase64}
        alt={app.name}
        onError={() => setImgFailed(true)}
        className={`${size === 32 ? 'w-8 h-8 rounded-xl' : 'w-7 h-7 rounded-lg'} object-cover shrink-0 border border-white/70 bg-white/80 dark:bg-slate-800`}
      />
    );
  }

  const pkgLower = app.packageName.toLowerCase();
  const fallbackIcon: Icon3DName =
    app.category === 'bank'
      ? 'bank'
      : pkgLower.includes('zalo')
        ? 'zalo'
        : 'notifications';
  return <Icon3D name={fallbackIcon} size={28} />;
};

interface TabNotificationsProps {
  settings: AppSettings;
  apps: MonitoredApp[];
  notifications: NotificationItem[];
  notificationLogs?: NotificationLogEntry[];
  weather: WeatherState | null;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onUpdateApps: (apps: MonitoredApp[]) => void;
  onReadNotification: (item: NotificationItem) => void;
  onAddTestNotification: (item: NotificationItem) => void;
  onReplayLastNotificationTenTimes?: () => void;
  onTriggerRainAlert: () => void;
  onSpeakText: (text: string) => void;
  onReportAppError?: (kind: 'mic_permission' | 'notif_permission', msg?: string) => void;
  onOpenAssistantTab?: () => void;
  onMarkAsRead?: (item: NotificationItem) => void;
  onMarkAllAsRead?: () => void;
  onOpenHistoryTab?: () => void;
}

export const TabNotifications: React.FC<TabNotificationsProps> = ({
  settings,
  apps,
  notifications,
  notificationLogs = [],
  weather,
  onUpdateSettings,
  onUpdateApps,
  onReadNotification,
  onAddTestNotification,
  onReplayLastNotificationTenTimes,
  onTriggerRainAlert,
  onSpeakText,
  onReportAppError,
  onOpenAssistantTab,
  onMarkAsRead,
  onMarkAllAsRead,
  onOpenHistoryTab,
}) => {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [scanningApps, setScanningApps] = useState(false);
  const [appSearch, setAppSearch] = useState('');
  const [draftApps, setDraftApps] = useState<MonitoredApp[]>(apps);
  const [gpsPermanentlyDenied, setGpsPermanentlyDenied] = useState(
    Boolean(settings.permissions.gpsPermanentlyDenied)
  );
  const [gpsStatusNote, setGpsStatusNote] = useState('');
  const [notifPaused, setNotifPaused] = useState<boolean>(
    () => audioTaskManager.getSnapshot().notificationPaused
  );
  const requestingPermissionRef = useRef(false);
  const reconciledNativeAppsRef = useRef(false);
  const latestPermissionsRef = useRef(settings.permissions);
  latestPermissionsRef.current = settings.permissions;
  const latestAppsRef = useRef(apps);
  latestAppsRef.current = apps;

  const selectedApps = apps.filter((a) => a.installed && a.selected);
  const selectedPackageSet = new Set(selectedApps.map((a) => a.packageName));
  const visibleNotifications = notifications.filter(
    (n) => selectedPackageSet.has(n.packageName) && !n.readAloud
  );

  useEffect(() => {
    setGpsPermanentlyDenied(Boolean(settings.permissions.gpsPermanentlyDenied));
  }, [settings.permissions.gpsPermanentlyDenied]);

  useEffect(() => {
    return audioTaskManager.subscribe((snap) => {
      setNotifPaused(snap.notificationPaused);
    });
  }, []);

  useEffect(() => {
    if (!pickerOpen) return;
    return registerBackModalHandler('notifications-app-picker', () => {
      setPickerOpen(false);
      return true;
    });
  }, [pickerOpen]);

  // Automatically reconcile monitored apps with real installed PackageManager list on Android
  useEffect(() => {
    if (!isNativeAndroid() || reconciledNativeAppsRef.current) return;
    const bridge = getBridge();
    if (!bridge?.getInstalledApps) return;
    reconciledNativeAppsRef.current = true;

    void bridge
      .getInstalledApps()
      .then((res) => {
        if (Array.isArray(res?.apps) && res.apps.length > 0) {
          const prevSelectedMap = new Map(
            latestAppsRef.current.map((a) => [a.packageName, a.selected])
          );
          const prevIconMap = new Map(
            latestAppsRef.current.map((a) => [a.packageName, a.iconBase64])
          );
          const reconciled: MonitoredApp[] = res.apps
            .filter((a) => a.installed !== false)
            .map((a) => ({
              ...a,
              iconBase64: a.iconBase64 || prevIconMap.get(a.packageName) || undefined,
              installed: true,
              selected:
                prevSelectedMap.has(a.packageName)
                  ? Boolean(prevSelectedMap.get(a.packageName))
                  : Boolean(a.selected),
            }));
          setDraftApps(reconciled);
          onUpdateApps(reconciled);
        }
      })
      .catch(() => {});
  }, [onUpdateApps]);

  const syncRealPermissionStatuses = useCallback(async () => {
    if (requestingPermissionRef.current) return;
    const bridge = getBridge();
    if (bridge?.getPermissionStatuses) {
      try {
        const real = await bridge.getPermissionStatuses();
        const permDeniedFlag = Boolean(real.gpsPermanentlyDenied && !real.gps);
        setGpsPermanentlyDenied(permDeniedFlag);
        if (real.gps) {
          void saveGpsPermissionPreference(true);
          setGpsStatusNote('');
        }
        onUpdateSettings({
          permissions: {
            ...latestPermissionsRef.current,
            notifications: real.notifications,
            microphone: real.microphone,
            background247: real.background247,
            batteryUnrestricted: real.batteryUnrestricted,
            lockScreen: real.lockScreen,
            overlay: real.overlay,
            gps: real.gps,
            gpsPermanentlyDenied: permDeniedFlag,
            installedApps: real.installedApps,
            contactsAndSms: real.contactsAndSms,
          },
        });
      } catch {
        // Ignore bridge status read failure
      }
      return;
    }

    if (!isNativeAndroid() && typeof navigator !== 'undefined' && 'permissions' in navigator) {
      try {
        const [micPerm, geoPerm, savedGpsPref] = await Promise.all([
          navigator.permissions.query({ name: 'microphone' as PermissionName }).catch(() => null),
          navigator.permissions.query({ name: 'geolocation' as PermissionName }).catch(() => null),
          loadGpsPermissionPreference(),
        ]);
        const notifGranted =
          typeof Notification !== 'undefined'
            ? Notification.permission === 'granted'
            : latestPermissionsRef.current.notifications;
        const patch: Partial<AppSettings['permissions']> = {
          notifications: notifGranted,
        };
        if (micPerm) patch.microphone = micPerm.state === 'granted';
        if (geoPerm) {
          if (geoPerm.state === 'granted') {
            patch.gps = true;
            patch.gpsPermanentlyDenied = false;
            setGpsPermanentlyDenied(false);
          } else if (geoPerm.state === 'denied') {
            patch.gps = false;
            patch.gpsPermanentlyDenied = true;
            setGpsPermanentlyDenied(true);
          } else if (savedGpsPref !== null) {
            patch.gps = savedGpsPref;
          }
        } else if (savedGpsPref !== null) {
          patch.gps = savedGpsPref;
        }
        onUpdateSettings({
          permissions: {
            ...latestPermissionsRef.current,
            ...patch,
          },
        });
      } catch {
        // Ignore Permissions API errors
      }
    }
  }, [onUpdateSettings]);

  useEffect(() => {
    void syncRealPermissionStatuses();
    const onResume = () => {
      if (document.visibilityState === 'visible' && !requestingPermissionRef.current) {
        void syncRealPermissionStatuses();
      }
    };
    window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onResume);
    return () => {
      window.removeEventListener('focus', onResume);
      document.removeEventListener('visibilitychange', onResume);
    };
  }, [syncRealPermissionStatuses]);

  const handleRequestPermission = async (key: keyof AppSettings['permissions'], label: string) => {
    const bridge = getBridge();
    let grantedResult = !settings.permissions[key];

    if (key === 'notifications') {
      if (bridge) {
        await bridge.requestPostNotificationsPermission?.().catch(() => {});
        const res = await bridge.requestNotificationAccess();
        grantedResult = Boolean(res?.granted);
      } else if ('Notification' in window) {
        if (Notification.permission === 'granted') {
          grantedResult = !settings.permissions.notifications;
        } else {
          const perm = await Notification.requestPermission();
          if (perm === 'denied') {
            onReportAppError?.('notif_permission');
            onUpdateSettings({
              permissions: { ...settings.permissions, notifications: false },
            });
            return;
          }
          grantedResult = perm === 'granted';
        }
      }
    } else if (key === 'microphone') {
      if (bridge?.requestMicrophonePermission) {
        await bridge.requestMicrophonePermission().catch(() => {});
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((t) => t.stop());
        grantedResult = true;
      } catch {
        const nativeMic = await bridge?.isMicrophoneGranted?.().catch(() => ({ granted: false }));
        if (!nativeMic?.granted) {
          onReportAppError?.('mic_permission');
          onUpdateSettings({
            permissions: { ...settings.permissions, microphone: false },
          });
          return;
        }
        grantedResult = true;
      }
    } else if (key === 'gps') {
      requestingPermissionRef.current = true;
      try {
        if (bridge?.requestLocationPermission) {
          const locRes = await bridge
            .requestLocationPermission()
            .catch(() => ({ granted: false, permanentlyDenied: false }));
          grantedResult = Boolean(locRes?.granted);
          const permDenied = Boolean(!grantedResult && locRes?.permanentlyDenied);
          setGpsPermanentlyDenied(permDenied);
          await saveGpsPermissionPreference(grantedResult);
          if (permDenied) {
            setGpsStatusNote('Quyền Vị trí GPS đang bị từ chối vĩnh viễn. Bấm "Mở Cài đặt" để cấp lại.');
          } else if (grantedResult) {
            setGpsStatusNote('');
          }
          onUpdateSettings({
            permissions: {
              ...latestPermissionsRef.current,
              gps: grantedResult,
              gpsPermanentlyDenied: permDenied,
            },
          });
          onSpeakText(
            grantedResult
              ? `Đã bật quyền ${label}`
              : permDenied
                ? 'Quyền Vị trí bị chặn, anh bấm Mở Cài đặt để bật cho ứng dụng nhé'
                : `Chưa cấp quyền ${label}`
          );
          return;
        }

        const nativePos = await nativeGetCurrentGps();
        if (nativePos?.ok) {
          grantedResult = true;
          setGpsPermanentlyDenied(false);
          setGpsStatusNote('');
        } else if (nativePos?.permissionDenied) {
          grantedResult = false;
          setGpsPermanentlyDenied(true);
          setGpsStatusNote('Trình duyệt đang chặn quyền Vị trí. Anh bấm biểu tượng ổ khóa hoặc Mở Cài đặt để cấp lại.');
        } else {
          try {
            await new Promise((resolve, reject) =>
              navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 4500 })
            );
            grantedResult = true;
            setGpsPermanentlyDenied(false);
            setGpsStatusNote('');
          } catch (err: unknown) {
            const code = (err as GeolocationPositionError | undefined)?.code;
            grantedResult = code !== 1;
            if (code === 1) {
              setGpsPermanentlyDenied(true);
              setGpsStatusNote('Quyền GPS bị từ chối. Bấm Mở Cài đặt để cấp quyền vị trí.');
            }
          }
        }
        await saveGpsPermissionPreference(grantedResult);
        onUpdateSettings({
          permissions: {
            ...latestPermissionsRef.current,
            gps: grantedResult,
            gpsPermanentlyDenied: !grantedResult && gpsPermanentlyDenied,
          },
        });
        onSpeakText(grantedResult ? `Đã bật quyền ${label}` : `Đã tắt hoặc chưa cấp quyền ${label}`);
        return;
      } finally {
        window.setTimeout(() => {
          requestingPermissionRef.current = false;
        }, 450);
      }
    } else if (key === 'background247' && bridge) {
      await bridge.startWakeWordService?.().catch(() => {});
      await bridge.requestIgnoreBatteryOptimization();
      const status = await bridge.isBatteryOptimizationIgnored?.().catch(() => ({ ignored: true }));
      grantedResult = Boolean(status?.ignored);
    } else if (key === 'lockScreen') {
      if (bridge?.requestOverlayPermission) {
        const res = await bridge.requestOverlayPermission().catch(() => ({ granted: false }));
        grantedResult = Boolean(res?.granted);
      }
      onUpdateSettings({
        lockScreenAssistantEnabled: grantedResult,
        permissions: {
          ...settings.permissions,
          lockScreen: grantedResult,
          overlay: grantedResult,
        },
      });
      onSpeakText(
        grantedResult
          ? `Đã bật quyền ${label}`
          : 'Anh cấp quyền Hiển thị trên ứng dụng khác trong Cài đặt Android nhé.'
      );
      return;
    } else if (key === 'contactsAndSms' && bridge?.requestContactsAndSmsPermissions) {
      const res = await bridge.requestContactsAndSmsPermissions().catch(() => ({ granted: false }));
      grantedResult = Boolean(res?.granted);
    } else if (key === 'installedApps' && bridge) {
      await bridge.getInstalledApps().catch(() => {});
      grantedResult = true;
    }

    onUpdateSettings({
      permissions: {
        ...settings.permissions,
        [key]: grantedResult,
      },
    });
    onSpeakText(grantedResult ? `Đã bật quyền ${label}` : `Đã tắt hoặc chưa cấp quyền ${label}`);
  };

  const handleOpenAppScanner = async () => {
    setAppSearch('');
    setPickerOpen(true);
    setScanningApps(true);
    onSpeakText('Đang quét ứng dụng đã cài và ứng dụng hệ thống trên máy');

    try {
      const bridge = getBridge();
      if (bridge) {
        const res = await bridge.getInstalledApps();
        if (res.apps && res.apps.length > 0) {
          const prevSelected = new Set(apps.filter((a) => a.selected).map((a) => a.packageName));
          const prevIcons = new Map(apps.map((a) => [a.packageName, a.iconBase64]));
          const realApps = res.apps
            .filter((app) => app.installed !== false)
            .map((app) => ({
              ...app,
              iconBase64: app.iconBase64 || prevIcons.get(app.packageName) || undefined,
              installed: true,
              selected: prevSelected.size > 0 ? prevSelected.has(app.packageName) : Boolean(app.selected),
            }));
          setDraftApps(realApps);
          onUpdateApps(realApps);
          setScanningApps(false);
          return;
        }
      }
      setDraftApps(apps.filter((a) => a.installed));
    } finally {
      setScanningApps(false);
    }
  };

  const toggleDraftApp = (pkg: string) => {
    setDraftApps((prev) =>
      prev.map((a) => (a.packageName === pkg ? { ...a, selected: !a.selected } : a))
    );
  };

  const handleSaveApps = async () => {
    const cleanedList = draftApps.filter((a) => a.installed);
    onUpdateApps(cleanedList);
    const selectedPackages = cleanedList
      .filter((a) => a.selected)
      .map((a) => a.packageName);
    const bridge = getBridge();
    if (bridge?.setMonitoredPackages) {
      await bridge.setMonitoredPackages({ packages: selectedPackages }).catch(() => {});
    }
    setPickerOpen(false);
    dispatchActionTtsEvent('save', {
      entity: 'danh sách ứng dụng',
      message: `Đã lưu ${selectedPackages.length} ứng dụng đọc thông báo`,
    });
  };

  const toggleHour = (hour: number) => {
    const exists = settings.hourlyAnnouncementHours.includes(hour);
    const next = exists
      ? settings.hourlyAnnouncementHours.filter((h) => h !== hour)
      : [...settings.hourlyAnnouncementHours, hour].sort((a, b) => a - b);
    onUpdateSettings({ hourlyAnnouncementHours: next });
  };

  const permissionItems: Array<{
    key: keyof AppSettings['permissions'];
    label: string;
    desc: string;
    icon: Icon3DName;
  }> = [
    { key: 'notifications', label: 'Đọc Thông Báo', desc: 'Zalo & Ngân hàng', icon: 'notifications' },
    { key: 'microphone', label: 'Micro', desc: 'Nghe lệnh "Ok trợ lý"', icon: 'mic' },
    { key: 'background247', label: 'Chạy nền 24/7', desc: 'Giữ dịch vụ không tắt', icon: 'battery' },
    { key: 'lockScreen', label: 'Màn hình khóa', desc: 'Đọc khi tắt màn hình', icon: 'shield' },
    { key: 'gps', label: 'Vị trí GPS', desc: 'Thời tiết chính xác', icon: 'address' },
    { key: 'installedApps', label: 'Ứng dụng đã cài', desc: 'Quét app thật trên máy', icon: 'scan' },
    { key: 'contactsAndSms', label: 'Danh bạ & SMS', desc: 'Gọi điện & nhắn tin', icon: 'phone' },
  ];

  const currentReadMode: NotificationReadMode = settings.notificationReadMode || 'selected';
  const readModeOptions: Array<{ id: NotificationReadMode; label: string; desc: string }> = [
    { id: 'all', label: 'Tất cả', desc: 'Đọc mọi thông báo đến' },
    { id: 'selected', label: 'App đã chọn', desc: 'Chỉ đọc app bật bên dưới' },
    { id: 'important', label: 'Chỉ quan trọng', desc: 'Ngân hàng, chuyển khoản, cuộc gọi nhỡ' },
    { id: 'off', label: 'Tắt đọc', desc: 'Chỉ lưu lịch sử, không phát tiếng' },
  ];

  return (
    <div className="space-y-6">
      {/* Notification Read Mode & Immediate Stop Control */}
      <div className="app-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold">Chế độ đọc thông báo</h3>
            <p className="text-[11px] opacity-75">
              Tự xếp hàng và không làm ngắt micro khi trợ lý đang nghe lệnh.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const nextPaused = !notifPaused;
                if (nextPaused) {
                  audioTaskManager.pauseNotificationReading();
                } else {
                  audioTaskManager.resumeNotificationReading();
                }
                void nativeSetNotificationPlaybackPaused(nextPaused);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                notifPaused
                  ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-200 border-emerald-400/60'
                  : 'bg-amber-500/15 text-amber-800 dark:text-amber-200 border-amber-400/50'
              }`}
            >
              {notifPaused ? 'Đọc tiếp' : 'Tạm dừng đọc'}
            </button>
            <button
              type="button"
              onClick={() => {
                audioTaskManager.cancelNotificationReading(true);
                void nativeSetNotificationPlaybackPaused(false);
              }}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-400/40 hover:bg-rose-500/25 transition cursor-pointer"
            >
              Dừng đọc ngay
            </button>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {readModeOptions.map((opt) => {
            const active = currentReadMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onUpdateSettings({ notificationReadMode: opt.id })}
                className={`p-2.5 rounded-2xl border text-left transition cursor-pointer ${
                  active
                    ? 'bg-sky-500/20 border-sky-400/70 text-sky-900 dark:text-sky-100 shadow-sm'
                    : 'bg-white/40 dark:bg-slate-900/35 border-white/45 hover:bg-white/65 dark:hover:bg-slate-800/50'
                }`}
              >
                <p className="text-xs font-extrabold">{opt.label}</p>
                <p className="text-[10px] opacity-75 mt-0.5 leading-snug">{opt.desc}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Liquid Glass Permissions Panel with 3D Toggles */}
      <div className="app-card p-5 space-y-4">
        <div className="flex items-center gap-3.5">
          <Icon3D name="shield" size={48} />
          <div>
            <h2 className="text-lg font-extrabold">Quyền hệ thống & Đọc thông báo ROM Trung Quốc</h2>
            <p className="text-xs app-text-muted mt-0.5">
              Cấp đủ quyền để đọc tin Zalo, ngân hàng chuyển khoản và giữ trợ lý chạy nền 24/7.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {permissionItems.map((perm) => {
            const active = settings.permissions[perm.key];
            const showOpenSettingsBtn = perm.key === 'gps' && !active && gpsPermanentlyDenied;
            return (
              <div
                key={perm.key}
                className="app-card-muted p-3.5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <Icon3D name={perm.icon} size={36} className="shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold leading-snug">{perm.label}</p>
                      <p className="text-[11px] app-text-muted leading-snug">{perm.desc}</p>
                    </div>
                  </div>
                  {perm.key === 'microphone' ? (
                    <button
                      type="button"
                      onClick={() => onOpenAssistantTab?.()}
                      className="btn-glass-secondary px-2.5 py-1.5 text-[11px] font-extrabold cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      {active ? 'Đã cấp · Tab Trợ lý →' : 'Mở Tab Trợ lý →'}
                    </button>
                  ) : (
                    <LiquidToggle
                      checked={Boolean(active)}
                      onChange={() => handleRequestPermission(perm.key, perm.label)}
                      ariaLabel={perm.label}
                    />
                  )}
                </div>
                {showOpenSettingsBtn && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/40">
                    <span className="text-[11px] font-bold text-rose-700 dark:text-rose-300 min-w-0 flex-1">
                      {gpsStatusNote || 'Quyền Vị trí bị từ chối vĩnh viễn.'}
                    </span>
                    <button
                      type="button"
                      onClick={() => void nativeOpenAppSettings()}
                      className="btn-glass-3d min-h-[30px] px-2.5 text-[11px] font-extrabold flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      <Settings className="w-3.5 h-3.5" />
                      <span>Mở Cài đặt</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="app-card-muted p-4 rounded-[20px] border border-violet-300/50 dark:border-violet-500/30 flex items-start sm:items-center justify-between gap-3 mt-3">
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="text-xs sm:text-sm font-extrabold uppercase tracking-tight">
              ĐỌC THÔNG BÁO KHI BẬT KHÔNG LÀM PHIỀN
            </p>
            <p className="text-[11px] app-text-muted leading-snug">
              Khi tắt: trợ lý tự tôn trọng chế độ Không làm phiền (DND) của Android và không đọc thành tiếng. Khi bật: vẫn đọc các thông báo mà hệ điều hành cho phép ứng dụng nhận (trong giới hạn Android/MagicOS, không tự tắt DND hệ thống).
            </p>
          </div>
          <LiquidToggle
            checked={Boolean(settings.readNotificationsDuringDnd)}
            onChange={() => {
              const checked = !settings.readNotificationsDuringDnd;
              onUpdateSettings({ readNotificationsDuringDnd: checked });
              void nativeSyncNotificationTtsConfig({
                enabled: settings.assistantEnabled && (settings.notificationReadMode || 'selected') !== 'off',
                volume: settings.assistantVolume,
                persona: settings.voicePersona,
                speechRate: settings.speechRate ?? 1.0,
                shareSpeechRateWithNotifications:
                  settings.shareSpeechRateWithNotifications !== false,
                readDuringDnd: checked,
              });
            }}
            ariaLabel="Đọc thông báo khi bật Không làm phiền"
          />
        </div>
      </div>

      {/* Monitored Apps + Live Reader Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <div className="app-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Icon3D name="scan" size={36} />
              <h3 className="text-base font-extrabold">App đang đọc ({selectedApps.length})</h3>
            </div>
            <button
              type="button"
              onClick={handleOpenAppScanner}
              className="btn-glass-3d min-h-[40px] px-3 py-1.5 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Icon3D name="add" size={28} />
              <span>Quét app</span>
            </button>
          </div>

          <p className="text-xs app-text-muted">
            Chỉ hiển thị các ứng dụng anh đã tích chọn. App không có trên máy tự ẩn.
          </p>

          <div className="space-y-2.5">
            {selectedApps.map((app) => (
              <div
                key={app.packageName}
                className="app-card-muted px-3.5 py-2.5 flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <AppIconBadge app={app} size={28} />
                  <div className="min-w-0">
                    <p className="text-sm font-bold truncate">{app.name}</p>
                    <p className="text-[11px] font-mono app-text-muted truncate">{app.packageName}</p>
                  </div>
                </div>
                <span className="text-xs font-bold text-emerald-600 dark:text-emerald-300 shrink-0">
                  Đang đọc
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Live Notifications Reader */}
        <div className="lg:col-span-2 app-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <Icon3D name="speaker" size={36} />
              <div>
                <h3 className="text-base font-extrabold">Thông báo đến & Đọc thành tiếng</h3>
                <p className="text-xs app-text-muted">
                  Tự đọc tin nhắn Zalo (VD: Mẹ nhắn), tin ngân hàng chuyển khoản đến.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {visibleNotifications.length > 0 && onMarkAllAsRead && (
                <button
                  type="button"
                  onClick={onMarkAllAsRead}
                  className="btn-glass-secondary min-h-[38px] px-3 text-xs font-extrabold cursor-pointer whitespace-nowrap"
                >
                  Đánh dấu tất cả đã đọc ({visibleNotifications.length})
                </button>
              )}
              {onReplayLastNotificationTenTimes && (
                <button
                  type="button"
                  onClick={onReplayLastNotificationTenTimes}
                  className="btn-glass-3d min-h-[38px] px-3 text-xs font-extrabold cursor-pointer whitespace-nowrap"
                >
                  🔊 Test đọc lại (10x)
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const sample: NotificationItem = {
                    id: `notif-${Date.now()}`,
                    packageName: 'com.zing.zalo',
                    appName: 'Zalo',
                    sender: 'Anh Sơn Bình Tân',
                    message: 'Anh ơi em cọc 500k mua máy lăn keo nhé.',
                    timestamp: new Date().toISOString(),
                    readAloud: false,
                  };
                  onAddTestNotification(sample);
                }}
                className="btn-glass-secondary min-h-[38px] px-3 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Icon3D name="zalo" size={28} />
                <span>Thử Zalo cọc</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const sample: NotificationItem = {
                    id: `notif-${Date.now()}`,
                    packageName: 'com.VCB',
                    appName: 'VCB Digibank (Vietcombank)',
                    sender: 'Biến động số dư',
                    message: 'TK 1028889999 +1.000.000 lúc 10:30 - NGUYEN VAN SON chuyen khoan coc may chat.',
                    timestamp: new Date().toISOString(),
                    readAloud: false,
                  };
                  onAddTestNotification(sample);
                }}
                className="btn-glass-secondary min-h-[38px] px-3 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Icon3D name="bank" size={28} />
                <span>Thử Ngân hàng CK</span>
              </button>
            </div>
          </div>

          <div className="space-y-2.5">
            {visibleNotifications.length === 0 ? (
              <p className="text-sm app-text-muted py-6 text-center">
                Không còn thông báo chưa đọc nào từ các ứng dụng đã chọn.
              </p>
            ) : (
              visibleNotifications.map((item) => (
                <div
                  key={item.id}
                  className="app-card-muted p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs app-text-muted flex items-center gap-2">
                      <span className="font-bold">{item.appName}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {new Date(item.timestamp).toLocaleTimeString('vi-VN', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <p className="text-sm font-extrabold mt-0.5">{item.sender}</p>
                    <p className="text-sm mt-0.5">{item.message}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {onMarkAsRead && (
                      <button
                        type="button"
                        onClick={() => onMarkAsRead(item)}
                        className="btn-glass-secondary min-h-[42px] px-3 text-xs font-bold cursor-pointer whitespace-nowrap"
                      >
                        Đánh dấu đã đọc
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onReadNotification(item)}
                      className="btn-glass-3d min-h-[42px] px-3.5 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Icon3D name="speaker" size={28} />
                      <span>Đọc thành tiếng</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="pt-3 border-t border-white/40 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs app-text-muted">
              Thông báo đã đọc được chuyển toàn bộ sang tab <strong>Lịch sử</strong> ({notificationLogs.length} mục).
            </p>
            {onOpenHistoryTab && (
              <button
                type="button"
                onClick={onOpenHistoryTab}
                className="btn-glass-secondary min-h-[36px] px-3 text-xs font-extrabold cursor-pointer whitespace-nowrap"
              >
                Mở tab Lịch sử ({notificationLogs.length}) →
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 24h Hourly Clock + Weather Alert Settings */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="app-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <Icon3D name="clock" size={48} />
              <div>
                <h3 className="text-base font-extrabold">Đọc Giờ 24h tự động</h3>
                <p className="text-xs app-text-muted">Tích giờ nào thì đúng giờ đó trợ lý sẽ đọc thành tiếng.</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                const now = new Date();
                onSpeakText(`Bây giờ là ${now.getHours()} giờ ${now.getMinutes()} phút`);
              }}
              className="btn-glass-secondary min-h-[40px] px-3 text-xs font-bold cursor-pointer whitespace-nowrap"
            >
              Đọc thử giờ
            </button>
          </div>

          <div className="grid grid-cols-4 sm:grid-cols-6 gap-2.5">
            {Array.from({ length: 24 }, (_, h) => {
              const checked = settings.hourlyAnnouncementHours.includes(h);
              return (
                <div key={h} className="app-card-muted p-2 flex items-center justify-center">
                  <LiquidCheckbox
                    checked={checked}
                    onChange={() => toggleHour(h)}
                    label={`${String(h).padStart(2, '0')}h`}
                  />
                </div>
              );
            })}
          </div>
        </div>

        <div className="app-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <Icon3D name="weather" size={48} />
              <div>
                <h3 className="text-base font-extrabold">Cảnh báo thời tiết & Mưa to</h3>
                <p className="text-xs app-text-muted">
                  Hiện bong bóng nổi ngoài app + nói cảnh báo trước khi mưa 1 tiếng.
                </p>
              </div>
            </div>
            <LiquidToggle
              checked={settings.weatherAlertEnabled}
              onChange={() => onUpdateSettings({ weatherAlertEnabled: !settings.weatherAlertEnabled })}
              ariaLabel="Cảnh báo thời tiết"
            />
          </div>

          <div className="app-card-muted p-4 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-bold">Chu kỳ lặp lại cảnh báo mưa:</span>
            <div className="flex items-center gap-4">
              <LiquidCheckbox
                checked={settings.weatherRepeatMinutes === 15}
                onChange={() => onUpdateSettings({ weatherRepeatMinutes: 15 })}
                label="15 phút"
              />
              <LiquidCheckbox
                checked={settings.weatherRepeatMinutes === 30}
                onChange={() => onUpdateSettings({ weatherRepeatMinutes: 30 })}
                label="30 phút"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs app-text-muted font-semibold min-w-0 flex-1">
              {weather ? `${weather.city}: ${weather.tempC}°C · ${weather.condition}` : 'Sẵn sàng kiểm tra thời tiết GPS.'}
            </p>
            <button
              type="button"
              onClick={onTriggerRainAlert}
              className="btn-glass-3d min-h-[42px] px-4 text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
            >
              Thử cảnh báo mưa
            </button>
          </div>
        </div>
      </div>

      {/* App Scanner Modal with 3D Glass Checkboxes */}
      {pickerOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-md flex items-center justify-center p-4">
          <div className="app-card max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Icon3D name="scan" size={36} />
                <h3 className="font-extrabold text-base">Quét app thật trên máy + app hệ thống</h3>
              </div>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="btn-glass-secondary px-3 py-1.5 text-xs font-bold cursor-pointer"
              >
                Đóng
              </button>
            </div>

            <p className="text-xs app-text-muted">
              Chỉ hiển thị các app đang cài đặt trên thiết bị. Tích chọn những app muốn đọc thành tiếng rồi bấm Lưu.
            </p>

            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={appSearch}
                onChange={(e) => setAppSearch(e.target.value)}
                placeholder="Tìm tên app hoặc package..."
                className="app-input w-full min-h-[38px] pl-9 pr-3 text-xs"
              />
            </div>

            {scanningApps ? (
              <div className="py-10 flex flex-col items-center justify-center gap-2.5 text-sm font-bold">
                <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
                <span>Đang quét PackageManager trên thiết bị...</span>
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto space-y-2.5 pr-1">
                {draftApps
                  .filter((a) => {
                    if (!a.installed) return false;
                    const q = appSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      a.name.toLowerCase().includes(q) ||
                      a.packageName.toLowerCase().includes(q)
                    );
                  })
                  .map((app) => (
                    <div key={app.packageName} className="app-card-muted p-3 flex items-center gap-3">
                      <AppIconBadge app={app} size={32} />
                      <div className="flex-1 min-w-0">
                        <LiquidCheckbox
                          checked={app.selected}
                          onChange={() => toggleDraftApp(app.packageName)}
                          label={`${app.name}${app.isSystem ? ' (Hệ thống)' : ''}`}
                          sublabel={app.packageName}
                        />
                      </div>
                    </div>
                  ))}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="btn-glass-secondary min-h-[42px] px-4 text-xs font-bold cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleSaveApps}
                className="btn-glass-3d min-h-[42px] px-5 text-xs font-bold cursor-pointer"
              >
                Lưu danh sách
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
