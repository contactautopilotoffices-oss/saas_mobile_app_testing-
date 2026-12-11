import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * GET /api/users/approval-status
 * The caller's OWN approval state (web reads these columns straight from public.users in
 * AuthContext, the login handler and /waiting-approval). Always scoped to the bearer token's
 * user id; no other user can be queried here.
 *
 * is_approved is web's effective flag (AuthContext approvedFlag): master admin, or
 * users.is_approved === true, or users.approval_status === 'approved'.
 * `application` mirrors the "Application Details" block on web /waiting-approval: the most recent
 * property membership (role + property name), else the organization membership.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userId = auth.user.id;
    const admin = createAdminClient();

    const { data: profile, error } = await admin
      .from("users")
      .select("is_approved, approval_status, rejection_reason, is_master_admin, onboarding_completed, created_at")
      .eq("id", userId)
      .maybeSingle();
    if (error) throw error;

    const isMasterAdmin = !!profile?.is_master_admin;
    const approved = isMasterAdmin || profile?.is_approved === true || profile?.approval_status === "approved";

    let application: { role: string | null; workspace_name: string | null } | null = null;
    if (profile && !isMasterAdmin) {
      const { data: propMemb } = await admin
        .from("property_memberships")
        .select("role, properties(name)")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (propMemb) {
        const prop: any = Array.isArray((propMemb as any).properties) ? (propMemb as any).properties[0] : (propMemb as any).properties;
        application = { role: (propMemb as any).role || null, workspace_name: prop?.name || null };
      } else {
        const { data: orgMemb } = await admin
          .from("organization_memberships")
          .select("role, organizations(name)")
          .eq("user_id", userId)
          .limit(1)
          .maybeSingle();
        if (orgMemb) {
          const org: any = Array.isArray((orgMemb as any).organizations) ? (orgMemb as any).organizations[0] : (orgMemb as any).organizations;
          application = { role: (orgMemb as any).role || null, workspace_name: org?.name || null };
        }
      }
    }

    return NextResponse.json({
      profile_exists: !!profile,
      is_master_admin: isMasterAdmin,
      is_approved: approved,
      // Raw column (null when unset), so a user who has not applied yet is not mistaken for pending.
      approval_status: profile?.approval_status ?? (approved ? "approved" : null),
      rejection_reason: profile?.rejection_reason ?? null,
      onboarding_completed: !!profile?.onboarding_completed,
      registered_at: profile?.created_at ?? null,
      application,
    });
  } catch (error: any) {
    console.error("[saas-mobile-server] users/approval-status error:", error);
    return NextResponse.json({ error: error?.message || "Internal server error" }, { status: 500 });
  }
}
