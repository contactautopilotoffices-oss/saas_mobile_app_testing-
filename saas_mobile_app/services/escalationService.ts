/**
 * Escalation Service
 *
 * Handles escalation_hierarchies and escalation_levels CRUD.
 * DB schema (saas_one):
 *   escalation_hierarchies: id, organization_id, property_id, name, description, is_active, is_default,
 *                           trigger_after_minutes, created_by
 *   escalation_levels: id, hierarchy_id, level_number, employee_id, escalation_time_minutes, notification_channels
 *
 * All reads go through the property-scoped mobile server route (/api/escalation),
 * which joins each level's employee like the web hierarchies GET.
 */

import { serverApi } from '@/lib/serverApi';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface EscalationLevel {
  id?: string;
  hierarchy_id?: string;
  level_number?: number;
  level?: number;
  employee_id?: string | null;
  escalation_time_minutes: number;
  response_time_minutes?: number;
  notification_channels?: string[];
  role?: string;
  user_id?: string;
  user_name?: string;
  employee?: { id: string; full_name: string; email: string; phone?: string; role?: string } | null;
}

/** Channels the web builder offers per level. */
export const NOTIFICATION_CHANNELS = ['push', 'email'] as const;
export const DEFAULT_NOTIFICATION_CHANNELS: string[] = ['push', 'email'];

export interface EscalationEmployee {
  id: string;
  full_name: string;
  email: string;
  phone?: string;
  membership_role?: string | null;
  property_id?: string | null;
  department?: string | null;
}

export interface EscalationLevelInput {
  employee_id?: string | null;
  escalation_time_minutes: number;
  notification_channels?: string[];
}

export interface EscalationHierarchy {
  id: string;
  organization_id?: string | null;
  property_id?: string | null;
  name: string;
  description?: string | null;
  is_active?: boolean;
  is_default?: boolean;
  trigger_after_minutes?: number | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
  levels?: EscalationLevel[];
  /** Joined in the org-wide view; null for an org-wide hierarchy (property_id NULL). */
  property?: { id: string; name: string } | null;
}

// ---------------------------------------------------------------------------
// Fetch all hierarchies for a property (with levels)
// ---------------------------------------------------------------------------

export async function fetchEscalationHierarchies(
  propertyId: string,
  _organizationId?: string | null
): Promise<{
  hierarchies?: EscalationHierarchy[];
  users?: EscalationEmployee[];
  canManage?: boolean;
  canManageOrg?: boolean;
  organizationId?: string | null;
  error?: string;
}> {
  try {
    // Scoped server route: hierarchies + levels + level employee, the employee pool
    // (web /api/escalation/employees rules) and the server's manage permission.
    const { data, error } = await serverApi.get<{
      hierarchies?: EscalationHierarchy[];
      users?: EscalationEmployee[];
      canManage?: boolean;
      canManageOrg?: boolean;
      organizationId?: string | null;
    }>('/api/escalation', { propertyId, includeUsers: 'true' });

    if (error) throw new Error(routeErrorMessage(error));

    return {
      hierarchies: sortLevels(data?.hierarchies),
      users: data?.users ?? [],
      canManage: !!data?.canManage,
      canManageOrg: !!data?.canManageOrg,
      organizationId: data?.organizationId ?? null,
    };
  } catch (err: any) {
    console.error('[escalationService] fetchEscalationHierarchies:', err);
    return { error: err.message };
  }
}

function sortLevels(rows?: EscalationHierarchy[] | null): EscalationHierarchy[] {
  return (rows ?? []).map((h) => ({
    ...h,
    levels: (h.levels ?? []).slice().sort((a, b) => (a.level_number ?? 0) - (b.level_number ?? 0)),
  }));
}

// ---------------------------------------------------------------------------
// Organization view (web OrgAdminDashboard escalation tab, "All properties"):
// every hierarchy of the org, including org-wide ones (property_id NULL).
// Org admins only: the server derives the org from the property and checks canManageOrganization.
// ---------------------------------------------------------------------------

export async function fetchOrgEscalationHierarchies(
  propertyId: string
): Promise<{ hierarchies?: EscalationHierarchy[]; users?: EscalationEmployee[]; organizationId?: string | null; error?: string }> {
  try {
    const { data, error } = await serverApi.get<{
      hierarchies?: EscalationHierarchy[];
      users?: EscalationEmployee[];
      organizationId?: string | null;
    }>('/api/escalation', { propertyId, scope: 'org', includeUsers: 'true' });
    if (error) throw new Error(routeErrorMessage(error));
    return { hierarchies: sortLevels(data?.hierarchies), users: data?.users ?? [], organizationId: data?.organizationId ?? null };
  } catch (err: any) {
    console.error('[escalationService] fetchOrgEscalationHierarchies:', err);
    return { error: err.message };
  }
}

// ---------------------------------------------------------------------------
// Enable / disable (web toggleActive: PUT { is_active })
// ---------------------------------------------------------------------------

export async function setEscalationHierarchyActive(hierarchyId: string, isActive: boolean): Promise<{ error?: string }> {
  try {
    const { error } = await serverApi.patch(`/api/escalation/${hierarchyId}`, { is_active: isActive });
    if (error) throw new Error(routeErrorMessage(error));
    return {};
  } catch (err: any) {
    console.error('[escalationService] setEscalationHierarchyActive:', err);
    return { error: err.message };
  }
}

// ---------------------------------------------------------------------------
// Ticket escalation state for the "Level N Active" / "Escalation paused" badges
// ---------------------------------------------------------------------------

export interface TicketEscalationStatus { level: number; paused: boolean; hasHierarchy: boolean }

export async function fetchTicketEscalationStatuses(
  ticketIds: string[]
): Promise<{ statuses?: Record<string, TicketEscalationStatus>; error?: string }> {
  try {
    if (ticketIds.length === 0) return { statuses: {} };
    const { data, error } = await serverApi.get<{ statuses?: Record<string, TicketEscalationStatus> }>(
      '/api/escalation/ticket-status',
      { ticketIds: ticketIds.join(',') }
    );
    if (error) throw new Error(routeErrorMessage(error));
    return { statuses: data?.statuses ?? {} };
  } catch (err: any) {
    return { error: err.message };
  }
}

// ---------------------------------------------------------------------------
// SPOC matrix (web /api/workflows/spoc + SpocMatrix)
// ---------------------------------------------------------------------------

export type SpocDomain = 'ticket' | 'procurement' | 'petty_cash' | 'payment';

export interface SpocRule {
  id: string;
  property_id: string | null;
  domain: SpocDomain;
  stage: string;
  level: number;
  spoc_user_id: string | null;
  spoc_role: string | null;
  sla_hours: number | null;
  is_active: boolean;
  spoc?: { id: string; full_name: string | null; email: string | null } | null;
}

export interface SpocRuleInput {
  stage: string;
  level: number;
  spoc_user_id: string | null;
  spoc_role: string | null;
  sla_hours: number | null;
}

export async function fetchSpocMatrix(params: {
  organizationId: string;
  domain: SpocDomain;
  propertyId?: string | null;
}): Promise<{ rules?: SpocRule[]; employees?: EscalationEmployee[]; canEdit?: boolean; error?: string }> {
  try {
    const query: Record<string, string> = {
      organization_id: params.organizationId,
      domain: params.domain,
      includeEmployees: 'true',
    };
    if (params.propertyId) query.property_id = params.propertyId;
    const { data, error } = await serverApi.get<{ rules?: SpocRule[]; employees?: EscalationEmployee[]; can_edit?: boolean }>(
      '/api/workflows/spoc',
      query
    );
    if (error) throw new Error(routeErrorMessage(error));
    return { rules: data?.rules ?? [], employees: data?.employees ?? [], canEdit: data?.can_edit !== false };
  } catch (err: any) {
    console.error('[escalationService] fetchSpocMatrix:', err);
    return { error: err.message };
  }
}

export async function saveSpocMatrix(payload: {
  organizationId: string;
  domain: SpocDomain;
  propertyId?: string | null;
  rules: SpocRuleInput[];
}): Promise<{ error?: string }> {
  try {
    // The route takes PUT like web; it also accepts POST because serverApi has no put().
    const { error } = await serverApi.post('/api/workflows/spoc', {
      organization_id: payload.organizationId,
      property_id: payload.propertyId || null,
      domain: payload.domain,
      rules: payload.rules,
    });
    if (error) throw new Error(routeErrorMessage(error));
    return {};
  } catch (err: any) {
    console.error('[escalationService] saveSpocMatrix:', err);
    return { error: err.message };
  }
}

// ---------------------------------------------------------------------------
// Employee pool (web /api/escalation/employees rules)
// ---------------------------------------------------------------------------

export async function fetchEscalationEmployees(
  propertyId: string
): Promise<{ employees?: EscalationEmployee[]; error?: string }> {
  try {
    const { data, error } = await serverApi.get<{ employees?: EscalationEmployee[] }>('/api/escalation/employees', { propertyId });
    if (error) throw new Error(routeErrorMessage(error));
    return { employees: data?.employees ?? [] };
  } catch (err: any) {
    console.error('[escalationService] fetchEscalationEmployees:', err);
    return { error: err.message };
  }
}

/** Keep a level's channels exactly as stored; only fall back to the web default when none were ever set. */
function levelChannels(l: EscalationLevelInput): string[] {
  return Array.isArray(l.notification_channels) ? l.notification_channels : DEFAULT_NOTIFICATION_CHANNELS;
}

// serverApi surfaces non-2xx responses as "Server error <status>: <body>"; pull out the route's `error` text.
function routeErrorMessage(error: { message: string }): string {
  const match = /^Server error \d+: ([\s\S]*)$/.exec(error.message);
  if (match) {
    try {
      const body = JSON.parse(match[1]);
      if (body?.error) return String(body.error);
    } catch {
      // body was not JSON; fall through to the raw message
    }
  }
  return error.message;
}

// ---------------------------------------------------------------------------
// Create hierarchy + levels
// ---------------------------------------------------------------------------

export async function createEscalationHierarchy(payload: {
  /** null creates an org-wide hierarchy (property_id NULL); needs organizationId and an org admin. */
  propertyId: string | null;
  organizationId: string;
  name: string;
  description?: string | null;
  trigger_after_minutes?: number;
  is_default?: boolean;
  levels: EscalationLevelInput[];
}): Promise<{ hierarchy?: EscalationHierarchy; error?: string }> {
  try {
    const { data, error } = await serverApi.post<{ hierarchy?: EscalationHierarchy }>('/api/escalation', {
      propertyId: payload.propertyId || null,
      organizationId: payload.organizationId || undefined,
      name: payload.name,
      description: payload.description ?? null,
      trigger_after_minutes: payload.trigger_after_minutes ?? 30,
      is_default: payload.is_default ?? false,
      levels: payload.levels.map((l, idx) => ({
        level_number: idx + 1,
        employee_id: l.employee_id ?? null,
        escalation_time_minutes: l.escalation_time_minutes,
        notification_channels: levelChannels(l),
      })),
    });

    if (error) throw new Error(routeErrorMessage(error));
    if (!data?.hierarchy) throw new Error('Failed to create hierarchy');

    const hierarchy = data.hierarchy;
    const levels = (hierarchy.levels ?? []).slice().sort((a, b) => (a.level_number ?? 0) - (b.level_number ?? 0));
    return { hierarchy: { ...hierarchy, levels } };
  } catch (err: any) {
    console.error('[escalationService] createEscalationHierarchy:', err);
    return { error: err.message };
  }
}

// ---------------------------------------------------------------------------
// Update hierarchy + levels
// ---------------------------------------------------------------------------

export async function updateEscalationHierarchy(payload: {
  hierarchyId: string;
  propertyId: string;
  name: string;
  description?: string | null;
  trigger_after_minutes?: number;
  is_default?: boolean;
  levels: EscalationLevelInput[];
}): Promise<{ error?: string }> {
  try {
    const { error } = await serverApi.patch(`/api/escalation/${payload.hierarchyId}`, {
      name: payload.name,
      description: payload.description ?? null,
      ...(payload.trigger_after_minutes !== undefined ? { trigger_after_minutes: payload.trigger_after_minutes } : {}),
      ...(payload.is_default !== undefined ? { is_default: payload.is_default } : {}),
      levels: payload.levels.map((l, idx) => ({
        level_number: idx + 1,
        employee_id: l.employee_id ?? null,
        escalation_time_minutes: l.escalation_time_minutes,
        notification_channels: levelChannels(l),
      })),
    });

    if (error) throw new Error(routeErrorMessage(error));
    return {};
  } catch (err: any) {
    console.error('[escalationService] updateEscalationHierarchy:', err);
    return { error: err.message };
  }
}

// ---------------------------------------------------------------------------
// Delete hierarchy (cascades to levels)
// ---------------------------------------------------------------------------

export async function deleteEscalationHierarchy(
  hierarchyId: string,
  _propertyId: string
): Promise<{ error?: string }> {
  try {
    // The route resolves the hierarchy's property itself and checks permission on it.
    const { error } = await serverApi.delete(`/api/escalation/${hierarchyId}`);

    if (error) throw new Error(routeErrorMessage(error));
    return {};
  } catch (err: any) {
    console.error('[escalationService] deleteEscalationHierarchy:', err);
    return { error: err.message };
  }
}
