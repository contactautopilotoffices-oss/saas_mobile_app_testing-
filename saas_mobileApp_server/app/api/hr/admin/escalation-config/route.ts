/**
 * /api/hr/admin/escalation-config — HR Admin Config: designated people, escalation tree per ticket type, manual
 * escalation toggle. Port of web saas_one app/api/hr/admin/escalation-config/route.ts (EC).
 *
 * GET  ?orgId (optional, must be one of the caller's orgs)
 *   → { success, data: { organization_id, employees, designated_hr_managers, designated_hr_heads,
 *       designated_directors, flow_assignees (expanded people), flow_levels (defaults filled), manual_escalation,
 *       flow_assignees_by_property (Grievance / HR Query: { level: [{ property_ids, assignees: people }] }),
 *       primary_property_id, properties ([{ id, name, code }] of this org), limits: { max_levels } } }
 * POST { hr_manager_profile_ids?, hr_head_profile_ids?, director_profile_ids?, flow_levels?, flow_assignees?,
 *        manual_escalation?, flow_assignees_by_property?, primary_property_id?, organization_id? }
 *        → { success, message, warnings?, data: <same as GET> }
 *   Property rules (web EC:346-352, 557-633): one rule per property per level, Grievance / HR Query only, replaced
 *   per ticket type; mobile also requires every property to belong to the caller's org and every person to be in
 *   its directory. primary_property_id: a property of this org, or null to clear; omitted = unchanged.
 *
 * Access: org super admin / HR of the caller's org only (lib/hr/config.ts canManageHrConfig).
 * Side effects (as web, but org-scoped):
 *   - designated people → employee_profiles authority flags, changed only for this org's profiles (web resets every
 *     org, EC:370-414). A member with no profile gets one in this org (web EC:330-358). Only keys that are sent are
 *     touched, so saving the tree or the toggle never clears the designated people (web resets them on a toggle).
 *   - flow_levels / flow_assignees / manual_escalation → organization_settings.hr_escalation_config (+ the copy in
 *     notification_matrix), merged per ticket type (web EC:496-547).
 *   - flow_levels → TAT of this org's own categories of that type (l1..l10 from each level's slaText, EC:549-602).
 * Limit: at most MAX_CONFIG_LEVELS (= DB current_level max, 4) levels per type; web allows 10 and tickets break.
 */
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { type Admin, HR_TICKET_TYPES, invalidateHrConfig, isCallerError, isUuid, jsonError } from "@/lib/hr/core";
import { PROPERTY_ROUTED_TICKET_TYPES, getPropertyRules } from "@/lib/hr/levelAssignees";
import {
  type DirEmployee,
  type OrgProperty,
  MAX_CONFIG_LEVELS,
  defaultLevelDays,
  findEmployee,
  loadOrgDirectory,
  loadOrgProperties,
  parseSlaTextToDays,
  pickDesignated,
  resolveHrAdmin,
  resolvedFlowLevels,
  sanitizeFlowAssignees,
  sanitizeFlowLevels,
  sanitizePropertyRules,
} from "@/lib/hr/config";

export const dynamic = "force-dynamic";

// ── Settings row ────────────────────────────────────────────────────────────

interface SettingsRow {
  matrix: Record<string, any>;
  cfg: Record<string, any>;
  flowAssignees: Record<string, Record<string, unknown>>;
  flowLevels: Record<string, any[]>;
  manual: Record<string, unknown>;
}

async function readSettings(admin: Admin, orgId: string): Promise<SettingsRow> {
  const { data, error } = await admin
    .from("organization_settings")
    .select("notification_matrix, hr_escalation_config")
    .eq("organization_id", orgId)
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`organization_settings: ${error.message}`);
  const matrix = ((data as any)?.notification_matrix && typeof (data as any).notification_matrix === "object" ? (data as any).notification_matrix : {}) as Record<string, any>;
  const cfg = (matrix.hr_escalation_config || (data as any)?.hr_escalation_config || {}) as Record<string, any>;
  let fa: any = cfg.flow_assignees || {};
  while (fa && typeof fa === "object" && fa.flow_assignees) fa = fa.flow_assignees;
  return {
    matrix,
    cfg,
    flowAssignees: fa && typeof fa === "object" && !Array.isArray(fa) ? fa : {},
    flowLevels: cfg.flow_levels && typeof cfg.flow_levels === "object" ? cfg.flow_levels : {},
    manual: cfg.manual_escalation && typeof cfg.manual_escalation === "object" ? cfg.manual_escalation : {},
  };
}

// ── Response body (web EC:194-275) ──────────────────────────────────────────

function personOut(e: DirEmployee) {
  return {
    id: e.id,
    user_id: e.user_id,
    employee_code: e.employee_code,
    full_name: e.full_name,
    email: e.email,
    department: e.department,
    designation: e.designation,
    is_hr_authority: e.is_hr_authority,
    is_hr_manager_authority: e.is_hr_manager_authority,
    is_director_authority: e.is_director_authority,
    is_active: e.is_active,
    is_virtual_user: e.is_virtual_user,
  };
}

const personOrMissing = (dir: DirEmployee[], id: string) => {
  const e = findEmployee(dir, id);
  // Ids saved by web that are not in this org (web stored ids from every org) — shown so they can be removed.
  return e ? personOut(e) : { id, user_id: id, full_name: "Not in this organization", employee_code: null, not_in_org: true };
};

function buildPayload(orgId: string, dir: DirEmployee[], s: SettingsRow, properties: OrgProperty[]) {
  const levels = resolvedFlowLevels(s.flowLevels);
  const flowAssignees: Record<string, Record<string, unknown[]>> = {};
  const manual: Record<string, boolean> = {};
  for (const flow of HR_TICKET_TYPES) {
    manual[flow] = s.manual?.[flow] === true;
    const src = (s.flowAssignees[flow] || {}) as Record<string, unknown>;
    const out: Record<string, unknown[]> = {};
    for (let n = 1; n <= levels[flow].length; n++) {
      const ids = Array.isArray(src[String(n)]) ? (src[String(n)] as unknown[]) : [];
      out[String(n)] = ids.filter((id): id is string => typeof id === "string").map((id) => personOrMissing(dir, id));
    }
    flowAssignees[flow] = out;
  }
  // Property-wise rules (web EC:237-250), assignee ids expanded to people.
  const byProperty: Record<string, Record<string, { property_ids: string[]; assignees: unknown[] }[]>> = {};
  for (const flow of PROPERTY_ROUTED_TICKET_TYPES) {
    byProperty[flow] = {};
    const byType = ((s.cfg.flow_assignees_by_property || {}) as Record<string, any>)[flow] || {};
    for (const levelKey of Object.keys(byType)) {
      if (Number(levelKey) < 1 || Number(levelKey) > levels[flow].length) continue;
      const rules = getPropertyRules(s.cfg, flow, levelKey);
      if (!rules.length) continue;
      byProperty[flow][levelKey] = rules.map((r) => ({ property_ids: r.property_ids, assignees: r.assignees.map((id) => personOrMissing(dir, id)) }));
    }
  }
  const primary = typeof s.cfg.primary_property_id === "string" ? s.cfg.primary_property_id : null;
  return {
    organization_id: orgId,
    employees: dir.map(personOut),
    designated_hr_managers: dir.filter((e) => e.is_hr_manager_authority).map(personOut),
    designated_hr_heads: dir.filter((e) => e.is_hr_authority).map(personOut),
    designated_directors: dir.filter((e) => e.is_director_authority).map(personOut),
    flow_assignees: flowAssignees,
    flow_levels: levels,
    manual_escalation: manual,
    flow_assignees_by_property: byProperty,
    primary_property_id: primary && properties.some((p) => p.id === primary) ? primary : null,
    properties: properties.filter((p) => p.selectable).map((p) => ({ id: p.id, name: p.name, code: p.code })),
    limits: { max_levels: MAX_CONFIG_LEVELS },
    updated_at: s.cfg.updated_at ?? null,
  };
}

// ── GET ─────────────────────────────────────────────────────────────────────

export async function GET(request: NextRequest) {
  try {
    const caller = await resolveHrAdmin(request, new URL(request.url).searchParams.get("orgId"));
    if (isCallerError(caller)) return caller;
    const admin = createAdminClient();
    const [dir, settings, properties] = await Promise.all([
      loadOrgDirectory(admin, caller.orgId),
      readSettings(admin, caller.orgId),
      loadOrgProperties(admin, caller.orgId),
    ]);
    return NextResponse.json({ success: true, data: buildPayload(caller.orgId, dir, settings, properties) });
  } catch (err) {
    console.error("[hr/admin/escalation-config GET] error:", err);
    return jsonError("Could not load the HR Admin Config.", 500);
  }
}

// ── POST ────────────────────────────────────────────────────────────────────

/** Creates an employee profile in this org for a member who has none (web EC:330-358, org-scoped). */
async function ensureProfile(admin: Admin, orgId: string, e: DirEmployee): Promise<string> {
  if (!e.is_virtual_user) return e.id;
  const parts = e.full_name.trim().split(/\s+/);
  const base = {
    organization_id: orgId,
    user_id: e.user_id,
    first_name: parts[0] || "User",
    last_name: parts.slice(1).join(" ") || "",
    email: e.email,
    department: "Administration",
    designation: "Designated Authority",
    reconciliation_status: "linked",
    is_active: true,
  };
  const codes = [e.employee_code || null, `EMP-${Math.floor(100000 + Math.random() * 900000)}`].filter(Boolean) as string[];
  let lastErr = "";
  for (const code of codes) {
    const { data, error } = await admin.from("employee_profiles").insert({ ...base, employee_code: code }).select("id").single();
    if (!error && data?.id) return data.id as string;
    lastErr = error?.message || "insert failed";
    if (error?.code !== "23505") break; // only retry a duplicate employee code
  }
  throw new Error(`Could not create an employee profile for ${e.full_name}: ${lastErr}`);
}

type Flag = "is_hr_manager_authority" | "is_hr_authority" | "is_director_authority";

/** Sets the flag on exactly `target` among this org's profiles (only rows that change are written). */
async function applyFlag(admin: Admin, dir: DirEmployee[], flag: Flag, target: string[]) {
  const scope = dir.filter((e) => !e.is_virtual_user);
  const current = scope.filter((e) => e[flag]).map((e) => e.id);
  const toUnset = current.filter((id) => !target.includes(id));
  const toSet = target.filter((id) => !current.includes(id));
  const now = new Date().toISOString();
  if (toUnset.length) {
    const { error } = await admin.from("employee_profiles").update({ [flag]: false, updated_at: now }).in("id", toUnset);
    if (error) throw new Error(`${flag} reset: ${error.message}`);
    if (flag === "is_hr_manager_authority") {
      // Web EC:372-375 also clears the legacy "Designated HR Manager" designation.
      await admin
        .from("employee_profiles")
        .update({ designation: "Employee", updated_at: now })
        .in("id", toUnset)
        .eq("designation", "Designated HR Manager");
    }
  }
  if (toSet.length) {
    const { error } = await admin.from("employee_profiles").update({ [flag]: true, updated_at: now }).in("id", toSet);
    if (error) throw new Error(`${flag} set: ${error.message}`);
  }
}

/** Web EC:576-601 — write each level's TAT into this org's categories of that type (l5..l10 cleared). */
async function syncCategorySla(admin: Admin, orgId: string, flowLevels: Record<string, any[]>): Promise<string[]> {
  const warnings: string[] = [];
  for (const [flow, levels] of Object.entries(flowLevels)) {
    const full: Record<string, number | null> = {};
    for (let n = 1; n <= 10; n++) {
      full[`l${n}_sla_days`] = n <= levels.length ? parseSlaTextToDays(levels[n - 1]?.slaText, defaultLevelDays(n)) : null;
    }
    let { error } = await admin.from("hr_ticket_categories").update(full).eq("organization_id", orgId).eq("ticket_type", flow);
    if (error && /l(5|6|7|8|9|10)_sla_days/.test(error.message || "")) {
      // DB without the l5..l10 columns (M/20260917000002) — write l1..l4 only.
      const short = { l1_sla_days: full.l1_sla_days, l2_sla_days: full.l2_sla_days, l3_sla_days: full.l3_sla_days, l4_sla_days: full.l4_sla_days };
      ({ error } = await admin.from("hr_ticket_categories").update(short).eq("organization_id", orgId).eq("ticket_type", flow));
    }
    if (error) {
      console.warn(`[hr/admin/escalation-config] category TAT sync failed for ${flow}:`, error.message);
      warnings.push(`Category TATs for ${flow.replace(/_/g, " ")} could not be updated.`);
    }
  }
  return warnings;
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => null)) as Record<string, any> | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) return jsonError("Invalid request body", 400);

    const caller = await resolveHrAdmin(request, body.organization_id);
    if (isCallerError(caller)) return caller;
    const orgId = caller.orgId;
    const admin = createAdminClient();

    const [dir, settings, properties] = await Promise.all([
      loadOrgDirectory(admin, orgId),
      readSettings(admin, orgId),
      loadOrgProperties(admin, orgId),
    ]);
    const orgPropertyIds = new Set(properties.map((p) => p.id));

    // 1. Validate everything before writing anything.
    const levelsR = sanitizeFlowLevels(body.flow_levels);
    if ("error" in levelsR) return jsonError(levelsR.error, 400);
    const newLevels = levelsR.value;
    const existingLevels = resolvedFlowLevels(settings.flowLevels);
    const levelCount = (flow: string) => (newLevels[flow] || existingLevels[flow] || []).length;

    const assigneesR = sanitizeFlowAssignees(body.flow_assignees, dir, levelCount);
    if ("error" in assigneesR) return jsonError(assigneesR.error, 400);
    const newAssignees = assigneesR.value;

    const rulesR = sanitizePropertyRules(body.flow_assignees_by_property, dir, orgPropertyIds, levelCount);
    if ("error" in rulesR) return jsonError(rulesR.error, 400);
    const newRules = rulesR.value;

    // primary_property_id: omitted = unchanged, null / "" = clear, else a property of this org.
    let primaryPatch: { value: string | null } | null = null;
    if (body.primary_property_id !== undefined) {
      const v = body.primary_property_id;
      if (v === null || v === "") primaryPatch = { value: null };
      else if (typeof v !== "string" || !isUuid(v)) return jsonError("Invalid primary property.", 400);
      else if (!orgPropertyIds.has(v)) return jsonError("The primary property must be a property of this organization.", 400);
      else primaryPatch = { value: v };
    }

    let manualPatch: Record<string, boolean> | null = null;
    if (body.manual_escalation !== undefined && body.manual_escalation !== null) {
      if (typeof body.manual_escalation !== "object" || Array.isArray(body.manual_escalation)) {
        return jsonError("manual_escalation must be an object keyed by ticket type.", 400);
      }
      manualPatch = {};
      for (const [flow, v] of Object.entries(body.manual_escalation as Record<string, unknown>)) {
        if (!(HR_TICKET_TYPES as readonly string[]).includes(flow)) return jsonError(`Unknown ticket type "${flow}".`, 400);
        manualPatch[flow] = v === true;
      }
    }

    const mgrR = pickDesignated(body.hr_manager_profile_ids, dir, "HR Managers");
    if ("error" in mgrR) return jsonError(mgrR.error, 400);
    const headR = pickDesignated(body.hr_head_profile_ids, dir, "HR Heads");
    if ("error" in headR) return jsonError(headR.error, 400);
    const dirR = pickDesignated(body.director_profile_ids, dir, "Directors");
    if ("error" in dirR) return jsonError(dirR.error, 400);

    const touchesConfig =
      Object.keys(newLevels).length > 0 ||
      Object.keys(newAssignees).length > 0 ||
      manualPatch !== null ||
      Object.keys(newRules).length > 0 ||
      primaryPatch !== null;
    const touchesPeople = mgrR.value !== null || headR.value !== null || dirR.value !== null;
    if (!touchesConfig && !touchesPeople) return jsonError("Nothing to save.", 400);

    const warnings: string[] = [];

    // 2. Escalation tree / assignees / toggle → organization_settings (merged per type, web EC:496-547).
    if (touchesConfig) {
      const mergedLevels = { ...settings.flowLevels, ...newLevels };
      const mergedAssignees: Record<string, unknown> = { ...settings.flowAssignees, ...newAssignees };
      // Levels changed without assignees for that type: drop assignee keys past the new last level.
      for (const flow of Object.keys(newLevels)) {
        if (newAssignees[flow]) continue;
        const prev = (settings.flowAssignees[flow] || {}) as Record<string, unknown>;
        const kept: Record<string, unknown> = {};
        Object.entries(prev).forEach(([k, v]) => {
          if (Number(k) >= 1 && Number(k) <= newLevels[flow].length) kept[k] = v;
        });
        mergedAssignees[flow] = kept;
      }
      // Property rules replace per ticket type (web EC:619-623); levels cut without rules sent drop rules past the end.
      const prevRules = (settings.cfg.flow_assignees_by_property || {}) as Record<string, Record<string, unknown>>;
      const mergedRules: Record<string, unknown> = { ...prevRules, ...newRules };
      for (const flow of Object.keys(newLevels)) {
        if (newRules[flow] || !prevRules[flow]) continue;
        const kept: Record<string, unknown> = {};
        Object.entries(prevRules[flow] || {}).forEach(([k, v]) => {
          if (Number(k) >= 1 && Number(k) <= newLevels[flow].length) kept[k] = v;
        });
        mergedRules[flow] = kept;
      }
      const mergedManual: Record<string, boolean> = {};
      Object.entries(settings.manual || {}).forEach(([k, v]) => (mergedManual[k] = v === true));
      if (manualPatch) Object.assign(mergedManual, manualPatch);

      const now = new Date().toISOString();
      const nextCfg = {
        ...settings.cfg,
        flow_assignees: mergedAssignees,
        flow_levels: mergedLevels,
        manual_escalation: mergedManual,
        flow_assignees_by_property: mergedRules,
        primary_property_id: primaryPatch ? primaryPatch.value : settings.cfg.primary_property_id || null,
        updated_at: now,
        updated_by: caller.userId,
      };
      const { error } = await admin.from("organization_settings").upsert(
        {
          organization_id: orgId,
          notification_matrix: { ...settings.matrix, hr_escalation_config: nextCfg },
          hr_escalation_config: nextCfg,
          updated_at: now,
        },
        { onConflict: "organization_id" }
      );
      if (error) {
        console.error("[hr/admin/escalation-config] settings upsert failed:", error.message);
        return jsonError("Could not save the escalation settings. Nothing was changed.", 500);
      }
      invalidateHrConfig(orgId);
    }

    // 3. Designated people → authority flags, this org only.
    if (touchesPeople) {
      try {
        const created = new Map<string, string>(); // one new profile per member, even if picked for several roles
        const ids = async (list: DirEmployee[] | null) => {
          if (!list) return null;
          const out: string[] = [];
          for (const e of list) {
            let pid = created.get(e.id);
            if (!pid) {
              pid = await ensureProfile(admin, orgId, e);
              created.set(e.id, pid);
            }
            out.push(pid);
          }
          return out;
        };
        const [mgrIds, headIds, dirIds] = [await ids(mgrR.value), await ids(headR.value), await ids(dirR.value)];
        // Profiles created above are not in `dir` yet — they start with every flag false, which applyFlag assumes.
        if (mgrIds) await applyFlag(admin, dir, "is_hr_manager_authority", mgrIds);
        if (headIds) await applyFlag(admin, dir, "is_hr_authority", headIds);
        if (dirIds) await applyFlag(admin, dir, "is_director_authority", dirIds);
      } catch (e) {
        console.error("[hr/admin/escalation-config] designated people failed:", e);
        return jsonError(
          touchesConfig
            ? "The escalation tree was saved, but the designated people could not be updated. Please try again."
            : "Could not update the designated people. Please try again.",
          500
        );
      }
    }

    // 4. Category TAT sync for the types whose levels were saved (web EC:549-602, org-scoped as web).
    if (Object.keys(newLevels).length) warnings.push(...(await syncCategorySla(admin, orgId, newLevels)));

    const [freshDir, freshSettings] = await Promise.all([
      touchesPeople ? loadOrgDirectory(admin, orgId) : Promise.resolve(dir),
      touchesConfig ? readSettings(admin, orgId) : Promise.resolve(settings),
    ]);

    return NextResponse.json({
      success: true,
      message: touchesConfig && touchesPeople
        ? "Escalation settings and designated people saved."
        : touchesPeople
          ? "Designated people saved."
          : "Escalation settings saved.",
      ...(warnings.length ? { warnings } : {}),
      data: buildPayload(orgId, freshDir, freshSettings, properties),
    });
  } catch (err) {
    console.error("[hr/admin/escalation-config POST] error:", err);
    return jsonError("Could not save the HR Admin Config.", 500);
  }
}
