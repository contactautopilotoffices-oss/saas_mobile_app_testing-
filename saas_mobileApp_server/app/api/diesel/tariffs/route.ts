import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canManageDiesel } from "../_lib/access";

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const generatorId = request.nextUrl.searchParams.get("generatorId");
    const propertyIdParam = request.nextUrl.searchParams.get("propertyId");
    if (!generatorId && !propertyIdParam) {
      return NextResponse.json({ error: "Missing generatorId or propertyId" }, { status: 400 });
    }

    const admin = createAdminClient();

    // dg_tariffs has no property_id: scope through the generator's property
    let generatorIds: string[] = [];
    let propertyId: string;
    if (generatorId) {
      const { data: generator } = await admin.from("generators").select("id, property_id").eq("id", generatorId).maybeSingle();
      if (!generator || (propertyIdParam && propertyIdParam !== generator.property_id)) {
        return NextResponse.json({ error: "Generator not found" }, { status: 404 });
      }
      propertyId = generator.property_id;
      generatorIds = [generator.id];
    } else {
      propertyId = propertyIdParam as string;
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    if (!generatorId) {
      const { data: gens } = await admin.from("generators").select("id").eq("property_id", propertyId);
      generatorIds = (gens ?? []).map((g: { id: string }) => g.id);
      if (generatorIds.length === 0) return NextResponse.json({ tariffs: [] });
    }

    const { data, error } = await admin
      .from("dg_tariffs")
      .select("*")
      .in("generator_id", generatorIds)
      .order("effective_from", { ascending: false });

    if (error) return NextResponse.json({ error: "Failed to fetch tariffs" }, { status: 500 });
    return NextResponse.json({ tariffs: data ?? [] });
  } catch (error) {
    console.error("[saas-mobile-server] diesel tariffs GET error:", error);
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
    if (!body.generator_id || !body.effective_from || !body.cost_per_litre) {
      return NextResponse.json({ error: "generator_id, cost_per_litre, and effective_from are required" }, { status: 400 });
    }

    const admin = createAdminClient();

    // Generator must exist (and belong to property_id when the client sends it, like web)
    let generatorQuery = admin.from("generators").select("id, property_id").eq("id", body.generator_id);
    if (body.property_id) generatorQuery = generatorQuery.eq("property_id", body.property_id);
    const { data: generator } = await generatorQuery.maybeSingle();
    if (!generator) {
      return NextResponse.json({ error: "Generator not found in this property" }, { status: 404 });
    }
    if (!(await canManageDiesel(auth.user.id, generator.property_id))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Close any existing active tariff that started before this one
    const dayBefore = new Date(body.effective_from);
    dayBefore.setDate(dayBefore.getDate() - 1);
    await admin
      .from("dg_tariffs")
      .update({ effective_to: dayBefore.toISOString().split("T")[0] })
      .eq("generator_id", body.generator_id)
      .is("effective_to", null)
      .lt("effective_from", body.effective_from);

    // Insert new tariff version
    const { data, error } = await admin
      .from("dg_tariffs")
      .insert({
        generator_id: body.generator_id,
        cost_per_litre: body.cost_per_litre,
        effective_from: body.effective_from,
        effective_to: body.effective_to || null,
        created_by: auth.user.id,
      })
      .select("*")
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true, tariff: data }, { status: 201 });
  } catch (error) {
    console.error("[saas-mobile-server] diesel tariffs POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
