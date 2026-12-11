import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { getUserProfile } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * GET/PATCH /api/organizations/[id]/settings
 * Port of web app/api/admin/organizations/[orgId] (organization_settings), which backs the
 * Settings tabs "Omnichannel Notifications", "Email Service" and "WhatsApp Service".
 *
 * PATCH: same writable fields, same upsert on organization_id and the same authorisation as
 * web (master/super admin flag, or an org membership role in WEB_ALLOWED_ROLES).
 * GET: web lets any signed-in user read any org's settings; this row holds the service
 * configs, so here GET needs the same authorisation as PATCH.
 */

const WEB_ALLOWED_ROLES = new Set(["org_super_admin", "master_admin", "owner", "org_admin", "procurement", "admin", "bd_super_admin"]);
const WRITABLE_FIELDS = [
  "email_preferences",
  "email_templates",
  "email_service_config",
  "whatsapp_service_config",
  "whatsapp_templates",
  "notification_matrix",
] as const;

async function canEditOrgSettings(userId: string, orgId: string) {
  const admin = createAdminClient();
  const profile = await getUserProfile(userId);
  if (profile?.is_master_admin) return true;

  // is_super_admin is read on its own so a missing column cannot hide is_master_admin
  const { data: superRow, error: superErr } = await admin.from("users").select("is_super_admin").eq("id", userId).maybeSingle();
  if (!superErr && (superRow as any)?.is_super_admin) return true;

  const { data: memberships } = await admin
    .from("organization_memberships")
    .select("role")
    .eq("user_id", userId)
    .eq("organization_id", orgId)
    .or("is_active.eq.true,is_active.is.null");

  return (memberships ?? []).some((m: any) => m.role && WEB_ALLOWED_ROLES.has(String(m.role).toLowerCase().trim()));
}

export async function GET(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id: orgId } = await props.params;

    if (!(await canEditOrgSettings(auth.user.id, orgId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();
    const { data: orgSettings, error } = await admin
      .from("organization_settings")
      .select("*")
      .eq("organization_id", orgId)
      .maybeSingle();

    if (error) {
      console.error("[GET /api/organizations/:id/settings] error:", error);
      return NextResponse.json({ error: "Failed to fetch organization settings" }, { status: 500 });
    }

    // Same body as web (the row, or a stub when none exists yet)
    return NextResponse.json(orgSettings || { organization_id: orgId });
  } catch (error) {
    console.error("[GET /api/organizations/:id/settings] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id: orgId } = await props.params;

    if (!(await canEditOrgSettings(auth.user.id, orgId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const updateData: Record<string, unknown> = {};
    for (const field of WRITABLE_FIELDS) {
      if (body[field] !== undefined) updateData[field] = body[field];
    }
    if (Object.keys(updateData).length === 0) {
      return NextResponse.json({ error: "No fields to update" }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: orgSettings, error: updateError } = await admin
      .from("organization_settings")
      .upsert(
        { organization_id: orgId, ...updateData, updated_at: new Date().toISOString() },
        { onConflict: "organization_id" }
      )
      .select()
      .single();

    if (updateError) {
      console.error("[PATCH /api/organizations/:id/settings] error:", updateError);
      return NextResponse.json({ error: "Failed to update organization settings" }, { status: 500 });
    }

    return NextResponse.json(orgSettings);
  } catch (error) {
    console.error("[PATCH /api/organizations/:id/settings] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
