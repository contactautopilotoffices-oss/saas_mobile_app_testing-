import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canManageProperty } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { applyCycleRevenueDelta, istMonthStart, istToday, resolveVendorScope } from "../_shared";

function getNextMonth(month: string): string {
  const [year, m] = month.split("-").map(Number);
  // UTC so the boundary does not slip a day on an IST (UTC+5:30) host.
  const date = new Date(Date.UTC(year, m, 1));
  return date.toISOString().split("T")[0];
}

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const propertyId = searchParams.get("propertyId");
    const vendorId = searchParams.get("vendorId");
    const month = searchParams.get("month");
    const fromDate = searchParams.get("fromDate");
    const toDate = searchParams.get("toDate");
    const period = searchParams.get("period"); // today | month | all

    if (!propertyId || propertyId === "undefined" || propertyId === "null") {
      return NextResponse.json({ error: "propertyId is required" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();

    // Vendor isolation: vendor / food_vendor users only see their own vendor's revenue
    const allowedVendorIds = await resolveVendorScope(admin, access.role, auth.user.id, propertyId);
    if (allowedVendorIds && allowedVendorIds.length === 0) {
      return NextResponse.json({ success: true, revenues: [] });
    }

    // Build base query
    let query = admin
      .from("vendor_daily_revenue")
      .select("*, vendor:vendors(id, shop_name, commission_rate)")
      .eq("property_id", propertyId);

    if (allowedVendorIds) {
      query = query.in("vendor_id", vendorId && allowedVendorIds.includes(vendorId) ? [vendorId] : allowedVendorIds);
    } else if (vendorId) {
      query = query.eq("vendor_id", vendorId);
    }

    if (month) {
      query = query.gte("revenue_date", `${month}-01`).lt("revenue_date", getNextMonth(month));
    } else if (period === "today") {
      query = query.eq("revenue_date", istToday());
    } else if (period === "month") {
      query = query.gte("revenue_date", istMonthStart());
    }

    if (fromDate) query = query.gte("revenue_date", fromDate);
    if (toDate) query = query.lte("revenue_date", toDate);

    query = query.order("revenue_date", { ascending: false });

    const { data: revenues, error } = await query;

    if (error) {
      console.error("[saas-mobile-server] cafeteria revenue GET error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, revenues: revenues ?? [] });
  } catch (error) {
    console.error("[saas-mobile-server] cafeteria revenue GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const { property_id, vendor_id, revenue_date, revenue_amount } = body;

    if (!property_id || !vendor_id || !revenue_date || revenue_amount === undefined) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }
    const amount = Number(revenue_amount);
    if (!Number.isFinite(amount) || amount < 0) {
      return NextResponse.json({ error: "Invalid revenue_amount" }, { status: 400 });
    }

    // Vendors can only submit for themselves; admins can submit for any vendor in the property
    const access = await getPropertyAccess(auth.user.id, property_id);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const isAdmin = await canManageProperty(auth.user.id, property_id);
    const admin = createAdminClient();

    const { data: vendor } = await admin
      .from("vendors")
      .select("user_id, property_id")
      .eq("id", vendor_id)
      .maybeSingle();

    // The vendor must belong to the property the caller was authorised for.
    if (!vendor || vendor.property_id !== property_id) {
      return NextResponse.json({ error: "Vendor not found" }, { status: 404 });
    }
    // Non-admins can only submit for the vendor row linked to themselves.
    if (!isAdmin && vendor.user_id !== auth.user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Upsert by vendor_id + entry_date — entry_date carries the unique constraint (same as web vendor-revenue POST)
    const { data: existing } = await admin
      .from("vendor_daily_revenue")
      .select("id, revenue_amount")
      .eq("vendor_id", vendor_id)
      .eq("entry_date", revenue_date)
      .maybeSingle();

    // Web adds (new - old) to the running cycle total.
    const previousAmount = existing?.id ? Number(existing.revenue_amount) || 0 : 0;

    const { data: propData } = await admin.from("properties").select("organization_id").eq("id", property_id).maybeSingle();

    const payload = {
      organization_id: propData?.organization_id ?? null,
      property_id,
      vendor_id,
      revenue_date,
      entry_date: revenue_date,
      revenue_amount: amount,
    };

    let result;
    if (existing?.id) {
      const { data, error } = await admin
        .from("vendor_daily_revenue")
        .update({ revenue_amount: payload.revenue_amount, revenue_date, updated_at: new Date().toISOString() })
        .eq("id", existing.id)
        .select("*, vendor:vendors(id, shop_name, commission_rate)")
        .single();

      if (error) {
        console.error("[saas-mobile-server] cafeteria revenue POST update error:", error);
        return NextResponse.json({ error: "Failed to update revenue" }, { status: 500 });
      }
      result = data;
    } else {
      const { data, error } = await admin
        .from("vendor_daily_revenue")
        .insert(payload)
        .select("*, vendor:vendors(id, shop_name, commission_rate)")
        .single();

      if (error) {
        console.error("[saas-mobile-server] cafeteria revenue POST insert error:", error);
        return NextResponse.json({ error: "Failed to create revenue" }, { status: 500 });
      }
      result = data;
    }

    // Update the in_progress commission cycle by the delta (web behaviour).
    await applyCycleRevenueDelta(admin, vendor_id, amount - previousAmount);

    return NextResponse.json({ success: true, revenue: result }, { status: 201 });
  } catch (error) {
    console.error("[saas-mobile-server] cafeteria revenue POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
