/**
 * HR & Grievance — shared access rules for the mobile server (port of web saas_one app/api/hr/**).
 *
 * Identity comes ONLY from the bearer token. Roles come from the caller's active organization_memberships
 * (in the ticket's / selected org) and employee_profiles authority flags. Every route uses the admin client,
 * so each one must call these helpers and enforce the result itself.
 *
 * Web references (parity/gaps/hr.md): list tiers T:154-338 + post-filter T:452-480; detail TD:80-214;
 * PATCH TD:700-1074; comments TC:9-301. Stricter than web where hr.md HR15 / owner decisions say so:
 *   - no `userId`/`role`/`orgId` trusted from the request (an org selector is accepted only if the caller is a member)
 *   - department/designation "hr" text never grants HR authority; no name-only manager matching
 *   - internal notes: only staff who may see them can post them
 *   - anonymous: the submitter is never linked in new rows (comments, audit actors), masked everywhere on read
 *   - confidential: org super admin, current/past handlers, configured handlers of that type, submitter only
 */
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  type TicketLike,
  getAllConfiguredAssigneeIds,
  getLevelAssigneeCandidates,
  getLevelAssigneeIds,
  getPropertyRules,
  getTicketPropertyId,
  isPropertyRoutedTicketType,
  unwrapFlowAssignees,
} from "./levelAssignees";
import { isRelativeStorageUrl } from "@/lib/storageUrl";

export type Admin = ReturnType<typeof createAdminClient>;

// ── Values ──────────────────────────────────────────────────────────────────

export const HR_TICKET_TYPES = ["grievance", "hr_query", "confidential_feedback", "anonymous_feedback"] as const;
export type HrTicketType = (typeof HR_TICKET_TYPES)[number];
export const HR_PRIORITIES = ["low", "medium", "high", "critical"] as const;

/**
 * Visibility tiers are the WEB SERVER's (saas_one app/api/hr/tickets/route.ts:192-196, [id]/route.ts:89-90):
 *  1. org super admin (these roles) sees every ticket;
 *  2. HR (HR_ROLES or an HR authority flag) sees every non-confidential / non-anonymous ticket;
 *  3. everyone else — Property Admin, Ops Super Admin included — sees only tickets they handle(d), raised,
 *     manage, or that belong to their reportees.
 * The web screens list wider role names for labels only; they never widen what the server returns.
 */
export const SUPER_ADMIN_ROLES = ["org_super_admin", "master_admin", "super_admin"];
export const HR_ROLES = ["hr", "hr_head", "hr_manager", "hr_ops"];
/** On a ticket they may act on, these may resolve / advance it (web [id] PATCH isSuperOrHr, :849). Never force close. */
export const ACTION_ADMIN_ROLES = ["org_super_admin", "master_admin", "super_admin", "ops_super_admin", "org_admin"];
/** Force-close authority role names (web [id] PATCH hrRoleKeywords, :841): the list, or any role containing "hr". */
const FORCE_CLOSE_ROLES = ["hr", "hr_head", "hr_manager", "hr_ops", "hr_admin", "director"];
const isForceCloseRole = (r: string) => FORCE_CLOSE_ROLES.includes(r) || (r.includes("hr") && !r.includes("super_admin"));
/** Roles that make a user an HR authority for force close (web TD:789; super admins excluded). */
export const HR_AUTHORITY_ROLES = ["hr", "hr_head", "hr_manager", "hr_ops", "hr_admin"];

/** Statuses where the handler's work is done (pending_ack waits on the submitter). */
export const DONE_STATUSES = ["pending_acknowledgement", "resolved", "closed", "cancelled"];
export const ACK_STATUSES = ["pending_acknowledgement", "resolved"];

/** hr_tickets.current_level CHECK (1..4) — M/20260910000001:125. */
export const DB_MAX_LEVEL = 4;

export const DEFAULT_LEVEL_OWNER_TYPES: Record<string, string[]> = {
  grievance: ["reporting_manager", "hr", "hr_head", "director"],
  hr_query: ["hr", "hr_head", "hr_head", "director"],
  confidential_feedback: ["director", "super_admin"],
  anonymous_feedback: ["director", "director"],
};

export const ANON_NAME = "Anonymous Employee";
export const HR_BUCKET = "hr-ticket-attachments";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v.trim());

/** Quote a value for a PostgREST filter string (`col.eq."value"`). */
export function pgq(v: string): string {
  return `"${String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export const jsonError = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

export const lower = (v: unknown) => String(v ?? "").toLowerCase().trim();

const isExternalRole = (role: string) => /tenant|vendor/i.test(role);

export function ticketKinds(t: any) {
  const isConf = Boolean(t?.is_confidential) || t?.ticket_type === "confidential_feedback" || t?.ticket_type === "confidential";
  const isAnon = Boolean(t?.is_anonymous) || t?.ticket_type === "anonymous_feedback";
  return { isConf: isConf && !isAnon, isAnon, confOrAnon: isConf || isAnon };
}

export function historyOf(t: any): string[] {
  const h = Array.isArray(t?.assigned_history) ? t.assigned_history : [];
  return h.filter((x: unknown): x is string => typeof x === "string");
}

// ── Caller ──────────────────────────────────────────────────────────────────

export interface HrProfile {
  id: string;
  user_id: string | null;
  organization_id: string | null;
  employee_code: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  department: string | null;
  designation: string | null;
  location: string | null;
  property_id?: string | null;
  reporting_manager_id: string | null;
  reporting_manager_code: string | null;
  alternate_manager_id: string | null;
  is_hr_authority: boolean | null;
  is_hr_manager_authority: boolean | null;
  is_director_authority: boolean | null;
}

export interface HrCaller {
  userId: string;
  email: string | null;
  fullName: string;
  /** Orgs where the caller has an active internal (non tenant/vendor) membership. */
  orgIds: string[];
  memberships: { organization_id: string; role: string }[];
  /** Selected org (the ticket's org for detail routes). */
  orgId: string;
  roles: string[];
  /** Profile linked to the caller by user_id — the only source of authority flags and `myIds` (web, S-M1). */
  profile: HrProfile | null;
  /** `profile`, else an unlinked profile matched by email. Requester snapshot / routing on create ONLY. */
  requesterProfile: HrProfile | null;
  isSuperAdmin: boolean;
  /** Super / ops / org admin: may resolve / advance a ticket they are allowed to act on (web isSuperOrHr). */
  isActionAdmin: boolean;
  /** Tier 2 (web T:164,191-199): HR membership role or HR / HR-manager authority flag. */
  isHr: boolean;
  isDirector: boolean;
  /** Force-close authority (web TD:787-816 without the department/designation text match). */
  isHrAuthority: boolean;
  myIds: string[];
}

const PROFILE_COLS =
  "id, user_id, organization_id, employee_code, first_name, last_name, email, phone, department, designation, location, reporting_manager_id, reporting_manager_code, alternate_manager_id, is_hr_authority, is_hr_manager_authority, is_director_authority";

const pickProfile = (rows: any[], orgId: string): HrProfile | null =>
  (rows.find((r) => r.organization_id === orgId) || rows.find((r) => !r.organization_id) || null) as HrProfile | null;

async function linkedProfiles(admin: Admin, userId: string): Promise<any[]> {
  const { data } = await admin.from("employee_profiles").select(PROFILE_COLS).eq("user_id", userId).limit(20);
  return data || [];
}

/**
 * `linked`: the caller's own profile (by user_id) — grants flags and ids.
 * `requester`: `linked`, else an unlinked profile (user_id NULL) matched by email, same as web create T:665-672.
 * The email match never grants authority (web reads flags by user_id only).
 */
async function loadProfiles(
  admin: Admin,
  userId: string,
  email: string | null,
  orgId: string,
  byUserRows?: any[]
): Promise<{ linked: HrProfile | null; requester: HrProfile | null }> {
  const linked = pickProfile(byUserRows ?? (await linkedProfiles(admin, userId)), orgId);
  if (linked || !email) return { linked, requester: linked };
  const { data: byEmail } = await admin
    .from("employee_profiles")
    .select(PROFILE_COLS)
    .ilike("email", email.replace(/[%_\\]/g, "\\$&"))
    .is("user_id", null)
    .limit(10);
  return { linked: null, requester: pickProfile(byEmail || [], orgId) };
}

type CallerBase = Pick<HrCaller, "userId" | "email" | "fullName" | "orgIds" | "memberships">;

function buildCaller(base: CallerBase, orgId: string, profile: HrProfile | null, requesterProfile: HrProfile | null = profile): HrCaller {
  const roles = base.memberships.filter((m) => m.organization_id === orgId).map((m) => lower(m.role));
  const isSuperAdmin = roles.some((r) => SUPER_ADMIN_ROLES.includes(r));
  const isActionAdmin = roles.some((r) => ACTION_ADMIN_ROLES.includes(r));
  const hrFlag = Boolean(profile?.is_hr_authority || profile?.is_hr_manager_authority);
  const isHr = !isSuperAdmin && (roles.some((r) => HR_ROLES.includes(r)) || hrFlag);
  const isDirector = Boolean(profile?.is_director_authority);
  // Force close is HR only; super / ops / org admins are excluded even with an HR flag (web [id] PATCH :838-845).
  const isHrAuthority = !isActionAdmin && (roles.some((r) => HR_AUTHORITY_ROLES.includes(r) || isForceCloseRole(r)) || hrFlag || isDirector);
  const myIds = [base.userId, profile?.id].filter((x): x is string => Boolean(x));
  return { ...base, orgId, roles, profile, requesterProfile, isSuperAdmin, isActionAdmin, isHr, isDirector, isHrAuthority, myIds };
}

/**
 * Default org when the request names none (A-M3 / C-M5): deterministic — an org where the caller holds an HR role
 * or HR/director flag first, then one where they are a super admin, then the rest; ties by org id.
 */
function defaultOrg(orgIds: string[], memberships: { organization_id: string; role: string }[], profiles: any[]): string {
  const rank = (org: string) => {
    const roles = memberships.filter((m) => m.organization_id === org).map((m) => lower(m.role));
    const p = profiles.find((r) => r.organization_id === org);
    if (roles.some((r) => HR_AUTHORITY_ROLES.includes(r)) || p?.is_hr_authority || p?.is_hr_manager_authority || p?.is_director_authority) return 0;
    if (roles.some((r) => SUPER_ADMIN_ROLES.includes(r))) return 1;
    return 2;
  };
  return [...orgIds].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))[0];
}

/** Explicit org from a request: query `orgId`, else a JSON body's `organization_id` (body is cloned, not consumed). */
export async function orgSelectorFrom(request: NextRequest): Promise<string | null> {
  const q = new URL(request.url).searchParams.get("orgId");
  if (q) return q;
  if (["GET", "HEAD"].includes(request.method)) return null;
  if (!String(request.headers.get("content-type") || "").includes("application/json")) return null;
  const body = await request.clone().json().catch(() => null);
  const v = body && typeof body === "object" ? (body as any).organization_id : null;
  return typeof v === "string" && v ? v : null;
}

/**
 * Authenticates the caller and picks the org. `forOrgId` (a ticket's org) is used as-is: roles are empty when the
 * caller is not a member there, so only submitter/handler rules can grant access. `selector` (query `orgId` /
 * body `organization_id`) is honoured only when it is one of the caller's active internal orgs (403 otherwise).
 */
export async function resolveHrCaller(
  request: NextRequest,
  opts: { forOrgId?: string | null; selector?: string | null } = {}
): Promise<HrCaller | NextResponse> {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user) {
    return auth.response ?? jsonError("Unauthorized", 401);
  }
  const admin = createAdminClient();
  const userId = auth.user.id;

  const [memRes, userRes] = await Promise.all([
    admin.from("organization_memberships").select("organization_id, role").eq("user_id", userId).eq("is_active", true),
    admin.from("users").select("full_name, email").eq("id", userId).maybeSingle(),
  ]);
  if (memRes.error) {
    console.error("[hr] membership lookup failed:", memRes.error.message);
    return jsonError("Could not verify your HR access", 503);
  }

  const memberships = (memRes.data || [])
    .filter((m: any) => m.organization_id && m.role && !isExternalRole(String(m.role)))
    .map((m: any) => ({ organization_id: String(m.organization_id), role: String(m.role) }));
  const orgIds = [...new Set(memberships.map((m) => m.organization_id))];
  if (orgIds.length === 0) {
    return jsonError("HR & Grievance is available to organization employees only.", 403);
  }

  const byUser = await linkedProfiles(admin, userId);
  let orgId: string;
  if (opts.forOrgId) {
    orgId = opts.forOrgId;
  } else if (opts.selector) {
    if (!orgIds.includes(opts.selector)) return jsonError("You are not a member of that organization.", 403);
    orgId = opts.selector;
  } else {
    orgId = defaultOrg(orgIds, memberships, byUser);
  }

  const email = (userRes.data as any)?.email || auth.user.email || null;
  const { linked, requester } = await loadProfiles(admin, userId, email, orgId, byUser);
  const fullName =
    String((userRes.data as any)?.full_name || "").trim() ||
    `${requester?.first_name || ""} ${requester?.last_name || ""}`.trim() ||
    email ||
    "Employee";

  return buildCaller({ userId, email, fullName, orgIds, memberships }, orgId, linked, requester);
}

/** Users (of `userIds`) holding an ACTIVE internal (non tenant/vendor) membership in `orgId` (S-H1). */
export async function internalMemberIds(admin: Admin, orgId: string | null | undefined, userIds: (string | null | undefined)[]): Promise<Set<string>> {
  const clean = [...new Set(userIds.filter((x): x is string => isUuid(x)))];
  const out = new Set<string>();
  if (!orgId || clean.length === 0) return out;
  const { data, error } = await admin
    .from("organization_memberships")
    .select("user_id, role")
    .eq("organization_id", orgId)
    .eq("is_active", true)
    .in("user_id", clean);
  if (error) {
    console.error("[hr] membership check failed:", error.message);
    return out;
  }
  (data || []).forEach((m: any) => {
    if (m.user_id && m.role && !isExternalRole(String(m.role))) out.add(m.user_id);
  });
  return out;
}

export async function isInternalMember(admin: Admin, orgId: string | null | undefined, userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false;
  return (await internalMemberIds(admin, orgId, [userId])).has(userId);
}

/**
 * Callers (no auth — for recipient checks) for users evaluated in `orgId`: same memberships + linked profile rules
 * as resolveHrCaller, so computeAccess gives what each of them would get when opening the ticket.
 */
export async function hrCallersForUsers(admin: Admin, orgId: string, userIds: string[]): Promise<Map<string, HrCaller>> {
  const clean = [...new Set(userIds.filter(isUuid))];
  const out = new Map<string, HrCaller>();
  if (clean.length === 0) return out;
  const [{ data: mems }, { data: profs }] = await Promise.all([
    admin.from("organization_memberships").select("user_id, organization_id, role").eq("is_active", true).in("user_id", clean),
    admin.from("employee_profiles").select(PROFILE_COLS).in("user_id", clean),
  ]);
  for (const uid of clean) {
    const memberships = (mems || [])
      .filter((m: any) => m.user_id === uid && m.organization_id && m.role && !isExternalRole(String(m.role)))
      .map((m: any) => ({ organization_id: String(m.organization_id), role: String(m.role) }));
    const orgIds = [...new Set(memberships.map((m) => m.organization_id))];
    const profile = pickProfile((profs || []).filter((p: any) => p.user_id === uid), orgId);
    out.set(uid, buildCaller({ userId: uid, email: null, fullName: "", orgIds, memberships }, orgId, profile));
  }
  return out;
}

export const isCallerError = (v: HrCaller | NextResponse): v is NextResponse => v instanceof NextResponse;

// ── Admin Config (organization_settings) ────────────────────────────────────

export interface HrConfig {
  flowAssignees: Record<string, Record<string, unknown>>;
  flowLevels: Record<string, any[]>;
  manualEscalation: Record<string, unknown>;
  /** The stored hr_escalation_config as-is (flow_assignees_by_property, primary_property_id, …) for levelAssignees. */
  raw: Record<string, unknown>;
}

const configCache = new Map<string, { at: number; value: HrConfig }>();

/** Drop this instance's cached Admin Config for an org (called after an Admin Config save). */
export function invalidateHrConfig(orgId: string): void {
  configCache.delete(orgId);
}

export async function loadHrConfig(admin: Admin, orgId: string): Promise<HrConfig> {
  const hit = configCache.get(orgId);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  let value: HrConfig = { flowAssignees: {}, flowLevels: {}, manualEscalation: {}, raw: {} };
  try {
    const { data } = await admin
      .from("organization_settings")
      .select("hr_escalation_config, notification_matrix")
      .eq("organization_id", orgId)
      .limit(1)
      .maybeSingle();
    const cfg = (data as any)?.notification_matrix?.hr_escalation_config || (data as any)?.hr_escalation_config || {};
    let fa = cfg.flow_assignees || {};
    while (fa && typeof fa === "object" && fa.flow_assignees) fa = fa.flow_assignees;
    value = {
      flowAssignees: fa && typeof fa === "object" ? fa : {},
      flowLevels: cfg.flow_levels && typeof cfg.flow_levels === "object" ? cfg.flow_levels : {},
      manualEscalation: cfg.manual_escalation && typeof cfg.manual_escalation === "object" ? cfg.manual_escalation : {},
      raw: cfg && typeof cfg === "object" && !Array.isArray(cfg) ? cfg : {},
    };
  } catch (e) {
    console.warn("[hr] could not read hr_escalation_config:", e);
  }
  configCache.set(orgId, { at: Date.now(), value });
  return value;
}

/**
 * People configured for a level (web levelAssignees.getLevelAssigneeIds): for Grievance / HR Query the rule of
 * the ticket's frozen property (employee_snapshot.property_id) when one exists, else the default people.
 * Pass the ticket (or null for the type-wide default list).
 */
export function stepAssignees(cfg: HrConfig, type: string, level: number, ticket?: TicketLike | null): string[] {
  return getLevelAssigneeIds(cfg.raw, type, level, getTicketPropertyId(ticket)).filter(isUuid);
}

/** Owner candidates for a level (web getLevelAssigneeCandidates): property-rule people first, then defaults. */
export function stepCandidates(cfg: HrConfig, type: string, level: number, propertyId: string | null | undefined): string[] {
  return getLevelAssigneeCandidates(cfg.raw, type, level, propertyId).filter(isUuid);
}

/** Everyone configured anywhere in the type's chain, incl. every property rule (web getAllConfiguredAssigneeIds). */
export function designatedIds(cfg: HrConfig, type: string): Set<string> {
  return getAllConfiguredAssigneeIds(cfg.raw, type);
}

export function configuredLevels(cfg: HrConfig, type: string): any[] {
  const v = cfg.flowLevels[type];
  return Array.isArray(v) ? v : [];
}

/** Levels of this flow, capped at the DB limit (owner decision 7). */
export function maxLevelFor(cfg: HrConfig, type: string): number {
  const n = configuredLevels(cfg, type).length || DEFAULT_LEVEL_OWNER_TYPES[type]?.length || 4;
  return Math.min(n, DB_MAX_LEVEL);
}

export function configuredMaxLevel(cfg: HrConfig, type: string): number {
  return configuredLevels(cfg, type).length || DEFAULT_LEVEL_OWNER_TYPES[type]?.length || 4;
}

export function manualEscalationOn(cfg: HrConfig, type: string): boolean {
  return cfg.manualEscalation?.[type] === true;
}

/**
 * Admin Config ids (employee_profiles.id or users.id) → user ids in config order. Only users with an active
 * internal membership in `orgId` are returned (S-H1); anyone else is skipped.
 */
export async function resolveConfigUserIds(admin: Admin, ids: string[], orgId: string): Promise<string[]> {
  const clean = ids.filter(isUuid);
  if (clean.length === 0 || !orgId) return [];
  const list = clean.map(pgq).join(",");
  const { data: profs } = await admin
    .from("employee_profiles")
    .select("id, user_id, organization_id")
    .or(`id.in.(${list}),user_id.in.(${list})`)
    .not("user_id", "is", null);
  const candidates: string[] = [];
  for (const id of clean) {
    const rows = (profs || []).filter((r: any) => r.id === id || r.user_id === id);
    // Prefer this org's profile, then an org-less one; a bare id may itself be a users.id. Membership decides below.
    const p = rows.find((r: any) => r.organization_id === orgId) || rows.find((r: any) => !r.organization_id) || rows[0] || null;
    const uid = (p as any)?.user_id || id;
    if (uid && !candidates.includes(uid)) candidates.push(uid);
  }
  const members = await internalMemberIds(admin, orgId, candidates);
  return candidates.filter((u) => members.has(u));
}

/**
 * First user holding an authority flag who is an active internal member of the org (web TD:23-34; S-H1: an
 * org-less or other-org profile only counts when its user belongs to this org). This org's profiles first.
 */
export async function firstAuthority(
  admin: Admin,
  flag: "is_hr_manager_authority" | "is_hr_authority" | "is_director_authority",
  orgId: string,
  exclude: (string | null | undefined)[] = []
): Promise<string | null> {
  if (!orgId) return null;
  const { data } = await admin
    .from("employee_profiles")
    .select("user_id, organization_id")
    .eq(flag, true)
    .not("user_id", "is", null)
    .or(`organization_id.eq.${orgId},organization_id.is.null`)
    .limit(50);
  const rows = (data || []).filter((r: any) => r.user_id && !exclude.includes(r.user_id));
  const ordered = [...rows.filter((r: any) => r.organization_id === orgId), ...rows.filter((r: any) => r.organization_id !== orgId)];
  const userIds = [...new Set(ordered.map((r: any) => r.user_id as string))];
  const members = await internalMemberIds(admin, orgId, userIds);
  return userIds.find((u) => members.has(u)) || null;
}

/** Owner of an escalation level by owner type (web resolveOwnerTypeUserId TD:18-47), org members only. */
export async function resolveOwnerTypeUserId(admin: Admin, ownerType: string | undefined, ticket: any, exclude: string[]): Promise<string | null> {
  const orgId = ticket.organization_id;
  if (ownerType === "reporting_manager") {
    const m = ticket.manager_user_id || ticket.employee_snapshot?.manager_user_id || null;
    return m && !exclude.includes(m) && (await isInternalMember(admin, orgId, m)) ? m : null;
  }
  if (ownerType === "hr") {
    return (await firstAuthority(admin, "is_hr_manager_authority", orgId, exclude)) || (await firstAuthority(admin, "is_hr_authority", orgId, exclude));
  }
  if (ownerType === "hr_head") return firstAuthority(admin, "is_hr_authority", orgId, exclude);
  if (ownerType === "director" || ownerType === "super_admin") return firstAuthority(admin, "is_director_authority", orgId, exclude);
  return null;
}

// ── Reporting tree (team scope, web T:11-83) ────────────────────────────────

export interface HrTeam {
  ids: Set<string>;
  codes: Set<string>;
}

const empCache = new Map<string, { at: number; rows: any[] }>();

async function orgEmployees(admin: Admin, orgId: string): Promise<any[]> {
  const hit = empCache.get(orgId);
  if (hit && Date.now() - hit.at < 60_000) return hit.rows;
  const { data, error } = await admin
    .from("employee_profiles")
    .select("id, user_id, employee_code, first_name, last_name, email, reporting_manager_id, reporting_manager_code")
    .eq("organization_id", orgId)
    .limit(5000);
  if (error) {
    console.error("[hr] employee_profiles lookup failed; team scope will be empty:", error.message);
    return [];
  }
  empCache.set(orgId, { at: Date.now(), rows: data || [] });
  return data || [];
}

/** Direct + indirect reportees of the caller (by manager user id, else exact code / email). */
export async function loadTeam(admin: Admin, caller: HrCaller): Promise<HrTeam> {
  const all = await orgEmployees(admin, caller.orgId);
  const ids = new Set<string>();
  const codes = new Set<string>();
  const visited = new Set<string>();

  const walk = (mgr: { userId?: string | null; code?: string | null; email?: string | null }, depth: number) => {
    const key = mgr.userId || lower(mgr.code) || lower(mgr.email);
    if (!key || visited.has(key) || depth > 12) return;
    visited.add(key);
    const mCode = lower(mgr.code);
    const mEmail = lower(mgr.email);
    for (const e of all) {
      if (mgr.userId && e.user_id === mgr.userId) continue;
      const rId = e.reporting_manager_id || "";
      const rCode = lower(e.reporting_manager_code);
      let match = false;
      if (rId && mgr.userId) match = rId === mgr.userId;
      else if (mCode && rCode) match = mCode === rCode;
      else if (mEmail && rCode) match = rCode === mEmail;
      if (!match) continue;
      if (e.user_id === caller.userId) continue;
      if (e.user_id) ids.add(e.user_id);
      if (e.id) ids.add(e.id);
      if (e.employee_code) codes.add(String(e.employee_code));
      walk({ userId: e.user_id, code: e.employee_code, email: e.email }, depth + 1);
    }
  };
  walk({ userId: caller.userId, code: caller.profile?.employee_code, email: caller.email || caller.profile?.email }, 0);
  return { ids, codes };
}

// ── Ticket access ───────────────────────────────────────────────────────────

export interface TicketAccess {
  isSubmitter: boolean;
  isCurrentHandler: boolean;
  /** Current or past handler (history doesn't count for the manager on conf/anon, web TD:131-140). */
  isAssigned: boolean;
  isManager: boolean;
  isTeam: boolean;
  isDesignated: boolean;
  /** Visible through an org-wide tier (super admin, or HR on a non-conf/anon ticket). */
  isOrgWide: boolean;
  canView: boolean;
  canViewInternal: boolean;
  canComment: boolean;
  canAddInternalNote: boolean;
  canStart: boolean;
  canResolve: boolean;
  canForceClose: boolean;
  canEscalate: boolean;
  canReassign: boolean;
  canAcknowledgeResolution: boolean;
  canReopen: boolean;
  needsMyAction: boolean;
}

export function computeAccess(caller: HrCaller, t: any, cfg: HrConfig, team: HrTeam | null): TicketAccess {
  const { confOrAnon } = ticketKinds(t);
  const mine = (id: unknown) => typeof id === "string" && caller.myIds.includes(id);
  const snap = t.employee_snapshot || {};
  const type = String(t.ticket_type || "grievance");
  const status = String(t.status || "new");
  const level = Number(t.current_level) || 1;
  const sameOrg = t.organization_id === caller.orgId;

  const isSubmitter = mine(t.raised_by_user_id);
  const isCurrentHandler = mine(t.assigned_to_user_id);
  const isManagerRaw = mine(t.manager_user_id) || mine(snap.manager_user_id);
  const inHistory = historyOf(t).some((id) => mine(id));
  const isAssigned = isCurrentHandler || (inHistory && (!confOrAnon || !isManagerRaw));

  const myCode = caller.profile?.employee_code ? String(caller.profile.employee_code) : "";
  const isManager = !confOrAnon && (isManagerRaw || Boolean(myCode && snap.manager_code && String(snap.manager_code) === myCode));

  const isTeam = Boolean(
    team &&
      !confOrAnon &&
      ([t.assigned_to_user_id, t.manager_user_id, t.raised_by_user_id].some((id) => typeof id === "string" && team.ids.has(id)) ||
        (snap.code && team.codes.has(String(snap.code))))
  );

  const designated = designatedIds(cfg, type);
  const isDesignated = caller.myIds.some((id) => designated.has(id));

  const isSuper = sameOrg && caller.isSuperAdmin;
  const isActionAdmin = sameOrg && caller.isActionAdmin;
  const isHr = sameOrg && caller.isHr;
  const isDirector = sameOrg && caller.isDirector;
  const isHrAuthority = sameOrg && caller.isHrAuthority;

  let canView: boolean;
  if (confOrAnon) canView = isSuper || isAssigned || isSubmitter || isDesignated;
  else if (type === "grievance") canView = isSuper || isHr || isAssigned || isSubmitter || isManager || isTeam || isDesignated;
  else canView = isSuper || isHr || isAssigned || isSubmitter || isDesignated;

  const open = !DONE_STATUSES.includes(status);
  // Web [id] GET :632 — strict super admin, or handler / HR who did not raise it.
  const canViewInternal = canView && (isSuper || ((isAssigned || isHr) && !isSubmitter));
  // Who may move a ticket (web TD:774-834): current handler or an HR/director/super authority, never the submitter.
  // Conf/anon additionally need super / handler / director (web TD:732-758).
  const staff =
    canView && !isSubmitter && (isCurrentHandler || isActionAdmin || isHr || isDirector) && (!confOrAnon || isSuper || isAssigned || isDirector);

  const maxLevel = maxLevelFor(cfg, type);

  return {
    isSubmitter,
    isCurrentHandler,
    isAssigned,
    isManager,
    isTeam,
    isDesignated,
    isOrgWide: isSuper || (isHr && !confOrAnon),
    canView,
    canViewInternal,
    // Web hides the reply box once a ticket is resolved / awaiting acknowledgement / closed (HRTicketDetailModal:1274).
    canComment: canView && open,
    canAddInternalNote: canViewInternal && !isSubmitter,
    canStart: staff && open && status !== "in_progress",
    canResolve: staff && open,
    canForceClose: staff && open && isHrAuthority,
    canEscalate: canView && !isSubmitter && isCurrentHandler && open && manualEscalationOn(cfg, type) && level < maxLevel,
    canReassign: staff && open && (isSuper || isHr) && (!confOrAnon || isSuper || isAssigned),
    canAcknowledgeResolution: isSubmitter && ACK_STATUSES.includes(status),
    canReopen:
      (isSubmitter && [...ACK_STATUSES, "closed"].includes(status)) ||
      (staff && [...ACK_STATUSES, "closed"].includes(status)),
    needsMyAction:
      canView &&
      ((isCurrentHandler && open && !isSubmitter) ||
        (isSubmitter && ACK_STATUSES.includes(status)) ||
        (!confOrAnon && type === "grievance" && level === 1 && status !== "escalated" && open && mine(t.manager_user_id) && !t.assigned_to_user_id)),
  };
}

// ── Output shaping & masking ────────────────────────────────────────────────

const SNAPSHOT_KEYS = [
  "name",
  "code",
  "department",
  "designation",
  "location",
  "property_id",
  "property_name",
  "manager_name",
  "routing_mode",
  "force_closed",
  "force_closed_at",
  "force_close_note",
  "acknowledged_at",
  "acknowledgement_note",
];

export const MASKED_SNAPSHOT = {
  name: ANON_NAME,
  code: "Hidden",
  department: "Confidential",
  designation: "Confidential",
  location: "Hidden",
  manager_name: "Hidden",
};

export function person(u: any, fallbackName = "User") {
  if (!u) return null;
  return {
    id: u.id ?? null,
    full_name: u.full_name || u.email || fallbackName,
    email: u.email ?? null,
    user_photo_url: u.user_photo_url ?? null,
  };
}

/** The list/detail ticket body every viewer gets (whitelisted fields, anonymous masked unless submitter). */
export function shapeTicket(t: any, access: TicketAccess, cfg: HrConfig, ownerNames?: Map<string, string>) {
  const { isAnon } = ticketKinds(t);
  const type = String(t.ticket_type || "grievance");
  const level = Number(t.current_level) || 1;
  const maxLevel = maxLevelFor(cfg, type);
  const masked = isAnon && !access.isSubmitter;

  const rawSnap = t.employee_snapshot || {};
  const snapshot: Record<string, unknown> = {};
  for (const k of SNAPSHOT_KEYS) if (rawSnap[k] !== undefined) snapshot[k] = rawSnap[k];
  if (masked) {
    Object.assign(snapshot, MASKED_SNAPSHOT);
    delete snapshot.property_id;
    delete snapshot.property_name;
  } else if (ticketKinds(t).isConf) snapshot.manager_name = "Hidden";

  const stepNames = stepAssignees(cfg, type, level, t)
    .map((id) => ownerNames?.get(id))
    .filter((x): x is string => Boolean(x));
  const assignedTo = person(t.assigned_to, "Assigned User");

  return {
    id: t.id,
    ticket_number: t.ticket_number,
    ticket_type: type,
    category_id: t.category_id ?? null,
    category: t.category
      ? {
          id: t.category.id,
          category_name: t.category.category_name,
          sub_category_name: t.category.sub_category_name ?? null,
          ticket_type: t.category.ticket_type,
        }
      : null,
    subject: t.subject,
    description: t.description,
    status: t.status,
    priority: t.priority,
    current_level: level,
    max_level: maxLevel,
    has_next_level: level < maxLevel,
    manual_escalation_enabled: manualEscalationOn(cfg, type),
    sla_due_at: t.sla_due_at ?? null,
    is_confidential: Boolean(t.is_confidential),
    is_anonymous: Boolean(t.is_anonymous),
    created_at: t.created_at,
    updated_at: t.updated_at ?? null,
    resolved_at: t.resolved_at ?? null,
    closed_at: t.closed_at ?? null,
    resolution_note: t.resolution_note ?? null,
    reopened_count: t.reopened_count ?? 0,
    attachment_urls: Array.isArray(t.attachment_urls) ? t.attachment_urls : [],
    raised_by_user_id: masked ? null : t.raised_by_user_id ?? null,
    raised_by: masked ? { id: null, full_name: ANON_NAME, email: null, user_photo_url: null } : person(t.raised_by, "Employee"),
    assigned_to_user_id: t.assigned_to_user_id ?? null,
    assigned_to: assignedTo,
    current_level_owner: [...new Set(stepNames)].join(" & ") || assignedTo?.full_name || "Manager / HR",
    employee_snapshot: snapshot,
    relation: {
      is_mine: access.isSubmitter,
      is_assigned_to_me: access.isCurrentHandler,
      is_involved: access.isAssigned,
      // Reporting-chain tickets (my team's, or ones I manage) share the team scope.
      is_team: (access.isTeam || access.isManager) && !access.isSubmitter,
      is_org_wide: access.isOrgWide,
      needs_my_action: access.needsMyAction,
    },
  };
}

/** Ids whose actions/comments keep their identity on an anonymous ticket (handlers, never the submitter). */
export function anonHandlerIds(t: any): Set<string> {
  const ids = new Set<string>([t.assigned_to_user_id, ...historyOf(t)].filter((x): x is string => Boolean(x)));
  if (t.raised_by_user_id) ids.delete(t.raised_by_user_id);
  return ids;
}

export function isInternalAudit(log: any): boolean {
  const action = String(log?.action || "").toUpperCase();
  return action.includes("INTERNAL_NOTE") || log?.new_values?.is_internal === true;
}

/** A ticket the list may show: the viewer has a relation to it — designation alone is detail-only (S-M3, web). */
export function hasListRelation(a: TicketAccess): boolean {
  return a.isSubmitter || a.isAssigned || a.isTeam || a.isManager || a.isOrgWide;
}

/** Audit marker key: comments the anonymous submitter wrote (stored with no sender id). Never returned to clients. */
export const SUBMITTER_REPLY_KEY = "by_submitter";

/**
 * Comment ids an anonymous ticket's submitter wrote, from the reply audit rows (`new_values.comment_id` +
 * `by_submitter`). Only meaningful for the submitter viewing their own ticket.
 */
export function submitterCommentIds(auditRows: any[]): { ids: Set<string>; tagged: Set<string> } {
  const ids = new Set<string>();
  const tagged = new Set<string>();
  for (const l of auditRows || []) {
    const nv = l?.new_values;
    const cid = nv && typeof nv === "object" && typeof nv.comment_id === "string" ? nv.comment_id : null;
    if (!cid) continue;
    tagged.add(cid);
    if (nv[SUBMITTER_REPLY_KEY] === true) ids.add(cid);
  }
  return { ids, tagged };
}

/**
 * `submitterReplies` (anonymous tickets): lets the submitter see their own masked replies as theirs after reload
 * (L8). Untagged legacy rows fall back to "masked, public, no sender id" for the submitter only. Other viewers
 * never learn anything new: is_mine stays false for them.
 */
export function shapeComment(c: any, t: any, caller: HrCaller, submitterReplies?: { ids: Set<string>; tagged: Set<string> }) {
  const { isAnon } = ticketKinds(t);
  const handlers = isAnon ? anonHandlerIds(t) : new Set<string>([t.assigned_to_user_id, ...historyOf(t)].filter(Boolean));
  const isHandler = Boolean(c.sender_user_id && handlers.has(c.sender_user_id));
  let isMine = Boolean(c.sender_user_id && c.sender_user_id === caller.userId);
  if (!isMine && isAnon && !c.sender_user_id && t.raised_by_user_id && t.raised_by_user_id === caller.userId) {
    isMine = submitterReplies?.tagged.has(c.id) ? submitterReplies.ids.has(c.id) : !c.is_internal;
  }
  const masked = isAnon && !isHandler;
  return {
    id: c.id,
    ticket_id: c.ticket_id,
    content: c.content ?? "",
    created_at: c.created_at,
    sender_user_id: masked ? null : c.sender_user_id ?? null,
    sender_name: masked ? ANON_NAME : c.sender_name || c.sender?.full_name || "Handler / Support",
    is_internal: Boolean(c.is_internal),
    attachment_urls: Array.isArray(c.attachment_urls) ? c.attachment_urls : [],
    is_handler: isHandler,
    is_mine: isMine,
    sender: masked
      ? { full_name: ANON_NAME, user_photo_url: null }
      : c.sender
        ? { full_name: c.sender.full_name || c.sender_name || "User", user_photo_url: c.sender.user_photo_url ?? null }
        : null,
  };
}

/** Audit value keys a client may see (L3); anything else (snapshots, actor ids, markers, old backfills) is dropped. */
const AUDIT_VALUE_KEYS = [
  "status",
  "level",
  "current_level",
  "assigned_to",
  "assigned_to_user_id",
  "ticket_number",
  "priority",
  "resolution_note",
  "force_close_note",
  "acknowledgement_note",
  "escalation_reason",
  "note",
  "reason",
  "sender_name",
  "is_internal",
  "content_snippet",
  "reopened_count",
  "sla_due_at",
  "resolved_at",
  "closed_at",
];

function pickAuditValues(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const out: Record<string, unknown> = {};
  for (const k of AUDIT_VALUE_KEYS) if ((v as any)[k] !== undefined) out[k] = (v as any)[k];
  return out;
}

export function shapeAudit(log: any, t: any) {
  const { isAnon } = ticketKinds(t);
  const action = String(log.action || "");
  let actorId: string | null = log.actor_user_id ?? null;
  let actorName: string = log.actor?.full_name || log.actor?.email || (actorId ? "User" : "System");
  const newValues = pickAuditValues(log.new_values);
  const oldValues = pickAuditValues(log.old_values);
  if (isAnon) {
    const handlers = anonHandlerIds(t);
    const keep = Boolean(actorId && handlers.has(actorId));
    if (!keep) {
      actorName = !actorId && /^AUTO_/i.test(action) ? "System" : ANON_NAME;
      actorId = null;
      if (newValues?.sender_name) newValues.sender_name = ANON_NAME;
    }
  }
  return {
    id: log.id,
    action,
    created_at: log.created_at,
    actor_user_id: actorId,
    actor_name: actorName,
    old_values: oldValues,
    new_values: newValues,
  };
}

/** Public URL prefix of the HR attachments bucket — only these URLs are accepted in attachment_urls. */
export function hrAttachmentPrefix(): string {
  const base = String(process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/+$/, "");
  return `${base}/storage/v1/object/public/${HR_BUCKET}/`;
}

const ANON_PATH_RE = /^tickets\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{1,8}$/i;

/** Web's storage-proxy form of an HR file link (`/api/storage/<bucket>/<path>`, web since 2 Nov 2026). */
const HR_RELATIVE_PREFIX = `/api/storage/${HR_BUCKET}/`;

/**
 * Attachment URLs must point into the HR bucket: the absolute public URL, or web's relative proxy link
 * `/api/storage/hr-ticket-attachments/<path>` (stored as sent; clients resolve it with resolveStorageUrl).
 * With `anonymousOnly`, every file must use the non-identifying anonymous path (tickets/{uuid}.{ext}) so an
 * anonymous ticket never carries an original file name.
 */
export function validAttachmentUrls(input: unknown, anonymousOnly = false): string[] | null {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input) || input.length > 10) return null;
  const prefix = hrAttachmentPrefix();
  const out: string[] = [];
  for (const u of input) {
    if (typeof u !== "string" || u.length > 1000 || u.includes("..")) return null;
    const p = u.startsWith(prefix) ? prefix : isRelativeStorageUrl(u) && u.startsWith(HR_RELATIVE_PREFIX) ? HR_RELATIVE_PREFIX : null;
    if (!p) return null;
    const objectPath = u.slice(p.length);
    if (!objectPath) return null;
    if (anonymousOnly && !ANON_PATH_RE.test(objectPath)) return null;
    out.push(u);
  }
  return out;
}

/** Names of every Admin Config step assignee of the org (for current_level_owner). */
export async function configOwnerNames(admin: Admin, cfg: HrConfig): Promise<Map<string, string>> {
  const ids = new Set<string>();
  Object.values(unwrapFlowAssignees(cfg.raw)).forEach((flow) => {
    Object.values((flow || {}) as Record<string, unknown>).forEach((v) => Array.isArray(v) && v.forEach((id) => isUuid(id) && ids.add(id)));
  });
  // Property-rule people (Grievance / HR Query) are level owners too.
  const byProperty = (cfg.raw.flow_assignees_by_property || {}) as Record<string, unknown>;
  Object.keys(byProperty).forEach((type) => {
    if (!isPropertyRoutedTicketType(type)) return;
    Object.keys((byProperty[type] || {}) as Record<string, unknown>).forEach((level) => {
      getPropertyRules(cfg.raw, type, level).forEach((r) => r.assignees.forEach((id) => isUuid(id) && ids.add(id)));
    });
  });
  const names = new Map<string, string>();
  if (ids.size === 0) return names;
  const list = [...ids].map(pgq).join(",");
  const { data } = await admin
    .from("employee_profiles")
    .select("id, user_id, first_name, last_name, email, user:users!employee_profiles_user_id_fkey(full_name, email)")
    .or(`id.in.(${list}),user_id.in.(${list})`);
  (data || []).forEach((p: any) => {
    const n = p.user?.full_name || p.user?.email || `${p.first_name || ""} ${p.last_name || ""}`.trim() || p.email;
    if (!n) return;
    if (p.id) names.set(p.id, n);
    if (p.user_id) names.set(p.user_id, n);
  });
  return names;
}


/** The same caller with roles/profile evaluated in another org (the ticket's). Not a member there → no roles. */
export async function callerForOrg(caller: HrCaller, orgId: string | null | undefined): Promise<HrCaller> {
  if (!orgId || orgId === caller.orgId) return caller;
  const admin = createAdminClient();
  const { linked, requester } = await loadProfiles(admin, caller.userId, caller.email, orgId);
  const { userId, email, fullName, orgIds, memberships } = caller;
  return buildCaller({ userId, email, fullName, orgIds, memberships }, orgId, linked, requester);
}
