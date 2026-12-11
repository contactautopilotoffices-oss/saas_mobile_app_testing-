import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { UUID_RE } from "../_lib/vmsShared";

// Same web origin the invite route uses; web builds the link from window.location.origin.
const WEB_APP_URL = (
  process.env.WEB_APP_URL ||
  process.env.NEXT_PUBLIC_SITE_URL ||
  process.env.NEXT_PUBLIC_APP_URL ||
  "https://autopilotoffices.com"
).replace(/\/$/, "");

/**
 * GET /api/visitors/kiosk-link?propertyId=...
 * Returns the public web visitor kiosk URL for a property — web ClientQRGeneratorModal
 * 'visitor-kiosk' variant: `${origin}/kiosk/${propertyId}` (no login required there).
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const propertyId = request.nextUrl.searchParams.get("propertyId");
    if (!propertyId || !UUID_RE.test(propertyId)) {
      return NextResponse.json({ error: "Missing or invalid propertyId" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    const { data: property } = await admin.from("properties").select("id, name").eq("id", propertyId).maybeSingle();
    if (!property) return NextResponse.json({ error: "Property not found" }, { status: 404 });

    return NextResponse.json({
      url: `${WEB_APP_URL}/kiosk/${propertyId}`,
      property_name: property.name ?? "",
    });
  } catch (error) {
    console.error("[saas-mobile-server] kiosk-link GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
