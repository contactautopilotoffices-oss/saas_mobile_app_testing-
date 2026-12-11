import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

const STATUSES = ["completed", "processing", "pending", "failed"];
const PAGE = 1000;
const MAX_ROWS = 50000;

/**
 * GET /api/reports/snag-imports/export?propertyId=<uuid>&importId=<uuid>
 * GET /api/reports/snag-imports/export?propertyId=<uuid>&status=all|completed|...
 *
 * Rows behind web ImportReportsView's two CSV exports: one import's tickets
 * (handleExportReport), or every import in the current status filter with its tickets
 * (handleExportAllReports). The app builds the CSV with web's columns.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const sp = new URL(request.url).searchParams;
    const propertyId = sp.get("propertyId");
    const importId = sp.get("importId");
    const status = sp.get("status") || "all";
    if (!propertyId || propertyId === "undefined" || propertyId === "null") {
      return NextResponse.json({ error: "propertyId is required" }, { status: 400 });
    }
    if (status !== "all" && !STATUSES.includes(status)) {
      return NextResponse.json({ error: "Unknown status" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();

    // Imports are always read through the property, so an importId from another
    // property returns nothing.
    let importQuery = admin
      .from("snag_imports")
      .select("id, filename, created_at, status")
      .eq("property_id", propertyId)
      .order("created_at", { ascending: false })
      .range(0, 9999);
    if (importId) importQuery = importQuery.eq("id", importId);
    else if (status !== "all") importQuery = importQuery.eq("status", status);

    const { data: imports, error: importError } = await importQuery;
    if (importError) {
      console.error("[saas-mobile-server] snag export imports error:", importError);
      return NextResponse.json({ error: "Failed to load imports" }, { status: 500 });
    }
    if (importId && !(imports || []).length) {
      return NextResponse.json({ error: "Import not found" }, { status: 404 });
    }

    const importIds = (imports || []).map((i: any) => i.id as string);
    const tickets: any[] = [];
    // Chunk the id list so the IN filter stays a sane URL length, and page past the row cap
    for (let i = 0; i < importIds.length && tickets.length < MAX_ROWS; i += 100) {
      const chunk = importIds.slice(i, i + 100);
      for (let from = 0; tickets.length < MAX_ROWS; from += PAGE) {
        const { data, error } = await admin
          .from("tickets")
          .select("id, title, description, category, status, priority, floor_number, location, created_at, import_batch_id, assigned_to, assignee:users!assigned_to(full_name, email)")
          .eq("property_id", propertyId)
          .in("import_batch_id", chunk)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, from + PAGE - 1);
        if (error) {
          console.error("[saas-mobile-server] snag export tickets error:", error);
          return NextResponse.json({ error: "Failed to load tickets" }, { status: 500 });
        }
        tickets.push(...(data || []));
        if (!data || data.length < PAGE) break;
      }
    }

    return NextResponse.json({
      imports: imports || [],
      tickets: tickets.map(t => ({
        id: t.id,
        title: t.title,
        description: t.description,
        category: t.category,
        status: t.status,
        priority: t.priority,
        floor_number: t.floor_number,
        location: t.location,
        created_at: t.created_at,
        import_batch_id: t.import_batch_id,
        assigneeName: (t.assignee as any)?.full_name || null,
      })),
    });
  } catch (error) {
    console.error("[saas-mobile-server] snag export API error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
