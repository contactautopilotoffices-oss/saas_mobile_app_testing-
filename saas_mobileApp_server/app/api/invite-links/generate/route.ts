import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { isMasterAdmin } from "../../users/_lib/managementRoles";
import { CREATE_ALLOWED_ROLES } from "../../users/_lib/roles";

// The link opens the web app, exactly like a web-generated link (web: NEXT_PUBLIC_APP_URL/join?code=).
const WEB_APP_URL = (
  process.env.WEB_APP_URL ||
  process.env.NEXT_PUBLIC_APP_URL ||
  process.env.NEXT_PUBLIC_SITE_URL ||
  "https://autopilotoffices.com"
).replace(/\/$/, "");

const inviteUrlFor = (code: string) => `${WEB_APP_URL}/join?code=${encodeURIComponent(code)}`;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * POST /api/invite-links/generate  { organization_id, property_id, role, expires_at?, max_uses?, metadata? }
 * Port of web POST /api/invite-links/generate: create a signup link for a property. Master admin only.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!(await isMasterAdmin(auth.user.id))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await request.json();
    const { organization_id, property_id, role, expires_at, max_uses, metadata } = body ?? {};

    if (!organization_id || !property_id || !role) {
      return NextResponse.json({ error: "Missing required fields: organization_id, property_id, role" }, { status: 400 });
    }
    if (role === "master_admin" || !(CREATE_ALLOWED_ROLES as readonly string[]).includes(role)) {
      return NextResponse.json({ error: `Invalid role "${role}"` }, { status: 400 });
    }

    const adminClient = createAdminClient();
    const { data: property, error: propertyError } = await adminClient
      .from("properties")
      .select("organization_id")
      .eq("id", property_id)
      .maybeSingle();
    if (propertyError) throw propertyError;
    if (!property || property.organization_id !== organization_id) {
      return NextResponse.json({ error: "Property does not belong to the supplied organization" }, { status: 400 });
    }

    // Unique code from the DB helper, with web's fallback.
    const { data: codeData } = await adminClient.rpc("generate_invite_code");
    const invitationCode = (typeof codeData === "string" && codeData) || `INV_${Math.random().toString(36).substring(2, 15)}`;

    // Default expiry 7 days (as web).
    const parsedExpiry = expires_at ? new Date(expires_at) : null;
    const expiresAtDate = parsedExpiry && !Number.isNaN(parsedExpiry.getTime()) ? parsedExpiry : new Date(Date.now() + 7 * DAY_MS);
    const maxUses = Number.isFinite(Number(max_uses)) && Number(max_uses) >= 1 ? Math.min(Math.floor(Number(max_uses)), 1000) : 1;

    const { data: inviteLink, error: insertError } = await adminClient
      .from("invite_links")
      .insert({
        organization_id,
        property_id,
        role,
        invitation_code: invitationCode,
        expires_at: expiresAtDate.toISOString(),
        created_by: auth.user.id,
        max_uses: maxUses,
        metadata: metadata && typeof metadata === "object" ? metadata : {},
      })
      .select(`
        *,
        organization:organizations(id, name, code),
        property:properties(id, name, code)
      `)
      .single();

    if (insertError) {
      console.error("[invite-links/generate] insert error:", insertError);
      return NextResponse.json({ error: "Failed to create invite link" }, { status: 500 });
    }

    return NextResponse.json({ ...inviteLink, invite_url: inviteUrlFor(invitationCode) }, { status: 201 });
  } catch (error) {
    console.error("[saas-mobile-server] invite-links/generate POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * GET /api/invite-links/generate?organization_id=&property_id=
 * Port of web GET: list invite links, newest first. Master admin only.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!(await isMasterAdmin(auth.user.id))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const organizationId = request.nextUrl.searchParams.get("organization_id");
    const propertyId = request.nextUrl.searchParams.get("property_id");

    let query = createAdminClient()
      .from("invite_links")
      .select(`
        *,
        organization:organizations(id, name, code),
        property:properties(id, name, code),
        created_by_user:users!invite_links_created_by_fkey(id, full_name, email)
      `)
      .order("created_at", { ascending: false });
    if (organizationId) query = query.eq("organization_id", organizationId);
    if (propertyId) query = query.eq("property_id", propertyId);

    const { data: inviteLinks, error: fetchError } = await query;
    if (fetchError) {
      console.error("[invite-links/generate] list error:", fetchError);
      return NextResponse.json({ error: "Failed to fetch invite links" }, { status: 500 });
    }

    return NextResponse.json(
      (inviteLinks || []).map((link: any) => ({ ...link, invite_url: inviteUrlFor(link.invitation_code) }))
    );
  } catch (error) {
    console.error("[saas-mobile-server] invite-links/generate GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
