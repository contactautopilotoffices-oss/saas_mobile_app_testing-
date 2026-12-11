import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { canWritePropertyMemberData } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { createWaterTariff, invalidateWaterAnalytics } from "../../_shared";

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    const body = await request.json();

    const admin = createAdminClient();
    const { data: source } = await admin
      .from("water_sources")
      .select("property_id")
      .eq("id", id)
      .single();

    if (!source) {
      return NextResponse.json({ error: "Source not found" }, { status: 404 });
    }

    // Web: any active property member may edit / remove water sources.
    const hasAccess = await canWritePropertyMemberData(auth.user.id, source.property_id);
    if (!hasAccess) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const updatePayload: Record<string, unknown> = {};
    if (body.name) updatePayload.name = body.name;
    if (body.source_type) updatePayload.source_type = body.source_type;
    if (body.capacity_litres !== undefined) updatePayload.capacity_litres = body.capacity_litres || null;
    if (body.is_active !== undefined) updatePayload.is_active = body.is_active;
    updatePayload.updated_by = auth.user.id;
    updatePayload.updated_at = new Date().toISOString();

    const { data, error } = await admin
      .from("water_sources")
      .update(updatePayload)
      .eq("id", id)
      .select("*")
      .single();

    if (error) {
      console.error("[saas-mobile-server] water sources PUT error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Web: a rate sent with the edit starts a new tariff from today.
    if (body.rate_per_unit !== undefined && body.rate_per_unit !== null && body.rate_per_unit !== "") {
      const rate = Number(body.rate_per_unit);
      if (!Number.isFinite(rate) || rate < 0) {
        return NextResponse.json({ error: "Invalid rate_per_unit" }, { status: 400 });
      }
      const { error: tariffError } = await createWaterTariff(admin, {
        sourceId: id,
        ratePerUnit: rate,
        userId: auth.user.id,
      });
      if (tariffError) {
        console.error("[saas-mobile-server] water sources PUT tariff error:", tariffError);
        return NextResponse.json({ error: tariffError.message }, { status: 500 });
      }
    }

    await invalidateWaterAnalytics(source.property_id);

    return NextResponse.json({ success: true, source: data });
  } catch (error) {
    console.error("[saas-mobile-server] water sources PUT error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;

    const admin = createAdminClient();
    const { data: source } = await admin
      .from("water_sources")
      .select("property_id")
      .eq("id", id)
      .single();

    if (!source) {
      return NextResponse.json({ error: "Source not found" }, { status: 404 });
    }

    // Web: any active property member may edit / remove water sources.
    const hasAccess = await canWritePropertyMemberData(auth.user.id, source.property_id);
    if (!hasAccess) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { error } = await admin
      .from("water_sources")
      .update({ is_active: false, updated_by: auth.user.id, updated_at: new Date().toISOString() })
      .eq("id", id);

    if (error) {
      console.error("[saas-mobile-server] water sources DELETE error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    await invalidateWaterAnalytics(source.property_id);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[saas-mobile-server] water sources DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
