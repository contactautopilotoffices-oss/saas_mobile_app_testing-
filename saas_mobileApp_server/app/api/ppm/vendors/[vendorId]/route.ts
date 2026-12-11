import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkVendorAdmin, checkVendorInScope, pickVendorFields } from "../_vendorShared";

type Ctx = { params: Promise<{ vendorId: string }> };

/**
 * PATCH /api/ppm/vendors/[vendorId]?propertyId=
 * Port of web PATCH /api/vendors/maintenance/[vendorId] (admin branch):
 * contact details, specialization, is_active, KYC verify / reject.
 */
export async function PATCH(request: NextRequest, context: Ctx) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { vendorId } = await context.params;
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid body" }, { status: 400 });
    }
    const propertyId =
      request.nextUrl.searchParams.get("propertyId") || body.property_id || body.propertyId || null;

    const denied = await checkVendorAdmin(auth.user.id, propertyId);
    if (denied) return denied;

    const scope = await checkVendorInScope(auth.user.id, propertyId as string, vendorId);
    if ("response" in scope) return scope.response;

    const picked = pickVendorFields(body, false);
    if (!picked.ok) return NextResponse.json({ error: picked.error }, { status: 400 });
    const update = picked.values;
    if (Object.keys(update).length === 0) {
      return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
    }
    if (update.kyc_status && update.kyc_status !== "rejected" && !("kyc_rejection_reason" in update)) {
      update.kyc_rejection_reason = null;
    }
    update.updated_at = new Date().toISOString();

    const admin = createAdminClient();
    const { data, error } = await admin
      .from("maintenance_vendors")
      .update(update)
      .eq("id", vendorId)
      .select()
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true, vendor: data });
  } catch (err) {
    console.error("[saas-mobile-server] ppm vendor PATCH error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * DELETE /api/ppm/vendors/[vendorId]?propertyId=
 * Port of web DELETE: soft delete (is_active = false).
 */
export async function DELETE(request: NextRequest, context: Ctx) {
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

    const admin = createAdminClient();
    const { error } = await admin
      .from("maintenance_vendors")
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq("id", vendorId);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("[saas-mobile-server] ppm vendor DELETE error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
