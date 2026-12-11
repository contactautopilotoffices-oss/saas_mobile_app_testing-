import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Same web origin the invite and visitor kiosk-link routes use; web builds the link from window.location.origin.
const WEB_APP_URL = (
  process.env.WEB_APP_URL ||
  process.env.NEXT_PUBLIC_SITE_URL ||
  process.env.NEXT_PUBLIC_APP_URL ||
  "https://autopilotoffices.com"
).replace(/\/$/, "");

/**
 * GET /api/users/client-onboarding-link?propertyId=...
 * Returns the tenant self-registration link for a property — web ClientQRGeneratorModal
 * 'tenant-onboarding' variant (UserDirectory "Client Onboarding QR"):
 * `${origin}/onboard?propertyId=<id>&role=tenant`. Read-only; the caller must have access to the property.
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
      url: `${WEB_APP_URL}/onboard?propertyId=${propertyId}&role=tenant`,
      property_name: property.name ?? "",
    });
  } catch (error) {
    console.error("[saas-mobile-server] users/client-onboarding-link GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
