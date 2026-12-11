import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { getUserProfile } from "@/lib/authorization";

const HO_ROLES = ["org_super_admin", "master_admin", "procurement"];

/**
 * GET /api/procurement/vendor-tickets?propertyId=&organizationId=
 *
 * Web ProcurementVendorTicketsTab reads tickets with needs_vendor_procurement = true straight
 * from Supabase (RLS-scoped), ordered by vendor_tagged_at desc. Mobile uses the admin client,
 * so it scopes explicitly: one property (with property access), or, without a property,
 * the orgs where the caller is org_super_admin / master_admin / procurement, else the
 * properties they belong to.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;
    const propertyId = request.nextUrl.searchParams.get("propertyId");
    const organizationId = request.nextUrl.searchParams.get("organizationId");
    const admin = createAdminClient();

    let query = admin
      .from("tickets")
      .select(
        `
        id, ticket_number, title, description, status, priority, floor_number, location, created_at,
        needs_vendor_procurement, vendor_procurement_status, vendor_procurement_note, vendor_arranged_details,
        vendor_tagged_at, vendor_arranged_at, property_id, organization_id,
        property:properties(id, name),
        creator:users!raised_by(full_name, email),
        tagged_by_user:users!tickets_vendor_tagged_by_fkey(full_name, email)
        `
      )
      .eq("needs_vendor_procurement", true)
      .order("vendor_tagged_at", { ascending: false });

    if (propertyId && propertyId !== "all" && propertyId !== "undefined") {
      const access = await getPropertyAccess(userId, propertyId);
      if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      query = query.eq("property_id", propertyId);
    } else {
      const [profile, { data: orgMemberships }] = await Promise.all([
        getUserProfile(userId),
        admin
          .from("organization_memberships")
          .select("organization_id, role")
          .eq("user_id", userId)
          .or("is_active.eq.true,is_active.is.null"),
      ]);
      let orgIds = (orgMemberships ?? [])
        .filter((m: any) => HO_ROLES.includes(String(m.role || "").toLowerCase()))
        .map((m: any) => String(m.organization_id));
      if (profile?.is_master_admin && organizationId) orgIds.push(organizationId);
      if (organizationId) orgIds = orgIds.filter((id) => id === organizationId);

      if (orgIds.length > 0) {
        query = query.in("organization_id", Array.from(new Set(orgIds)));
      } else {
        const { data: propMemberships } = await admin
          .from("property_memberships")
          .select("property_id")
          .eq("user_id", userId)
          .or("is_active.eq.true,is_active.is.null");
        const propertyIds = (propMemberships ?? []).map((m: any) => String(m.property_id));
        if (propertyIds.length === 0) return NextResponse.json([]);
        query = query.in("property_id", propertyIds);
      }
    }

    const { data, error } = await query;
    if (error) {
      console.error("[procurement/vendor-tickets] GET error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const one = (v: any) => (Array.isArray(v) ? v[0] : v);
    return NextResponse.json(
      (data ?? []).map((t: any) => ({
        ...t,
        property: one(t.property),
        creator: one(t.creator),
        tagged_by_user: one(t.tagged_by_user),
      }))
    );
  } catch (error) {
    console.error("[procurement/vendor-tickets] GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
