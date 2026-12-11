/**
 * HR Admin Config service — talks to the mobile server's /api/hr/admin/* routes (port of web HRAdminConfigPanel +
 * HREscalationTreeVisualizer). The server decides access (HR / org super admin of the caller's org) and scopes
 * everything to that org; the app only renders and sends edits.
 *
 *   const cfg = await hrAdminService.getConfig();                       // people, tree, toggles
 *   await hrAdminService.saveConfig({ manual_escalation: { grievance: true } });
 *   const cats = await hrAdminService.getCategories();
 *   await hrAdminService.updateCategory(id, { l1_sla_days: 2 });        // throws HrApiError with the server's sentence
 */
import { serverApi, ServerApiError } from '@/lib/serverApi';
import { HrApiError, withHrOrgBody, withHrOrgQuery, type HRTicketType } from '@/services/hrService';

// ---------------------------------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------------------------------

export interface HRAdminPerson {
  /** employee_profiles.id, or the user id for a member without a profile (`is_virtual_user`). */
  id: string;
  user_id: string | null;
  employee_code: string | null;
  full_name: string;
  email?: string | null;
  department?: string | null;
  designation?: string | null;
  is_hr_authority?: boolean;
  is_hr_manager_authority?: boolean;
  is_director_authority?: boolean;
  is_active?: boolean;
  is_virtual_user?: boolean;
  /** Saved by web but not an employee of this org — must be removed before saving. */
  not_in_org?: boolean;
}

export type HROwnerType = 'reporting_manager' | 'hr' | 'hr_head' | 'director' | 'super_admin' | 'custom';

export interface HRFlowLevel {
  level: number;
  title: string;
  ownerRole: string;
  ownerType: HROwnerType | string;
  slaText: string;
  slaHours?: string;
  description?: string;
  escalationTrigger?: string;
}

export interface HRAdminConfig {
  organization_id: string;
  employees: HRAdminPerson[];
  designated_hr_managers: HRAdminPerson[];
  designated_hr_heads: HRAdminPerson[];
  designated_directors: HRAdminPerson[];
  flow_assignees: Record<string, Record<string, HRAdminPerson[]>>;
  flow_levels: Record<string, HRFlowLevel[]>;
  manual_escalation: Record<string, boolean>;
  /** Grievance / HR Query: per level, properties routed to their own people (people expanded). */
  flow_assignees_by_property?: Record<string, Record<string, HRPropertyRule<HRAdminPerson>[]>>;
  /** Property used for employees with no (or several) property memberships. */
  primary_property_id?: string | null;
  /** This org's active properties, for the rule and primary-property pickers. */
  properties?: HRAdminProperty[];
  limits: { max_levels: number };
  updated_at?: string | null;
}

export interface HRAdminProperty {
  id: string;
  name: string;
  code?: string | null;
}

/** One property rule: tickets frozen to any of `property_ids` go to `assignees` at that level. */
export interface HRPropertyRule<P = string> {
  property_ids: string[];
  assignees: P[];
}

export interface SaveHRAdminConfigPayload {
  hr_manager_profile_ids?: string[];
  hr_head_profile_ids?: string[];
  director_profile_ids?: string[];
  flow_levels?: Partial<Record<HRTicketType, HRFlowLevel[]>>;
  flow_assignees?: Partial<Record<HRTicketType, Record<string, string[]>>>;
  manual_escalation?: Partial<Record<HRTicketType, boolean>>;
  /** Replaces the rules of each type sent (Grievance / HR Query only); assignee ids as in flow_assignees. */
  flow_assignees_by_property?: Partial<Record<HRTicketType, Record<string, HRPropertyRule[]>>>;
  /** null clears it; omitted leaves it unchanged. */
  primary_property_id?: string | null;
}

export type HRCategoryOwnerType = 'reporting_manager' | 'hr' | 'director' | 'specific_user';

export interface HRAdminCategory {
  id: string;
  organization_id: string | null;
  scope: 'org' | 'global';
  ticket_type: HRTicketType;
  category_name: string;
  sub_category_name: string | null;
  first_level_owner_type: HRCategoryOwnerType | string;
  default_hr_owner_id: string | null;
  default_hr_owner: { id: string; full_name: string; email: string | null } | null;
  is_active: boolean;
  is_confidential?: boolean;
  is_anonymous?: boolean;
  [slaKey: `l${number}_sla_days`]: number | null | undefined;
}

export interface HRCategoryInput {
  ticket_type?: HRTicketType;
  category_name?: string;
  sub_category_name?: string | null;
  first_level_owner_type?: HRCategoryOwnerType | string;
  default_hr_owner_id?: string | null;
  is_active?: boolean;
  [slaKey: `l${number}_sla_days`]: number | null | undefined;
}

export interface HRSaveResult<T> {
  data: T;
  message?: string;
  warnings?: string[];
}

// ---------------------------------------------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------------------------------------------

function toHrError(err: unknown): unknown {
  if (err instanceof ServerApiError) {
    const m = /^Server error (\d{3}):\s*([\s\S]*)$/.exec(err.message || '');
    if (m) {
      try {
        const body = JSON.parse(m[2]) as { error?: unknown };
        if (body && typeof body.error === 'string' && body.error.trim()) return new HrApiError(body.error.trim(), Number(m[1]), true);
      } catch {
        // not JSON
      }
    }
    return new HrApiError(err.message, err.statusCode);
  }
  return err; // network etc. — friendlyError() handles it
}

type Query = Record<string, string | undefined>;

async function call<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown, query?: Query): Promise<T> {
  // Active org: `orgId` in the query on every call (GET / DELETE), `organization_id` in every write body.
  const qs = Object.entries(withHrOrgQuery(query))
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  let raw: unknown;
  try {
    raw = await serverApi.request(`/api/hr/admin/${path}${qs ? `?${qs}` : ''}`, method, method === 'GET' ? body : withHrOrgBody(body));
  } catch (err) {
    throw toHrError(err);
  }
  const res = (raw || {}) as { success?: boolean; error?: string };
  if (res.success === false) throw new HrApiError(res.error || 'That did not work', 400, Boolean(res.error));
  return raw as T;
}

// ---------------------------------------------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------------------------------------------

export const HR_ADMIN_KEYS = {
  config: ['hr', 'admin', 'config'] as const,
  categories: ['hr', 'admin', 'categories'] as const,
};

export const hrAdminService = {
  /** GET /api/hr/admin/escalation-config */
  async getConfig(): Promise<HRAdminConfig> {
    const r = await call<{ data: HRAdminConfig }>('GET', 'escalation-config');
    if (!r?.data) throw new HrApiError('Could not load the HR Admin Config.', 500, true);
    return r.data;
  },

  /** POST /api/hr/admin/escalation-config — only the keys sent are changed. Returns the fresh config. */
  async saveConfig(payload: SaveHRAdminConfigPayload): Promise<HRSaveResult<HRAdminConfig>> {
    const r = await call<{ data: HRAdminConfig; message?: string; warnings?: string[] }>('POST', 'escalation-config', payload);
    return { data: r.data, message: r.message, warnings: r.warnings };
  },

  /** GET /api/hr/admin/categories — shared defaults + this org's rows (incl. inactive). */
  async getCategories(): Promise<HRAdminCategory[]> {
    const r = await call<{ data?: HRAdminCategory[] }>('GET', 'categories');
    return r.data || [];
  },

  async createCategory(input: HRCategoryInput): Promise<HRSaveResult<HRAdminCategory>> {
    const r = await call<{ data: HRAdminCategory; message?: string }>('POST', 'categories', input);
    return { data: r.data, message: r.message };
  },

  async updateCategory(id: string, input: HRCategoryInput): Promise<HRSaveResult<HRAdminCategory> & { replacedId?: string | null }> {
    const r = await call<{ data: HRAdminCategory; message?: string; meta?: { replaced_global_id?: string | null } }>('PATCH', 'categories', {
      id,
      ...input,
    });
    return { data: r.data, message: r.message, replacedId: r.meta?.replaced_global_id ?? null };
  },

  /** DELETE /api/hr/admin/categories?id= — deactivates (org rows only). */
  async deactivateCategory(id: string): Promise<HRSaveResult<HRAdminCategory>> {
    const r = await call<{ data: HRAdminCategory; message?: string }>('DELETE', 'categories', undefined, { id });
    return { data: r.data, message: r.message };
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Values & display helpers (web HREscalationTreeVisualizer / HRAdminConfigPanel)
// ---------------------------------------------------------------------------------------------------------------

export const HR_FLOW_TYPES: HRTicketType[] = ['grievance', 'hr_query', 'confidential_feedback', 'anonymous_feedback'];

/** Fallback when the server doesn't send limits — hr_tickets.current_level CHECK 1..4. */
export const HR_MAX_LEVELS = 4;

export const HR_FLOW_META: Record<HRTicketType, { title: string; subtitle: string }> = {
  grievance: {
    title: 'Employee Grievance',
    subtitle: 'Reporting Manager / HOD (L1) → HR Department (L2) → HR Head (L3) → Director (L4)',
  },
  hr_query: { title: 'HR-Related Queries', subtitle: 'Direct routing to the HR Department helpdesk' },
  confidential_feedback: { title: 'Confidential Feedback', subtitle: 'Bypasses the line manager — straight to the Director' },
  anonymous_feedback: { title: 'Anonymous Feedback', subtitle: 'Identity-masked — routed directly to the Director' },
};

export const OWNER_TYPE_META: Record<HROwnerType, { label: string; short: string; icon: string }> = {
  reporting_manager: { label: 'Direct Reporting Manager of Submitter', short: 'Reporting Manager', icon: 'person-outline' },
  hr: { label: 'HR Department / HR Manager', short: 'HR Department', icon: 'business-outline' },
  hr_head: { label: 'HR Head', short: 'HR Head', icon: 'shield-outline' },
  director: { label: 'Director', short: 'Director', icon: 'warning-outline' },
  super_admin: { label: 'Managing Director / Board', short: 'MD / Board', icon: 'lock-closed-outline' },
  custom: { label: 'Custom Designated Employee(s)', short: 'Custom', icon: 'people-outline' },
};

export const OWNER_TYPES: HROwnerType[] = ['reporting_manager', 'hr', 'hr_head', 'director', 'super_admin', 'custom'];

export const CATEGORY_OWNER_META: Record<string, string> = {
  reporting_manager: 'Reporting Manager / HOD',
  hr: 'HR Department',
  director: 'Director',
  specific_user: 'Specific user (default HR owner)',
};

export type TatUnit = 'mins' | 'hours' | 'days';

/** Web parseSlaTextToValAndUnit — "7 Working Days" → { 7, days }. */
export function parseTatText(slaText: string | null | undefined): { val: number; unit: TatUnit } {
  if (!slaText || !slaText.trim()) return { val: 3, unit: 'days' };
  const s = slaText.toLowerCase();
  const m = s.match(/(\d+(?:\.\d+)?)/);
  const val = m ? parseFloat(m[1]) : 3;
  if (s.includes('min')) return { val, unit: 'mins' };
  if (s.includes('hr') || s.includes('hour')) return { val, unit: 'hours' };
  return { val, unit: 'days' };
}

/** Web formatTatText. */
export function formatTatText(val: number, unit: TatUnit): string {
  if (unit === 'mins') return `${val} Minute${val !== 1 ? 's' : ''}`;
  if (unit === 'hours') return `${val} Hour${val !== 1 ? 's' : ''}`;
  return `${val} Working Day${val !== 1 ? 's' : ''}`;
}

/** Same parse the server uses to sync category TATs (web EC:551-574). */
export function tatTextToDays(slaText: string | null | undefined, fallback: number): number {
  if (!slaText) return fallback;
  const clean = slaText.trim();
  const mm = clean.match(/(\d+(?:\.\d+)?)\s*(?:m|min|mins|minutes)\b/i);
  if (mm?.[1]) return Number((parseFloat(mm[1]) / 1440).toFixed(6));
  const mh = clean.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hours)/i);
  if (mh?.[1]) return Number((parseFloat(mh[1]) / 24).toFixed(6));
  const mr = clean.match(/Day\s*\d+\s*-\s*Day\s*(\d+)/i) || clean.match(/0\s*-\s*(\d+)\s*Days?/i);
  if (mr?.[1]) return parseFloat(mr[1]);
  const md = clean.match(/(\d+(?:\.\d+)?)\s*(?:d|day|days|working days)/i);
  if (md?.[1]) return parseFloat(md[1]);
  const direct = parseFloat(clean);
  return Number.isNaN(direct) ? fallback : direct;
}

export const defaultLevelDays = (n: number) => (n === 1 ? 3 : n === 2 ? 7 : n === 3 ? 10 : n === 4 ? 12 : 12 + (n - 4) * 3);

/** Web formatSlaDisplay — days → "45m" / "6h" / "3d". */
export function formatSlaDays(days: number | string | null | undefined): string {
  if (days === null || days === undefined || Number.isNaN(Number(days))) return '-';
  const n = Number(days);
  if (n <= 0) return '0m';
  const mins = Math.round(n * 1440);
  if (mins < 60) return `${mins}m`;
  const hours = Math.round((mins / 60) * 10) / 10;
  if (hours < 24 || mins % 1440 !== 0) return `${hours}h`;
  return `${hours / 24}d`;
}

/** Web SlaInputCell — days → the most natural { value, unit }. */
export function daysToValUnit(days: number | null | undefined): { val: number; unit: TatUnit } {
  const d = days !== null && days !== undefined && !Number.isNaN(Number(days)) ? Number(days) : 1;
  const mins = Math.round(d * 1440);
  if (mins < 60) return { val: mins, unit: 'mins' };
  if (mins % 60 !== 0 || (mins / 60) % 24 !== 0) return { val: Math.round((mins / 60) * 10) / 10, unit: 'hours' };
  return { val: Math.round(d), unit: 'days' };
}

export function valUnitToDays(val: number, unit: TatUnit): number {
  const d = unit === 'mins' ? val / 1440 : unit === 'hours' ? val / 24 : val;
  return Number(d.toFixed(6));
}

/** Re-number levels and their "Level N:" title prefix (web reindexLevels). */
export function reindexLevels(levels: HRFlowLevel[]): HRFlowLevel[] {
  return levels.map((l, i) => {
    const n = i + 1;
    let title = l.title || '';
    if (/^Level \d+:/i.test(title)) title = title.replace(/^Level \d+:/i, `Level ${n}:`);
    else if (!title) title = `Level ${n}: Authority Review`;
    return { ...l, level: n, title };
  });
}

/** Who a level falls back to when no step assignee is picked (server resolveOwnerTypeUserId). */
export function fallbackPeople(cfg: Pick<HRAdminConfig, 'designated_hr_managers' | 'designated_hr_heads' | 'designated_directors'>, ownerType: string): HRAdminPerson[] {
  if (ownerType === 'hr') return cfg.designated_hr_managers.length ? cfg.designated_hr_managers : cfg.designated_hr_heads;
  if (ownerType === 'hr_head') return cfg.designated_hr_heads;
  if (ownerType === 'director' || ownerType === 'super_admin') return cfg.designated_directors;
  return [];
}

export const personKey = (p: Pick<HRAdminPerson, 'id' | 'user_id'>) => p.user_id || p.id;

/** Ticket types with property-wise routing (web levelAssignees PROPERTY_ROUTED_TICKET_TYPES). */
export const PROPERTY_ROUTED_TYPES: HRTicketType[] = ['grievance', 'hr_query'];
export const isPropertyRoutedType = (t: string | null | undefined) => !!t && (PROPERTY_ROUTED_TYPES as string[]).includes(t);

/**
 * Same checks as web validatePropertyRules (and the server): each rule needs a property and a person, and a
 * property may be in only one rule per level. Returns the error sentence, or null.
 */
export function propertyRulesError(byType: Record<string, Record<string, HRPropertyRule[]>>): string | null {
  for (const [type, levels] of Object.entries(byType)) {
    if (!isPropertyRoutedType(type)) return `Property routing is only supported for Grievance and HR Query (got "${type}").`;
    for (const [level, rules] of Object.entries(levels || {})) {
      const seen = new Set<string>();
      for (const rule of rules || []) {
        if (!rule.property_ids.length || !rule.assignees.length) {
          return `Each property rule at level ${level} needs at least one property and one person.`;
        }
        for (const pid of rule.property_ids) {
          if (seen.has(pid)) return `A property is used in more than one rule at level ${level}. Each property can be in only one rule per level.`;
          seen.add(pid);
        }
      }
    }
  }
  return null;
}
