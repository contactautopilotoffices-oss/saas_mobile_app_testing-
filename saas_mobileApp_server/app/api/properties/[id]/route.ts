import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canManageOrganization, canManageProperty } from "@/lib/authorization";

export async function GET(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  try {
    const params = await props.params;
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    
    const access = await getPropertyAccess(auth.user.id, params.id);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    const { data: property, error } = await admin
      .from("properties")
      .select("id, organization_id, code, name, status, image_url, address, created_at")
      .eq("id", params.id)
      .single();

    if (error || !property) {
      console.error("[GET /api/properties/:id] error:", error);
      return NextResponse.json(
        { error: error?.code === "PGRST116" ? "Property not found" : "Failed to fetch property" },
        { status: error?.code === "PGRST116" ? 404 : 500 }
      );
    }
    // Lets the settings screen show the edit controls only to callers the PATCH below accepts
    const can_manage = await canManageProperty(auth.user.id, params.id);
    // `data` + `success` is the shape the users screen reads; `property` kept for existing callers
    return NextResponse.json({ success: true, property, data: property, can_manage }, { status: 200 });
  } catch (error) {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  try {
    const params = await props.params;
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    
    if (!(await canManageProperty(auth.user.id, params.id))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Web PATCH passes the body straight through; only the editable property fields are
    // accepted here so a caller cannot move the property to another org or rewrite its code.
    const body = await request.json();
    const EDITABLE_FIELDS = ["name", "status", "image_url", "address", "city", "capacity", "is_active"];
    const patch: Record<string, unknown> = {};
    for (const field of EDITABLE_FIELDS) {
      if (body?.[field] !== undefined) patch[field] = body[field];
    }
    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ error: "No updatable fields supplied" }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: property, error } = await admin
      .from("properties")
      .update(patch)
      .eq("id", params.id)
      .select()
      .single();

    if (error) return NextResponse.json({ error: "Failed to update property" }, { status: 500 });
    return NextResponse.json({ success: true, property }, { status: 200 });
  } catch (error) {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  try {
    const params = await props.params;
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    
    const admin = createAdminClient();
    const { data: property } = await admin.from("properties").select("organization_id").eq("id", params.id).maybeSingle();
    if (!property) return NextResponse.json({ error: "Property not found" }, { status: 404 });
    if (!(await canManageOrganization(auth.user.id, property.organization_id))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Soft delete, same as web DELETE /api/properties (row and its history are kept)
    const now = new Date().toISOString();
    let { error } = await admin
      .from("properties")
      .update({ is_active: false, status: "inactive", deleted_at: now })
      .eq("id", params.id);
    if (error && (error.code === "42703" || error.message?.includes("deleted_at"))) {
      ({ error } = await admin.from("properties").update({ is_active: false, status: "inactive" }).eq("id", params.id));
    }

    if (error) return NextResponse.json({ error: "Failed to delete property" }, { status: 500 });
    return NextResponse.json({ success: true }, { status: 200 });
  } catch (error) {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
