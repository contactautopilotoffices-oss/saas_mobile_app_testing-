import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { getRequisitionActor, isRequisitionSubmitter, isValidUuid } from "../../_lib/requisitionApproval";

/**
 * GET /api/procurement/requisitions/budgets — read-only mirror of web (same filters and
 * { budgets } shape). The site sheet reads it for the over-budget warning. Web's
 * POST / DELETE belong to the hidden budget admin (SHOW_LEGACY_PER_PROPERTY_CONTROLS=false)
 * and are not ported.
 *
 * Auth (web has none): a property-scoped read needs property access; an org-wide read
 * needs master admin or a procurement / admin org role.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized", budgets: [] }, { status: 401 });
    }
    const sp = request.nextUrl.searchParams;
    const organizationId = sp.get("organization_id") || sp.get("organizationId");
    const propertyId = sp.get("property_id") || sp.get("propertyId");
    const floorTag = sp.get("floor_tag") || sp.get("floorTag");
    const admin = createAdminClient();

    if (propertyId && propertyId !== "all") {
      const access = await getPropertyAccess(auth.user.id, propertyId);
      if (!access.authorized) return NextResponse.json({ error: "Forbidden", budgets: [] }, { status: 403 });
    } else {
      if (!isValidUuid(organizationId)) {
        return NextResponse.json({ error: "organization_id or property_id is required", budgets: [] }, { status: 400 });
      }
      const actor = await getRequisitionActor(admin, auth.user.id, organizationId);
      if (actor.deleted || !isRequisitionSubmitter(actor)) {
        return NextResponse.json({ error: "Forbidden", budgets: [] }, { status: 403 });
      }
    }

    let query = admin
      .from("property_monthly_requisition_budgets")
      .select(`*, property:properties!property_id(id, name, address, city)`)
      .order("site_name", { ascending: true });
    if (organizationId) query = query.eq("organization_id", organizationId);
    if (propertyId && propertyId !== "all") query = query.eq("property_id", propertyId);
    if (floorTag && floorTag !== "all") query = query.eq("floor_tag", floorTag);

    const { data, error } = await query;
    if (error) {
      console.error("[Requisition Budgets GET Error]:", error);
      return NextResponse.json({ error: error.message, budgets: [] }, { status: 500 });
    }
    return NextResponse.json({ budgets: data || [] });
  } catch (err) {
    console.error("[saas-mobile-server] requisition budgets GET error:", err);
    return NextResponse.json({ error: "Internal server error", budgets: [] }, { status: 500 });
  }
}
