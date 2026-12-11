import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

const SCHEDULE_COLUMNS =
  "id, property_id, organization_id, system_name, detail_name, scope_of_work, frequency, planned_date, done_date, status, location, vendor_name, vendor_phone, vendor_contact_person";

/**
 * Parse a scanned QR string into an asset qr_token.
 * Same rule as web frontend/lib/assets/roles.ts assetTokenFromScan
 * (".../a/<token>" URL or JSON { asset_token }), plus a bare token.
 */
function assetTokenFromScan(decoded: string): string | null {
  const text = decoded.trim();
  const m = text.match(/\/a\/([A-Za-z0-9_-]{8,64})(?:[?#]|$)/);
  if (m) return m[1];
  try {
    const parsed = JSON.parse(text);
    if (parsed?.asset_token) return String(parsed.asset_token);
  } catch {
    /* not JSON */
  }
  if (/^[A-Za-z0-9_-]{8,64}$/.test(text)) return text;
  return null;
}

/** Strip characters that would break a PostgREST or() / ilike expression. */
function sanitizeSearchTerm(term: string): string {
  return term.replace(/[,()"'\\%*:]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
}

/**
 * GET /api/ppm/search
 *
 *   ?code=<scanned QR text>[&propertyId=]
 *     Mirrors web GET /api/assets/scan/[token]: resolve assets.qr_token → asset,
 *     then return the ppm_schedules linked by ppm_schedules.asset_id.
 *     Access is checked against the asset's own property.
 *
 *   ?propertyId=&q=<text>
 *     Plain text search over system_name / detail_name within a property.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const rawPropertyId = searchParams.get("propertyId");
    const propertyId =
      rawPropertyId && rawPropertyId !== "undefined" && rawPropertyId !== "null" ? rawPropertyId : null;
    const code = searchParams.get("code") ?? searchParams.get("token");
    const term = searchParams.get("q");

    const admin = createAdminClient();

    // ── QR scan: asset token → asset → linked PPM schedules ────────────────
    if (code !== null) {
      const token = assetTokenFromScan(code);
      if (!token) {
        return NextResponse.json(
          { error: "This QR code does not match any asset" },
          { status: 404 }
        );
      }

      const { data: asset, error: assetError } = await admin
        .from("assets")
        .select("id, organization_id, property_id, asset_code, name, asset_type, floor, location, status")
        .eq("qr_token", token)
        .is("deleted_at", null)
        .maybeSingle();

      if (assetError) {
        console.error("[saas-mobile-server] ppm scan asset lookup error:", assetError);
        return NextResponse.json({ error: assetError.message }, { status: 500 });
      }
      if (!asset) {
        return NextResponse.json(
          { error: "This QR code does not match any asset" },
          { status: 404 }
        );
      }

      const access = await getPropertyAccess(auth.user.id, asset.property_id);
      if (!access.authorized) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }

      const { data: schedules, error } = await admin
        .from("ppm_schedules")
        .select(SCHEDULE_COLUMNS)
        .eq("asset_id", asset.id)
        .order("planned_date", { ascending: false })
        .limit(50);

      if (error) {
        console.error("[saas-mobile-server] ppm scan schedules error:", error);
        return NextResponse.json({ error: error.message }, { status: 500 });
      }

      // Same lifecycle event web records for a scan (non-fatal).
      const { error: eventError } = await admin.from("asset_events").insert({
        asset_id: asset.id,
        organization_id: asset.organization_id,
        property_id: asset.property_id,
        event_type: "scan",
        title: "QR scanned",
        metadata: { via: "qr", anonymous: false, source: "mobile_ppm" },
        created_by: auth.user.id,
      });
      if (eventError) console.warn("[saas-mobile-server] ppm scan event insert:", eventError.message);

      return NextResponse.json({
        success: true,
        asset,
        schedules: schedules ?? [],
        other_property: !!propertyId && asset.property_id !== propertyId,
      });
    }

    // ── Text search within a property ───────────────────────────────────────
    if (!propertyId) {
      return NextResponse.json({ error: "propertyId is required" }, { status: 400 });
    }
    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const safe = sanitizeSearchTerm(term ?? "");
    if (!safe) {
      return NextResponse.json({ success: true, schedules: [] });
    }

    const { data: schedules, error } = await admin
      .from("ppm_schedules")
      .select(SCHEDULE_COLUMNS)
      .eq("property_id", propertyId)
      .or(`system_name.ilike.%${safe}%,detail_name.ilike.%${safe}%`)
      .order("planned_date", { ascending: true })
      .limit(50);

    if (error) {
      console.error("[saas-mobile-server] ppm search GET error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, schedules: schedules ?? [] });
  } catch (error) {
    console.error("[saas-mobile-server] ppm search GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
