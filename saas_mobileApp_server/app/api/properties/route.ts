import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";
import { canManageOrganization } from "@/lib/authorization";

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    
    const { searchParams } = new URL(request.url);
    const orgId = searchParams.get("organizationId");

    const admin = createAdminClient();
    
    // Get user's property memberships
    const { data: memberships } = await admin
      .from("property_memberships")
      .select("property_id")
      .eq("user_id", auth.user.id)
      .or("is_active.eq.true,is_active.is.null");

    const propertyIds = (memberships ?? []).map(m => m.property_id);
    
    if (propertyIds.length === 0) {
      return NextResponse.json({ properties: [] }, { status: 200 });
    }

    // Query builders mutate in place, so build a fresh one per attempt
    const buildQuery = () => {
      let query = admin
        .from("properties")
        .select("id, organization_id, code, name, created_at")
        .in("id", propertyIds)
        .order("name", { ascending: true });
      if (orgId) query = query.eq("organization_id", orgId);
      return query;
    };

    // Hide soft-deleted properties like web; fall back if deleted_at doesn't exist yet
    let { data: properties, error } = await buildQuery().is("deleted_at", null);
    if (error && (error.code === "42703" || error.message?.includes("deleted_at"))) {
      ({ data: properties, error } = await buildQuery());
    }
    
    if (error) {
      console.error("[GET /api/properties] error:", error);
      return NextResponse.json({ error: "Failed to fetch properties" }, { status: 500 });
    }
    return NextResponse.json({ properties: properties ?? [] }, { status: 200 });
  } catch (error) {
    console.error("[saas-mobile-server] properties GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * POST /api/properties
 * Mirrors web POST /api/properties: required fields, capacity validation, generated
 * property code, status derived from is_active. Mobile adds an org-manager check.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const {
      organization_id,
      name,
      address,
      city,
      capacity,
      image_url,
      is_active = true
    } = body;

    if (!organization_id || !name) {
      return NextResponse.json({ error: "Missing required fields: organization_id, name" }, { status: 400 });
    }

    if (capacity && (typeof capacity !== "number" || capacity <= 0)) {
      return NextResponse.json({ error: "Capacity must be a positive integer" }, { status: 400 });
    }

    if (!(await canManageOrganization(auth.user.id, organization_id))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();

    const { data: propertyCode, error: codeError } = await admin
      .rpc("generate_property_code", { p_org_id: organization_id });

    if (codeError) {
      console.error("[saas-mobile-server] generate_property_code error:", codeError);
      return NextResponse.json({ error: "Failed to generate property code" }, { status: 500 });
    }

    const { data: property, error } = await admin
      .from("properties")
      .insert({
        organization_id,
        name,
        code: propertyCode,
        address: address || null,
        city: city || null,
        capacity: capacity || null,
        image_url: image_url || null,
        is_active,
        status: is_active ? "active" : "inactive"
      })
      .select()
      .single();

    if (error) {
      console.error("[saas-mobile-server] properties POST insert error:", error);
      return NextResponse.json({ error: "Failed to create property" }, { status: 500 });
    }
    return NextResponse.json({ success: true, property }, { status: 201 });
  } catch (error) {
    console.error("[saas-mobile-server] properties POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
