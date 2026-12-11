/**
 * GET /api/hr/employees — read-only employee directory (web H-T4, app/api/hr/admin/employees GET).
 *
 * Who: HR tier or org super admin of the caller's org only (web shows the directory tab to HR + super admin).
 * What: active employee_profiles of that org (not other orgs, not org-less rows), excluding people whose only
 * membership in the org is a tenant/vendor role. Also the reassign candidate list (rows with user_id).
 */
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isCallerError, jsonError, resolveHrCaller } from "@/lib/hr/core";

const cache = new Map<string, { at: number; data: any[] }>();
const CACHE_TTL_MS = 60 * 1000;

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const caller = await resolveHrCaller(request, { selector: searchParams.get("orgId") });
    if (isCallerError(caller)) return caller;
    if (!caller.isSuperAdmin && !caller.isHr) {
      return jsonError("The employee directory is available to HR and Org Super Admins only.", 403);
    }

    const department = searchParams.get("department");
    const search = searchParams.get("q")?.toLowerCase().trim();

    let rows: any[];
    const hit = cache.get(caller.orgId);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      rows = hit.data;
    } else {
      const admin = createAdminClient();
      const [{ data, error }, { data: mems }] = await Promise.all([
        admin
          .from("employee_profiles")
          .select(
            "id, user_id, employee_code, first_name, last_name, email, phone, department, designation, location, is_active, user:users!employee_profiles_user_id_fkey(id, email, full_name, phone, user_photo_url), reporting_manager:users!reporting_manager_id(id, full_name, email)"
          )
          .eq("organization_id", caller.orgId)
          .or("is_active.eq.true,is_active.is.null")
          .order("first_name", { ascending: true })
          .limit(5000),
        admin.from("organization_memberships").select("user_id, role").eq("organization_id", caller.orgId).eq("is_active", true),
      ]);
      if (error) {
        console.error("[hr/employees] error:", error.message);
        return jsonError("Failed to fetch employee directory", 500);
      }
      const internal = new Set<string>();
      const external = new Set<string>();
      (mems || []).forEach((m: any) => (/tenant|vendor/i.test(String(m.role || "")) ? external : internal).add(m.user_id));

      rows = (data || [])
        .filter((e: any) => !e.user_id || internal.has(e.user_id) || !external.has(e.user_id))
        .map((e: any) => ({
          id: e.id,
          user_id: e.user_id,
          employee_code: e.employee_code || "N/A",
          full_name: `${e.first_name || ""} ${e.last_name || ""}`.trim() || e.user?.full_name || e.email || "Employee",
          email: e.email || e.user?.email || "",
          phone: e.phone || e.user?.phone || "",
          photo_url: e.user?.user_photo_url || null,
          department: e.department || "General",
          designation: e.designation || "Staff",
          location: e.location || "Office",
          reporting_manager_name: e.reporting_manager?.full_name || e.reporting_manager?.email || null,
        }));
      cache.set(caller.orgId, { at: Date.now(), data: rows });
    }

    let filtered = rows;
    if (department && department !== "all") {
      const d = department.toLowerCase();
      filtered = filtered.filter((e) => String(e.department || "").toLowerCase() === d);
    }
    if (search) {
      filtered = filtered.filter((e) =>
        [e.full_name, e.department, e.designation, e.employee_code, e.email].some((v) => String(v || "").toLowerCase().includes(search))
      );
    }
    return NextResponse.json({ success: true, data: filtered }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    console.error("[hr/employees] unexpected error:", err);
    return jsonError("Internal server error", 500);
  }
}
