import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canManageProperty } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { applyCycleRevenueDelta } from "../../_shared";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    if (!id) {
      return NextResponse.json({ error: "Revenue ID is required" }, { status: 400 });
    }

    const admin = createAdminClient();

    // Fetch the revenue entry to determine property and vendor
    const { data: revenue, error: fetchError } = await admin
      .from("vendor_daily_revenue")
      .select("id, property_id, vendor_id, revenue_date, revenue_amount")
      .eq("id", id)
      .single();

    if (fetchError || !revenue) {
      return NextResponse.json({ error: "Revenue entry not found" }, { status: 404 });
    }

    const access = await getPropertyAccess(auth.user.id, revenue.property_id);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const isAdmin = await canManageProperty(auth.user.id, revenue.property_id);
    if (!isAdmin) {
      // Vendors can only delete their own entries
      const { data: vendor } = await admin
        .from("vendors")
        .select("user_id")
        .eq("id", revenue.vendor_id)
        .single();

      if (!vendor || vendor.user_id !== auth.user.id) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    }

    const { error: deleteError } = await admin
      .from("vendor_daily_revenue")
      .delete()
      .eq("id", id);

    if (deleteError) {
      console.error("[saas-mobile-server] cafeteria revenue DELETE error:", deleteError);
      return NextResponse.json({ error: "Failed to delete revenue" }, { status: 500 });
    }

    // Same delta rule as the save path: removing an entry subtracts its amount
    // from the in_progress cycle total and recomputes commission_due.
    await applyCycleRevenueDelta(admin, revenue.vendor_id, -(Number(revenue.revenue_amount) || 0));

    return NextResponse.json({ success: true, id });
  } catch (error) {
    console.error("[saas-mobile-server] cafeteria revenue DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
