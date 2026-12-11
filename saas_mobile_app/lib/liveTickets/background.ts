/**
 * Notifee background events (app in the background or closed). Imported once from the root layout so it is
 * registered at start-up. Buttons use launchActivity, so the app opens and LiveTicketsHost navigates; here we
 * only stop the every-minute re-rings when the person acted on one.
 */
import { notifeeMod } from './notifee';
import { cancelReRings } from './assigned';
import { setAlertSettings } from './settings';
import { BREAK_ID } from './reminders';

const m = notifeeMod();
if (m) {
  const { default: notifee, EventType } = m;
  notifee.onBackgroundEvent(async ({ type, detail }: any) => {
    if (type !== EventType.PRESS && type !== EventType.ACTION_PRESS) return;
    // On break card → End break: runs here, the app stays closed.
    if (detail?.pressAction?.id === 'endbreak') {
      await setAlertSettings({ paused: false, pausedAt: null });
      await notifee.cancelNotification(BREAK_ID).catch(() => null);
      return;
    }
    const ticketId = String(detail?.notification?.data?.ticketId ?? '');
    if (ticketId && detail?.notification?.data?.kind === 'assigned') await cancelReRings(ticketId);
  });
}

export {};
