/**
 * HR notification links → app routes (hr.md HR25, owner decision 5).
 *
 * Rows and pushes for HR tickets carry web pages: `/hr-tickets?tab=tickets&id={id}` (most events) or
 * `/{orgId}/hr-tickets?ticketId={id}` (comments). Both `id` and `ticketId` are accepted. HR_TICKET_* rows without
 * a usable link open the HR list. `?tab=tasks` links belong to the Task Manager (taskLinks.ts) and are ignored here.
 *
 *   const route = hrRouteFor({ type: n.notification_type, link: n.deep_link });
 *   if (route) router.push(route);
 */

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const ID_PARAM_RE = new RegExp(`[?&](?:id|ticketId|ticket_id)=(${UUID})(?:[&#]|$)`, 'i');
const MOBILE_RE = new RegExp(`^/hr(?:/(${UUID}))?/?(?:[?#].*)?$`, 'i');

export function isHrType(type: unknown): boolean {
  return typeof type === 'string' && /^HR_TICKET_/i.test(type);
}

/** The app route for an HR notification, or null when it is not about HR tickets. */
export function hrRouteFor(input: { type?: unknown; link?: unknown; ticketId?: unknown }): string | null {
  const link = typeof input.link === 'string' ? input.link.trim() : '';
  const explicitId = typeof input.ticketId === 'string' && new RegExp(`^${UUID}$`, 'i').test(input.ticketId) ? input.ticketId : '';

  if (link) {
    const mobile = MOBILE_RE.exec(link);
    if (mobile) return mobile[1] ? `/hr/${mobile[1]}` : '/hr';
    if (/hr-tickets/i.test(link)) {
      if (/[?&]tab=tasks\b/i.test(link)) return null;
      const m = ID_PARAM_RE.exec(link);
      return m ? `/hr/${m[1]}` : '/hr';
    }
  }
  if (isHrType(input.type)) return explicitId ? `/hr/${explicitId}` : '/hr';
  return null;
}

/** Same, from a push `data` payload (camelCase from the servers, snake_case from older senders). */
export function hrRouteFromPushData(data: Record<string, unknown> | null | undefined): string | null {
  if (!data) return null;
  return hrRouteFor({
    type: data.type ?? data.notification_type,
    link: data.deepLink ?? data.deep_link,
    ticketId: data.hrTicketId ?? data.hr_ticket_id,
  });
}
