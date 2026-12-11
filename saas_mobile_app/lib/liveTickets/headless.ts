/**
 * Start-up registrations for live ticket alerts, imported first from index.js (before expo-router):
 *  - the "ticket_alert" component rendered by the native AlertActivity (lock-screen alert)
 *  - Notifee background events (./background)
 *  - the background push task: an "assigned to you" data push (server sends data-only to ring-capable tokens,
 *    saas_mobileApp_server lib/notificationService.ts) shows the ringing full-screen notification even when the
 *    app is closed; the notification opens AlertActivity over the lock screen.
 * On older app builds (no expo-task-manager / Notifee) only the component registration runs.
 */
import { AppRegistry, AppState } from 'react-native';
import './background';
import LockAlert from '@/components/liveTickets/LockAlert';
import { ALERT_ACTIVITY, isRingCapableBuild } from './ring';
import { addToLockQueue, readLockQueue } from './lockQueue';
import { showAssignedSummary } from './reminders';
import { CH, ensureChannels, notifeeMod } from './notifee';
import { getAlertSettings, loadAlertSettings } from './settings';
import { isOpened, onAssignedPush, scheduleReRings } from './assigned';
import { leftLabel, minsLeft, placeOf, type LiveTicket } from './tracker';

AppRegistry.registerComponent('ticket_alert', () => LockAlert);

const PUSH_TASK = 'live-ticket-push';

/** Pull the FCM data out of whatever shape expo-notifications hands the task. */
function extract(p: any): Record<string, string> | null {
  const candidates = [p?.data, p?.data?.data, p?.notification?.data, p?.notification?.request?.content?.data, p];
  for (const c of candidates) {
    if (!c || typeof c !== 'object') continue;
    if (typeof c.dataString === 'string') {
      try {
        return JSON.parse(c.dataString);
      } catch {
        // keep looking
      }
    }
    if (c.ring || c.ticketId) return c;
  }
  return null;
}

function ticketFrom(d: Record<string, string>): LiveTicket {
  return {
    id: d.ticketId,
    property_id: d.propertyId,
    title: d.ticketTitle || d.body || 'New ticket',
    status: 'assigned',
    priority: d.ticketPriority || 'medium',
    ticket_number: d.ticketNumber || null,
    floor_number: d.floor || null,
    location: d.location || null,
    sla_deadline: d.slaDeadline || null,
    created_at: d.createdAt || null,
    assigned_at: new Date().toISOString(),
    assigned_to: d.assignedTo || null,
    creator: d.raisedBy ? { full_name: d.raisedBy } : null,
  };
}

/** Full-screen ringing notification that opens AlertActivity over the lock screen. */
export async function showLockRing(t: LiveTicket) {
  const m = notifeeMod();
  if (!m) return;
  await ensureChannels();
  const { default: notifee, AndroidCategory, AndroidVisibility, AndroidImportance } = m;
  const left = leftLabel(minsLeft(t));
  await notifee.displayNotification({
    id: `tkt-assigned-${t.id}`,
    title: 'Ticket assigned to you',
    body: [t.title, placeOf(t), left ? `SLA ${left}` : ''].filter(Boolean).join(' · '),
    data: { ticketId: t.id, propertyId: t.property_id, kind: 'assigned' },
    android: {
      channelId: CH.ring,
      smallIcon: 'notification_icon',
      color: '#1D4E56',
      importance: AndroidImportance.HIGH,
      category: AndroidCategory.CALL,
      visibility: AndroidVisibility.PUBLIC,
      loopSound: true,
      ongoing: true,
      autoCancel: false,
      fullScreenAction: { id: 'default', launchActivity: ALERT_ACTIVITY },
      pressAction: { id: 'default', launchActivity: ALERT_ACTIVITY },
      actions: [
        { title: 'Reassign', pressAction: { id: 'reassign', launchActivity: ALERT_ACTIVITY } },
        { title: 'View ticket', pressAction: { id: 'view', launchActivity: 'default' } },
      ],
    },
  });
}

async function handleAssignedPush(d: Record<string, string>) {
  if (d.ring !== '1' || d.type !== 'TICKET_ASSIGNED' || !d.ticketId || !d.propertyId) return;
  // App open: the in-app alert handles it (same JS runtime).
  if (AppState.currentState === 'active') {
    if (d.assignedTo) await onAssignedPush(d.ticketId, d.assignedTo);
    return;
  }
  await loadAlertSettings();
  if (await isOpened(d.ticketId)) return;
  const t = ticketFrom(d);
  const s = getAlertSettings();
  const m = notifeeMod();
  if (!s.ring || s.paused) {
    // On break / ring off: a quiet notification so nothing is missed.
    if (m) {
      await ensureChannels();
      await m.default.displayNotification({
        id: `tkt-assigned-${t.id}`,
        title: 'Ticket assigned to you',
        body: [t.title, placeOf(t)].filter(Boolean).join(' · '),
        data: { ticketId: t.id, propertyId: t.property_id, kind: 'assigned' },
        android: { channelId: CH.live, smallIcon: 'notification_icon', color: '#1D4E56', pressAction: { id: 'view', launchActivity: 'default' } },
      });
    }
    return;
  }
  await addToLockQueue(t);
  await showLockRing(t);
  // Several waiting (e.g. phone was off): one summary card listing them (Figma 10-09).
  const waiting = await readLockQueue();
  if (waiting.length >= 2) await showAssignedSummary(waiting, 'off');
  if (s.keepRinging) await scheduleReRings(t);
}

if (isRingCapableBuild()) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const TaskManager = require('expo-task-manager');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Notifications = require('expo-notifications');
    TaskManager.defineTask(PUSH_TASK, async ({ data, error }: any) => {
      if (error) return;
      const d = extract(data);
      if (d) await handleAssignedPush(d).catch((e: any) => console.warn('[liveTickets] push task', e));
    });
    Notifications.registerTaskAsync(PUSH_TASK).catch((e: any) => console.warn('[liveTickets] registerTask', e));
  } catch (e) {
    console.warn('[liveTickets] headless', e);
  }
}

export {};
