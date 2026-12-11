import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { getPropertyRole } from "@/lib/authorization";
import { APP_USAGE_VIEW_ROLES, WHATSAPP_SUMMARY_ROLES } from "../_lib/appUsage";

/**
 * GET /api/reports/capabilities?propertyId=<uuid>
 *
 * Which report actions the caller may see for this property, so the app only shows
 * buttons the server will accept. Display only: every action route still checks the
 * same rule itself.
 *   canViewAppUsage / canAssignSpoc   web app-usage routes: master admin or org_super_admin
 *   canSendWhatsAppSummary            web send-whatsapp-summary: master admin or
 *                                     org_super_admin / owner / admin / org_admin
 *   canDeleteSnagImports              snag-report DELETE: master admin, property_admin,
 *                                     org_super_admin or master_admin org role
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const propertyId = new URL(request.url).searchParams.get("propertyId");
    if (!propertyId || propertyId === "undefined" || propertyId === "null") {
      return NextResponse.json({ error: "propertyId is required" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();
    const userId = auth.user.id;

    const [{ data: property }, { data: profile }] = await Promise.all([
      admin.from("properties").select("organization_id").eq("id", propertyId).maybeSingle(),
      admin.from("users").select("is_master_admin").eq("id", userId).maybeSingle(),
    ]);
    const organizationId: string | null = property?.organization_id ?? null;
    const isMasterAdmin = profile?.is_master_admin === true;

    let orgRoles: string[] = [];
    let whatsappOrgRole: string | null = null;
    if (organizationId) {
      // Same membership reads as the App Usage access guard (is_active = true), and the
      // WhatsApp route's org membership read (is_active true or null).
      const [propRes, orgRes, waRes] = await Promise.all([
        admin.from("property_memberships").select("role").eq("user_id", userId).eq("organization_id", organizationId).eq("is_active", true),
        admin.from("organization_memberships").select("role").eq("user_id", userId).eq("organization_id", organizationId).eq("is_active", true),
        admin.from("organization_memberships").select("role").eq("user_id", userId).eq("organization_id", organizationId)
          .or("is_active.eq.true,is_active.is.null").maybeSingle(),
      ]);
      orgRoles = [...(propRes.data || []), ...(orgRes.data || [])]
        .map((m: any) => String(m.role || "").toLowerCase())
        .filter(Boolean);
      whatsappOrgRole = (waRes.data?.role || "").toLowerCase() || null;
    }

    const isOrgSuperAdmin = isMasterAdmin || orgRoles.some(r => APP_USAGE_VIEW_ROLES.includes(r));
    const canSendWhatsAppSummary = !!organizationId &&
      (isMasterAdmin || (!!whatsappOrgRole && WHATSAPP_SUMMARY_ROLES.includes(whatsappOrgRole)));

    const propertyRole = (await getPropertyRole(userId, propertyId))?.toLowerCase();
    const canDeleteSnagImports =
      isMasterAdmin ||
      propertyRole === "property_admin" ||
      (whatsappOrgRole === "org_super_admin" || whatsappOrgRole === "master_admin");

    return NextResponse.json({
      organizationId,
      canViewAppUsage: !!organizationId && isOrgSuperAdmin,
      canAssignSpoc: !!organizationId && isOrgSuperAdmin,
      canSendWhatsAppSummary,
      canDeleteSnagImports,
    });
  } catch (error) {
    console.error("[saas-mobile-server] report capabilities error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
