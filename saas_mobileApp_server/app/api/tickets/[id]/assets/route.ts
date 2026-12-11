import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

const ORG_ADMIN_ROLES = ["org_super_admin", "org_admin", "master_admin", "ops_super_admin", "owner"];

/**
 * Parse a scanned QR string into an asset qr_token. Same rule as web
 * frontend/lib/assets/roles.ts assetTokenFromScan (".../a/<token>" URL or JSON
 * { asset_token }), plus a bare token like the PPM scan route accepts.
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

async function loadTicket(ticketId: string) {
  const admin = createAdminClient();
  const { data } = await admin
    .from("tickets")
    .select("id, assigned_to, property_id, organization_id, ticket_number, title")
    .eq("id", ticketId)
    .maybeSingle();
  return data;
}

/**
 * GET /api/tickets/[id]/assets
 *   Assets logged against this ticket (web "Asset(s) Worked On" card; every role
 *   with access to the ticket's property can read it). Returns { events }.
 *
 * GET /api/tickets/[id]/assets?code=<scanned QR text>
 *   Asset preview for the Log Asset Work flow (web calls /api/assets/scan/[token]
 *   for the same preview, which also records a 'scan' lifecycle event). Returns { asset }.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id: ticketId } = await context.params;

    const ticket = await loadTicket(ticketId);
    if (!ticket) return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    const access = await getPropertyAccess(auth.user.id, ticket.property_id);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    const code = new URL(request.url).searchParams.get("code");

    if (code !== null) {
      const token = assetTokenFromScan(code);
      if (!token) {
        return NextResponse.json(
          { error: "That QR code is not an asset tag. Scan the asset label near the equipment." },
          { status: 404 }
        );
      }
      const { data: asset } = await admin
        .from("assets")
        .select("id, organization_id, property_id, asset_code, name, floor, location")
        .eq("qr_token", token)
        .is("deleted_at", null)
        .maybeSingle();
      if (!asset) return NextResponse.json({ error: "That QR code does not match a known asset" }, { status: 404 });

      // Same lifecycle event web's scan preview records (non-fatal).
      const { error: eventError } = await admin.from("asset_events").insert({
        asset_id: asset.id,
        organization_id: asset.organization_id,
        property_id: asset.property_id,
        event_type: "scan",
        title: "QR scanned",
        metadata: { via: "qr", anonymous: false, source: "mobile_ticket" },
        created_by: auth.user.id,
      });
      if (eventError) console.warn("[saas-mobile-server] ticket asset scan event insert:", eventError.message);

      return NextResponse.json({
        asset: { id: asset.id, asset_code: asset.asset_code, name: asset.name, floor: asset.floor, location: asset.location },
        qr_token: token,
        other_property: asset.property_id !== ticket.property_id,
      });
    }

    const { data: events, error } = await admin
      .from("asset_events")
      .select(`
        id, title, description, occurred_at,
        created_by_user:users!asset_events_created_by_fkey(id, full_name),
        asset:assets(id, asset_code, name, qr_token, floor, location,
          category:asset_categories(name, color))
      `)
      .eq("ticket_id", ticketId)
      .eq("event_type", "ticket_work")
      .order("occurred_at", { ascending: false });

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ events: events ?? [] });
  } catch (error) {
    console.error("[saas-mobile-server] tickets/[id]/assets GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * POST /api/tickets/[id]/assets — web's MST flow: scan an asset's QR, write what
 * was fixed. Same rule as web: only the ticket's assignee (or a master / org admin)
 * may log work, and the asset must belong to the ticket's property.
 *
 * Body: { asset_id?, qr_token?, note } — one of asset_id / qr_token is required.
 * qr_token may also be the raw scanned text (URL / JSON), parsed like the scan route.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;
    const { id: ticketId } = await context.params;

    const body = await request.json().catch(() => ({}));
    const { asset_id, qr_token, note } = body ?? {};
    if (!asset_id && !qr_token) return NextResponse.json({ error: "asset_id or qr_token is required" }, { status: 400 });
    if (!note || !String(note).trim()) {
      return NextResponse.json({ error: "A short note on what was fixed is required" }, { status: 400 });
    }
    const noteText = String(note).trim().slice(0, 400);

    const ticket = await loadTicket(ticketId);
    if (!ticket) return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    const access = await getPropertyAccess(userId, ticket.property_id);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    const { data: profile } = await admin.from("users").select("is_master_admin").eq("id", userId).maybeSingle();
    let isAdmin = profile?.is_master_admin === true;
    if (!isAdmin && ticket.organization_id) {
      const { data: orgAdminRow } = await admin
        .from("organization_memberships")
        .select("role")
        .eq("user_id", userId)
        .eq("organization_id", ticket.organization_id)
        .eq("is_active", true)
        .in("role", ORG_ADMIN_ROLES)
        .maybeSingle();
      isAdmin = !!orgAdminRow;
    }
    if (!isAdmin && ticket.assigned_to !== userId) {
      return NextResponse.json({ error: "You must be assigned to this ticket to log asset work on it" }, { status: 403 });
    }

    let asset: { id: string; organization_id: string; property_id: string; name: string; asset_code: string } | null = null;
    if (asset_id) {
      const { data } = await admin
        .from("assets")
        .select("id, organization_id, property_id, name, asset_code")
        .eq("id", asset_id)
        .is("deleted_at", null)
        .maybeSingle();
      asset = data;
    } else {
      const token = assetTokenFromScan(String(qr_token));
      if (token) {
        const { data } = await admin
          .from("assets")
          .select("id, organization_id, property_id, name, asset_code")
          .eq("qr_token", token)
          .is("deleted_at", null)
          .maybeSingle();
        asset = data;
      }
    }
    if (!asset) return NextResponse.json({ error: "That QR code does not match a known asset" }, { status: 404 });
    if (asset.property_id !== ticket.property_id) {
      return NextResponse.json({ error: "This asset belongs to a different property than the ticket" }, { status: 409 });
    }

    // Web recordAssetEvent(...) insert
    const { data: created, error: eventError } = await admin
      .from("asset_events")
      .insert({
        asset_id: asset.id,
        organization_id: asset.organization_id,
        property_id: asset.property_id,
        event_type: "ticket_work",
        title: `Worked on via ticket ${ticket.ticket_number}`,
        description: noteText,
        ticket_id: ticketId,
        photo_urls: [],
        occurred_at: new Date().toISOString(),
        created_by: userId,
        metadata: {},
      })
      .select("id")
      .single();
    if (eventError || !created) {
      console.error("[saas-mobile-server] tickets/[id]/assets record event error:", eventError?.message);
      return NextResponse.json({ error: "Failed to log asset work" }, { status: 500 });
    }

    await admin.from("ticket_activity_log").insert({
      ticket_id: ticketId,
      user_id: userId,
      action: "asset_worked_on",
      old_value: asset.asset_code,
      new_value: noteText,
    });

    return NextResponse.json(
      {
        event: { id: created.id },
        asset: { id: asset.id, asset_code: asset.asset_code, name: asset.name },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("[saas-mobile-server] tickets/[id]/assets POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
