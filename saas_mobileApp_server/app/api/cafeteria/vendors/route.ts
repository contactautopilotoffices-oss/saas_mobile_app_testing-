import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveVendorScope } from "../_shared";

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const propertyId = searchParams.get("propertyId");

    if (!propertyId || propertyId === "undefined" || propertyId === "null") {
      return NextResponse.json({ error: "propertyId is required" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();

    // Vendor / food_vendor users only see the vendor rows linked to themselves.
    const allowedVendorIds = await resolveVendorScope(admin, access.role, auth.user.id, propertyId);
    if (allowedVendorIds && allowedVendorIds.length === 0) {
      return NextResponse.json({ success: true, vendors: [] });
    }

    // Web lists every vendor of the property (any status), by shop name.
    let query = admin
      .from("vendors")
      .select("id, property_id, organization_id, shop_name, vendor_name, commission_rate, status, created_at, user_id")
      .eq("property_id", propertyId);
    if (allowedVendorIds) query = query.in("id", allowedVendorIds);

    const { data: vendors, error } = await query.order("shop_name", { ascending: true });

    if (error) {
      console.error("[saas-mobile-server] cafeteria vendors GET error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, vendors: vendors ?? [] });
  } catch (error) {
    console.error("[saas-mobile-server] cafeteria vendors GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
