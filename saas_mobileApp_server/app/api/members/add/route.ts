import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkOrganizationUserManager, checkPropertyUserManager, isMasterAdmin, isOrganizationWideUserRole } from "../../users/_lib/managementRoles";
import { CREATE_ALLOWED_ROLES } from "../../users/_lib/roles";

// Org-wide roles = web isOrganizationWideUserRole (saas_one/backend/lib/users/managementRoles.ts),
// shared so new roles (web 54fbcddd: it, design, bd_rep, bd_admin) stay in sync.

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const { email, property_id, organization_id, role } = body;

    if (!email) {
      return NextResponse.json({ error: "Email is required" }, { status: 400 });
    }

    const memberRole: string = role || "staff";
    const isOrgWideRole = isOrganizationWideUserRole(memberRole);

    if (!(CREATE_ALLOWED_ROLES as readonly string[]).includes(memberRole)) {
      return NextResponse.json({ error: `Invalid role "${memberRole}"` }, { status: 400 });
    }
    if (!organization_id && !property_id) {
      return NextResponse.json({ error: "organization_id or property_id is required" }, { status: 400 });
    }
    if (isOrgWideRole && !organization_id) {
      return NextResponse.json({ error: "organization_id is required for organization-wide roles" }, { status: 400 });
    }

    const callerIsMaster = await isMasterAdmin(auth.user.id);
    if (memberRole === "master_admin" && !callerIsMaster) {
      return NextResponse.json({ error: "Forbidden. Only Master Admins can create other Master Admins." }, { status: 403 });
    }

    // Same split and rule as web POST /api/users/create: org-wide roles (or no property) go to
    // organization_memberships and need an organization user manager; property roles need the
    // property's user manager (property_admin or organization user manager). Master admins pass both.
    const writesOrgMembership = !!organization_id && (isOrgWideRole || !property_id);
    if (!callerIsMaster) {
      if (writesOrgMembership || (isOrgWideRole && property_id)) {
        const scope = await checkOrganizationUserManager(auth.user.id, organization_id);
        if (!scope.ok) return NextResponse.json({ error: scope.error }, { status: scope.status });
      }
      if (property_id) {
        const scope = await checkPropertyUserManager(auth.user.id, property_id);
        if (!scope.ok) return NextResponse.json({ error: scope.error }, { status: scope.status });
      }
    }

    const admin = createAdminClient();

    if (property_id && organization_id) {
      const { data: property } = await admin
        .from("properties")
        .select("organization_id")
        .eq("id", property_id)
        .maybeSingle();
      if (!property || property.organization_id !== organization_id) {
        return NextResponse.json({ error: "Property does not belong to the supplied organization" }, { status: 400 });
      }
    }

    // Check if user exists
    const { data: existingUser, error: lookupError } = await admin
      .from("users")
      .select("id, full_name, email")
      .eq("email", email.toLowerCase().trim())
      .maybeSingle();

    if (lookupError) {
      console.error("[members/add] lookup error:", lookupError);
      return NextResponse.json({ error: "Failed to lookup user" }, { status: 500 });
    }

    if (!existingUser) {
      return NextResponse.json({
        success: false,
        error: "User not found. Ask the user to sign up first, then add them here."
      }, { status: 404 });
    }

    const now = new Date().toISOString();

    if (writesOrgMembership) {
      const { error: orgMemError } = await admin
        .from("organization_memberships")
        .upsert({
          user_id: existingUser.id,
          organization_id: organization_id,
          role: memberRole,
          is_active: true,
          approval_status: "approved",
          joined_at: now,
        }, { onConflict: "user_id,organization_id" });

      if (orgMemError) {
        console.error("[members/add] org membership error:", orgMemError);
        return NextResponse.json({ error: "Failed to add to organization" }, { status: 500 });
      }
    }

    if (property_id) {
      const { error: memError } = await admin
        .from("property_memberships")
        .upsert({
          user_id: existingUser.id,
          property_id: property_id,
          organization_id: organization_id,
          role: memberRole,
          is_active: true,
          approval_status: "approved",
          joined_at: now,
        }, { onConflict: "user_id,property_id" });

      if (memError) {
        console.error("[members/add] property membership error:", memError);
        return NextResponse.json({ error: "Failed to add to property" }, { status: 500 });
      }
    }

    const { error: auditError } = await admin.from("user_management_audit_logs").insert({
      action: "member_add",
      target_user_id: existingUser.id,
      admin_user_id: auth.user.id,
      details: { propertyId: property_id || null, organizationId: organization_id || null, role: memberRole },
    });
    if (auditError) console.error("[members/add] audit log error:", auditError);

    return NextResponse.json({
      success: true,
      message: `${existingUser.full_name} added successfully`,
      user: {
        id: existingUser.id,
        email: existingUser.email,
        full_name: existingUser.full_name,
        role: memberRole
      },
    });
  } catch (error) {
    console.error("[members/add] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
