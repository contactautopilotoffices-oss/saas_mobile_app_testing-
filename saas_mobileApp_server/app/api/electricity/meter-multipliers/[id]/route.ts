import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { canWritePropertyMemberData } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { normaliseMultiplierInput } from "../../_lib/facility";

/**
 * meter_multipliers has no property_id column: the property comes from the
 * parent electricity meter (web resolves it the same way in its DELETE).
 */
async function loadMultiplierProperty(admin: ReturnType<typeof createAdminClient>, id: string) {
  const { data: multiplier } = await admin.from("meter_multipliers").select("id, meter_id").eq("id", id).maybeSingle();
  if (!multiplier) return null;
  const { data: meter } = await admin
    .from("electricity_meters")
    .select("property_id")
    .eq("id", multiplier.meter_id)
    .maybeSingle();
  if (!meter?.property_id) return null;
  return { meterId: multiplier.meter_id as string, propertyId: meter.property_id as string };
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    const body = await request.json();
    if (!id) return NextResponse.json({ error: "Missing multiplier id" }, { status: 400 });

    const admin = createAdminClient();
    const owner = await loadMultiplierProperty(admin, id);
    if (!owner) return NextResponse.json({ error: "Multiplier not found" }, { status: 404 });

    if (!(await canWritePropertyMemberData(auth.user.id, owner.propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Allow-list: same fields the web edits in place (generated multiplier_value is never written)
    const m = normaliseMultiplierInput(body);
    const updates: Record<string, unknown> = {
      ct_ratio_primary: m.ct_ratio_primary,
      ct_ratio_secondary: m.ct_ratio_secondary,
      pt_ratio_primary: m.pt_ratio_primary,
      pt_ratio_secondary: m.pt_ratio_secondary,
      meter_constant: m.meter_constant,
    };
    if (body?.reason !== undefined) updates.reason = body.reason || null;

    const { data, error } = await admin
      .from("meter_multipliers")
      .update(updates)
      .eq("id", id)
      .eq("meter_id", owner.meterId)
      .select()
      .single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    await admin.from("facility_meters").update({ meter_constant: m.multiplier_value }).eq("id", owner.meterId);

    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error("[saas-mobile-server] meter_multipliers/[id] PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    if (!id) return NextResponse.json({ error: "Missing multiplier id" }, { status: 400 });

    const admin = createAdminClient();
    const owner = await loadMultiplierProperty(admin, id);
    if (!owner) return NextResponse.json({ error: "Multiplier not found" }, { status: 404 });

    if (!(await canWritePropertyMemberData(auth.user.id, owner.propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { error } = await admin.from("meter_multipliers").delete().eq("id", id).eq("meter_id", owner.meterId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[saas-mobile-server] meter_multipliers/[id] DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
