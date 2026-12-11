import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { canManageOrganization, canManageProperty } from "@/lib/authorization";
import { checkVendorAdmin, checkVendorInScope } from "../../_vendorShared";

type Ctx = { params: Promise<{ vendorId: string }> };

/**
 * Vendor ↔ property assignments — port of web
 * POST/DELETE /api/vendors/maintenance/[vendorId]/properties
 * (VendorManagement.tsx togglePropertyAssignment).
 *
 * Web exposes the toggles only in the org-wide Vendors view (org admins) and
 * its route only checks the session. Mobile is per-property, so the rule is:
 *  - the caller can manage vendors at the current property (checkVendorAdmin)
 *    and the vendor is in scope there (checkVendorInScope);
 *  - the target property belongs to the vendor's organization;
 *  - the caller can manage the target property (canManageProperty: property
 *    admin / manager, MST, org admin, master admin).
 *
 * `propertyId` (query or body) is the property the caller is working in;
 * `property_id` (body or query) is the property being assigned / removed.
 */

/** Properties of the vendor's organization the caller can manage, with an `assigned` flag. */
async function listAssignableProperties(userId: string, organizationId: string, vendorId: string) {
  const admin = createAdminClient();
  const [{ data: properties }, { data: assignments }] = await Promise.all([
    admin.from("properties").select("id, name").eq("organization_id", organizationId).order("name", { ascending: true }),
    admin.from("vendor_property_assignments").select("property_id").eq("vendor_id", vendorId),
  ]);
  const assigned = new Set(((assignments || []) as any[]).map((a) => a.property_id));
  let rows = ((properties || []) as any[]).map((p) => ({ id: p.id, name: p.name, assigned: assigned.has(p.id) }));

  if (!(await canManageOrganization(userId, organizationId))) {
    const allowed = await Promise.all(rows.map((p) => canManageProperty(userId, p.id)));
    rows = rows.filter((_, i) => allowed[i]);
  }
  return rows;
}

async function checkTarget(userId: string, organizationId: string, targetPropertyId: string) {
  const admin = createAdminClient();
  const { data: target } = await admin
    .from("properties")
    .select("id, organization_id")
    .eq("id", targetPropertyId)
    .maybeSingle();
  if (!target || target.organization_id !== organizationId) {
    return NextResponse.json({ error: "Property is not in the vendor's organization" }, { status: 403 });
  }
  if (!(await canManageOrganization(userId, organizationId)) && !(await canManageProperty(userId, targetPropertyId))) {
    return NextResponse.json({ error: "You can't manage vendors at that property" }, { status: 403 });
  }
  return null;
}

/** GET /api/ppm/vendors/[vendorId]/properties?propertyId= — assignable properties. */
export async function GET(request: NextRequest, context: Ctx) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { vendorId } = await context.params;
    const propertyId = request.nextUrl.searchParams.get("propertyId");

    const denied = await checkVendorAdmin(auth.user.id, propertyId);
    if (denied) return denied;
    const scope = await checkVendorInScope(auth.user.id, propertyId as string, vendorId);
    if ("response" in scope) return scope.response;

    const properties = await listAssignableProperties(auth.user.id, scope.vendor.organization_id, vendorId);
    return NextResponse.json({ success: true, properties });
  } catch (err) {
    console.error("[saas-mobile-server] ppm vendor properties GET error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

async function readIds(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const q = request.nextUrl.searchParams;
  return {
    propertyId: (q.get("propertyId") || body?.propertyId || null) as string | null,
    targetId: (body?.property_id || q.get("property_id") || null) as string | null,
  };
}

/** POST /api/ppm/vendors/[vendorId]/properties — assign the vendor to property_id. */
export async function POST(request: NextRequest, context: Ctx) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { vendorId } = await context.params;
    const { propertyId, targetId } = await readIds(request);
    if (!targetId) return NextResponse.json({ error: "property_id required" }, { status: 400 });

    const denied = await checkVendorAdmin(auth.user.id, propertyId);
    if (denied) return denied;
    const scope = await checkVendorInScope(auth.user.id, propertyId as string, vendorId);
    if ("response" in scope) return scope.response;
    const targetDenied = await checkTarget(auth.user.id, scope.vendor.organization_id, targetId);
    if (targetDenied) return targetDenied;

    const admin = createAdminClient();
    const { error } = await admin
      .from("vendor_property_assignments")
      .insert({ vendor_id: vendorId, property_id: targetId });
    if (error && error.code !== "23505") {
      // 23505 = already assigned (same as web)
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("[saas-mobile-server] ppm vendor properties POST error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/** DELETE /api/ppm/vendors/[vendorId]/properties?propertyId=&property_id= — remove an assignment. */
export async function DELETE(request: NextRequest, context: Ctx) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { vendorId } = await context.params;
    const { propertyId, targetId } = await readIds(request);
    if (!targetId) return NextResponse.json({ error: "property_id required" }, { status: 400 });

    const denied = await checkVendorAdmin(auth.user.id, propertyId);
    if (denied) return denied;
    const scope = await checkVendorInScope(auth.user.id, propertyId as string, vendorId);
    if ("response" in scope) return scope.response;
    const targetDenied = await checkTarget(auth.user.id, scope.vendor.organization_id, targetId);
    if (targetDenied) return targetDenied;

    const admin = createAdminClient();
    const { error } = await admin
      .from("vendor_property_assignments")
      .delete()
      .eq("vendor_id", vendorId)
      .eq("property_id", targetId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("[saas-mobile-server] ppm vendor properties DELETE error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
