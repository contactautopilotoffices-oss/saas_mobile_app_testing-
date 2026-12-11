import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/tickets/floors?propertyId=<uuid> | ?propertyIds=<uuid,uuid,...>
 *
 * Distinct ticket floors for the list's floor filter (web /api/tickets/filter-options
 * floors). The app used to download up to 5000 `floor_number` rows and dedupe them on
 * the phone; the same scan now runs here and only the distinct list is returned.
 *
 * Access: property access to every listed property (same as the /api/query scope).
 * Returns { floors: string[] (numeric order), hasUnspecified: boolean }.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;

    const params = request.nextUrl.searchParams;
    const single = params.get("propertyId");
    const propertyIds = Array.from(
      new Set(
        (single ? [single] : (params.get("propertyIds") ?? "").split(","))
          .map((s) => s.trim())
          .filter(Boolean)
      )
    );
    if (propertyIds.length === 0 || propertyIds.some((p) => !UUID_RE.test(p))) {
      return NextResponse.json({ error: "propertyId or propertyIds is required" }, { status: 400 });
    }

    const accesses = await Promise.all(propertyIds.map((p) => getPropertyAccess(userId, p)));
    if (!accesses.every((a) => a.authorized)) {
      return NextResponse.json({ error: "Forbidden: you do not have access to this property" }, { status: 403 });
    }

    const admin = createAdminClient();
    let q: any = admin.from("tickets").select("floor_number");
    q = propertyIds.length === 1 ? q.eq("property_id", propertyIds[0]) : q.in("property_id", propertyIds);
    const { data, error } = await q.limit(5000);
    if (error) {
      console.error("[tickets/floors] error:", error.message);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const rows: { floor_number: number | string | null }[] = data ?? [];
    const isUnset = (v: unknown) => v === null || v === undefined || v === "";
    const floors = Array.from(new Set(rows.map((r) => r.floor_number).filter((v) => !isUnset(v)).map(String))).sort(
      (a, b) => Number(a) - Number(b)
    );

    return NextResponse.json({ floors, hasUnspecified: rows.some((r) => isUnset(r.floor_number)) });
  } catch (error) {
    console.error("[saas-mobile-server] tickets/floors GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
