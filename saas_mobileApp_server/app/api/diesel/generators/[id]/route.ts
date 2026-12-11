import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canManageDiesel } from "../../_lib/access";
import { createAdminClient } from "@/lib/supabase/admin";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/diesel/generators/[id] — what web app/scan/[generatorId] + ScanQuickLog load for a
 * scanned generator tag: the generator, its property (id, name, code), the previous closing
 * (latest reading, else the generator's initial_* values) and the tariff active today.
 * Only members of the generator's property may read it ("Tag not recognized" otherwise).
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await context.params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: "Tag not recognized" }, { status: 404 });

    const admin = createAdminClient();
    const { data: generator } = await admin.from("generators").select("*").eq("id", id).maybeSingle();
    if (!generator) return NextResponse.json({ error: "Tag not recognized" }, { status: 404 });

    const access = await getPropertyAccess(auth.user.id, generator.property_id);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const today = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().split("T")[0]; // IST
    const [{ data: property }, { data: latest }, { data: tariffData }] = await Promise.all([
      admin.from("properties").select("id, name, code").eq("id", generator.property_id).maybeSingle(),
      admin
        .from("diesel_readings")
        .select("*")
        .eq("generator_id", id)
        .order("reading_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      admin.rpc("get_active_dg_tariff", { p_generator_id: id, p_date: today }),
    ]);

    const previousClosing = latest
      ? { hours: latest.closing_hours ?? 0, kwh: latest.closing_kwh ?? 0, diesel: latest.closing_diesel_level ?? 0 }
      : { hours: generator.initial_run_hours || 0, kwh: generator.initial_kwh_reading || 0, diesel: generator.initial_diesel_level || 0 };
    const activeTariff = Array.isArray(tariffData) && tariffData.length > 0 ? tariffData[0] : null;

    return NextResponse.json({ success: true, generator, property, latestReading: latest ?? null, previousClosing, activeTariff });
  } catch (error) {
    console.error("[saas-mobile-server] generator GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id: generatorId } = await context.params;
    const body = await request.json();

    const admin = createAdminClient();

    // Verify ownership
    const { data: gen } = await admin
      .from("generators")
      .select("property_id")
      .eq("id", generatorId)
      .single();

    if (!gen) return NextResponse.json({ error: "Generator not found" }, { status: 404 });

    const hasAccess = await canManageDiesel(auth.user.id, gen.property_id);
    if (!hasAccess) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    // Web has no generator update route; only allow the fields its config form edits,
    // never property_id / id, and apply the same checks as that form.
    const editable = [
      "name", "make", "capacity_kva", "tank_capacity_litres", "status",
      "initial_kwh_reading", "initial_run_hours", "initial_diesel_level", "effective_from_date",
    ] as const;
    const payload: Record<string, unknown> = {};
    for (const key of editable) {
      if (body[key] !== undefined) payload[key] = body[key];
    }
    if (payload.name !== undefined && !String(payload.name ?? "").trim()) {
      return NextResponse.json({ error: "Generator name is required" }, { status: 400 });
    }
    if (payload.capacity_kva !== undefined && payload.capacity_kva !== null && Number(payload.capacity_kva) <= 0) {
      return NextResponse.json({ error: "Capacity must be greater than 0" }, { status: 400 });
    }
    if (payload.tank_capacity_litres !== undefined && Number(payload.tank_capacity_litres) <= 0) {
      return NextResponse.json({ error: "Tank capacity must be greater than 0" }, { status: 400 });
    }
    if (Object.keys(payload).length === 0) {
      return NextResponse.json({ error: "No fields to update" }, { status: 400 });
    }

    const { data, error } = await admin
      .from("generators")
      .update(payload)
      .eq("id", generatorId)
      .select()
      .single();

    if (error) {
      console.error("[saas-mobile-server] generators PATCH error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, generator: data });
  } catch (error) {
    console.error("[saas-mobile-server] generators PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id: generatorId } = await context.params;
    const admin = createAdminClient();

    // Verify ownership
    const { data: gen } = await admin
      .from("generators")
      .select("property_id")
      .eq("id", generatorId)
      .single();

    if (!gen) return NextResponse.json({ error: "Generator not found" }, { status: 404 });

    const hasAccess = await canManageDiesel(auth.user.id, gen.property_id);
    if (!hasAccess) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { error } = await admin
      .from("generators")
      .delete()
      .eq("id", generatorId)
      .eq("property_id", gen.property_id);

    if (error) {
      console.error("[saas-mobile-server] generators DELETE error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[saas-mobile-server] generators DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
