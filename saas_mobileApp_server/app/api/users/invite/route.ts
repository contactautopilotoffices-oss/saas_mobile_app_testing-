import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { isOrganizationUserManager } from "../_lib/managementRoles";

interface InviteUserRequest {
  email: string;
  organization_id: string;
  role?: "member" | "admin" | "owner";
}

// The invite link lands on the web app's auth callback, exactly like a web-sent invite.
// Unlike web, a client-supplied redirect_url is not accepted (fixed URL only).
const WEB_APP_URL = (
  process.env.WEB_APP_URL ||
  process.env.NEXT_PUBLIC_SITE_URL ||
  process.env.NEXT_PUBLIC_APP_URL ||
  "https://autopilotoffices.com"
).replace(/\/$/, "");

/**
 * POST /api/users/invite
 * Port of web POST /api/users/invite: invite a user to an organization via Supabase
 * inviteUserByEmail. Caller must be an active organization user manager
 * (org_super_admin/ops_super_admin/admin/owner) of that organization.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized. Please log in." }, { status: 401 });
    }

    const body: InviteUserRequest = await request.json();
    const { organization_id, role = "member" } = body ?? ({} as InviteUserRequest);
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";

    if (!email || !organization_id) {
      return NextResponse.json({ error: "Missing required fields: email, organization_id" }, { status: 400 });
    }
    if (!email.includes("@")) {
      return NextResponse.json({ error: "Invalid email format" }, { status: 400 });
    }
    if (!["member", "admin", "owner"].includes(role)) {
      return NextResponse.json({ error: "Invalid invitation role" }, { status: 400 });
    }

    const adminClient = createAdminClient();

    const { data: membership, error: permError } = await adminClient
      .from("organization_memberships")
      .select("role")
      .eq("organization_id", organization_id)
      .eq("user_id", auth.user.id)
      .eq("is_active", true)
      .maybeSingle();

    if (permError || !isOrganizationUserManager(membership?.role)) {
      return NextResponse.json(
        { error: "Forbidden. You must be an organization admin to invite users." },
        { status: 403 }
      );
    }

    const { data: inviteData, error: inviteError } = await adminClient.auth.admin.inviteUserByEmail(email, {
      redirectTo: `${WEB_APP_URL}/api/auth/callback`,
      data: {
        invited_by: auth.user.id,
        organization_id,
        role,
      },
    });

    if (inviteError) {
      console.error("[users/invite] invite error:", inviteError);
      return NextResponse.json({ error: inviteError.message }, { status: 500 });
    }

    // Pre-create organization membership (as web does).
    if (inviteData.user) {
      const { error: memberError } = await adminClient
        .from("organization_memberships")
        .upsert({
          organization_id,
          user_id: inviteData.user.id,
          role,
          is_active: true,
          approval_status: "approved",
        }, { onConflict: "organization_id,user_id" });

      if (memberError) {
        console.error("[users/invite] failed to pre-create membership:", memberError);
        // Non-fatal, as on web.
      }

      // Auto-approve: directly invited by an authorized org admin.
      await adminClient
        .from("users")
        .update({
          is_approved: true,
          approval_status: "approved",
          approved_by: auth.user.id,
          approved_at: new Date().toISOString(),
        })
        .eq("id", inviteData.user.id);
    }

    return NextResponse.json({
      success: true,
      message: `Invitation sent to ${email}`,
      user_id: inviteData.user?.id,
    });
  } catch (error) {
    console.error("[users/invite] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
