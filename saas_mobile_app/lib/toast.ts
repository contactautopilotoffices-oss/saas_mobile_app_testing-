/**
 * toast — non-blocking feedback (react-native-toast-message) with a matching haptic.
 *
 * Replaces the old Alert.alert implementation; same exported names/signatures.
 * The themed renderer + host live in components/ui/AppToast.tsx (mounted once in
 * app/_layout.tsx; AppSheet mounts its own host on Android so toasts show above it).
 *
 * Usage:
 *   import { toast, showToast } from '@/lib/toast';
 *   toast.success('Reading saved');
 *   toast.error("Couldn't save", 'Check your connection and try again.');   // optional 2nd line
 *   toast.fromError(err, "Couldn't save the reading.");   // friendlyError + error toast
 *   showToast('Copied', 'info');
 *
 * Replacing Alert.alert:
 *   Alert.alert('Success', 'Saved')        →  toast.success('Saved')
 *   Alert.alert('Error', err.message)      →  toast.fromError(err, "Couldn't save.")
 *   Keep Alert.alert ONLY for questions that need an answer (confirm delete, etc.).
 */
import Toast from 'react-native-toast-message';
import { haptics } from '@/lib/haptics';
import { friendlyError } from '@/lib/errors';

export type ToastKind = 'success' | 'error' | 'info' | 'warning';

const VISIBILITY_MS: Record<ToastKind, number> = {
  success: 2500,
  info: 3000,
  warning: 3500,
  error: 4000,
};

// Drop exact duplicates fired in quick succession (e.g. double-tap, retry loops).
let lastKey = '';
let lastAt = 0;

export const showToast = (
  message: string,
  type: ToastKind = 'success',
  description?: string
) => {
  try {
    const text = String(message ?? '').trim() || (type === 'error' ? 'Something went wrong' : '');
    const key = `${type}|${text}|${description ?? ''}`;
    const now = Date.now();
    if (key === lastKey && now - lastAt < 1200) return;
    lastKey = key;
    lastAt = now;

    if (type === 'success') haptics.success();
    else if (type === 'error') haptics.error();
    else if (type === 'warning') haptics.warning();

    Toast.show({
      type,
      text1: text,
      text2: description,
      position: 'bottom',
      visibilityTime: VISIBILITY_MS[type],
    });
  } catch {
    // Toast host not mounted yet — never crash a caller over feedback.
  }
};

export const toast = {
  success: (message: string, description?: string) => showToast(message, 'success', description),
  error: (message: string, description?: string) => showToast(message, 'error', description),
  info: (message: string, description?: string) => showToast(message, 'info', description),
  warning: (message: string, description?: string) => showToast(message, 'warning', description),
  /** Error toast with a human message derived from any thrown value. */
  fromError: (err: unknown, fallback?: string) => showToast(friendlyError(err, fallback), 'error'),
  hide: () => {
    try { Toast.hide(); } catch { /* noop */ }
  },
};

/**
 * Delete with Undo (standard mobile pattern, audit 2026-11-20). Shows "<message> · Undo" for
 * `ms`; the real `run` only happens if Undo is not pressed. Callers hide the item straight away
 * and bring it back in `onUndo` (or when `run` fails).
 */
export function undoable(opts: { message: string; run: () => Promise<unknown>; onUndo?: () => void; ms?: number; failMessage?: string }) {
  const ms = opts.ms ?? 5000;
  let cancelled = false;
  const timer = setTimeout(async () => {
    if (cancelled) return;
    try {
      await opts.run();
    } catch (err) {
      opts.onUndo?.();
      showToast(friendlyError(err, opts.failMessage ?? "Couldn't delete it."), 'error');
    }
  }, ms);
  try {
    haptics.warning();
    Toast.show({
      type: 'undo',
      text1: opts.message,
      position: 'bottom',
      visibilityTime: ms,
      props: {
        onUndo: () => {
          if (cancelled) return;
          cancelled = true;
          clearTimeout(timer);
          try { Toast.hide(); } catch { /* noop */ }
          haptics.tap?.();
          opts.onUndo?.();
        },
      },
    });
  } catch {
    // no host: still runs after the delay
  }
}

export default toast;
