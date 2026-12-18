export type ToastSeverity = 'info' | 'success' | 'warning' | 'error';

export interface ToastAction {
  label: string;
  primary?: boolean;
  onClick: () => void;
}

export interface FloatingToastPayload {
  id: string;
  severity: ToastSeverity;
  title?: string;
  message: string;
  durationMs: number;
  details?: string;
  showDiagnosticsButton?: boolean;
  actions?: ToastAction[];
  createdAt: number;
}

type ToastListener = (toast: FloatingToastPayload | null) => void;

const DEFAULT_TOAST_DURATION_MS = 2800;

let activeToast: FloatingToastPayload | null = null;
const listeners = new Set<ToastListener>();
let openDiagnosticsCallback: (() => void) | null = null;

function emit() {
  listeners.forEach((cb) => {
    try {
      cb(activeToast);
    } catch {
      // Ignore subscriber error
    }
  });
}

export function registerDiagnosticsDrawerOpener(fn: () => void): () => void {
  openDiagnosticsCallback = fn;
  return () => {
    if (openDiagnosticsCallback === fn) openDiagnosticsCallback = null;
  };
}

export function triggerOpenDiagnosticsDrawer(): void {
  openDiagnosticsCallback?.();
}

/**
 * Displays a single floating toast bubble (immediately replacing any previous toast, never stacking).
 * Automatically dismisses cleanly after 2.5-3 seconds by default.
 */
export function showFloatingToast(input: {
  severity?: ToastSeverity;
  title?: string;
  message: string;
  durationMs?: number;
  details?: string;
  showDiagnosticsButton?: boolean;
  actions?: ToastAction[];
}): FloatingToastPayload {
  const defaultMs =
    !input.actions?.length && !input.showDiagnosticsButton && (input.severity === 'info' || input.severity === 'success' || !input.severity)
      ? 2500
      : DEFAULT_TOAST_DURATION_MS;
  const next: FloatingToastPayload = {
    id: `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    severity: input.severity || 'info',
    title: input.title,
    message: input.message,
    durationMs: input.durationMs ?? defaultMs,
    details: input.details,
    showDiagnosticsButton: input.showDiagnosticsButton,
    actions: input.actions,
    createdAt: Date.now(),
  };
  activeToast = next;
  emit();
  return next;
}

export function dismissFloatingToast(toastId?: string): void {
  if (!activeToast) return;
  if (toastId && activeToast.id !== toastId) return;
  activeToast = null;
  emit();
}

export function getActiveFloatingToast(): FloatingToastPayload | null {
  return activeToast;
}

export function subscribeFloatingToast(cb: ToastListener): () => void {
  listeners.add(cb);
  cb(activeToast);
  return () => {
    listeners.delete(cb);
  };
}
