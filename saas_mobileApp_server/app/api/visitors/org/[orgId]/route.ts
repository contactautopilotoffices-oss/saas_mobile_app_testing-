import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";
import { getISTDateBounds } from "@/lib/timezone";
import { UUID_RE, attachCreators, getUserFullName, getVisitorAccess, isOwnVisitor, sanitizeOrTerm } from "../../_lib/vmsShared";

/**
 * Org roles that see the org-wide visitor dashboard. Web mounts VMSOrgVisitorDashboard
 * in OrgAdminDashboard / OrgDashboard / TechDashboard; web's API route itself has no
 * auth check, so this gate is new on the mobile server.
 */
const ORG_VMS_ROLES = new Set(["org_super_admin", "org_admin", "ops_super_admin", "owner", "admin", "tech"]);

/**
 * GET /api/visitors/org/:orgId?status=&date=&customDate=&search=&propertyId=
 * Port of web GET /api/vms/org/[orgId]: visitor logs across all properties of an org
 * (limit 200, with properties(id, name) and creator), stats on the same date/property
 * filters, and the org's active properties for the property filter.
 * `date` may also carry a custom value directly ("YYYY-MM-DD" or "from,to") like
 * GET /api/visitors.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ orgId: string }> }
) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { orgId } = await params;
    if (!orgId || !UUID_RE.test(orgId)) return NextResponse.json({ error: "Invalid orgId" }, { status: 400 });

    const admin = createAdminClient();

    // Access: master admin, or an org-level admin role in this org
    const [{ data: profile }, { data: orgMembership }] = await Promise.all([
      admin.from("users").select("is_master_admin").eq("id", auth.user.id).maybeSingle(),
      admin
        .from("organization_memberships")
        .select("role")
        .eq("user_id", auth.user.id)
        .eq("organization_id", orgId)
        .or("is_active.eq.true,is_active.is.null")
        .maybeSingle(),
    ]);
    const orgRole = String((orgMembership as any)?.role || "").toLowerCase();
    if (!(profile as any)?.is_master_admin && !ORG_VMS_ROLES.has(orgRole)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const sp = request.nextUrl.searchParams;
    const status = sp.get("status") || "all";
    const date = sp.get("date") || "today";
    const customDate = sp.get("customDate") || "";
    const rawSearch = sp.get("search") || "";
    const search = rawSearch ? sanitizeOrTerm(rawSearch) : "";
    const rawPropertyId = sp.get("propertyId") || "";
    if (rawPropertyId && !UUID_RE.test(rawPropertyId)) {
      return NextResponse.json({ error: "Invalid propertyId" }, { status: 400 });
    }
    const propertyId = rawPropertyId;

    let bounds: { start: string; end: string } | null = null;
    if (date && date !== "all" && date !== "all_time") {
      if (["today", "yesterday", "week", "month"].includes(date)) {
        bounds = getISTDateBounds(date as any);
      } else {
        bounds = getISTDateBounds("custom", date === "custom" ? customDate : date);
      }
    }

    let query = admin
      .from("visitor_logs")
      .select("*, properties(id, name)")
      .eq("organization_id", orgId)
      .order("checkin_time", { ascending: false });

    if (status !== "all") query = query.eq("status", status);
    if (propertyId) query = query.eq("property_id", propertyId);
    if (bounds) query = query.gte("checkin_time", bounds.start).lte("checkin_time", bounds.end);
    if (search) {
      const term = `%${search}%`;
      query = query.or(`visitor_id.ilike.${term},name.ilike.${term},mobile.ilike.${term}`);
    }

    const { data, error } = await query.limit(200);
    if (error) {
      console.error("[saas-mobile-server] VMS org visitors error:", error);
      return NextResponse.json({ error: "Failed to fetch visitors" }, { status: 500 });
    }

    const rows: any[] = data ?? [];
    if (rows.length > 0) {
      // can_approve follows the web server approval rule (saas_one app/api/vms/[propertyId]/route.ts:364-374):
      // staff at the visitor's property may approve any visitor there; a host only their own.
      const userId = auth.user.id;
      const propertyIds = [...new Set(rows.map((v) => v.property_id).filter(Boolean))] as string[];
      const [, accessList, callerName] = await Promise.all([
        attachCreators(rows),
        Promise.all(propertyIds.map((pid) => getVisitorAccess(userId, pid))),
        getUserFullName(userId),
      ]);
      const accessByProperty = new Map(propertyIds.map((pid, i) => [pid, accessList[i]]));
      for (const v of rows) {
        const access = accessByProperty.get(v.property_id) ?? "none";
        v.can_approve = access === "staff" || (access === "host" && isOwnVisitor(v, userId, callerName));
      }
    }

    const buildStatsQuery = (q: any) => {
      let next = q;
      if (propertyId) next = next.eq("property_id", propertyId);
      if (bounds) next = next.gte("checkin_time", bounds.start).lte("checkin_time", bounds.end);
      return next;
    };

    const [{ count: totalVisitors }, { count: checkedIn }, { count: checkedOut }, { data: properties }] = await Promise.all([
      buildStatsQuery(admin.from("visitor_logs").select("*", { count: "exact", head: true }).eq("organization_id", orgId)),
      buildStatsQuery(
        admin
          .from("visitor_logs")
          .select("*", { count: "exact", head: true })
          .eq("organization_id", orgId)
          .eq("status", "checked_in")
          .neq("approval_status", "pending")
          .neq("approval_status", "rejected")
      ),
      buildStatsQuery(
        admin.from("visitor_logs").select("*", { count: "exact", head: true }).eq("organization_id", orgId).eq("status", "checked_out")
      ),
      admin.from("properties").select("id, name").eq("organization_id", orgId).eq("is_active", true).order("name"),
    ]);

    return NextResponse.json({
      visitors: rows,
      stats: {
        total_visitors: totalVisitors || 0,
        checked_in: checkedIn || 0,
        checked_out: checkedOut || 0,
      },
      properties: properties || [],
    });
  } catch (error) {
    console.error("[saas-mobile-server] VMS org GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
