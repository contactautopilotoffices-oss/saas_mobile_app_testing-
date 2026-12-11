/**
 * "Ticket assigned to you" alert (Figma "10 Ticket assigned alerts"). Tickets are auto-assigned, so there is no
 * accept / countdown: the alert rings until the person taps View ticket or Reassign (or Silence ringing).
 *
 *   ringFor(ticket)    queue it and open the full-screen alert (stacks: "+1 more")
 *   markOpened(id)     the person opened it: stop ringing, cancel the every-minute re-rings
 *   scheduleReRings()  keep ringing until opened: a local alarm every minute for 10 minutes (fires with the app
 *                      closed too; becomes full screen once the app build has USE_FULL_SCREEN_INTENT)
 *   catchUp(userId)    app opens after being closed / phone back on: tickets assigned to me that I have not
 *                      opened yet ring together ("2 tickets were assigned while you were away")
 */
import { router } from 'expo-router';
import { Platform } from 'react-native';
import { mmkvAsyncStorage } from '@/utils/storage';
import { serverApi } from '@/lib/serverApi';
import { CH, ensureChannels, notifeeMod } from './notifee';
import { getAlertSettings, loadAlertSettings } from './settings';
import { LIVE_SELECT, fetchLiveTicket, scopeFilter } from './sync';
import { leftLabel, minsLeft, placeOf, type LiveTicket } from './tracker';
import { ALERT_ACTIVITY, isRingCapableBuild } from './ring';
import { addToLockQueue, removeFromLockQueue } from './lockQueue';

/* ---------------------------------------------------------------- opened set */

const OPENED_KEY = 'live_tickets:opened:v1';
let opened: Set<string> | null = null;

async function openedSet() {
  if (opened) return opened;
  try {
    opened = new Set(JSON.parse((await mmkvAsyncStorage.getItem(OPENED_KEY)) || '[]'));
  } catch {
    opened = new Set();
  }
  return opened;
}

export async function isOpened(id: string) {
  return (await openedSet()).has(id);
}

/* ---------------------------------------------------------------- queue (for the alert screen) */

export type QueuedAlert = { ticket: LiveTicket; preview?: boolean; reason?: 'new' | 'missed' };
let queue: QueuedAlert[] = [];
const qListeners = new Set<(q: QueuedAlert[]) => void>();
const emit = () => qListeners.forEach((l) => l([...queue]));

export function alertQueue() {
  return [...queue];
}
export function onAlertQueue(l: (q: QueuedAlert[]) => void) {
  qListeners.add(l);
  return () => {
    qListeners.delete(l);
  };
}
export function dropFromQueue(id: string) {
  queue = queue.filter((a) => a.ticket.id !== id);
  emit();
}

let alertOpen = false;
export function setAlertScreenOpen(v: boolean) {
  alertOpen = v;
}

function openAlertScreen() {
  if (alertOpen) return;
  alertOpen = true;
  router.push('/ticket-alert' as any);
}

/* ---------------------------------------------------------------- ring */

export async function ringFor(ticket: LiveTicket, opts: { preview?: boolean; reason?: 'new' | 'missed' } = {}) {
  await loadAlertSettings();
  const s = getAlertSettings();
  if (!opts.preview) {
    if (!s.ring || s.paused) return; // paused: the normal push already shows a quiet notification
    if (await isOpened(ticket.id)) return;
  }
  if (!queue.some((a) => a.ticket.id === ticket.id)) queue.push({ ticket, preview: opts.preview, reason: opts.reason });
  emit();
  openAlertScreen();
  if (!opts.preview && s.keepRinging) void scheduleReRings(ticket);
}

/** Push for a ticket assigned to someone: ring only if it is mine, still assigned and not yet opened. */
export async function onAssignedPush(ticketId: string, userId: string) {
  const t = await fetchLiveTicket(ticketId);
  if (!t || t.assigned_to !== userId) return;
  if (!['assigned', 'open', 'reopened'].includes(String(t.status))) return;
  await ringFor(t, { reason: 'new' });
}

/* ---------------------------------------------------------------- every-minute re-rings */

const reRingId = (ticketId: string, n: number) => `tkt-ring-${ticketId}-${n}`;
const RE_RINGS = 10;

export async function scheduleReRings(t: LiveTicket) {
  const m = notifeeMod();
  if (!m || Platform.OS !== 'android') return;
  await ensureChannels();
  const { default: notifee, TriggerType, AndroidCategory, AndroidVisibility, AndroidImportance } = m;
  const left = leftLabel(minsLeft(t));
  // New build: each re-ring opens the lock-screen alert (AlertActivity); older builds open the app.
  const lock = isRingCapableBuild();
  if (lock) await addToLockQueue(t);
  const target = lock ? ALERT_ACTIVITY : 'default';
  for (let n = 1; n <= RE_RINGS; n++) {
    try {
      await notifee.createTriggerNotification(
        {
          id: reRingId(t.id, n),
          title: 'Ticket assigned to you · not opened yet',
          body: [t.title, placeOf(t), left ? `SLA ${left}` : ''].filter(Boolean).join(' · '),
          data: { ticketId: t.id, propertyId: t.property_id, kind: 'assigned' },
          android: {
            channelId: CH.ring,
            smallIcon: 'notification_icon',
            color: '#1D4E56',
            importance: AndroidImportance.HIGH,
            category: AndroidCategory.ALARM,
            visibility: AndroidVisibility.PUBLIC,
            autoCancel: true,
            fullScreenAction: { id: 'default', launchActivity: target },
            pressAction: { id: 'default', launchActivity: target },
            actions: [
              { title: 'Reassign', pressAction: { id: 'reassign', launchActivity: target } },
              { title: 'View ticket', pressAction: { id: 'view', launchActivity: 'default' } },
            ],
          },
        },
        { type: TriggerType.TIMESTAMP, timestamp: Date.now() + n * 60_000, alarmManager: { allowWhileIdle: true } },
      );
    } catch (e) {
      console.warn('[liveTickets] re-ring', e);
      break;
    }
  }
}

export async function cancelReRings(ticketId: string) {
  const m = notifeeMod();
  if (!m) return;
  const ids = Array.from({ length: RE_RINGS }, (_, i) => reRingId(ticketId, i + 1));
  try {
    await m.default.cancelTriggerNotifications(ids);
    for (const id of ids) await m.default.cancelDisplayedNotification(id);
    await m.default.cancelNotification(`tkt-assigned-${ticketId}`);
  } catch {
    // nothing scheduled
  }
}

/** The person opened the ticket (View ticket, or opened it from anywhere): stop all ringing for it. */
export async function markOpened(ticketId: string) {
  const set = await openedSet();
  if (!set.has(ticketId)) {
    set.add(ticketId);
    const arr = Array.from(set).slice(-300);
    opened = new Set(arr);
    try {
      await mmkvAsyncStorage.setItem(OPENED_KEY, JSON.stringify(arr));
    } catch {
      // memory copy is enough for this session
    }
  }
  dropFromQueue(ticketId);
  await cancelReRings(ticketId);
  await removeFromLockQueue(ticketId).catch(() => null);
  await notifeeMod()?.default.cancelNotification('tkt-assigned-summary').catch(() => null);
}

/* ---------------------------------------------------------------- catch up (app back / phone back on) */

let caughtUp = false;
export async function catchUp(userId: string) {
  if (caughtUp || !scopeFilter().length) return;
  caughtUp = true;
  try {
    await loadAlertSettings();
    if (!getAlertSettings().ring || getAlertSettings().paused) return;
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const res = await serverApi.query<LiveTicket[]>({
      table: 'tickets',
      action: 'select',
      select: LIVE_SELECT,
      filters: [
        ...scopeFilter(),
        { op: 'eq', column: 'assigned_to', value: userId },
        { op: 'in', column: 'status', values: ['assigned', 'reopened'] },
        { op: 'gte', column: 'assigned_at', value: since },
      ],
      orders: [{ column: 'assigned_at', ascending: false }],
      limit: 5,
    });
    const list = ((res.data as LiveTicket[]) ?? []).filter(Boolean);
    const fresh: LiveTicket[] = [];
    for (const t of list) if (!(await isOpened(t.id))) fresh.push(t);
    // First run on a phone: remember older ones as seen instead of ringing for a backlog.
    const firstRun = !(await mmkvAsyncStorage.getItem(OPENED_KEY));
    if (firstRun) {
      for (const t of fresh) await markOpened(t.id);
      return;
    }
    for (const t of fresh.reverse()) await ringFor(t, { reason: 'missed' });
  } catch (e) {
    console.warn('[liveTickets] catchUp', e);
  }
}

/* ---------------------------------------------------------------- reassign (same route as the web modal) */

export type Assignee = { id: string; full_name: string; role?: string | null; open_count?: number };

export async function loadAssignees(ticketId: string, propertyId: string): Promise<Assignee[]> {
  const res = await serverApi.get<any>(`/api/tickets/${ticketId}/details`, { propertyId });
  const list: Assignee[] = (res.data?.availableMSTs ?? []).filter((u: any) => u?.id && u.full_name);
  return list.sort((a, b) => (a.open_count ?? 0) - (b.open_count ?? 0) || a.full_name.localeCompare(b.full_name));
}

export async function reassignTicket(ticketId: string, newAssigneeId: string, note?: string) {
  const res = await serverApi.post<any>('/api/tickets/reassign', { ticketId, newAssigneeId, forceAssign: true });
  if (res.error) throw new Error(res.error.message || "Couldn't reassign");
  if (note && note.trim()) {
    // Optional note goes on the ticket chat, like a comment the new person sees first.
    await serverApi.post(`/api/tickets/${ticketId}/comments`, { comment: note.trim() }).catch(() => null);
  }
  await markOpened(ticketId);
  return res.data;
}
