/**
 * Pinned live ticket card (Figma 08: 05 lock screen tracker, 06 expanded, 07 notification panel, 12/13 client).
 *
 * Who gets one (owner 2026-11-21): the assignee, the raiser, and anyone who opted in to watch tickets at the
 * property (Ticket alert settings → Live alerts for other tickets). Tickets are auto-assigned, so there is no
 * accept step: the card starts as soon as the ticket is assigned and ends when it is resolved / closed.
 *
 * Android draws the countdown itself (chronometer to the SLA deadline), so "38 min left" keeps ticking with the
 * app closed; the progress bar and stage line refresh on every push and whenever the app opens.
 */
import { Platform } from 'react-native';
import { CH, ensureChannels, notifeeMod } from './notifee';
import { getAlertSettings } from './settings';
import { hasNativeLiveCard, showNativeCard, cancelNativeCard, nativeCardIds } from './liveCard';

export type LiveRole = 'assignee' | 'raiser' | 'watcher';

export type LiveTicket = {
  id: string;
  property_id: string;
  title?: string | null;
  status?: string | null;
  priority?: string | null;
  ticket_number?: string | number | null;
  sla_deadline?: string | null;
  created_at?: string | null;
  assigned_at?: string | null;
  work_started_at?: string | null;
  floor_number?: string | number | null;
  location?: string | null;
  assigned_to?: string | null;
  raised_by?: string | null;
  assignee?: { full_name?: string | null } | null;
  creator?: { full_name?: string | null } | null;
};

export const ACTIVE = ['open', 'assigned', 'in_progress', 'paused', 'waitlist', 'pending_validation', 'reopened'];
const STAGES = ['Raised', 'Assigned', 'Working', 'Check', 'Done'];

function stageIndex(status?: string | null) {
  switch (status) {
    case 'open':
    case 'waitlist':
      return 0;
    case 'assigned':
    case 'reopened':
      return 1;
    case 'in_progress':
    case 'paused':
      return 2;
    case 'pending_validation':
      return 3;
    case 'resolved':
    case 'closed':
      return 4;
    default:
      return 0;
  }
}

export function placeOf(t: LiveTicket) {
  const f = t.floor_number != null && String(t.floor_number).trim() !== '' ? `Floor ${t.floor_number}` : '';
  return [f, t.location || ''].filter(Boolean).join(' · ');
}

export function minsLeft(t: LiveTicket, now = Date.now()) {
  if (!t.sla_deadline) return null;
  return Math.round((new Date(t.sla_deadline).getTime() - now) / 60000);
}

export function leftLabel(m: number | null) {
  if (m == null) return '';
  if (m < 0) return `${fmtDur(-m)} late`;
  return `${fmtDur(m)} left`;
}

export function fmtDur(m: number) {
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h}h ${r}m` : `${h}h`;
}

function t12(iso?: string | null) {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase();
}

const first = (n?: string | null) => String(n || '').trim().split(/\s+/)[0] || '';
export const notifId = (ticketId: string) => `tkt-live-${ticketId}`;

/** Show or refresh the live card for one ticket. */
export async function showTracker(t: LiveTicket, role: LiveRole) {
  const m = notifeeMod();
  if (!m || Platform.OS !== 'android') return;
  if (!getAlertSettings().tracker) return endTracker(t.id);
  if (!ACTIVE.includes(String(t.status))) return endTracker(t.id);
  await ensureChannels();
  const { default: notifee, AndroidStyle, AndroidVisibility, AndroidCategory } = m;

  const now = Date.now();
  const left = minsLeft(t, now);
  const place = placeOf(t);
  const tech = first(t.assignee?.full_name) || 'The technician';
  const stage = stageIndex(t.status);
  // Notifee renders HTML in big text: current stage in bold, done stages ticked.
  const stageLine = STAGES.map((s, i) => (i < stage ? `✓ ${s}` : i === stage ? `<b>● ${s}</b>` : s)).join('  ·  ');
  const stageWord =
    t.status === 'in_progress'
      ? `${tech} is working`
      : t.status === 'paused'
      ? 'Work paused'
      : t.status === 'pending_validation'
      ? 'Done · waiting for check'
      : t.assigned_to
      ? `With ${tech}`
      : 'Waiting for someone';
  // Ticket numbers are already formatted ("AP-DMC-012"); only a bare number gets a prefix (was "TKT-AP-DMC-012").
  const num = t.ticket_number ? (/^\d+$/.test(String(t.ticket_number)) ? `TKT-${t.ticket_number}` : String(t.ticket_number)) : '';

  let title = '';
  let body = '';
  let actions: any[] = [];
  if (role === 'assignee') {
    const mine = t.status === 'in_progress' ? 'Working on it' : t.status === 'paused' ? 'Paused' : 'Assigned to you';
    title = left != null ? `${leftLabel(left)} · ${mine}` : mine;
    body = [t.title, place].filter(Boolean).join(' · ');
    actions = [
      { title: 'Add photo', pressAction: { id: 'photo', launchActivity: 'default' } },
      { title: t.status === 'in_progress' ? 'Complete task' : 'Open ticket', pressAction: { id: t.status === 'in_progress' ? 'complete' : 'open', launchActivity: 'default' } },
    ];
  } else if (role === 'raiser') {
    title =
      t.status === 'pending_validation'
        ? 'Fixed, please check'
        : t.status === 'in_progress'
        ? `${tech} is fixing it`
        : t.assigned_to
        ? `${tech} has your ticket`
        : 'Finding someone for your ticket';
    body = [t.title, place].filter(Boolean).join(' · ');
    actions =
      t.status === 'pending_validation'
        ? [
            // Both open the ticket's own check screen: nothing is approved from the notification.
            { title: 'Looks good', pressAction: { id: 'validate', launchActivity: 'default' } },
            { title: 'Not resolved', pressAction: { id: 'validate', launchActivity: 'default' } },
          ]
        : [{ title: 'Open ticket', pressAction: { id: 'open', launchActivity: 'default' } }];
  } else {
    title = [['critical', 'urgent'].includes(String(t.priority)) ? 'Critical' : null, stageWord, left != null ? leftLabel(left) : null].filter(Boolean).join(' · ');
    body = [t.title, place].filter(Boolean).join(' · ');
    actions = [{ title: 'Open ticket', pressAction: { id: 'open', launchActivity: 'default' } }];
  }

  // Progress toward the SLA (assignee / watcher), or through the stages (raiser).
  let progress: any;
  if (role !== 'raiser' && t.sla_deadline) {
    const start = new Date(t.work_started_at || t.assigned_at || t.created_at || now).getTime();
    const end = new Date(t.sla_deadline).getTime();
    const pct = end > start ? Math.max(0, Math.min(100, Math.round(((now - start) / (end - start)) * 100))) : 100;
    progress = { max: 100, current: pct };
  } else {
    progress = { max: 4, current: stage };
  }

  const subLine =
    role === 'assignee'
      ? [t.work_started_at ? `Working since ${t12(t.work_started_at)}` : null, t.sla_deadline ? `Due ${t12(t.sla_deadline)}` : null].filter(Boolean).join(' · ')
      : '';

  // Our own layout when this build has it (Figma 08 · 05/06/07/12; owner 2026-11-24 "too simple"):
  // icon tile, big headline, stage track with a marker, stage labels, pill buttons.
  if (hasNativeLiveCard()) {
    const critical = ['critical', 'urgent'].includes(String(t.priority));
    const short = t.status === 'in_progress' ? 'Working' : t.status === 'paused' ? 'Paused' : 'Assigned to you';
    const headline = role === 'assignee' ? [short, left != null ? leftLabel(left) : null].filter(Boolean).join(' · ') : title;
    // The number has its own badge on the card, so it is not repeated in this line.
    const sub = (role === 'raiser' ? ['Your request', t.title, place] : [t.title, place]).filter(Boolean).join(' · ');
    const timeLine =
      role === 'assignee'
        ? subLine
        : [t.work_started_at ? `Started ${t12(t.work_started_at)}` : null, t.sla_deadline ? `Due by ${t12(t.sla_deadline)}` : null].filter(Boolean).join(' · ');
    const btn = (a: any) => (a ? { label: String(a.title), action: String(a.pressAction?.id ?? 'open') } : null);
    // Two buttons: the main step is the bright pill on the right (Figma), the other the dark one on the left.
    const [primary, secondary] =
      actions.length >= 2 ? (role === 'raiser' ? [btn(actions[0]), btn(actions[1])] : [btn(actions[1]), btn(actions[0])]) : [btn(actions[0]), null];
    const shown = await showNativeCard({
      ticketId: t.id,
      propertyId: t.property_id,
      channelId: CH.live,
      title: headline,
      sub,
      line: timeLine || undefined,
      number: num || undefined,
      stage,
      stageLabels: STAGES,
      progress: progress.max === 100 ? progress.current : Math.round((progress.current / progress.max) * 100),
      critical,
      deadlineMs: role !== 'raiser' && t.sla_deadline && left != null && left > 0 ? new Date(t.sla_deadline).getTime() : null,
      contentAction: 'open',
      primary,
      secondary,
    });
    if (shown) {
      // Drop an older Notifee card for the same ticket so it never shows twice.
      try {
        await notifee.cancelNotification(notifId(t.id));
      } catch {
        // none
      }
      return;
    }
  }

  try {
    await notifee.displayNotification({
      id: notifId(t.id),
      title,
      body,
      subtitle: num || undefined,
      data: { ticketId: t.id, propertyId: t.property_id, kind: 'live', role },
      android: {
        channelId: CH.live,
        smallIcon: 'notification_icon',
        color: '#1D4E56',
        colorized: false,
        ongoing: true,
        autoCancel: false,
        onlyAlertOnce: true,
        visibility: AndroidVisibility.PUBLIC,
        category: AndroidCategory.PROGRESS,
        progress,
        ...(role !== 'raiser' && t.sla_deadline && left != null && left > 0
          ? { showChronometer: true, chronometerDirection: 'down', timestamp: new Date(t.sla_deadline).getTime() }
          : { showTimestamp: false }),
        style: { type: AndroidStyle.BIGTEXT, text: [body, subLine, stageLine].filter(Boolean).join('<br>') },
        pressAction: { id: 'open', launchActivity: 'default' },
        actions,
      },
    });
  } catch (e) {
    console.warn('[liveTickets] showTracker', e);
  }
}

export async function endTracker(ticketId: string) {
  await cancelNativeCard(ticketId);
  const m = notifeeMod();
  if (!m) return;
  try {
    await m.default.cancelNotification(notifId(ticketId));
  } catch {
    // already gone
  }
}

/** Ids of the live cards currently showing (so sync can end the stale ones). */
export async function shownTrackerIds(): Promise<string[]> {
  const native = await nativeCardIds();
  const m = notifeeMod();
  if (!m) return native;
  try {
    const list = await m.default.getDisplayedNotifications();
    const fromNotifee = list.map((n: any) => (n?.notification?.data?.kind === 'live' ? String(n.notification.data.ticketId) : '')).filter(Boolean);
    return [...new Set([...native, ...fromNotifee])];
  } catch {
    return native;
  }
}
