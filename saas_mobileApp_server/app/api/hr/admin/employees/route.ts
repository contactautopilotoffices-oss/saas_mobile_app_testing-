/**
 * /api/hr/admin/employees — HR Employee Directory admin (port of web saas_one app/api/hr/admin/employees/route.ts).
 *
 *   GET    — the org's employee records + org members without a record (for "link existing user") + departments
 *   POST   — onboard an employee; optionally creates the app login (auth admin API) + membership, as web
 *   PATCH  — edit a record; a manager change re-assigns the employee's open L1 grievances to the new manager (web)
 *   DELETE ?id= — hard delete of the HR record only (web); the app account and memberships stay
 *
 * Who: HR tier or org super admin, own org only (lib/hr/admin requireHrAdmin). Never other orgs' rows,
 * never tenant/vendor-linked rows. See lib/hr/admin.ts for where this is stricter than web.
 */
import { randomBytes } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  type OrgUsers,
  L1_SYNC_STATUSES,
  PROFILE_SELECT,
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
  phoneDigits,
  requireHrAdmin,
  resolveDepartment,
  resolveOrgManager,
  serverError,
  shapeEmployee,
  str,
} from "@/lib/hr/admin";
import { isCallerError } from "@/lib/hr/core";

const NO_STORE = { "Cache-Control": "private, no-store" };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Roles web lets HR give a new app account an org membership for (web POST 584-588). */
const MEMBERSHIP_ROLES = ["org_super_admin", "hr", "hr_head"];

function assignableRoles(isSuperAdmin: boolean): string[] {
  // Stricter than web: only an org super admin may create another org super admin.
  return isSuperAdmin ? ["staff", "hr", "hr_head", "org_super_admin"] : ["staff", "hr", "hr_head"];
}

// ── GET ─────────────────────────────────────────────────────────────────────

export async function GET(request: NextRequest) {
  try {
    const caller = await requireHrAdmin(request);
    if (isCallerError(caller)) return caller;
    const admin = createAdminClient();
    const orgUsers = await loadOrgUsers(admin, caller.orgId);
    const [profiles, appUsers, deptRes] = await Promise.all([
      loadOrgProfiles(admin, caller.orgId, orgUsers),
      loadOrgAppUsers(admin, orgUsers),
      admin.from("departments").select("id, name, code").eq("is_active", true).order("name"),
    ]);

    const employees = profiles.map((p) => shapeEmployee(p, p.user_id ? orgUsers.internal.get(p.user_id) : undefined));

    // Org members without an employee record (in any org), not matching a record by email (web 163-171).
    const linked = await linkedUserIds(admin, appUsers.map((u) => u.id));
    const emails = new Set(profiles.map((p: any) => String(p.email || "").toLowerCase().trim()).filter(Boolean));
    const unlinkedUsers = appUsers
      .filter((u) => !linked.has(u.id) && (!u.email || !emails.has(String(u.email).toLowerCase().trim())))
      .map((u) => ({ id: u.id, email: u.email ?? null, full_name: u.full_name ?? null, phone: u.phone ?? null, app_role: orgUsers.internal.get(u.id) || null }))
      .sort((a, b) => String(a.full_name || a.email || "").localeCompare(String(b.full_name || b.email || "")));

    return NextResponse.json(
      {
        success: true,
        data: employees,
        unlinked_users: unlinkedUsers,
        departments: deptRes.data || [],
        assignable_roles: assignableRoles(caller.isSuperAdmin),
        viewer: {
          user_id: caller.userId,
          organization_id: caller.orgId,
          is_super_admin: caller.isSuperAdmin,
          is_hr: caller.isHr,
          is_director: caller.isDirector,
        },
      },
      { headers: NO_STORE }
    );
  } catch (err) {
    return serverError("hr/admin/employees GET", err);
  }
}

// ── POST (create) ───────────────────────────────────────────────────────────

/** An existing, non-deleted user by exact email, else by a unique 10-digit phone match (web 495-524). */
async function findExistingUser(admin: ReturnType<typeof createAdminClient>, email: string, phone: string): Promise<string | null> {
  if (email) {
    const { data } = await admin.from("users").select("id").ilike("email", likeExact(email)).is("deleted_at", null).limit(2);
    if (data && data.length === 1) return (data[0] as any).id;
  }
  const digits = phoneDigits(phone).slice(-10);
  if (digits.length >= 10) {
    const { data } = await admin.from("users").select("id").ilike("phone", `%${digits}%`).is("deleted_at", null).limit(2);
    if (data && data.length === 1) return (data[0] as any).id;
  }
  return null;
}

export async function POST(request: NextRequest) {
  try {
    const caller = await requireHrAdmin(request);
    if (isCallerError(caller)) return caller;
    const orgId = caller.orgId;

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") return jsonError("Invalid request body", 400);

    const email = (str(body.email, 254) || "").toLowerCase();
    const firstName = str(body.first_name, 100) || "";
    const lastName = str(body.last_name, 100) || "";
    const phone = str(body.contact_number, 30) || str(body.phone, 30) || "";
    if (!firstName || !lastName || !email) {
      return jsonError("First name, last name, and email are required", 400);
    }
    if (!EMAIL_RE.test(email)) return jsonError("Enter a valid email address", 400);

    const createAccount = body.create_app_account === true;
    const role = str(body.role, 40) || "staff";
    if (createAccount && !assignableRoles(caller.isSuperAdmin).includes(role)) {
      return jsonError(
        role === "org_super_admin" ? "Only an Org Super Admin can create another Org Super Admin." : "Invalid role",
        403
      );
    }

    const admin = createAdminClient();
    const orgUsers = await loadOrgUsers(admin, orgId);

    // 1. Target app user: the chosen org member, else an existing account by email / phone (web 492-524).
    let targetUserId: string | null = null;
    if (body.user_id !== undefined && body.user_id !== null && body.user_id !== "") {
      if (!isUuid(body.user_id) || !orgUsers.internal.has(body.user_id)) {
        return jsonError("That app user is not a member of your organization.", 400);
      }
      targetUserId = body.user_id;
    } else {
      targetUserId = await findExistingUser(admin, email, phone);
    }
    if (targetUserId && orgUsers.excluded.has(targetUserId)) {
      return jsonError("This person has a tenant or vendor account and can't be added to the HR directory.", 400);
    }

    // A user holds one HR identity: refuse to attach a record when they already have one in another org.
    if (targetUserId) {
      const existing = (await linkedUserIds(admin, [targetUserId])).get(targetUserId);
      if (existing && existing.organization_id !== orgId) {
        return jsonError("This person already has an employee record in another organization.", 409);
      }
    }

    // 2. App account (web 542-609).
    let accountCreated = false;
    const fullName = `${firstName} ${lastName}`.trim();
    if (createAccount && !targetUserId) {
      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email,
        password: `Pa${randomBytes(12).toString("base64url")}!9`,
        email_confirm: true,
        user_metadata: { full_name: fullName, username: email.split("@")[0], organization_id: orgId },
      });
      if (createErr) {
        if (/already (been )?registered|already exists/i.test(createErr.message)) {
          targetUserId = await findExistingUser(admin, email, "");
        } else {
          console.error("[hr/admin/employees] createUser failed:", createErr.message);
          return jsonError("Could not create the app account. Check the email and try again.", 500);
        }
      } else if (created?.user) {
        targetUserId = created.user.id;
        accountCreated = true;
      }
    }

    let message: string | undefined;
    if (targetUserId) {
      const isMember = orgUsers.internal.has(targetUserId);
      if (createAccount && (accountCreated || isMember)) {
        // Web approves the account and fills the name/phone.
        const { error } = await admin
          .from("users")
          .update({ full_name: fullName, phone: phone || null, onboarding_completed: true, is_approved: true, approval_status: "approved" })
          .eq("id", targetUserId);
        if (error) console.warn("[hr/admin/employees] users update failed:", error.message);
      } else {
        // Only fill blanks (web 596-609).
        const { data: u } = await admin.from("users").select("full_name, phone").eq("id", targetUserId).maybeSingle();
        const upd: Record<string, unknown> = {};
        if (u && (!(u as any).full_name || String((u as any).full_name).trim() === firstName)) upd.full_name = fullName;
        if (u && !(u as any).phone && phone) upd.phone = phone;
        if (Object.keys(upd).length) await admin.from("users").update(upd).eq("id", targetUserId);
      }

      // Org membership for HR / super admin roles (web 584-588). Stricter: never changes an existing membership.
      if (createAccount && MEMBERSHIP_ROLES.includes(role)) {
        const { data: mem } = await admin
          .from("organization_memberships")
          .select("user_id, role")
          .eq("organization_id", orgId)
          .eq("user_id", targetUserId)
          .maybeSingle();
        if (!mem) {
          const { error } = await admin
            .from("organization_memberships")
            .insert({ organization_id: orgId, user_id: targetUserId, role, is_active: true });
          if (error) {
            console.warn("[hr/admin/employees] membership insert failed:", error.message);
            message = "Employee saved, but the app role could not be assigned.";
          }
        } else if ((mem as any).role !== role) {
          message = `Employee saved. Their existing app role (${(mem as any).role}) was kept.`;
        }
      }
    }

    // 3. Manager (must be a user of this org) and department.
    let managerId: string | null = null;
    let managerCode: string | null = null;
    const mgrRef = body.reporting_manager_id;
    if (typeof mgrRef === "string" && mgrRef) {
      const mgr = await resolveOrgManager(admin, orgId, mgrRef, orgUsers);
      if (!mgr) return jsonError("The selected reporting manager is not part of your organization.", 400);
      if (targetUserId && mgr.userId === targetUserId) return jsonError("An employee can't report to themselves.", 400);
      managerId = mgr.userId;
      managerCode = mgr.label || null;
    }
    const dept = await resolveDepartment(admin, str(body.department, 120), typeof body.department_id === "string" ? body.department_id : null);

    // 4. Employee code (unique per org).
    let code = str(body.employee_code, 40) || "";
    if (!code) code = await freeEmployeeCode(admin, orgId);

    // 5. Existing record of this org by user, email or code → update, else insert (web 657-728, org-scoped).
    let existing: any = null;
    if (targetUserId) {
      const { data } = await admin.from("employee_profiles").select("id").eq("organization_id", orgId).eq("user_id", targetUserId).limit(1);
      existing = (data || [])[0] || null;
    }
    if (!existing) {
      const { data } = await admin.from("employee_profiles").select("id, user_id").eq("organization_id", orgId).ilike("email", likeExact(email)).limit(1);
      const row = (data || [])[0] as any;
      if (row && (!row.user_id || !targetUserId || row.user_id === targetUserId)) existing = row;
      else if (row) return jsonError("Another employee record already uses this email.", 409);
    }
    const { data: codeRows } = await admin
      .from("employee_profiles")
      .select("id")
      .eq("organization_id", orgId)
      .ilike("employee_code", likeExact(code))
      .limit(1);
    const codeRow = (codeRows || [])[0] as any;
    if (codeRow && (!existing || codeRow.id !== existing.id)) {
      if (!existing && !str(body.employee_code, 40)) code = await freeEmployeeCode(admin, orgId);
      else return jsonError(`Employee code '${code}' is already assigned to another employee.`, 400);
    }

    const fields: Record<string, unknown> = {
      organization_id: orgId,
      user_id: targetUserId,
      employee_code: code,
      first_name: firstName,
      last_name: lastName,
      department: dept.name || "Operations",
      designation: str(body.designation, 120) || "Executive",
      email,
      phone: phone || null,
      location: str(body.location, 120) || "Lower Parel",
      reporting_manager_id: managerId,
      reporting_manager_code: managerCode,
      reconciliation_status: targetUserId ? "linked" : "unlinked",
      is_active: true,
      updated_at: new Date().toISOString(),
    };
    if (dept.id) fields.department_id = dept.id;

    const saved = existing
      ? await admin.from("employee_profiles").update(fields).eq("id", existing.id).eq("organization_id", orgId).select(PROFILE_SELECT).single()
      : await admin.from("employee_profiles").insert(fields).select(PROFILE_SELECT).single();
    if (saved.error) {
      console.error("[hr/admin/employees] save failed:", saved.error.message);
      if (saved.error.code === "23505") return jsonError(`Employee code '${code}' is already assigned to another employee.`, 400);
      return jsonError("Could not save the employee record", 500);
    }

    return NextResponse.json({
      success: true,
      data: shapeEmployee(saved.data, targetUserId ? orgUsers.internal.get(targetUserId) || (MEMBERSHIP_ROLES.includes(role) && createAccount ? role : undefined) : undefined),
      is_linked: Boolean(targetUserId),
      user_id: targetUserId,
      account_created: accountCreated,
      message,
    });
  } catch (err) {
    return serverError("hr/admin/employees POST", err);
  }
}

// ── PATCH (edit) ────────────────────────────────────────────────────────────

/** A record of this org by profile id, or by the linked user id; an org member with no record gets one (web 222-273). */
async function loadOrCreateTarget(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
  targetId: string,
  orgUsers: OrgUsers,
  body: Record<string, unknown>
): Promise<any | NextResponse> {
  const byId = await loadOrgProfile(admin, orgId, targetId);
  if (byId) return byId;
  const { data: byUser } = await admin.from("employee_profiles").select("*").eq("organization_id", orgId).eq("user_id", targetId).limit(1);
  if (byUser && byUser[0]) return byUser[0];

  if (!orgUsers.internal.has(targetId)) return jsonError("Employee not found", 404);
  const elsewhere = (await linkedUserIds(admin, [targetId])).get(targetId);
  if (elsewhere) return jsonError("This person already has an employee record in another organization.", 409);
  const { data: u } = await admin.from("users").select("id, email, full_name, phone").eq("id", targetId).maybeSingle();
  if (!u) return jsonError("Employee not found", 404);
  const name = String((u as any).full_name || String((u as any).email || "").split("@")[0] || "Employee").trim();
  const parts = name.split(/\s+/);
  const { data: created, error } = await admin
    .from("employee_profiles")
    .insert({
      organization_id: orgId,
      user_id: targetId,
      employee_code: str(body.employee_code, 40) || (await freeEmployeeCode(admin, orgId)),
      first_name: str(body.first_name, 100) || parts[0] || "Employee",
      last_name: str(body.last_name, 100) || parts.slice(1).join(" ") || "",
      department: str(body.department, 120) || "Operations",
      designation: str(body.designation, 120) || "Staff",
      email: (u as any).email || null,
      phone: (u as any).phone || null,
      reconciliation_status: "linked",
      is_active: true,
    })
    .select("*")
    .single();
  if (error) {
    console.error("[hr/admin/employees] create-on-edit failed:", error.message);
    return jsonError("Could not create the employee record", 500);
  }
  return created;
}

export async function PATCH(request: NextRequest) {
  try {
    const caller = await requireHrAdmin(request);
    if (isCallerError(caller)) return caller;
    const orgId = caller.orgId;

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") return jsonError("Invalid request body", 400);
    const targetId = body.employee_id ?? body.id;
    if (!isUuid(targetId)) return jsonError("employee_id is required", 400);

    const admin = createAdminClient();
    const orgUsers = await loadOrgUsers(admin, orgId);
    const target = await loadOrCreateTarget(admin, orgId, targetId, orgUsers, body);
    if (target instanceof NextResponse) return target;
    if (target.user_id && orgUsers.excluded.has(target.user_id)) return jsonError("Employee not found", 404);

    const upd: Record<string, unknown> = { updated_at: new Date().toISOString() };

    // Code: non-empty, unique in the org (web 275-291).
    if (body.employee_code !== undefined && body.employee_code !== null) {
      const code = str(body.employee_code, 40) || "";
      if (!code) return jsonError("Employee code cannot be empty", 400);
      const { data: clash } = await admin
        .from("employee_profiles")
        .select("id")
        .eq("organization_id", orgId)
        .neq("id", target.id)
        .ilike("employee_code", likeExact(code))
        .limit(1);
      if (clash && clash.length) return jsonError(`Employee code '${code}' is already assigned to another employee.`, 400);
      upd.employee_code = code;
    }
    if (body.first_name !== undefined) {
      const v = str(body.first_name, 100) || "";
      if (!v) return jsonError("First name cannot be empty", 400);
      upd.first_name = v;
    }
    if (body.last_name !== undefined) {
      const v = str(body.last_name, 100);
      if (v === undefined || !v) return jsonError("Last name cannot be empty", 400);
      upd.last_name = v;
    }
    if (body.email !== undefined) {
      const v = (str(body.email, 254) || "").toLowerCase();
      if (v && !EMAIL_RE.test(v)) return jsonError("Enter a valid email address", 400);
      upd.email = v || null;
    }
    if (body.phone !== undefined || body.contact_number !== undefined) {
      upd.phone = str(body.phone ?? body.contact_number, 30) || null;
    }
    if (body.department !== undefined || body.department_id !== undefined) {
      const dept = await resolveDepartment(
        admin,
        str(body.department, 120),
        typeof body.department_id === "string" ? body.department_id : null
      );
      if (dept.name !== undefined) upd.department = dept.name;
      if (body.department_id !== undefined || dept.id) upd.department_id = dept.id || null;
    }
    if (body.designation !== undefined) upd.designation = str(body.designation, 120) || null;
    if (body.location !== undefined) upd.location = str(body.location, 120) || null;

    // Manager (web 293-339, 382-385): must be a user of this org; an org member with no record gets one.
    let newManagerId: string | null | undefined;
    if (body.reporting_manager_id !== undefined) {
      const ref = body.reporting_manager_id;
      if (!ref) {
        newManagerId = null;
        upd.reporting_manager_id = null;
        upd.reporting_manager_code = "Unassigned";
      } else {
        if (typeof ref !== "string") return jsonError("Invalid reporting manager", 400);
        const mgr = await resolveOrgManager(admin, orgId, ref, orgUsers);
        if (!mgr) return jsonError("The selected reporting manager is not part of your organization.", 400);
        if (mgr.userId === target.user_id) return jsonError("An employee can't report to themselves.", 400);
        newManagerId = mgr.userId;
        upd.reporting_manager_id = mgr.userId;
        upd.reporting_manager_code = mgr.label;
        if (mgr.profileMissing && mgr.user && !(await linkedUserIds(admin, [mgr.userId])).has(mgr.userId)) {
          const parts = String(mgr.user.full_name || String(mgr.user.email || "").split("@")[0] || "Manager").trim().split(/\s+/);
          const { error } = await admin.from("employee_profiles").insert({
            organization_id: orgId,
            user_id: mgr.userId,
            employee_code: await freeEmployeeCode(admin, orgId),
            first_name: parts[0] || "Manager",
            last_name: parts.slice(1).join(" ") || "",
            department: "Operations",
            designation: "Manager",
            email: mgr.user.email || null,
            phone: mgr.user.phone || null,
            reconciliation_status: "linked",
            is_active: true,
          });
          if (error) console.warn("[hr/admin/employees] manager profile create failed:", error.message);
        }
      }
    }
    if (body.alternate_manager_id !== undefined) {
      const ref = body.alternate_manager_id;
      if (!ref) upd.alternate_manager_id = null;
      else {
        if (typeof ref !== "string") return jsonError("Invalid alternate manager", 400);
        const alt = await resolveOrgManager(admin, orgId, ref, orgUsers);
        if (!alt) return jsonError("The selected alternate manager is not part of your organization.", 400);
        upd.alternate_manager_id = alt.userId;
      }
    }

    const { data: updated, error: updErr } = await admin
      .from("employee_profiles")
      .update(upd)
      .eq("id", target.id)
      .eq("organization_id", orgId)
      .select(PROFILE_SELECT)
      .single();
    if (updErr) {
      console.error("[hr/admin/employees] update failed:", updErr.message);
      if (updErr.code === "23505") return jsonError("That employee code is already in use.", 400);
      return jsonError("Failed to update employee information", 500);
    }

    // Keep the linked app user's name / phone in sync (web 404-422).
    if (target.user_id) {
      const userUpd: Record<string, unknown> = {};
      if (body.first_name !== undefined || body.last_name !== undefined) {
        const combined = `${(upd.first_name as string) ?? target.first_name ?? ""} ${(upd.last_name as string) ?? target.last_name ?? ""}`.trim();
        if (combined) userUpd.full_name = combined;
      }
      if (typeof upd.phone === "string" && upd.phone) userUpd.phone = upd.phone;
      if (Object.keys(userUpd).length) {
        userUpd.updated_at = new Date().toISOString();
        const { error } = await admin.from("users").update(userUpd).eq("id", target.user_id);
        if (error) console.warn("[hr/admin/employees] users sync failed:", error.message);
      }
    }

    // Open L1 grievances raised by this employee follow the new manager (web 424-452), this org only.
    let synced = 0;
    if (body.sync_open_tickets !== false && newManagerId && target.user_id) {
      const { data: open } = await admin
        .from("hr_tickets")
        .select("id")
        .eq("organization_id", orgId)
        .eq("raised_by_user_id", target.user_id)
        .eq("current_level", 1)
        .eq("ticket_type", "grievance")
        .eq("is_anonymous", false)
        .eq("is_confidential", false)
        .in("status", L1_SYNC_STATUSES);
      const ids = (open || []).map((t: any) => t.id);
      if (ids.length) {
        const { error } = await admin
          .from("hr_tickets")
          .update({ assigned_to_user_id: newManagerId, updated_at: new Date().toISOString() })
          .in("id", ids)
          .eq("organization_id", orgId);
        if (error) console.warn("[hr/admin/employees] L1 sync failed:", error.message);
        else synced = ids.length;
      }
    }

    return NextResponse.json({
      success: true,
      data: shapeEmployee(updated, updated?.user_id ? orgUsers.internal.get(updated.user_id) : undefined),
      synced_tickets_count: synced,
    });
  } catch (err) {
    return serverError("hr/admin/employees PATCH", err);
  }
}

// ── DELETE ──────────────────────────────────────────────────────────────────

export async function DELETE(request: NextRequest) {
  try {
    const caller = await requireHrAdmin(request);
    if (isCallerError(caller)) return caller;
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id") || searchParams.get("employee_id");
    if (!isUuid(id)) return jsonError("Employee ID is required", 400);

    const admin = createAdminClient();
    const profile = await loadOrgProfile(admin, caller.orgId, id);
    if (!profile) return jsonError("Employee not found", 404);
    if (profile.user_id && profile.user_id === caller.userId) {
      return jsonError("You can't remove your own employee record.", 400);
    }

    // Soft delete (web 54fbcddd, app/api/hr/admin/employees/route.ts): keep the record intact for
    // historical tickets, leave logs and audits. The list already hides is_active = false.
    const { error } = await admin
      .from("employee_profiles")
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("organization_id", caller.orgId);
    if (error) {
      console.error("[hr/admin/employees] soft delete failed:", error.message);
      return jsonError("Could not remove the employee record", 500);
    }
    return NextResponse.json({ success: true, message: "Employee profile soft-deleted successfully" });
  } catch (err) {
    return serverError("hr/admin/employees DELETE", err);
  }
}
