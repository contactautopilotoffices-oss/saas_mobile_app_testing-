import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

const STATUSES = ["completed", "processing", "pending", "failed"];
const MAX_LIMIT = 100;

/**
 * GET /api/reports/snag-imports?propertyId=<uuid>&status=all|completed|processing|pending|failed&limit=20&offset=0
 *
 * Snag import history for a property, as web ImportReportsView shows it: status filter,
 * importer name/email, and the summary counts (total imports, snags loaded, successful,
 * failed) over every import matching the filter, not just the loaded page.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const sp = new URL(request.url).searchParams;
    const propertyId = sp.get("propertyId");
    if (!propertyId || propertyId === "undefined" || propertyId === "null") {
      return NextResponse.json({ error: "propertyId is required" }, { status: 400 });
    }
    const status = sp.get("status") || "all";
    if (status !== "all" && !STATUSES.includes(status)) {
      return NextResponse.json({ error: "Unknown status" }, { status: 400 });
    }
    const limit = Math.min(MAX_LIMIT, Math.max(1, Number(sp.get("limit")) || 20));
    const offset = Math.max(0, Number(sp.get("offset")) || 0);

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();

    let pageQuery = admin
      .from("snag_imports")
      .select("id, property_id, filename, total_rows, valid_rows, error_rows, status, created_at, completed_at, imported_by", { count: "exact" })
      .eq("property_id", propertyId)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    let summaryQuery = admin
      .from("snag_imports")
      .select("status, valid_rows")
      .eq("property_id", propertyId)
      .range(0, 9999);
    if (status !== "all") {
      pageQuery = pageQuery.eq("status", status);
      summaryQuery = summaryQuery.eq("status", status);
    }

    const [{ data: rows, error, count }, { data: summaryRows }] = await Promise.all([pageQuery, summaryQuery]);
    if (error) {
      console.error("[saas-mobile-server] snag imports list error:", error);
      return NextResponse.json({ error: "Failed to load import history" }, { status: 500 });
    }

    const list = (rows || []) as any[];
    const userIds = [...new Set(list.map(r => r.imported_by).filter(Boolean))] as string[];
    const usersMap: Record<string, { full_name: string; email: string }> = {};
    if (userIds.length) {
      const { data: users } = await admin.from("users").select("id, full_name, email").in("id", userIds);
      (users || []).forEach((u: any) => { usersMap[u.id] = { full_name: u.full_name || "", email: u.email || "" }; });
    }

    const all = (summaryRows || []) as { status: string | null; valid_rows: number | null }[];
    return NextResponse.json({
      imports: list.map(r => ({
        ...r,
        importer: usersMap[r.imported_by] || { full_name: "Unknown", email: "" },
      })),
      total: count ?? list.length,
      offset,
      limit,
      summary: {
        totalImports: count ?? all.length,
        snagsLoaded: all.reduce((acc, i) => acc + (i.valid_rows || 0), 0),
        completed: all.filter(i => i.status === "completed").length,
        failed: all.filter(i => i.status === "failed").length,
      },
    });
  } catch (error) {
    console.error("[saas-mobile-server] snag imports list API error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
