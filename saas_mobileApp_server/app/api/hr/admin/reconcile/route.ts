/**
 * /api/hr/admin/reconcile — Identity Reconciliation (port of web saas_one app/api/hr/admin/reconcile/route.ts).
 *
 *   GET  — the org's employee records vs. its app users: linked / unlinked / pending approval / unmapped users.
 *          Read only: web auto-links on GET; here the proposed matches come back as `suggested_user` and are
 *          written only by POST { action: 'auto_link' }.
 *   POST { action } — auto_link | approve_onboarding | manual_link | relink_profile | unlink_profile |
 *          create_and_link_profile. Linking moves reportees and this org's tickets from the previous user (web).
 *
 * Who: HR tier or org super admin, own org only. App users = internal members of the org (web: every user).
 * Stricter than web: a user already linked to another record can't be linked again until unlinked there.
 */
import { NextRequest, NextResponse } from "next/server";
import {
  type OrgUsers,
  createAdminClient,
  freeEmployeeCode,
  isUuid,
  jsonError,
  likeExact,
  linkedUserIds,
  loadOrgAppUsers,
  loadOrgProfile,
  loadOrgProfiles,
  loadOrgUsers,
  migrateAfterLink,
  phoneDigits,
  requireHrAdmin,
  resolveOrgManager,
  serverError,
  shapeEmployee,
  str,
} from "@/lib/hr/admin";
import { isCallerError } from "@/lib/hr/core";

type Admin = ReturnType<typeof createAdminClient>;

interface Snapshot {
  profiles: any[];
  appUsers: any[];
  orgUsers: OrgUsers;
  /** user id → record anywhere (one HR identity per user). */
  linked: Map<string, { id: string; organization_id: string | null }>;
}

async function loadSnapshot(admin: Admin, orgId: string): Promise<Snapshot> {
  const orgUsers = await loadOrgUsers(admin, orgId);
  const [profiles, appUsers] = await Promise.all([loadOrgProfiles(admin, orgId, orgUsers), loadOrgAppUsers(admin, orgUsers)]);
  const linked = await linkedUserIds(admin, appUsers.map((u) => u.id));
  return { profiles, appUsers, orgUsers, linked };
}

/** Exact email, else exact 10+ digit phone (web GET 85-105), among users with no record anywhere. */
function proposeMatches(s: Snapshot): Map<string, { user: any; match: "email" | "phone" }> {
  const free = s.appUsers.filter((u) => !s.linked.has(u.id));
  const taken = new Set<string>();
  const out = new Map<string, { user: any; match: "email" | "phone" }>();
  for (const p of s.profiles) {
    if (p.user_id || p.reconciliation_status === "unlinked") continue; // web: never re-link a manually unlinked record
    const pEmail = String(p.email || "").toLowerCase().trim();
    const pPhone = phoneDigits(p.phone);
    let hit: { user: any; match: "email" | "phone" } | null = null;
    for (const u of free) {
      if (taken.has(u.id)) continue;
      if (pEmail && String(u.email || "").toLowerCase().trim() === pEmail) {
        hit = { user: u, match: "email" };
        break;
      }
      const uPhone = phoneDigits(u.phone);
      if (!hit && pPhone && uPhone.length >= 10 && uPhone === pPhone) hit = { user: u, match: "phone" };
    }
    if (hit) {
      taken.add(hit.user.id);
      out.set(p.id, hit);
    }
  }
  return out;
}

export async function GET(request: NextRequest) {
  try {
    const caller = await requireHrAdmin(request);
    if (isCallerError(caller)) return caller;
    const admin = createAdminClient();
    const s = await loadSnapshot(admin, caller.orgId);
    const proposals = proposeMatches(s);

    const rows = s.profiles.map((p) => {
      const hit = proposals.get(p.id);
      return {
        ...shapeEmployee(p, p.user_id ? s.orgUsers.internal.get(p.user_id) : undefined),
        suggested_user: hit
          ? { id: hit.user.id, email: hit.user.email ?? null, full_name: hit.user.full_name ?? null, match: hit.match }
          : null,
      };
    });
    const linked = rows.filter((p) => p.user_id);
    const unlinked = rows.filter((p) => !p.user_id);
    const pending = rows.filter((p) => p.reconciliation_status === "pending_approval");
    const mappedEmails = new Set(s.profiles.map((p: any) => String(p.email || "").toLowerCase().trim()).filter(Boolean));
    const unmapped = s.appUsers
      .filter((u) => !s.linked.has(u.id))
      .map((u) => ({
        id: u.id,
        email: u.email ?? null,
        full_name: u.full_name ?? null,
        phone: u.phone ?? null,
        app_role: s.orgUsers.internal.get(u.id) || null,
        has_matching_record: Boolean(u.email && mappedEmails.has(String(u.email).toLowerCase().trim())),
      }))
      .sort((a, b) => String(a.full_name || a.email || "").localeCompare(String(b.full_name || b.email || "")));

    return NextResponse.json(
      {
        success: true,
        summary: {
          total_excel_records: rows.length,
          total_app_users: s.appUsers.length,
          linked_count: linked.length,
          unlinked_count: unlinked.length,
          pending_approval_count: pending.length,
          unmapped_app_users_count: unmapped.length,
          auto_link_candidates: proposals.size,
        },
        data: { all_profiles: rows, linked, unlinked, pending_approval: pending, unmapped_app_users: unmapped },
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err) {
    return serverError("hr/admin/reconcile GET", err);
  }
}

/** The user may be linked to `profileId`: an internal org member with no other record. */
async function checkLinkTarget(admin: Admin, orgId: string, userId: unknown, profileId: string | null): Promise<string | NextResponse> {
  if (!isUuid(userId)) return jsonError("user_id is required", 400);
  const orgUsers = await loadOrgUsers(admin, orgId);
  if (!orgUsers.internal.has(userId)) return jsonError("That app user is not a member of your organization.", 400);
  const { data: u } = await admin.from("users").select("id, deleted_at").eq("id", userId).maybeSingle();
  if (!u || (u as any).deleted_at) return jsonError("App user not found", 404);
  const other = (await linkedUserIds(admin, [userId])).get(userId);
  if (other && other.id !== profileId) {
    return jsonError("This app user is already linked to another employee record. Unlink it there first.", 409);
  }
  return userId;
}

async function linkProfile(admin: Admin, orgId: string, profile: any, userId: string, extra: Record<string, unknown> = {}) {
  const { data: target } = await admin.from("users").select("email, phone").eq("id", userId).maybeSingle();
  const upd: Record<string, unknown> = { user_id: userId, reconciliation_status: "linked", updated_at: new Date().toISOString(), ...extra };
  if ((target as any)?.email) upd.email = (target as any).email;
  if ((target as any)?.phone) upd.phone = (target as any).phone;
  const { data, error } = await admin
    .from("employee_profiles")
    .update(upd)
    .eq("id", profile.id)
    .eq("organization_id", orgId)
    .select("*")
    .single();
  if (error) throw new Error(`link: ${error.message}`);
  await migrateAfterLink(admin, orgId, profile, userId);
  return data;
}

export async function POST(request: NextRequest) {
  try {
    const caller = await requireHrAdmin(request);
    if (isCallerError(caller)) return caller;
    const orgId = caller.orgId;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") return jsonError("Invalid request body", 400);
    const action = body.action;
    const admin = createAdminClient();

    if (action === "auto_link") {
      const s = await loadSnapshot(admin, orgId);
      const proposals = proposeMatches(s);
      let count = 0;
      for (const p of s.profiles) {
        const hit = proposals.get(p.id);
        if (!hit) continue;
        try {
          const extra: Record<string, unknown> = {};
          if (hit.user.email) extra.email = hit.user.email; // web stores the account email on auto-link
          const { error } = await admin
            .from("employee_profiles")
            .update({ user_id: hit.user.id, reconciliation_status: "linked", updated_at: new Date().toISOString(), ...extra })
            .eq("id", p.id)
            .eq("organization_id", orgId)
            .is("user_id", null);
          if (error) throw new Error(error.message);
          count++;
        } catch (e) {
          console.warn("[hr/admin/reconcile] auto-link failed for", p.id, e);
        }
      }
      return NextResponse.json({
        success: true,
        linked_count: count,
        message: count ? `Linked ${count} employee record${count === 1 ? "" : "s"} to app accounts.` : "No new matches to link.",
      });
    }

    if (action === "approve_onboarding" || action === "manual_link" || action === "relink_profile") {
      const profile = await loadOrgProfile(admin, orgId, body.employee_profile_id);
      if (!profile) return jsonError("employee_profile_id and user_id are required", 400);
      const userId = await checkLinkTarget(admin, orgId, body.user_id, profile.id);
      if (userId instanceof NextResponse) return userId;

      const extra: Record<string, unknown> = {};
      if (action === "approve_onboarding" && typeof body.reporting_manager_id === "string" && body.reporting_manager_id) {
        const mgr = await resolveOrgManager(admin, orgId, body.reporting_manager_id, await loadOrgUsers(admin, orgId));
        if (!mgr) return jsonError("The selected reporting manager is not part of your organization.", 400);
        if (mgr.userId === userId) return jsonError("An employee can't report to themselves.", 400);
        extra.reporting_manager_id = mgr.userId;
        extra.reporting_manager_code = mgr.label;
      }
      const updated = await linkProfile(admin, orgId, profile, userId, extra);
      const name = `${profile.first_name || ""} ${profile.last_name || ""}`.trim();
      return NextResponse.json({
        success: true,
        message:
          action === "approve_onboarding"
            ? "Employee onboarding approved and linked successfully"
            : name
              ? `Linked ${name} successfully`
              : "Employee profile linked successfully",
        data: shapeEmployee(updated),
      });
    }

    if (action === "unlink_profile") {
      const profile = await loadOrgProfile(admin, orgId, body.employee_profile_id);
      if (!profile) return jsonError("employee_profile_id is required", 400);
      if (profile.user_id && profile.user_id === caller.userId) {
        return jsonError("You can't unlink your own employee record.", 400);
      }
      const { data, error } = await admin
        .from("employee_profiles")
        .update({ user_id: null, reconciliation_status: "unlinked", updated_at: new Date().toISOString() })
        .eq("id", profile.id)
        .eq("organization_id", orgId)
        .select("*")
        .single();
      if (error) throw new Error(`unlink: ${error.message}`);
      return NextResponse.json({ success: true, message: "Employee profile unlinked successfully", data: shapeEmployee(data) });
    }

    if (action === "create_and_link_profile") {
      const userId = await checkLinkTarget(admin, orgId, body.user_id, null);
      if (userId instanceof NextResponse) return userId;
      const { data: u } = await admin.from("users").select("id, email, phone, full_name").eq("id", userId).maybeSingle();
      if (!u) return jsonError("App user not found", 404);

      const fullName = String((u as any).full_name || String((u as any).email || "").split("@")[0] || "Employee").trim();
      const parts = fullName.split(/\s+/);
      let code = str(body.employee_code, 40) || "";
      if (code) {
        const { data: clash } = await admin
          .from("employee_profiles")
          .select("id")
          .eq("organization_id", orgId)
          .ilike("employee_code", likeExact(code))
          .limit(1);
        if (clash && clash.length) return jsonError(`Employee code '${code}' is already assigned to another employee.`, 400);
      } else {
        code = await freeEmployeeCode(admin, orgId);
      }
      let managerId: string | null = null;
      let managerCode: string | null = null;
      if (typeof body.reporting_manager_id === "string" && body.reporting_manager_id) {
        const mgr = await resolveOrgManager(admin, orgId, body.reporting_manager_id, await loadOrgUsers(admin, orgId));
        if (!mgr) return jsonError("The selected reporting manager is not part of your organization.", 400);
        if (mgr.userId !== userId) {
          managerId = mgr.userId;
          managerCode = mgr.label;
        }
      }

      const { data: created, error } = await admin
        .from("employee_profiles")
        .insert({
          organization_id: orgId,
          user_id: userId,
          employee_code: code,
          first_name: parts[0] || "Employee",
          last_name: parts.slice(1).join(" ") || "",
          email: (u as any).email || null,
          phone: (u as any).phone || null,
          department: str(body.department, 120) || "Operations",
          designation: str(body.designation, 120) || "Executive",
          location: str(body.location, 120) || "Lower Parel",
          reporting_manager_id: managerId,
          reporting_manager_code: managerCode,
          reconciliation_status: "linked",
          is_active: true,
        })
        .select("*")
        .single();
      if (error) {
        console.error("[hr/admin/reconcile] create_and_link failed:", error.message);
        if (error.code === "23505") return jsonError(`Employee code '${code}' is already assigned to another employee.`, 400);
        return jsonError("Could not create the employee record", 500);
      }
      return NextResponse.json({
        success: true,
        message: `Profile created with ECode ${code} and linked to app user`,
        data: shapeEmployee(created),
      });
    }

    return jsonError("Invalid action", 400);
  } catch (err) {
    return serverError("hr/admin/reconcile POST", err);
  }
}
