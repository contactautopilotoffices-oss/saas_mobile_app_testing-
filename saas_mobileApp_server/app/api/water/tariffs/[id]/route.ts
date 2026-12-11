import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { canWritePropertyMemberData } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { invalidateWaterAnalytics } from "../../_shared";

/**
 * DELETE /api/water/tariffs/:id — web water/tariffs/[tariffId] DELETE.
 * Web deletes the row for any signed-in user; here the tariff's source must
 * belong to a property the caller may write water data for (same rule as
 * tariff POST / reading DELETE).
 */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    const admin = createAdminClient();

    const { data: tariff } = await admin
      .from("water_tariffs")
      .select("id, source:water_sources(property_id)")
      .eq("id", id)
      .maybeSingle();

    if (!tariff) {
      return NextResponse.json({ error: "Tariff not found" }, { status: 404 });
    }

    const propertyId = (tariff.source as any)?.property_id as string | undefined;
    if (!propertyId || !(await canWritePropertyMemberData(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { error } = await admin.from("water_tariffs").delete().eq("id", id);
    if (error) {
      console.error("[saas-mobile-server] water tariffs DELETE error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    await invalidateWaterAnalytics(propertyId);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[saas-mobile-server] water tariffs DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
