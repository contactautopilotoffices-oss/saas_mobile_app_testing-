import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";
import { canManageProperty } from "@/lib/authorization";

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    const admin = createAdminClient();
    const { data: tariff } = await admin.from("grid_tariffs").select("property_id").eq("id", id).maybeSingle();
    const propertyId = tariff?.property_id ?? null;
    if (!propertyId) return NextResponse.json({ error: "Tariff not found" }, { status: 404 });
    if (!(await canManageProperty(auth.user.id, propertyId))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    await admin
      .from("electricity_readings")
      .update({ tariff_id: null, tariff_rate_used: null, computed_cost: 0 })
      .eq("tariff_id", id)
      .eq("property_id", propertyId);

    const { error } = await admin.from("grid_tariffs").delete().eq("id", id).eq("property_id", propertyId);
    if (error) return NextResponse.json({ error: "Failed to delete tariff" }, { status: 500 });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[saas-mobile-server] electricity tariff DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    const body = await request.json();

    if (!id) return NextResponse.json({ error: "Missing tariff id" }, { status: 400 });

    const admin = createAdminClient();
    const { data: tariff, error: fetchError } = await admin.from("grid_tariffs").select("property_id").eq("id", id).single();
    if (fetchError || !tariff) return NextResponse.json({ error: "Tariff not found" }, { status: 404 });

    if (!(await canManageProperty(auth.user.id, tariff.property_id))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Allow-list the tariff columns (never property_id / created_by / id)
    const updates: Record<string, unknown> = {};
    if (body?.rate_per_unit !== undefined) {
      const rate = Number(body.rate_per_unit);
      if (!Number.isFinite(rate) || rate <= 0) {
        return NextResponse.json({ error: "rate_per_unit must be a positive number" }, { status: 400 });
      }
      updates.rate_per_unit = rate;
    }
    if (body?.utility_provider !== undefined) updates.utility_provider = body.utility_provider || null;
    if (body?.effective_from !== undefined && body.effective_from) updates.effective_from = String(body.effective_from);
    if (body?.effective_to !== undefined) updates.effective_to = body.effective_to || null;
    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: "No updatable fields supplied" }, { status: 400 });
    }

    const { data, error } = await admin
      .from("grid_tariffs")
      .update(updates)
      .eq("id", id)
      .eq("property_id", tariff.property_id)
      .select()
      .single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error("[saas-mobile-server] grid_tariffs/[id] PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
