import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";
import { canManageDiesel } from "../../_lib/access";

export async function DELETE(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  try {
    const params = await props.params;
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const tariffId = params.id;
    if (!tariffId) return NextResponse.json({ error: "Missing id" }, { status: 400 });

    const admin = createAdminClient();

    // Get the tariff to find its generator_id
    const { data: tariff, error: fetchError } = await admin
      .from("dg_tariffs")
      .select("generator_id, effective_from, generators(property_id)")
      .eq("id", tariffId)
      .single();

    if (fetchError || !tariff) return NextResponse.json({ error: "Tariff not found" }, { status: 404 });

    const generator = (Array.isArray(tariff.generators) ? tariff.generators[0] : tariff.generators) as { property_id?: string } | null;
    if (!generator?.property_id || !(await canManageDiesel(auth.user.id, generator.property_id))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Delete it
    const { error: deleteError } = await admin.from("dg_tariffs").delete().eq("id", tariffId);
    if (deleteError) return NextResponse.json({ error: "Failed to delete tariff" }, { status: 500 });

    // Heal the timeline like web: re-open the tariff this one had closed (effective_to = day before)
    const dayBefore = new Date(tariff.effective_from);
    dayBefore.setDate(dayBefore.getDate() - 1);
    await admin
      .from("dg_tariffs")
      .update({ effective_to: null })
      .eq("generator_id", tariff.generator_id)
      .eq("effective_to", dayBefore.toISOString().split("T")[0]);

    return NextResponse.json({ success: true }, { status: 200 });
  } catch (error) {
    console.error("[saas-mobile-server] diesel tariffs DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
