/**
 * Keep the live cards in line with the server: runs when the app opens / comes back, and after any ticket push.
 *   assignee: tickets assigned to me that are still active
 *   raiser:   tickets I raised that are still active
 *   watcher:  (opt-in) active tickets at the properties I can see, all or critical only
 * The server's /api/query keeps the usual access rules, so a watcher only gets tickets they may see.
 */
import { serverApi } from '@/lib/serverApi';
import { ACTIVE, endTracker, showTracker, shownTrackerIds, type LiveRole, type LiveTicket } from './tracker';
import { getAlertSettings, loadAlertSettings } from './settings';
import { hasNotifee } from './notifee';
import { planBreachAlerts, planSlaWarnings, showBreakCard, type BreachTicket } from './reminders';

export const LIVE_SELECT =
  'id, title, status, priority, ticket_number, property_id, sla_deadline, created_at, assigned_at, work_started_at, floor_number, location, assigned_to, raised_by, assignee:assigned_to(full_name), creator:raised_by(full_name)';

/**
 * /api/query only answers queries scoped to an organization or property the caller belongs to
 * (saas_mobileApp_server/lib/queryScope.ts), so every list adds the user's organization (or their properties).
 */
let scope: { orgId?: string | null; propertyIds: string[]; isAdmin?: boolean } = { propertyIds: [] };
export function setLiveScope(s: { orgId?: string | null; propertyIds: string[]; isAdmin?: boolean }) {
  scope = s;
}
export function scopeFilter(): any[] {
  if (scope.orgId) return [{ op: 'eq', column: 'organization_id', value: scope.orgId }];
  if (scope.propertyIds.length) return [{ op: 'in', column: 'property_id', values: scope.propertyIds.slice(0, 50) }];
  return [];
}

async function q(filters: any[], limit = 15): Promise<LiveTicket[]> {
  const sf = filters.some((f) => f.column === 'property_id') ? [] : scopeFilter();
  const res = await serverApi.query<LiveTicket[]>({
    table: 'tickets',
    action: 'select',
    select: LIVE_SELECT,
    filters: [...sf, ...filters, { op: 'in', column: 'status', values: ACTIVE }],
    orders: [{ column: 'created_at', ascending: false }],
    limit,
  });
  if (res.error) throw new Error(res.error.message ?? 'live tickets');
  return (res.data as LiveTicket[]) ?? [];
}

export async function fetchLiveTicket(id: string): Promise<LiveTicket | null> {
  const res = await serverApi.query<LiveTicket>({
    table: 'tickets',
    action: 'select',
    select: LIVE_SELECT,
    filters: [{ op: 'eq', column: 'id', value: id }],
    maybeSingle: true,
  });
  return (res.data as LiveTicket) ?? null;
}

/** Admins: running tickets at my properties whose SLA ends in the next 12 h → "SLA breached" reminders. */
async function planBreaches() {
  const now = new Date();
  const until = new Date(now.getTime() + 12 * 3600_000);
  const filters = [
    ...scopeFilter(),
    { op: 'in', column: 'status', values: ['assigned', 'in_progress', 'paused', 'reopened'] },
    { op: 'gte', column: 'sla_deadline', value: now.toISOString() },
    { op: 'lte', column: 'sla_deadline', value: until.toISOString() },
  ];
  const run = (select: string) =>
    serverApi.query<BreachTicket[]>({ table: 'tickets', action: 'select', select, filters, orders: [{ column: 'sla_deadline', ascending: true }], limit: 30 });
  let res = await run(LIVE_SELECT.replace('assignee:assigned_to(full_name)', 'assignee:assigned_to(full_name, phone)'));
  if (res.error) res = await run(LIVE_SELECT); // no phone → no Call button, Reassign still works
  if (__DEV__) console.log(`[liveTickets] breach candidates=${(res.data as any[])?.length ?? 0}${res.error ? ` error=${res.error.message}` : ''}`);
  await planBreachAlerts((res.data as BreachTicket[]) ?? [], true);
}

let running: Promise<void> | null = null;
let lastRun = 0;

/** Debounced: concurrent calls share one run; runs closer than 4 s apart are skipped unless forced. */
export function syncLiveTickets(userId: string | null | undefined, propertyIds: string[], force = false): Promise<void> {
  if (!userId || !hasNotifee() || !scopeFilter().length) return Promise.resolve();
  if (running) return running;
  if (!force && Date.now() - lastRun < 4000) return Promise.resolve();
  running = (async () => {
    try {
      await loadAlertSettings();
      const s = getAlertSettings();
      const shown = new Set(await shownTrackerIds());
      const keep = new Map<string, { t: LiveTicket; role: LiveRole }>();
      // My tickets drive the tracker, the "almost late" warnings and the On break "N waiting" count.
      const mine = await q([{ op: 'eq', column: 'assigned_to', value: userId }]);
      await planSlaWarnings(mine);
      await showBreakCard(mine.filter((t) => t.status === 'assigned').length);
      if (scope.isAdmin) await planBreaches();
      if (s.tracker) {
        const raised = await q([{ op: 'eq', column: 'raised_by', value: userId }]);
        for (const t of raised) keep.set(t.id, { t, role: 'raiser' });
        for (const t of mine) keep.set(t.id, { t, role: 'assignee' }); // assignee wins over raiser
        if (s.watch !== 'off' && propertyIds.length) {
          const watched = await q(
            [{ op: 'in', column: 'property_id', values: propertyIds.slice(0, 20) }, ...(s.watch === 'critical' ? [{ op: 'in', column: 'priority', values: ['critical', 'urgent'] }] : [])],
            s.watch === 'critical' ? 10 : 6,
          );
          for (const t of watched) if (!keep.has(t.id)) keep.set(t.id, { t, role: 'watcher' });
        }
      }
      if (__DEV__) console.log(`[liveTickets] sync: tracker=${s.tracker} watch=${s.watch} cards=${keep.size} scope=${JSON.stringify(scopeFilter())}`);
      for (const { t, role } of keep.values()) await showTracker(t, role);
      for (const id of shown) if (!keep.has(id)) await endTracker(id);
    } catch (e) {
      console.warn('[liveTickets] sync', e);
    } finally {
      lastRun = Date.now();
      running = null;
    }
  })();
  return running;
}
