import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";

/**
 * GET /api/ppm/activity-logs?propertyId=...&limit=50
 * GET /api/ppm/activity-logs?organizationId=...&limit=50
 * (snake_case property_id / organization_id also accepted)
 *
 * Port of web GET /api/ppm/activity-logs (saas_one commit d980609a): audit_logs
 * rows for PPM schedules (ppm_schedule.created / .updated / .deleted), newest
 * first, formatted for display. Same response shape as web:
 *   { success: true, logs: [{ id, action, raw_action, event_at, event_by,
 *     actor_name, system_name, detail_name, planned_date, details, changes,
 *     task_snapshot }] }
 *
 * Mobile addition: web checks only that the caller is signed in; here the
 * caller needs property access (property scope) or an active membership in
 * the organisation / master admin (organisation scope).
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = request.nextUrl;
    const organizationId = searchParams.get("organizationId") || searchParams.get("organization_id");
    const propertyId = searchParams.get("propertyId") || searchParams.get("property_id");
    const limitParam = parseInt(searchParams.get("limit") || "50", 10);
    const limit = Math.min(Math.max(1, Number.isFinite(limitParam) ? limitParam : 50), 200);

    if (!organizationId && !propertyId) {
      return NextResponse.json({ error: "organization_id or property_id is required" }, { status: 400 });
    }

    const admin = createAdminClient();

    if (propertyId) {
      const access = await getPropertyAccess(auth.user.id, propertyId);
      if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    } else if (organizationId) {
      const [profileRes, orgRes] = await Promise.all([
        admin.from("users").select("is_master_admin").eq("id", auth.user.id).maybeSingle(),
        admin
          .from("organization_memberships")
          .select("role, is_active")
          .eq("user_id", auth.user.id)
          .eq("organization_id", organizationId),
      ]);
      const isMember = (orgRes.data || []).some((m: any) => m.is_active !== false);
      if (!profileRes.data?.is_master_admin && !isMember) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    }

    let query = admin
      .from("audit_logs")
      .select("*")
      .eq("object_type", "ppm_schedule")
      .order("event_at", { ascending: false })
      .limit(limit);

    if (propertyId) {
      query = query.filter("payload->>property_id", "eq", propertyId);
    } else if (organizationId) {
      query = query.filter("payload->>organization_id", "eq", organizationId);
    }

    const { data: rawLogs, error } = await query;
    if (error) {
      console.error("[PPM Activity Logs] fetch error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const logs = (rawLogs || []).map((item: any) => {
      const payload = item.payload || {};
      const actorName =
        payload.created_by_name || payload.updated_by_name || payload.deleted_by_name || "Team Member";

      let actionType = "updated";
      if (String(item.action || "").endsWith(".created")) actionType = "created";
      else if (String(item.action || "").endsWith(".deleted")) actionType = "deleted";

      return {
        id: item.id,
        action: actionType,
        raw_action: item.action,
        event_at: item.event_at,
        event_by: item.event_by,
        actor_name: actorName,
        system_name: payload.system_name || payload.task_snapshot?.system_name || "PPM Task",
        detail_name: payload.detail_name || payload.task_snapshot?.detail_name || null,
        planned_date: payload.planned_date || payload.task_snapshot?.planned_date || null,
        details:
          payload.details ||
          (actionType === "deleted"
            ? "Task deleted from schedule"
            : actionType === "created"
              ? "Task added to schedule"
              : "Task updated"),
        changes: payload.changes || null,
        task_snapshot: payload.task_snapshot || null,
      };
    });

    return NextResponse.json({ success: true, logs });
  } catch (err: any) {
    console.error("[PPM Activity Logs] Error:", err);
    return NextResponse.json({ error: err?.message || "Internal server error" }, { status: 500 });
  }
}
