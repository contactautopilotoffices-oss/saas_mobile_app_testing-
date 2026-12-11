import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { getRequisitionActor, isValidUuid } from "../_lib/requisitionApproval";
import { getCatalogWithSitePrices } from "../_lib/requisitionPricing";

/**
 * GET /api/procurement/pricing?organization_id=&property_id= — the standard item list
 * with site prices for the requisition sheet; same { items } shape as web.
 *
 * Auth (web has none): with property_id, the property must belong to the organization
 * and the caller needs access to it; without it, master admin or an active org member.
 * Web's POST (per-site price override) belongs to the hidden "Site Prices" admin
 * (SHOW_LEGACY_PER_PROPERTY_CONTROLS=false) and is not ported.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const sp = request.nextUrl.searchParams;
    const organizationId = sp.get("organization_id");
    const propertyId = sp.get("property_id");
    if (!organizationId) return NextResponse.json({ error: "organization_id is required" }, { status: 400 });
    if (!isValidUuid(organizationId)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    if (propertyId) {
      if (!isValidUuid(propertyId)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      const [{ data: prop }, access] = await Promise.all([
        admin.from("properties").select("organization_id").eq("id", propertyId).maybeSingle(),
        getPropertyAccess(auth.user.id, propertyId),
      ]);
      if (!prop || prop.organization_id !== organizationId || !access.authorized) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    } else {
      const actor = await getRequisitionActor(admin, auth.user.id, organizationId);
      if (actor.deleted || (!actor.isMasterAdmin && actor.orgRoles.length === 0)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    }

    const items = await getCatalogWithSitePrices(organizationId, propertyId);
    return NextResponse.json({ items });
  } catch (err: any) {
    console.error("[saas-mobile-server] pricing GET error:", err);
    return NextResponse.json({ error: "Internal server error", details: err?.message }, { status: 500 });
  }
}
