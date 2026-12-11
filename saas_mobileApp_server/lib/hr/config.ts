/**
 * HR Admin Config — shared helpers for /api/hr/admin/escalation-config and /api/hr/admin/categories
 * (port of web saas_one app/api/hr/admin/{escalation-config,categories} + HRAdminConfigPanel / HREscalationTreeVisualizer).
 *
 * Differences from web, on purpose (parity/gaps/hr.md §2, risks 1, 6, 8):
 *   - caller + org come from the bearer token and an ACTIVE org membership; a body/query org is only accepted when
 *     it is one of the caller's orgs. Only org super admins and HR (web's Admin Config tab rule) may read or write.
 *   - the employee directory, designated people, authority flags and categories are all scoped to the caller's org
 *     (web resets is_hr_authority / is_director_authority / is_hr_manager_authority on every row of every org).
 *   - escalation trees are capped at DB_MAX_LEVEL levels (hr_tickets.current_level CHECK 1..4); web allows 10.
 *
 *   const caller = await resolveHrAdmin(request, body.organization_id);
 *   if (isCallerError(caller)) return caller;
 *   const dir = await loadOrgDirectory(admin, caller.orgId);
 */
import { NextRequest, NextResponse } from "next/server";
import {
  type Admin,
  type HrCaller,
  DB_MAX_LEVEL,
  HR_TICKET_TYPES,
  SUPER_ADMIN_ROLES,
  isCallerError,
  isUuid,
  jsonError,
  lower,
  resolveHrCaller,
} from "./core";
import { getPropertyRules, validatePropertyRules } from "./levelAssignees";

// ── Values ──────────────────────────────────────────────────────────────────

/** Most levels a flow may have: tickets can't go past hr_tickets.current_level 4 (M/20260910000001:125). */
export const MAX_CONFIG_LEVELS = DB_MAX_LEVEL;

/** Owner routing types offered per level (web HREscalationTreeVisualizer:974-979). */
export const LEVEL_OWNER_TYPES = ["reporting_manager", "hr", "hr_head", "director", "super_admin", "custom"] as const;

/** hr_ticket_categories.first_level_owner_type CHECK (M/20260910000001:46). */
export const CATEGORY_L1_OWNER_TYPES = ["reporting_manager", "hr", "director", "specific_user"] as const;

export const SLA_LEVEL_KEYS = Array.from({ length: 10 }, (_, i) => `l${i + 1}_sla_days`);

export interface FlowLevel {
  level: number;
  title: string;
  ownerRole: string;
  ownerType: string;
  slaText: string;
  slaHours: string;
  description: string;
  escalationTrigger: string;
}

/** Web EC:223-244 (also the visualizer's built-in flows). */
export const DEFAULT_FLOW_LEVELS: Record<string, FlowLevel[]> = {
  grievance: [
    { level: 1, title: "Level 1: Initial Ownership", ownerRole: "Reporting Manager / HOD", ownerType: "reporting_manager", slaText: "3 Working Days", slaHours: "72 Hours", description: "Direct reporting manager conducts initial investigation, talks to employee, and attempts internal resolution.", escalationTrigger: "If unresolved or no response after 3 Working Days" },
    { level: 2, title: "Level 2: HR Department Escalation", ownerRole: "HR Department", ownerType: "hr", slaText: "7 Working Days", slaHours: "96 Hours", description: "HR Department steps in to mediate between employee and department, reviews policy guidelines and formal grievances.", escalationTrigger: "If unresolved or pending after 7 Working Days total" },
    { level: 3, title: "Level 3: HR Head Review", ownerRole: "HR Head", ownerType: "hr_head", slaText: "10 Working Days", slaHours: "72 Hours", description: "HR Head takes over high-level mediation, formal committee review, and binding policy decisions.", escalationTrigger: "If unresolved after 10 Working Days total" },
    { level: 4, title: "Level 4: Final Internal Escalation", ownerRole: "Director", ownerType: "director", slaText: "12 Working Days", slaHours: "Final SLA", description: "Escalated to Director for final internal resolution, compliance audit, or policy exception approval.", escalationTrigger: "SLA Breach Flagged on Organization MIS Dashboard" },
  ],
  hr_query: [
    { level: 1, title: "Level 1: HR Executive / HR Owner", ownerRole: "HR Executive / Concerned HR Owner", ownerType: "hr", slaText: "0 - 2 Days", slaHours: "48 Hours", description: "Assigned HR representative reviews query (Payroll, Leave, PF/ESIC, Reimbursements) and responds directly to employee.", escalationTrigger: "If query unaddressed after SLA expiry" },
    { level: 2, title: "Level 2: HR Manager Escalation", ownerRole: "HR Manager", ownerType: "hr_head", slaText: "Day 2 - Day 5", slaHours: "72 Hours", description: "Escalated to HR Manager for salary calculation verification, tax adjustment, or policy clarification.", escalationTrigger: "If query remains unresolved" },
    { level: 3, title: "Level 3: HR Head Review", ownerRole: "HR Head", ownerType: "hr_head", slaText: "Day 5 - Day 7", slaHours: "48 Hours", description: "Escalated to HR Head to resolve complex payroll disputes or policy exceptions.", escalationTrigger: "If unresolved by HR Manager" },
    { level: 4, title: "Level 4: Management Review", ownerRole: "Management, wherever required", ownerType: "director", slaText: "Day 7+", slaHours: "Final SLA", description: "Final review by Management for company-wide policy exceptions or executive decisions.", escalationTrigger: "SLA Breach Flagged" },
  ],
  confidential_feedback: [
    { level: 1, title: "Level 1: Director Review", ownerRole: "Director", ownerType: "director", slaText: "0 - 2 Days", slaHours: "48 Hours", description: "Bypasses reporting manager completely for employee privacy. Directly visible to authorized Director(s).", escalationTrigger: "If unaddressed after 48 Hours" },
    { level: 2, title: "Level 2: Board / Managing Director", ownerRole: "Managing Director / Executive Board", ownerType: "super_admin", slaText: "Day 2+", slaHours: "Final SLA", description: "Direct escalation to company executive officers for confidential ethics or whistleblowing review.", escalationTrigger: "Critical Priority Alert" },
  ],
  anonymous_feedback: [
    { level: 1, title: "Level 1: Anonymous Ethics Channel", ownerRole: "Director", ownerType: "director", slaText: "0 - 3 Days", slaHours: "72 Hours", description: "Employee identity is cryptographically masked. Routed directly to Director without sender identity.", escalationTrigger: "If unaddressed after 72 Hours" },
    { level: 2, title: "Level 2: Executive Board Audit", ownerRole: "Managing Director / Executive Board", ownerType: "director", slaText: "Day 3+", slaHours: "Final SLA", description: "Escalated to Managing Director to ensure company culture feedback is reviewed and actioned.", escalationTrigger: "SLA Breach Flagged" },
  ],
};

const OWNER_TYPE_LABEL: Record<string, string> = {
  reporting_manager: "Reporting Manager / HOD",
  hr: "HR Department",
  hr_head: "HR Head",
  director: "Director",
  super_admin: "Managing Director / Board",
  custom: "Designated Escalation Officer",
};

/** Web's level default when a TAT is missing / unparseable (EC:584, categories/route.ts:234). */
export const defaultLevelDays = (n: number) => (n === 1 ? 3 : n === 2 ? 7 : n === 3 ? 10 : n === 4 ? 12 : 12 + (n - 4) * 3);

/** Web EC:551-574 — "3 Working Days" → 3, "48 Hours" → 2, "Day 2 - Day 5" → 5, "30 mins" → 0.020833. */
export function parseSlaTextToDays(slaText: string | undefined | null, defaultDays: number): number {
  if (!slaText) return defaultDays;
  const clean = String(slaText).trim();
  const matchMin = clean.match(/(\d+(?:\.\d+)?)\s*(?:m|min|mins|minutes)\b/i);
  if (matchMin?.[1]) return Number((parseFloat(matchMin[1]) / 1440).toFixed(6));
  const matchHr = clean.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hours)/i);
  if (matchHr?.[1]) return Number((parseFloat(matchHr[1]) / 24).toFixed(6));
  const matchRange = clean.match(/Day\s*\d+\s*-\s*Day\s*(\d+)/i) || clean.match(/0\s*-\s*(\d+)\s*Days?/i);
  if (matchRange?.[1]) return parseFloat(matchRange[1]);
  const matchDay = clean.match(/(\d+(?:\.\d+)?)\s*(?:d|day|days|working days)/i);
  if (matchDay?.[1]) return parseFloat(matchDay[1]);
  const direct = parseFloat(clean);
  if (!Number.isNaN(direct)) return direct;
  return defaultDays;
}

/** SLA days value for a category column: 0 < days ≤ 365, 6 decimals (NUMERIC(10,6)). null when invalid. */
export function cleanSlaDays(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0 || n > 365) return null;
  return Number(n.toFixed(6));
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// ── Access ──────────────────────────────────────────────────────────────────

/**
 * Web HRTicketsContent.tsx:102-107 — the Admin Config tab shows to `canViewOrgWide`: org super admin roles
 * (incl. ops_super_admin) or any HR role (hr, hr_head, hr_manager, hr_ops, hr_admin, director, or any role
 * containing "hr"). We also accept the HR / HR-manager authority flags (Tier 2 in core.ts). Roles are read from
 * the caller's active membership in THIS org only.
 */
export function canManageHrConfig(caller: HrCaller): boolean {
  const roles = caller.roles;
  if (roles.some((r) => SUPER_ADMIN_ROLES.includes(r) || r === "ops_super_admin")) return true;
  if (roles.some((r) => ["hr", "hr_head", "hr_manager", "hr_ops", "hr_admin", "director"].includes(r) || r.includes("hr"))) return true;
  return Boolean(caller.profile?.is_hr_authority || caller.profile?.is_hr_manager_authority);
}

/** Bearer caller in their org (an `orgId` hint is honoured only if they are a member) + the Admin Config check. */
export async function resolveHrAdmin(request: NextRequest, orgHint?: unknown): Promise<HrCaller | NextResponse> {
  // Body organization_id first, else the query orgId (A-M3 / C-M5); a non-member org is refused by resolveHrCaller.
  if (orgHint === undefined || orgHint === null || orgHint === "") orgHint = new URL(request.url).searchParams.get("orgId");
  const hint = isUuid(orgHint) ? orgHint : null;
  if (orgHint !== undefined && orgHint !== null && orgHint !== "" && !hint) {
    return jsonError("Invalid organization", 400);
  }
  const caller = await resolveHrCaller(request, { selector: hint });
  if (isCallerError(caller)) return caller;
  if (!canManageHrConfig(caller)) {
    return jsonError("HR Admin Config is available to HR and organization super admins only.", 403);
  }
  return caller;
}

// ── Org employee directory (web EC:13-162, org-scoped) ──────────────────────

export interface DirEmployee {
  /** employee_profiles.id, or users.id for a member without a profile (`is_virtual_user`). */
  id: string;
  user_id: string | null;
  employee_code: string | null;
  full_name: string;
  email: string | null;
  department: string | null;
  designation: string | null;
  is_hr_authority: boolean;
  is_hr_manager_authority: boolean;
  is_director_authority: boolean;
  is_active: boolean;
  is_virtual_user: boolean;
}

const isExternalRole = (role: string) => /tenant|vendor/i.test(role);

async function chunked<T>(ids: string[], size: number, fn: (part: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += size) out.push(...(await fn(ids.slice(i, i + size))));
  return out;
}

const DIR_PROFILE_COLS =
  "id, user_id, organization_id, employee_code, first_name, last_name, email, department, designation, is_hr_authority, is_hr_manager_authority, is_director_authority, is_active";

/**
 * Everyone who can be designated in this org: its employee_profiles, unscoped (NULL org) profiles of its members,
 * and active internal members who have no profile yet (shown as virtual users, like web EC:132-158).
 */
export async function loadOrgDirectory(admin: Admin, orgId: string): Promise<DirEmployee[]> {
  const { data: mems, error: memErr } = await admin
    .from("organization_memberships")
    .select("user_id, role")
    .eq("organization_id", orgId)
    .eq("is_active", true);
  if (memErr) throw new Error(`memberships: ${memErr.message}`);

  const roleOf = new Map<string, string>();
  (mems || []).forEach((m: any) => {
    if (m.user_id && m.role && !isExternalRole(String(m.role)) && !roleOf.has(m.user_id)) roleOf.set(m.user_id, String(m.role));
  });
  const memberIds = [...roleOf.keys()];

  const [{ data: orgProfiles, error: profErr }, nullProfiles, users] = await Promise.all([
    admin.from("employee_profiles").select(DIR_PROFILE_COLS).eq("organization_id", orgId).order("first_name", { ascending: true }).limit(5000),
    chunked(memberIds, 200, async (part) => {
      const { data } = await admin.from("employee_profiles").select(DIR_PROFILE_COLS).is("organization_id", null).in("user_id", part);
      return (data || []) as any[];
    }),
    chunked(memberIds, 200, async (part) => {
      const { data } = await admin.from("users").select("id, email, full_name").in("id", part);
      return (data || []) as any[];
    }),
  ]);
  if (profErr) throw new Error(`employee_profiles: ${profErr.message}`);

  const userById = new Map<string, any>(users.map((u) => [u.id, u]));
  const userByEmail = new Map<string, any>();
  users.forEach((u) => u.email && userByEmail.set(lower(u.email), u));

  const out: DirEmployee[] = [];
  const covered = new Set<string>();
  for (const p of [...(orgProfiles || []), ...nullProfiles] as any[]) {
    const u = (p.user_id && userById.get(p.user_id)) || (!p.user_id && p.email ? userByEmail.get(lower(p.email)) : null) || null;
    const userId: string | null = p.user_id || u?.id || null;
    if (userId) covered.add(userId);
    out.push({
      id: p.id,
      user_id: userId,
      employee_code: p.employee_code ?? null,
      full_name: `${p.first_name || ""} ${p.last_name || ""}`.trim() || u?.full_name || p.email || "Employee",
      email: p.email || u?.email || null,
      department: p.department ?? null,
      designation: p.designation ?? null,
      is_hr_authority: p.is_hr_authority === true,
      // Web EC:128 also treats the legacy designation as the HR-manager flag.
      is_hr_manager_authority: p.is_hr_manager_authority === true || p.designation === "Designated HR Manager",
      is_director_authority: p.is_director_authority === true,
      is_active: p.is_active !== false,
      is_virtual_user: false,
    });
  }

  for (const uid of memberIds) {
    if (covered.has(uid)) continue;
    const u = userById.get(uid);
    const role = roleOf.get(uid) || "staff";
    out.push({
      id: uid,
      user_id: uid,
      employee_code: u?.email ? String(u.email).split("@")[0].toUpperCase() : null,
      full_name: u?.full_name || u?.email || "App User",
      email: u?.email || null,
      department: role.includes("hr") ? "Human Resources" : role.includes("admin") ? "Administration" : "App User",
      designation: role.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
      is_hr_authority: false,
      is_hr_manager_authority: false,
      is_director_authority: false,
      is_active: true,
      is_virtual_user: true,
    });
  }

  return out.sort((a, b) => a.full_name.localeCompare(b.full_name));
}

export function findEmployee(dir: DirEmployee[], id: string): DirEmployee | null {
  return dir.find((e) => e.id === id) || dir.find((e) => e.user_id === id) || null;
}

/** The id stored in flow_assignees (web EC:468-493 maps profile ids to user ids). */
export const assigneeKey = (e: DirEmployee) => e.user_id || e.id;

// ── Validation ──────────────────────────────────────────────────────────────

const isFlow = (k: string) => (HR_TICKET_TYPES as readonly string[]).includes(k);

/** Re-numbers levels and their "Level N:" title prefix (web reindexLevels). */
function reindexTitle(title: string, n: number): string {
  if (/^Level \d+:/i.test(title)) return title.replace(/^Level \d+:/i, `Level ${n}:`);
  return title || `Level ${n}: Authority Review`;
}

export function sanitizeFlowLevels(input: unknown): { value: Record<string, FlowLevel[]> } | { error: string } {
  if (input === undefined || input === null) return { value: {} };
  if (typeof input !== "object" || Array.isArray(input)) return { error: "flow_levels must be an object keyed by ticket type." };
  const value: Record<string, FlowLevel[]> = {};
  for (const [flow, raw] of Object.entries(input as Record<string, unknown>)) {
    if (!isFlow(flow)) return { error: `Unknown ticket type "${flow}".` };
    if (!Array.isArray(raw) || raw.length === 0) return { error: `${flow}: at least one escalation level is required.` };
    if (raw.length > MAX_CONFIG_LEVELS) {
      return {
        error: `${flow}: tickets support at most ${MAX_CONFIG_LEVELS} escalation levels. Remove ${raw.length - MAX_CONFIG_LEVELS} level(s) before saving.`,
      };
    }
    const levels: FlowLevel[] = [];
    for (let i = 0; i < raw.length; i++) {
      const l = (raw[i] || {}) as Record<string, unknown>;
      const n = i + 1;
      const ownerType = str(l.ownerType, 40) || "custom";
      if (!(LEVEL_OWNER_TYPES as readonly string[]).includes(ownerType)) return { error: `${flow} level ${n}: unknown owner type "${ownerType}".` };
      const slaText = str(l.slaText, 60);
      if (!slaText) return { error: `${flow} level ${n}: enter a resolution TAT.` };
      levels.push({
        level: n,
        title: reindexTitle(str(l.title, 120), n),
        ownerRole: str(l.ownerRole, 120) || OWNER_TYPE_LABEL[ownerType] || "Escalation Owner",
        ownerType,
        slaText,
        slaHours: str(l.slaHours, 60),
        description: str(l.description, 1000),
        escalationTrigger: str(l.escalationTrigger, 300),
      });
    }
    value[flow] = levels;
  }
  return { value };
}

/**
 * flow_assignees: { type: { "1": [ids] } }. Every id must be someone in this org's directory; stored as user ids
 * when the person has an account (web EC:468-493). Level keys beyond the flow's level count are dropped.
 */
export function sanitizeFlowAssignees(
  input: unknown,
  dir: DirEmployee[],
  levelCount: (flow: string) => number
): { value: Record<string, Record<string, string[]>> } | { error: string } {
  if (input === undefined || input === null) return { value: {} };
  let src: any = input;
  while (src && typeof src === "object" && src.flow_assignees) src = src.flow_assignees;
  if (typeof src !== "object" || Array.isArray(src)) return { error: "flow_assignees must be an object keyed by ticket type." };
  const value: Record<string, Record<string, string[]>> = {};
  const unknown: string[] = [];
  for (const [flow, levels] of Object.entries(src as Record<string, unknown>)) {
    if (!isFlow(flow)) return { error: `Unknown ticket type "${flow}".` };
    if (!levels || typeof levels !== "object" || Array.isArray(levels)) return { error: `${flow}: assignees must be keyed by level.` };
    const max = levelCount(flow);
    const out: Record<string, string[]> = {};
    for (const [key, ids] of Object.entries(levels as Record<string, unknown>)) {
      const n = Number(key);
      if (!Number.isInteger(n) || n < 1) return { error: `${flow}: invalid level "${key}".` };
      if (n > max) continue;
      if (!Array.isArray(ids)) return { error: `${flow} level ${n}: assignees must be a list.` };
      if (ids.length > 25) return { error: `${flow} level ${n}: at most 25 people per level.` };
      const keys: string[] = [];
      for (const id of ids) {
        const emp = isUuid(id) ? findEmployee(dir, id) : null;
        if (!emp) {
          unknown.push(String(id));
          continue;
        }
        const k = assigneeKey(emp);
        if (!keys.includes(k)) keys.push(k);
      }
      out[String(n)] = keys;
    }
    value[flow] = out;
  }
  if (unknown.length) {
    return { error: `Some step assignees are not employees of this organization. Remove them and save again.` };
  }
  return { value };
}

// ── Property-wise routing (web PRs #167/#177/#178/#181, levelAssignees.ts) ──

export interface OrgProperty {
  id: string;
  name: string;
  code: string | null;
  /** Shown in the picker (web EC:253-262: active, not a CRM-interest row). Inactive ones still validate. */
  selectable: boolean;
}

/** Every property of the org; `selectable` marks the ones web lists in the property picker. */
export async function loadOrgProperties(admin: Admin, orgId: string): Promise<OrgProperty[]> {
  const { data, error } = await admin
    .from("properties")
    .select("id, name, code, is_active, status")
    .eq("organization_id", orgId)
    .order("name", { ascending: true })
    .limit(2000);
  if (error) {
    console.warn("[hr/config] properties lookup failed:", error.message);
    return [];
  }
  return ((data || []) as any[]).map((p) => ({
    id: String(p.id),
    name: String(p.name || "Property"),
    code: p.code ?? null,
    selectable: p.is_active === true && p.status !== "crm_interest",
  }));
}

export type PropertyRulesValue = Record<string, Record<string, { property_ids: string[]; assignees: string[] }[]>>;

/**
 * flow_assignees_by_property: { grievance|hr_query: { "1": [{ property_ids, assignees }] } }.
 * Web's validatePropertyRules first (same messages: Grievance / HR Query only, one rule per property per level,
 * each rule needs a property and a person), then mobile's org checks: every property must belong to this org and
 * every person must be in its directory (stored as user ids, like flow_assignees). Levels past the flow's last
 * level are dropped. A type that is sent replaces that type's rules (web EC:619-623).
 */
export function sanitizePropertyRules(
  input: unknown,
  dir: DirEmployee[],
  orgPropertyIds: Set<string>,
  levelCount: (flow: string) => number
): { value: PropertyRulesValue } | { error: string } {
  if (input === undefined || input === null) return { value: {} };
  const shapeError = validatePropertyRules(input);
  if (shapeError) return { error: shapeError };
  const value: PropertyRulesValue = {};
  for (const flow of Object.keys(input as Record<string, unknown>)) {
    const out: Record<string, { property_ids: string[]; assignees: string[] }[]> = {};
    const max = levelCount(flow);
    for (const key of Object.keys(((input as any)[flow] || {}) as Record<string, unknown>)) {
      const n = Number(key);
      if (!Number.isInteger(n) || n < 1) return { error: `${flow}: invalid level "${key}".` };
      if (n > max) continue;
      const rules = getPropertyRules({ flow_assignees_by_property: input }, flow, key);
      if (rules.length > 50) return { error: `${flow} level ${n}: at most 50 property rules per level.` };
      const cleanRules: { property_ids: string[]; assignees: string[] }[] = [];
      for (const rule of rules) {
        const propertyIds = [...new Set(rule.property_ids)];
        if (propertyIds.some((pid) => !orgPropertyIds.has(pid))) {
          return { error: `${flow} level ${n}: a selected property does not belong to this organization.` };
        }
        if (rule.assignees.length > 25) return { error: `${flow} level ${n}: at most 25 people per property rule.` };
        const keys: string[] = [];
        for (const id of rule.assignees) {
          const emp = isUuid(id) ? findEmployee(dir, id) : null;
          if (!emp) return { error: `${flow} level ${n}: someone in a property rule is not an employee of this organization.` };
          const k = assigneeKey(emp);
          if (!keys.includes(k)) keys.push(k);
        }
        cleanRules.push({ property_ids: propertyIds, assignees: keys });
      }
      if (cleanRules.length) out[String(n)] = cleanRules;
    }
    value[flow] = out;
  }
  return { value };
}

/** Designated-people id list (profile ids or user ids) → directory entries; error if any is not in the org. */
export function pickDesignated(input: unknown, dir: DirEmployee[], label: string): { value: DirEmployee[] | null } | { error: string } {
  if (input === undefined) return { value: null };
  if (!Array.isArray(input)) return { error: `${label} must be a list.` };
  if (input.length > 50) return { error: `${label}: at most 50 people.` };
  const out: DirEmployee[] = [];
  for (const id of input) {
    const emp = isUuid(id) ? findEmployee(dir, id) : null;
    if (!emp) return { error: `${label}: someone selected is not an employee of this organization.` };
    if (!out.some((e) => e.id === emp.id)) out.push(emp);
  }
  return { value: out };
}

/** Flow levels for every type, configured or default (web EC:246-260). */
export function resolvedFlowLevels(configured: Record<string, any[]>): Record<string, FlowLevel[]> {
  const out: Record<string, FlowLevel[]> = {};
  for (const flow of HR_TICKET_TYPES) {
    const v = configured?.[flow];
    out[flow] = Array.isArray(v) && v.length > 0 ? (v as FlowLevel[]) : DEFAULT_FLOW_LEVELS[flow];
  }
  return out;
}

/** Valid active member of the org (for default_hr_owner_id → users.id). */
export async function isActiveMember(admin: Admin, orgId: string, userId: string): Promise<boolean> {
  if (!isUuid(userId)) return false;
  const { data } = await admin
    .from("organization_memberships")
    .select("user_id, role")
    .eq("organization_id", orgId)
    .eq("user_id", userId)
    .eq("is_active", true)
    .limit(5);
  return (data || []).some((m: any) => m.role && !isExternalRole(String(m.role)));
}
