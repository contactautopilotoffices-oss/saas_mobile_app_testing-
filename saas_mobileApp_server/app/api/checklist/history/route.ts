import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { isChecklistAdminRole } from "../_lib";

/**
 * GET /api/checklist/history?propertyId=...&date=YYYY-MM-DD
 * GET /api/checklist/history?propertyId=...&limit=200          (all time, completed only)
 *
 * Backs the history date picker and "All time" toggle (web SOPCompletionHistory loads every
 * completion of the property). /api/checklist only returns the last ~8 days, so older dates
 * and the all-time list come from here. Same template visibility rule as /api/checklist:
 * admins see every template, others only templates open to all or assigned to them.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const sp = request.nextUrl.searchParams;
    const propertyId = sp.get("propertyId");
    const date = sp.get("date");
    const limit = Math.min(Math.max(Number(sp.get("limit") || "200") || 200, 1), 500);
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NextResponse.json({ error: "date must be YYYY-MM-DD" }, { status: 400 });

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    const [{ data: templates }, { data: membership }] = await Promise.all([
      admin.from("sop_templates").select("id, assigned_to").eq("property_id", propertyId).eq("is_active", true),
      admin
        .from("property_memberships")
        .select("role")
        .eq("property_id", propertyId)
        .eq("user_id", auth.user.id)
        .eq("is_active", true)
        .maybeSingle(),
    ]);
    // Same admin rule as GET /api/checklist: property role, then the org-level role from getPropertyAccess
    const isAdmin = isChecklistAdminRole(membership?.role ?? access.role);
    const userId = auth.user.id;
    const visibleIds = (templates ?? [])
      .filter((t: any) => isAdmin || !t.assigned_to || t.assigned_to.length === 0 || t.assigned_to.includes(userId))
      .map((t: any) => t.id);
    if (visibleIds.length === 0) return NextResponse.json({ completions: [] });

    let query = admin
      .from("sop_completions")
      .select("*, user:users!completed_by(id, full_name), items:sop_completion_items(*, checked_by_user:users!checked_by(full_name))")
      .eq("property_id", propertyId)
      .in("template_id", visibleIds);
    if (date) {
      query = query.eq("completion_date", date).order("created_at", { ascending: false }).limit(1000);
    } else {
      query = query
        .eq("status", "completed")
        .order("completion_date", { ascending: false })
        .order("completed_at", { ascending: false })
        .limit(limit);
    }

    const { data, error } = await query;
    if (error) {
      console.error("[saas-mobile-server] checklist history error:", error);
      return NextResponse.json({ error: "Failed to fetch checklist history" }, { status: 500 });
    }
    return NextResponse.json({ completions: data ?? [] });
  } catch (error) {
    console.error("[saas-mobile-server] checklist history GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
