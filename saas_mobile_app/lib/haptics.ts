/**
 * haptics — tiny, safe wrapper around expo-haptics.
 *
 * Every function is fire-and-forget: it never throws, never returns a rejected
 * promise, and is a no-op on web (or on devices without a haptic engine).
 *
 *   tap()      light impact — buttons, cards, toggles, opening a sheet
 *   select()   selection tick — tabs, segmented controls, pickers, drag steps
 *   success()  notification success — saved / approved / submitted
 *   warning()  notification warning — destructive confirm, validation stop
 *   error()    notification error — a failed action
 *
 * Usage:
 *   import { haptics } from '@/lib/haptics';           // or: import * as haptics
 *   <PressableScale haptic="tap" onPress={...} />      // components do it for you
 *   onSave: try { await save(); haptics.success(); } catch { haptics.error(); }
 *
 * Note: lib/toast.ts already fires success/error/warning with each toast, so
 * do not call both for the same event.
 */
import { Platform } from 'react-native';
import * as Haptics from 'expo-haptics';

const enabled = Platform.OS === 'ios' || Platform.OS === 'android';

function run(fn: () => Promise<unknown>): void {
  if (!enabled) return;
  try {
    fn().catch(() => {});
  } catch {
    // never throw from a haptic
  }
}

export function tap(): void {
  run(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
}

export function select(): void {
  run(() => Haptics.selectionAsync());
}

export function success(): void {
  run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
}

export function warning(): void {
  run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning));
}

export function error(): void {
  run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error));
}

export type HapticKind = 'tap' | 'select' | 'success' | 'warning' | 'error';

/** Fire a haptic by name (handy for a `haptic` prop). `false`/`undefined` = none. */
export function fire(kind?: HapticKind | false | null): void {
  switch (kind) {
    case 'tap': return tap();
    case 'select': return select();
    case 'success': return success();
    case 'warning': return warning();
    case 'error': return error();
    default: return;
  }
}

export const haptics = { tap, select, success, warning, error, fire };
export default haptics;
