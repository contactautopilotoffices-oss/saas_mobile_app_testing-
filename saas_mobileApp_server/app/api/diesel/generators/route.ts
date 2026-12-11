import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canManageDiesel } from "../_lib/access";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const propertyId = request.nextUrl.searchParams.get("propertyId");
    if (!propertyId) {
      return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();
    const { data: generators, error } = await admin
      .from("generators")
      .select("*")
      .eq("property_id", propertyId)
      .order("name", { ascending: true });

    if (error) {
      console.error("[saas-mobile-server] generators GET error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, generators: generators ?? [] });
  } catch (error) {
    console.error("[saas-mobile-server] generators GET error:", error);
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
    const propertyId = body.property_id;

    if (!propertyId) {
      return NextResponse.json({ error: "Missing property_id" }, { status: 400 });
    }

    const hasAccess = await canManageDiesel(auth.user.id, propertyId);
    if (!hasAccess) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (!body.name) {
      return NextResponse.json({ error: "Generator name is required" }, { status: 400 });
    }

    const admin = createAdminClient();
    const effectiveFrom = body.effective_from_date || new Date().toISOString().split("T")[0];

    // Same fields and defaults as web POST /api/properties/[propertyId]/generators
    const { data, error } = await admin
      .from("generators")
      .insert({
        property_id: propertyId,
        name: body.name,
        make: body.make || null,
        capacity_kva: body.capacity_kva || null,
        tank_capacity_litres: body.tank_capacity_litres || 1000,
        status: body.status || "active",
        initial_kwh_reading: body.initial_kwh_reading || 0,
        initial_run_hours: body.initial_run_hours || 0,
        initial_diesel_level: body.initial_diesel_level || 0,
        effective_from_date: effectiveFrom,
      })
      .select()
      .single();

    if (error) {
      console.error("[saas-mobile-server] generators POST error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Record initial setup reading in history (web does the same)
    if (body.initial_kwh_reading > 0 || body.initial_run_hours > 0 || body.initial_diesel_level > 0) {
      const { error: readingError } = await admin.from("diesel_readings").insert({
        property_id: propertyId,
        generator_id: data.id,
        reading_date: effectiveFrom,
        opening_hours: 0,
        closing_hours: body.initial_run_hours || 0,
        opening_kwh: 0,
        closing_kwh: body.initial_kwh_reading || 0,
        opening_diesel_level: 0,
        closing_diesel_level: body.initial_diesel_level || 0,
        diesel_added_litres: 0,
        computed_consumed_litres: body.initial_diesel_level || 0,
        notes: "Initial setup reading",
        created_by: auth.user.id,
      });
      if (readingError) {
        console.error("[saas-mobile-server] generators POST initial reading error:", readingError.message);
      }
    }

    return NextResponse.json({ success: true, generator: data }, { status: 201 });
  } catch (error) {
    console.error("[saas-mobile-server] generators POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
