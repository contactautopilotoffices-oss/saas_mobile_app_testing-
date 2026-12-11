import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const propertyId = request.nextUrl.searchParams.get("propertyId");
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    const [{ data: generators }, { data: readings }] = await Promise.all([
      admin.from("generators").select("*").eq("property_id", propertyId).order("name"),
      admin.from("diesel_readings").select("*").eq("property_id", propertyId).order("reading_date", { ascending: false }).order("created_at", { ascending: false }),
    ]);

    return NextResponse.json({ generators: generators ?? [], readings: readings ?? [] });
  } catch (error) {
    console.error("[saas-mobile-server] diesel GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// DG10: the legacy POST handler was removed. It had no callers, wrote the generated
// computed_run_hours column and overwrote the generator's initial_* values. Readings are
// written through POST /api/diesel/readings, which mirrors the web diesel-readings route.
