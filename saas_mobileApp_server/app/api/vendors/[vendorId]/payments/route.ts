import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { canManageProperty } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";

const METHODS = new Set(["upi", "card", "netbanking", "paytm"]);

/**
 * POST /api/vendors/:vendorId/payments — web properties/[propertyId]/payments
 * POST, called by the vendor portal's VendorPaymentModal ("Pay Commission").
 * Body: { cycle_id, amount, gateway_name }.
 *
 * Like the web this records the payment (vendor_payments, status 'completed')
 * plus an audit row in payment_transactions; there is no real gateway behind it
 * on web either, and the cycle status is left alone (an admin marks a cycle paid
 * through commission-cycles PATCH).
 *
 * Only the vendor's own user (or a property manager) may record a payment, and
 * the cycle must belong to that vendor.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ vendorId: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { vendorId } = await context.params;
    const body = await request.json().catch(() => ({}));
    const cycleId = String(body.cycle_id || "");
    const amount = Number(body.amount);
    const method = String(body.gateway_name || "").toLowerCase();

    if (!cycleId) return NextResponse.json({ error: "cycle_id is required" }, { status: 400 });
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "Invalid amount" }, { status: 400 });
    }
    if (!METHODS.has(method)) return NextResponse.json({ error: "Invalid payment method" }, { status: 400 });

    const admin = createAdminClient();
    const { data: vendor } = await admin
      .from("vendors")
      .select("id, property_id, user_id")
      .eq("id", vendorId)
      .maybeSingle();
    if (!vendor) return NextResponse.json({ error: "Vendor not found" }, { status: 404 });

    const isOwner = !!vendor.user_id && vendor.user_id === auth.user.id;
    if (!isOwner && !(await canManageProperty(auth.user.id, vendor.property_id))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { data: cycle } = await admin
      .from("commission_cycles")
      .select("id, status")
      .eq("id", cycleId)
      .eq("vendor_id", vendorId)
      .maybeSingle();
    if (!cycle) return NextResponse.json({ error: "Commission cycle not found" }, { status: 404 });

    const now = Date.now();
    const { data: payment, error: paymentError } = await admin
      .from("vendor_payments")
      .insert({
        vendor_id: vendorId,
        cycle_id: cycleId,
        amount,
        gateway_txn_id: `TXN_${now}`,
        gateway_name: method,
        status: "completed",
      } as any)
      .select()
      .single();

    if (paymentError) {
      console.error("[saas-mobile-server] vendor payment POST error:", paymentError);
      return NextResponse.json({ error: paymentError.message }, { status: 500 });
    }

    const { error: txnError } = await admin.from("payment_transactions").insert({
      vendor_id: vendorId,
      property_id: vendor.property_id,
      commission_cycle_id: cycleId,
      amount,
      gateway: method,
      gateway_ref: `REF_${now}`,
      status: "success",
    } as any);
    if (txnError) console.error("[saas-mobile-server] vendor payment audit row error:", txnError);

    return NextResponse.json({ success: true, payment }, { status: 201 });
  } catch (error) {
    console.error("[saas-mobile-server] vendor payment POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
