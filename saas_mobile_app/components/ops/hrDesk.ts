/**
 * HR desk rules for the Ops HR screens — the same rules as the web list (saas_one HRTicketsContent.tsx):
 * scope pills, type and status filters, overdue, search, KPI counts. Nothing here decides access; the server
 * (GET /api/hr/tickets) already scopes, masks and tags every ticket.
 */
import { useEffect } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { setActiveHrOrgId, type HRTicket, type HRViewer } from '@/services/hrService';
import type { UserMembership } from '@/types/membership';

export type HrScope = 'all' | 'team' | 'assigned' | 'my_raised';
export type HrTypeFilter = 'all' | 'grievance' | 'hr_query' | 'confidential';
export type HrStatusFilter = 'all' | 'pending' | 'new' | 'pending_acknowledgement' | 'resolved' | 'closed' | 'overdue';

/** Web status dropdown (W:2238-2244). */
export const HR_STATUS_FILTERS: { id: HrStatusFilter; label: string }[] = [
  { id: 'all', label: 'All statuses' },
  { id: 'pending', label: 'Pending action' },
  { id: 'new', label: 'New' },
  { id: 'pending_acknowledgement', label: 'Pending ack' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'closed', label: 'Closed' },
  { id: 'overdue', label: 'Overdue TAT' },
];

const DONE = ['resolved', 'closed'];

/** Web isGrievance (W:701): explicit type, else not a query / confidential category. */
export function isGrievance(t: HRTicket) {
  if (t.ticket_type === 'grievance') return true;
  if (t.ticket_type === 'hr_query' || (t.ticket_type as string) === 'confidential' || t.ticket_type === 'confidential_feedback' || t.ticket_type === 'anonymous_feedback' || t.is_confidential) return false;
  const cat = (t.category?.category_name || '').toLowerCase();
  return !(cat.includes('query') || cat.includes('question'));
}
export function isHrQuery(t: HRTicket) {
  if (t.ticket_type === 'hr_query' || (t.ticket_type as string) === 'query') return true;
  const cat = (t.category?.category_name || '').toLowerCase();
  return cat.includes('query') || cat.includes('question');
}
/** Web isConfidential: confidential OR anonymous. */
export function isConfidentialOrAnon(t: HRTicket) {
  return (t.ticket_type as string) === 'confidential' || t.ticket_type === 'confidential_feedback' || t.ticket_type === 'anonymous_feedback' || Boolean(t.is_confidential) || Boolean(t.is_anonymous);
}
/** Web list overdue (W:775): past due and not resolved/closed — pending acknowledgement still counts. */
export function isListOverdue(t: HRTicket, now: number) {
  return Boolean(t.sla_due_at && new Date(t.sla_due_at).getTime() < now && !DONE.includes(t.status));
}
export const isPendingStatus = (t: HRTicket) => !DONE.includes(t.status);

/** Submitter / handler names as the web card shows them (W:2532-2538). */
export const submitterName = (t: HRTicket) => (t.is_anonymous ? 'Anonymous employee' : t.employee_snapshot?.name || t.raised_by?.full_name || 'Employee');
export const handlerName = (t: HRTicket) => t.current_level_owner || 'Manager / HR';

/** Web role flags (W:108-110). */
const ORG_SUPER = ['org_super_admin', 'master_admin', 'super_admin', 'ops_super_admin'];
export function hrRoleFlags(m: UserMembership | null | undefined) {
  const org = String(m?.org_role || '').toLowerCase();
  const isOrgSuperAdmin = ORG_SUPER.includes(org);
  const isPropertyAdmin = !isOrgSuperAdmin && (m?.properties ?? []).some((p) => String(p.role || '').toLowerCase() === 'property_admin');
  return { isOrgSuperAdmin, isPropertyAdmin };
}

/** HR calls carry the org (services/hrService withHrOrgQuery); set it from the signed-in membership. */
export function useHrOrg() {
  const { membership } = useAuth();
  useEffect(() => {
    if (membership?.org_id) setActiveHrOrgId(membership.org_id);
  }, [membership?.org_id]);
}

export function inScope(t: HRTicket, scope: HrScope) {
  if (scope === 'my_raised') return !!t.relation?.is_mine;
  if (scope === 'assigned') return !!t.relation?.is_involved;
  if (scope === 'team') return !!t.relation?.is_team;
  return true;
}

/** Web scope pills (W:2115-2164) shown to everyone, with counts; default per W:354-361 / 556-568. */
export function hrScopes(tickets: HRTicket[], viewer: HRViewer | null) {
  const orgWide = Boolean(viewer?.can_view_org_wide);
  const raised = tickets.some((t) => t.relation?.is_mine);
  const defaultScope: HrScope = orgWide ? 'all' : raised ? 'my_raised' : tickets.some((t) => t.relation?.is_involved) ? 'assigned' : 'my_raised';
  const count = (s: HrScope) => tickets.filter((t) => inScope(t, s)).length;
  const list: { id: HrScope; label: string }[] = [
    { id: 'all', label: `All ${count('all')}` },
    { id: 'team', label: `Team ${count('team')}` },
    { id: 'assigned', label: `Assigned ${count('assigned')}` },
    { id: 'my_raised', label: `Raised ${count('my_raised')}` },
  ];
  return { list, defaultScope };
}

/** Web type dropdown (W:2226-2230). */
export function typeFilters(isOrgSuperAdmin: boolean, isPropertyAdmin: boolean, confidentialCount: number) {
  const out: { id: HrTypeFilter; label: string }[] = [{ id: 'all', label: isPropertyAdmin ? 'All property grievances' : 'All types' }, { id: 'grievance', label: 'Grievances' }];
  if (!isPropertyAdmin) out.push({ id: 'hr_query', label: 'HR queries' });
  if (isOrgSuperAdmin) out.push({ id: 'confidential', label: 'Confidential & anonymous' });
  else if (!isPropertyAdmin && confidentialCount > 0) out.push({ id: 'confidential', label: 'Confidential (assigned to you)' });
  return out;
}

export function matches(t: HRTicket, type: HrTypeFilter, status: HrStatusFilter, q: string, now: number) {
  if (type === 'grievance' && !isGrievance(t)) return false;
  if (type === 'hr_query' && !isHrQuery(t)) return false;
  if (type === 'confidential' && !isConfidentialOrAnon(t)) return false;
  if (status === 'overdue') {
    if (!isListOverdue(t, now)) return false;
  } else if (status === 'pending') {
    if (!isPendingStatus(t)) return false;
  } else if (status !== 'all' && t.status !== status) return false;
  const s = q.toLowerCase().trim();
  if (!s) return true;
  // Web searches subject, number and submitter name (W:895-901).
  return (t.subject || '').toLowerCase().includes(s) || (t.ticket_number || '').toLowerCase().includes(s) || (t.employee_snapshot?.name || '').toLowerCase().includes(s);
}

export function relativeTime(iso: string | null | undefined, now: number) {
  if (!iso) return '';
  const m = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return d < 30 ? `${d}d ago` : new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}
