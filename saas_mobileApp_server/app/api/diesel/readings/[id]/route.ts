import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";
import { canManageDiesel } from "../../_lib/access";

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const propertyId = request.nextUrl.searchParams.get("propertyId");
    const { id } = await params;
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });
    if (!(await canManageDiesel(auth.user.id, propertyId))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    const { data: reading } = await admin
      .from("diesel_readings")
      .select("id")
      .eq("id", id)
      .eq("property_id", propertyId)
      .maybeSingle();
    if (!reading) return NextResponse.json({ error: "Reading not found" }, { status: 404 });

    const { error } = await admin.from("diesel_readings").delete().eq("id", id).eq("property_id", propertyId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    // Like web DELETE /api/properties/[propertyId]/diesel-readings: just delete. Carry-forward
    // is derived on read (latest reading, else generator initial_* values), so the generator's
    // initial setup values are left untouched.
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[saas-mobile-server] diesel reading DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
