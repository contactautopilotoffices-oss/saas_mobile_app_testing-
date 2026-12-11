import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canManageProperty } from "@/lib/authorization";

/**
 * GET /api/properties/[id]/features
 * Same as web: the property's rows from property_features.
 */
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
    const { data: features, error } = await admin.from("property_features").select("*").eq("property_id", params.id);
    if (error) {
      console.error("[GET /api/properties/:id/features] error:", error);
      return NextResponse.json({ error: "Failed to fetch features" }, { status: 500 });
    }
    return NextResponse.json({ features: features ?? [] }, { status: 200 });
  } catch (error) {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * PATCH /api/properties/[id]/features
 * Same as web: upsert one flag { feature_key, is_enabled, settings } for this property.
 * Web relies on RLS; this server uses the admin client, so it checks the caller manages the property.
 */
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

    const { feature_key, is_enabled, settings } = await request.json();
    if (!feature_key) return NextResponse.json({ error: "feature_key is required" }, { status: 400 });

    const admin = createAdminClient();
    const { data: feature, error } = await admin
      .from("property_features")
      .upsert(
        {
          property_id: params.id,
          feature_key,
          is_enabled: is_enabled ?? true,
          settings: settings || {},
          updated_at: new Date().toISOString(),
        },
        { onConflict: "property_id,feature_key" }
      )
      .select()
      .single();

    if (error) {
      console.error("[PATCH /api/properties/:id/features] error:", error);
      return NextResponse.json({ error: "Failed to update feature" }, { status: 500 });
    }
    return NextResponse.json({ success: true, feature }, { status: 200 });
  } catch (error) {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
