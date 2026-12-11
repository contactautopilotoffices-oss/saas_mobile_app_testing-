import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";

const ADMIN_ROLES = ["property_admin", "org_admin", "org_super_admin", "master_admin", "ops_super_admin"]; // = web
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
// Missed-slot lookback matches web: 3 days hourly, 7 daily, 28 weekly; one extra day covers
// the IST/UTC boundary. Weekly templates get the long window, everything else the short one.
const HISTORY_DAYS = 8;
const WEEKLY_HISTORY_DAYS = 29;

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const propertyId = request.nextUrl.searchParams.get("propertyId");
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });
    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    const [{ data: templates, error }, { data: members }, { data: property }] = await Promise.all([
      admin
        .from("sop_templates")
        .select("*, items:sop_checklist_items(*)")
        .eq("property_id", propertyId)
        .eq("is_active", true)
        .order("created_at", { ascending: false }),
      admin
        .from("property_memberships")
        .select("user_id, role, users:users!user_id(id, full_name)")
        .eq("property_id", propertyId)
        .eq("is_active", true),
      admin.from("properties").select("organization_id").eq("id", propertyId).maybeSingle(),
    ]);
    if (error) return NextResponse.json({ error: "Failed to fetch checklist data" }, { status: 500 });

    // The app computes missed slots over the last 7 IST days, so it needs every completion in that
    // window (it used to get only the newest 5 per template, which showed false "missed" slots).
    // In-progress runs are always included so an open run is never lost.
    const templateIds = (templates ?? []).map((t: any) => t.id);
    const completionsByTemplate: Record<string, any[]> = {};
    if (templateIds.length > 0) {
      const istNow = new Date(Date.now() + IST_OFFSET_MS);
      const sinceFor = (days: number) => new Date(istNow.getTime() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const since = sinceFor(HISTORY_DAYS);
      const weeklyIds = (templates ?? []).filter((t: any) => t.frequency === "weekly").map((t: any) => t.id);
      // Page through results: hourly checklists can exceed PostgREST's 1000-row cap in a week
      const PAGE = 1000;
      for (let from = 0; ; from += PAGE) {
        const { data: page, error: completionsError } = await admin
          .from("sop_completions")
          .select("*, user:users!completed_by(id, full_name), items:sop_completion_items(*, checked_by_user:users!checked_by(full_name))")
          .in("template_id", templateIds)
          .or(
            weeklyIds.length > 0
              ? `status.eq.in_progress,completion_date.gte.${since},and(template_id.in.(${weeklyIds.join(",")}),completion_date.gte.${sinceFor(WEEKLY_HISTORY_DAYS)})`
              : `status.eq.in_progress,completion_date.gte.${since}`
          )
          .order("created_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, from + PAGE - 1);
        if (completionsError) return NextResponse.json({ error: "Failed to fetch checklist data" }, { status: 500 });
        for (const c of page ?? []) {
          (completionsByTemplate[c.template_id] ??= []).push(c);
        }
        if (!page || page.length < PAGE) break;
      }
    }
    for (const t of templates ?? []) {
      (t as any).completions = completionsByTemplate[(t as any).id] ?? [];
    }

    const propertyMembers = (members ?? [])
      .map((m: any) => ({
        id: m.users?.id || m.user_id,
        full_name: m.users?.full_name || "Unknown",
        role: m.role,
      }))
      .filter((m: any) => m.id);

    // Determine if this user is an admin for this property.
    // Mirrors web SOPDashboard fetchUserRole (saas_one 17b297f5): an elevated org-level role
    // (org/ops super admin, master admin, org admin, owner, admin) wins over the property role;
    // otherwise the property role, then the org role. isAdmin also counts an org-level admin role.
    const normRole = (r: unknown) => String(r ?? "").toLowerCase().replace(/\s+/g, "_");
    let orgRole = "";
    if (property?.organization_id) {
      const { data: orgMems } = await admin
        .from("organization_memberships")
        .select("role, is_active")
        .eq("user_id", auth.user.id)
        .eq("organization_id", property.organization_id);
      const active = (orgMems ?? []).find((m: any) => m.is_active !== false);
      orgRole = normRole(active?.role);
    }
    const isOrgElevated = ["org_super_admin", "ops_super_admin", "master_admin", "org_admin", "owner", "admin"].includes(orgRole);
    const userMembership = (members ?? []).find((m: any) => (m.users?.id || m.user_id) === auth.user!.id);
    const userRole = isOrgElevated
      ? orgRole
      : normRole(userMembership?.role) || orgRole || normRole(access.role);
    const isAdmin =
      ADMIN_ROLES.includes(userRole) ||
      ["org_admin", "org_super_admin", "master_admin", "ops_super_admin"].includes(orgRole);

    // Filter templates: admins see all; others only see templates where
    // assigned_to is empty (open to all) OR their user ID is included.
    // This matches the web app behavior in SOPTemplateManager & SOPCompletionHistory.
    const userId = auth.user.id;
    const filteredTemplates = isAdmin
      ? (templates ?? [])
      : (templates ?? []).filter((t: any) => {
          const assignedTo: string[] = t.assigned_to ?? [];
          return assignedTo.length === 0 || assignedTo.includes(userId);
        });

    return NextResponse.json({
      templates: filteredTemplates,
      propertyMembers,
      organizationId: property?.organization_id ?? null,
    });
  } catch (error) {
    console.error("[saas-mobile-server] checklist GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

