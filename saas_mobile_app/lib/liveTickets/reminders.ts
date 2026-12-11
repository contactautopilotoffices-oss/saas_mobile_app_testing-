/**
 * Phone-side reminders for live ticket alerts (no server job needed):
 *
 *  - SLA almost late (Figma 08-10): 15 min before the SLA of a ticket assigned to me, a full-screen warning
 *    with Need material / Complete task (both open the ticket; nothing is completed automatically).
 *  - SLA breached, for admins (Figma 08-11): at the SLA deadline of a running ticket at my property, a
 *    lock-screen alert with Call {technician} / Reassign.
 *  - On break (Figma 08-14): pinned card "On break · 12:40 · New ticket alerts are paused" with N waiting /
 *    End break (End break works from the card, without opening the app).
 *  - Assigned while the phone was off (Figma 10-09): one summary card listing the waiting tickets.
 *
 * Reminders are local Notifee trigger notifications, re-planned on every sync, so they fire with the app
 * closed and are cancelled when the ticket is no longer active.
 */
import { Platform } from 'react-native';
import { CH, ensureChannels, notifeeMod } from './notifee';
import { getAlertSettings } from './settings';
import { fmtDur, leftLabel, minsLeft, placeOf, type LiveTicket } from './tracker';

const t12 = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase() : '');
const first = (n?: string | null) => String(n || '').trim().split(/\s+/)[0] || '';
const shortTitle = (t: LiveTicket) => {
  const x = String(t.title || 'Your ticket').trim();
  return x.length > 34 ? `${x.slice(0, 32).trim()}…` : x;
};

export const SLA_ID = (id: string) => `tkt-sla15-${id}`;
export const BREACH_ID = (id: string) => `tkt-breach-${id}`;
export const BREAK_ID = 'tkt-break';
export const SUMMARY_ID = 'tkt-assigned-summary';
const SLA_LEAD_MS = 15 * 60_000;

async function triggerIds(prefix: string): Promise<string[]> {
  const m = notifeeMod();
  if (!m) return [];
  try {
    const ids: string[] = await m.default.getTriggerNotificationIds();
    return ids.filter((x) => x.startsWith(prefix));
  } catch {
    return [];
  }
}

/** Plan "almost late" warnings for my running tickets; cancel the ones that no longer apply. */
export async function planSlaWarnings(mine: LiveTicket[]) {
  const m = notifeeMod();
  if (!m || Platform.OS !== 'android') return;
  await ensureChannels();
  const { default: notifee, TriggerType, AndroidCategory, AndroidVisibility, AndroidImportance } = m;
  const want = new Set<string>();
  if (getAlertSettings().slaWarning) {
    for (const t of mine) {
      if (!t.sla_deadline || !['assigned', 'in_progress', 'paused', 'reopened'].includes(String(t.status))) continue;
      const at = new Date(t.sla_deadline).getTime() - SLA_LEAD_MS;
      if (at < Date.now() + 30_000) continue;
      want.add(SLA_ID(t.id));
      try {
        await notifee.createTriggerNotification(
          {
            id: SLA_ID(t.id),
            title: `${shortTitle(t)} is almost late`,
            body: `15 min left · due ${t12(t.sla_deadline)}${placeOf(t) ? ` · ${placeOf(t)}` : ''}`,
            data: { ticketId: t.id, propertyId: t.property_id, kind: 'sla', due: t.sla_deadline, title: String(t.title ?? '') },
            android: {
              channelId: CH.ring,
              smallIcon: 'notification_icon',
              color: '#1D4E56',
              importance: AndroidImportance.HIGH,
              category: AndroidCategory.REMINDER,
              visibility: AndroidVisibility.PUBLIC,
              autoCancel: true,
              fullScreenAction: { id: 'sla', launchActivity: 'default' },
              pressAction: { id: 'sla', launchActivity: 'default' },
              actions: [
                { title: 'Need material', pressAction: { id: 'material', launchActivity: 'default' } },
                { title: 'Complete task', pressAction: { id: 'complete', launchActivity: 'default' } },
              ],
            },
          },
          { type: TriggerType.TIMESTAMP, timestamp: at, alarmManager: { allowWhileIdle: true } },
        );
      } catch (e) {
        console.warn('[liveTickets] sla warning', e);
      }
    }
  }
  for (const id of await triggerIds('tkt-sla15-')) if (!want.has(id)) await notifee.cancelTriggerNotification(id).catch(() => null);
}

export type BreachTicket = LiveTicket & { assignee?: { full_name?: string | null; phone?: string | null } | null };

/** Plan "SLA breached" alerts (admins) for running tickets at my properties. */
export async function planBreachAlerts(list: BreachTicket[], enabled: boolean) {
  const m = notifeeMod();
  if (!m || Platform.OS !== 'android') return;
  await ensureChannels();
  const { default: notifee, TriggerType, AndroidCategory, AndroidVisibility, AndroidImportance } = m;
  const want = new Set<string>();
  if (enabled && getAlertSettings().breachAlerts) {
    for (const t of list) {
      if (!t.sla_deadline) continue;
      const at = new Date(t.sla_deadline).getTime() + 60_000;
      if (at < Date.now() + 30_000) continue;
      want.add(BREACH_ID(t.id));
      const who = t.assignee?.full_name || '';
      const phone = String(t.assignee?.phone || '').replace(/[^\d+]/g, '');
      const actions: any[] = [];
      if (phone && who) actions.push({ title: `Call ${first(who)}`, pressAction: { id: 'call', launchActivity: 'default' } });
      actions.push({ title: 'Reassign', pressAction: { id: 'reassign', launchActivity: 'default' } });
      try {
        await notifee.createTriggerNotification(
          {
            id: BREACH_ID(t.id),
            title: `SLA breached · ${shortTitle(t)}${placeOf(t) ? ` · ${placeOf(t)}` : ''}`,
            body: [who || 'Not assigned', t.work_started_at ? `working since ${t12(t.work_started_at)}` : t.assigned_at ? `assigned ${t12(t.assigned_at)}` : null].filter(Boolean).join(' · '),
            data: { ticketId: t.id, propertyId: t.property_id, kind: 'breach', phone },
            android: {
              channelId: CH.ring,
              smallIcon: 'notification_icon',
              color: '#B91C1C',
              importance: AndroidImportance.HIGH,
              category: AndroidCategory.ALARM,
              visibility: AndroidVisibility.PUBLIC,
              autoCancel: true,
              progress: { max: 100, current: 100 },
              pressAction: { id: 'open', launchActivity: 'default' },
              actions,
            },
          },
          { type: TriggerType.TIMESTAMP, timestamp: at, alarmManager: { allowWhileIdle: true } },
        );
      } catch (e) {
        console.warn('[liveTickets] breach alert', e);
      }
    }
  }
  for (const id of await triggerIds('tkt-breach-')) if (!want.has(id)) await notifee.cancelTriggerNotification(id).catch(() => null);
}

export async function cancelReminders(ticketId: string) {
  const m = notifeeMod();
  if (!m) return;
  await m.default.cancelTriggerNotification(SLA_ID(ticketId)).catch(() => null);
  await m.default.cancelTriggerNotification(BREACH_ID(ticketId)).catch(() => null);
}

/** Pinned "On break" card while alerts are paused; removed when the break ends. */
export async function showBreakCard(waiting: number) {
  const m = notifeeMod();
  if (!m || Platform.OS !== 'android') return;
  const s = getAlertSettings();
  if (!s.paused) {
    await m.default.cancelNotification(BREAK_ID).catch(() => null);
    return;
  }
  await ensureChannels();
  const { default: notifee, AndroidVisibility } = m;
  try {
    await notifee.displayNotification({
      id: BREAK_ID,
      title: `On break${s.pausedAt ? ` · ${t12(s.pausedAt)}` : ''}`,
      body: 'New ticket alerts are paused',
      data: { kind: 'break' },
      android: {
        channelId: CH.live,
        smallIcon: 'notification_icon',
        color: '#1D4E56',
        ongoing: true,
        autoCancel: false,
        onlyAlertOnce: true,
        visibility: AndroidVisibility.PUBLIC,
        pressAction: { id: 'settings', launchActivity: 'default' },
        actions: [
          { title: waiting ? `${waiting} waiting` : 'Nothing waiting', pressAction: { id: 'waiting', launchActivity: 'default' } },
          // No launchActivity: handled in the background (lib/liveTickets/background.ts), app stays closed.
          { title: 'End break', pressAction: { id: 'endbreak' } },
        ],
      },
    });
  } catch (e) {
    console.warn('[liveTickets] break card', e);
  }
}

/** "N tickets were assigned while your phone was off" (one card listing them). */
export async function showAssignedSummary(list: LiveTicket[], reason: 'off' | 'away' = 'off') {
  const m = notifeeMod();
  if (!m || Platform.OS !== 'android' || list.length < 2) return;
  await ensureChannels();
  const { default: notifee, AndroidStyle, AndroidVisibility } = m;
  const lines = list.slice(0, 5).map((t) => {
    const p = String(t.priority || 'medium');
    const left = leftLabel(minsLeft(t));
    return `<b>${shortTitle(t)}${placeOf(t) ? ` · ${placeOf(t)}` : ''}</b>  ${p.charAt(0).toUpperCase() + p.slice(1)}${left ? ` · ${left}` : ''}`;
  });
  try {
    await notifee.displayNotification({
      id: SUMMARY_ID,
      title: `${list.length} tickets were assigned while your phone was ${reason === 'off' ? 'off' : 'away'}`,
      body: list.map((t) => shortTitle(t)).join(' · '),
      data: { kind: 'summary', ticketId: list[0].id, propertyId: list[0].property_id },
      android: {
        channelId: CH.live,
        smallIcon: 'notification_icon',
        color: '#1D4E56',
        visibility: AndroidVisibility.PUBLIC,
        style: { type: AndroidStyle.INBOX, lines },
        pressAction: { id: 'view', launchActivity: 'default' },
      },
    });
  } catch (e) {
    console.warn('[liveTickets] summary', e);
  }
}

export { fmtDur };
