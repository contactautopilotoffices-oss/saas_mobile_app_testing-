/**
 * GET /api/hr/categories — active HR ticket categories for the caller's org (plus global default rows with no org).
 * Read only: web's GET also seeds missing defaults; the mobile server never writes (hr.md HR23).
 */
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isCallerError, jsonError, resolveHrCaller } from "@/lib/hr/core";

const cache = new Map<string, { at: number; data: any[] }>();
const CACHE_TTL_MS = 60 * 1000;

export async function GET(request: NextRequest) {
  try {
    const caller = await resolveHrCaller(request, { selector: new URL(request.url).searchParams.get("orgId") });
    if (isCallerError(caller)) return caller;

    const hit = cache.get(caller.orgId);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      return NextResponse.json({ success: true, data: hit.data }, { headers: { "Cache-Control": "private, max-age=60" } });
    }

    const admin = createAdminClient();
    const { data, error } = await admin
      .from("hr_ticket_categories")
      .select("id, organization_id, category_name, sub_category_name, ticket_type, l1_sla_days, is_confidential, is_anonymous")
      .eq("is_active", true)
      .or(`organization_id.eq.${caller.orgId},organization_id.is.null`)
      .order("category_name", { ascending: true });
    if (error) {
      console.error("[hr/categories] error:", error.message);
      return jsonError("Failed to fetch categories", 500);
    }

    // An org's own row wins over a global default with the same type/name/sub-category.
    const rows = (data || []) as any[];
    const key = (r: any) => `${r.ticket_type}|${String(r.category_name).toLowerCase()}|${String(r.sub_category_name || "").toLowerCase()}`;
    const orgKeys = new Set(rows.filter((r) => r.organization_id).map(key));
    const list = rows
      .filter((r) => r.organization_id || !orgKeys.has(key(r)))
      .map(({ organization_id: _org, ...r }) => r);

    cache.set(caller.orgId, { at: Date.now(), data: list });
    return NextResponse.json({ success: true, data: list }, { headers: { "Cache-Control": "private, max-age=60" } });
  } catch (err) {
    console.error("[hr/categories] unexpected error:", err);
    return jsonError("Internal server error", 500);
  }
}
