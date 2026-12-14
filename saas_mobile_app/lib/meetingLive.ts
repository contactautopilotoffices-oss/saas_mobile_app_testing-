/**
 * Live meeting countdown in the Android notification tray (owner 2026-12-14: "Rapido-style, a pinned card that
 * ticks down and fills a progress bar"). Built on Notifee, which is already in the app build for live tickets:
 *  - 30 min before start: pinned card "Boardroom · starts in 29:12" (the phone runs the countdown itself),
 *    progress bar filling towards the start, buttons View booking / Directions.
 *  - at start: the same card becomes "On now · ends in 59:40", bar filling towards the end.
 *  - at end: the card removes itself.
 * Both steps are scheduled on the phone, so they appear with the app closed. Every sync cancels cards for
 * bookings that are gone (cancelled, ended), so a cancellation clears the countdown.
 * iOS (Live Activity / Dynamic Island) needs native Swift work; there this module does nothing.
 */
import { Platform } from 'react-native';
import { notifeeMod } from '@/lib/liveTickets/notifee';

export type LiveBooking = {
  id: string;
  propertyId: string;
  room: string;
  location?: string | null;
  date: string; // YYYY-MM-DD
  start: string; // HH:MM[:SS]
  end: string;
};

const CHANNEL = 'meeting_live_v1';
const LEAD_MS = 30 * 60 * 1000;
const PREFIX = 'meet-';

const at = (date: string, time: string) => new Date(`${date}T${time.slice(0, 5)}:00`).getTime();
const t12 = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 || 12}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};

let channelReady: Promise<void> | null = null;
function ensureChannel(notifee: any, AndroidImportance: any, AndroidVisibility: any) {
  if (!channelReady) {
    channelReady = notifee
      .createChannel({
        id: CHANNEL,
        name: 'Meeting room countdown',
        description: 'Pinned card counting down to your room booking and to its end',
        importance: AndroidImportance.DEFAULT,
        visibility: AndroidVisibility.PUBLIC,
        vibration: false,
      })
      .then(() => undefined)
      .catch(() => {
        channelReady = null;
      });
  }
  return channelReady;
}

function card(m: any, b: LiveBooking, phase: 'soon' | 'on', shownAt: number) {
  const { AndroidVisibility, AndroidCategory, AndroidStyle } = m;
  const start = at(b.date, b.start);
  const end = at(b.date, b.end);
  const target = phase === 'soon' ? start : end;
  const span = phase === 'soon' ? LEAD_MS : Math.max(1, end - start);
  const done = phase === 'soon' ? LEAD_MS - Math.max(0, start - shownAt) : Math.max(0, shownAt - start);
  const where = [b.room, b.location].filter(Boolean).join(' · ');
  const link = `/property/${b.propertyId}/rooms?tab=bookings&bookingId=${b.id}`;
  return {
    id: PREFIX + b.id,
    // Header reads "Autopilot · Starts in · 29:12" (subtitle + system countdown); the title says what and when.
    subtitle: phase === 'soon' ? 'Starts in' : 'On now · ends in',
    title: `${b.room} · ${t12(b.start)} – ${t12(b.end)}`,
    body: b.location || 'Your room booking',
    data: { kind: 'meeting', link, bookingId: b.id, propertyId: b.propertyId },
    android: {
      channelId: CHANNEL,
      smallIcon: 'notification_icon',
      color: '#AA895F',
      ongoing: true,
      autoCancel: false,
      onlyAlertOnce: true,
      visibility: AndroidVisibility.PUBLIC,
      category: AndroidCategory.EVENT,
      showChronometer: true,
      chronometerDirection: 'down',
      timestamp: target,
      // Removes itself when this phase is over (the 'on' card at the meeting's end).
      timeoutAfter: Math.max(1000, target - shownAt),
      progress: { max: 100, current: Math.max(2, Math.min(100, Math.round((done / span) * 100))) },
      style: {
        type: AndroidStyle.BIGTEXT,
        text:
          phase === 'soon'
            ? `${where}<br>${t12(b.start)} – ${t12(b.end)}. Head over a few minutes early.`
            : `${where}<br>Your booking ends at ${t12(b.end)}. Please wrap up on time.`,
      },
      pressAction: { id: 'link', launchActivity: 'default' },
      actions: [{ title: 'View booking', pressAction: { id: 'link', launchActivity: 'default' } }],
    },
  };
}

/** Show or schedule the countdown for each upcoming booking; clear cards for bookings no longer in the list. */
export async function syncMeetingCountdowns(bookings: LiveBooking[]) {
  if (Platform.OS !== 'android') return;
  const m = notifeeMod();
  if (!m) return;
  const { default: notifee, AndroidImportance, AndroidVisibility, TriggerType } = m;
  try {
    await ensureChannel(notifee, AndroidImportance, AndroidVisibility);
    const now = Date.now();
    const keep = new Set<string>();
    for (const b of bookings) {
      const start = at(b.date, b.start);
      const end = at(b.date, b.end);
      if (!(end > now)) continue;
      keep.add(PREFIX + b.id);
      // Cards shown now replace the old one in place (same id); later phases are phone-side triggers.
      if (now >= start) {
        await notifee.displayNotification(card(m, b, 'on', now));
        continue;
      }
      if (now >= start - LEAD_MS) await notifee.displayNotification(card(m, b, 'soon', now));
      else
        await notifee.createTriggerNotification(card(m, b, 'soon', start - LEAD_MS), {
          type: TriggerType.TIMESTAMP,
          timestamp: start - LEAD_MS,
          alarmManager: { allowWhileIdle: true },
        });
      // A trigger has one id; the 'on' phase uses a sibling id and replaces the card by cancelling it first.
      await notifee.createTriggerNotification(
        { ...card(m, b, 'on', start), id: `${PREFIX}${b.id}-on` },
        { type: TriggerType.TIMESTAMP, timestamp: start, alarmManager: { allowWhileIdle: true } },
      );
      keep.add(`${PREFIX}${b.id}-on`);
    }
    // Drop countdowns for bookings that were cancelled or are gone.
    const shown: any[] = await notifee.getDisplayedNotifications().catch(() => []);
    const pending: string[] = await notifee.getTriggerNotificationIds().catch(() => []);
    for (const id of [...shown.map((n) => n?.notification?.id ?? n?.id), ...pending]) {
      if (typeof id === 'string' && id.startsWith(PREFIX) && !keep.has(id)) {
        await notifee.cancelNotification(id).catch(() => null);
      }
    }
  } catch (e) {
    console.warn('[meetingLive] sync', e);
  }
}

/** Remove a booking's countdown right away (on cancel), instead of waiting for the next dashboard sync. */
export async function clearMeetingCountdown(bookingId: string) {
  const m = notifeeMod();
  if (!m || Platform.OS !== 'android') return;
  for (const id of [PREFIX + bookingId, `${PREFIX}${bookingId}-on`]) {
    await m.default.cancelNotification(id).catch(() => null);
  }
}

/**
 * After a booking is made or cancelled: refresh the tenant dashboard (credits, rooms free, next booking,
 * countdowns) wherever it is, open or cached. Owner 2026-12-14.
 */
export function refreshDashboardAfterBooking() {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { queryClient } = require('@/utils/queryClient');
    void queryClient.invalidateQueries({ queryKey: ['tenant_home'] });
  } catch {
    // never block the action
  }
}
