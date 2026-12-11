import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendWhatsAppMessage } from "@/lib/whatsapp/whatsappService";
import { buildWelcomeMessage } from "@/lib/whatsapp/welcomeMessage";
import { isMasterAdmin, isOrganizationUserManager, isOrganizationWideUserRole } from "../_lib/managementRoles";
import { CREATE_ALLOWED_ROLES, RESOLVER_SKILLS } from "../_lib/roles";
import { ensureEmployeeProfile } from "../_lib/employeeProfile";

interface CreateUserRequest {
  email: string;
  password?: string;
  full_name: string;
  phone?: string;
  organization_id: string;
  role?: string;
  username?: string;
  create_master_admin?: boolean;
  property_id?: string | null;
  specialization?: string;
  skills?: string[];
}

// Supabase Auth's default minimum length.
const MIN_PASSWORD_LENGTH = 6;

/**
 * POST /api/users/create
 * Port of web POST /api/users/create (saas_one/app/api/users/create/route.ts): an admin creates an
 * auth account directly and adds it to the organization / property, auto-approved.
 *
 * Permission (as web): master admin; otherwise an active organization user manager
 * (org_super_admin/ops_super_admin/admin/owner) of the organization, or the active property_admin
 * of the target property when the role is a property-level role. Only master admins create master admins.
 *
 * Unlike web, a password is required: the server never invents one. Admins who do not want to set a
 * password use POST /api/users/invite (email invitation) instead.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized. Please log in." }, { status: 401 });
    }
    const currentUserId = auth.user.id;

    const body = (await request.json()) as CreateUserRequest;
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const full_name = typeof body?.full_name === "string" ? body.full_name.trim() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const { organization_id, username } = body ?? ({} as CreateUserRequest);
    const role = body?.role || "staff";

    const createMasterAdmin = body?.create_master_admin === true || role === "master_admin";

    if (!email || !full_name || (!organization_id && !createMasterAdmin)) {
      return NextResponse.json(
        { error: "Missing required fields: email, full_name, and organization_id (unless creating master admin)" },
        { status: 400 }
      );
    }
    if (!email.includes("@")) {
      return NextResponse.json({ error: "Invalid email format" }, { status: 400 });
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      return NextResponse.json(
        { error: `A password of at least ${MIN_PASSWORD_LENGTH} characters is required. To let the user choose their own, send an email invitation instead.` },
        { status: 400 }
      );
    }
    if (!(CREATE_ALLOWED_ROLES as readonly string[]).includes(role)) {
      return NextResponse.json(
        { error: `Invalid role "${role}". Allowed: ${CREATE_ALLOWED_ROLES.join(", ")}` },
        { status: 400 }
      );
    }

    const adminClient = createAdminClient();
    const isCurrentMasterAdmin = await isMasterAdmin(currentUserId);

    // Validate the supplied workspace even for master admins before creating an account.
    if (body.property_id && role !== "accounts") {
      const { data: property, error } = await adminClient
        .from("properties")
        .select("organization_id")
        .eq("id", body.property_id)
        .maybeSingle();
      if (error) throw error;
      if (!property || property.organization_id !== organization_id) {
        return NextResponse.json({ error: "Property does not belong to the supplied organization" }, { status: 400 });
      }
    }

    if (createMasterAdmin) {
      if (!isCurrentMasterAdmin) {
        return NextResponse.json({ error: "Forbidden. Only Master Admins can create other Master Admins." }, { status: 403 });
      }
    } else if (!isCurrentMasterAdmin) {
      const { data: orgMembership, error: orgPermissionError } = await adminClient
        .from("organization_memberships")
        .select("role")
        .eq("organization_id", organization_id)
        .eq("user_id", currentUserId)
        .eq("is_active", true)
        .maybeSingle();
      if (orgPermissionError) throw orgPermissionError;
      let isPropertyAdmin = false;
      if (body.property_id && !isOrganizationWideUserRole(role)) {
        const { data: propMembership, error: propertyPermissionError } = await adminClient
          .from("property_memberships")
          .select("role")
          .eq("property_id", body.property_id)
          .eq("user_id", currentUserId)
          .eq("is_active", true)
          .maybeSingle();
        if (propertyPermissionError) throw propertyPermissionError;
        isPropertyAdmin = propMembership?.role === "property_admin";
      }
      if (!isOrganizationUserManager(orgMembership?.role) && !isPropertyAdmin) {
        return NextResponse.json(
          { error: "Forbidden. You must administer this organization or property to create users." },
          { status: 403 }
        );
      }
    }

    const { data: userData, error: createError } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true, // Admin-created accounts are confirmed (as web).
      user_metadata: {
        full_name,
        username: username || email.split("@")[0],
        created_by: currentUserId,
        organization_id: organization_id || null,
      },
    });

    if (createError) {
      console.error("[users/create] createUser error:", createError);
      const lower = createError.message.toLowerCase();
      const isDuplicate = (createError as any).code === "email_exists" ||
        lower.includes("already registered") || lower.includes("already been registered");
      if (isDuplicate) {
        return NextResponse.json(
          { error: `A user with email "${email}" is already registered in the app. If this is an existing employee, map their ECode in the Employee Directory or App Reconciliation tab.` },
          { status: 409 }
        );
      }
      return NextResponse.json({ error: createError.message }, { status: 400 });
    }
    if (!userData.user) {
      return NextResponse.json({ error: "User creation failed - no user returned" }, { status: 500 });
    }
    const createdUserId = userData.user.id;

    if (createMasterAdmin) {
      const { error: updateError } = await adminClient.from("users").update({ is_master_admin: true }).eq("id", createdUserId);
      if (updateError) console.error("[users/create] failed to set master admin flag:", updateError);
    }

    // Accounts is organization-wide, even if a client supplies a property (as web).
    const property_id = role === "accounts" ? undefined : body.property_id || undefined;
    const IS_ORG_WIDE_ROLE = isOrganizationWideUserRole(role);

    // org-wide roles -> organization_memberships; others -> property_memberships. Roll back on failure.
    if (IS_ORG_WIDE_ROLE && organization_id) {
      let { error: memberError } = await adminClient
        .from("organization_memberships")
        .insert({ organization_id, user_id: createdUserId, role, is_active: true, approval_status: "approved" });

      // Web: if the app_role enum lacks the role (hr/hr_head on older DBs), fall back to staff.
      if (memberError && role !== "accounts" && memberError.message.includes("enum app_role")) {
        console.warn(`[users/create] role "${role}" not in app_role enum, falling back to "staff"`);
        const fallback = await adminClient
          .from("organization_memberships")
          .insert({ organization_id, user_id: createdUserId, role: "staff", is_active: true, approval_status: "approved" });
        memberError = fallback.error;
      }

      if (memberError) {
        await adminClient.auth.admin.deleteUser(createdUserId);
        return NextResponse.json(
          { error: `User created but membership failed — rolled back. Reason: ${memberError.message}` },
          { status: 500 }
        );
      }
    }

    // ops_super_admin gets every property of the organization (as web).
    if (role === "ops_super_admin" && organization_id) {
      const { data: orgProps } = await adminClient.from("properties").select("id").eq("organization_id", organization_id);
      if (orgProps && orgProps.length > 0) {
        const { error: opsPropErr } = await adminClient.from("property_memberships").upsert(
          orgProps.map((p: { id: string }) => ({
            property_id: p.id,
            organization_id,
            user_id: createdUserId,
            role: "ops_super_admin",
            is_active: true,
            approval_status: "approved",
          })),
          { onConflict: "user_id,property_id" }
        );
        if (opsPropErr) console.error("[users/create] ops_super_admin property assignment failed:", opsPropErr);
      }
    }

    if (property_id && role !== "ops_super_admin") {
      const { error: propMemberError } = await adminClient.from("property_memberships").insert({
        property_id,
        organization_id: organization_id || null,
        user_id: createdUserId,
        role,
        is_active: true,
        approval_status: "approved",
      });
      if (propMemberError) {
        if (!IS_ORG_WIDE_ROLE) await adminClient.auth.admin.deleteUser(createdUserId);
        return NextResponse.json(
          { error: `User created but property membership failed. Reason: ${propMemberError.message}` },
          { status: 500 }
        );
      }
    }

    // Skills (staff / mst / soft_service_supervisor): mst_skills mapping + resolver_stats for the property (as web).
    // Owner 2026-11-16 (web 196be13a): `soft_service_supervisor` is included so the soft service skills the invite
    // form offers that role are stored and a resolver row is seeded (limited to soft_services via RESOLVER_SKILLS).
    const skills = Array.isArray(body.skills) ? body.skills.filter((s) => typeof s === "string") : [];
    const effectiveSkills = skills.length > 0 ? skills : body.specialization ? [body.specialization] : [];
    if ((role === "staff" || role === "mst" || role === "soft_service_supervisor") && effectiveSkills.length > 0) {
      for (const skillCode of effectiveSkills) {
        const { error: skillError } = await adminClient.from("mst_skills").insert({ user_id: createdUserId, skill_code: skillCode });
        if (skillError && !skillError.message.toLowerCase().includes("duplicate key")) {
          console.error("[users/create] skill assignment error:", skillError);
        }
      }

      if (property_id) {
        const skillsForResolver = effectiveSkills.filter((s) => (RESOLVER_SKILLS[role] ?? []).includes(s));
        if (skillsForResolver.length > 0) {
          const { data: skillGroups } = await adminClient
            .from("skill_groups")
            .select("id, code")
            .eq("is_active", true)
            .in("code", skillsForResolver);
          if (skillGroups && skillGroups.length > 0) {
            const { error: statsError } = await adminClient.from("resolver_stats").insert(
              skillGroups.map((sg: { id: string }) => ({
                user_id: createdUserId,
                property_id,
                skill_group_id: sg.id,
                current_floor: 1,
                avg_resolution_minutes: 60,
                total_resolved: 0,
                is_available: true,
              }))
            );
            if (statsError && !statsError.message.toLowerCase().includes("duplicate key")) {
              console.error("[users/create] resolver stats error:", statsError);
            }
          }
        }
      }
    }

    // Phone, onboarding done, auto-approved because an authorized admin created the account (as web).
    const phone = typeof body.phone === "string" && body.phone.trim() ? body.phone.trim() : null;
    const userProfileUpdates: Record<string, unknown> = {
      onboarding_completed: true,
      is_approved: true,
      approval_status: "approved",
      approved_by: currentUserId,
      approved_at: new Date().toISOString(),
    };
    if (phone) userProfileUpdates.phone = phone;
    await adminClient.from("users").update(userProfileUpdates).eq("id", createdUserId);

    const employeeProfile = await ensureEmployeeProfile(adminClient, {
      organizationId: organization_id || null,
      userId: createdUserId,
      email,
      fullName: full_name,
      phone,
      appRole: role,
    });

    // Welcome WhatsApp (best-effort, never blocks creation) — web sends it from create as well.
    if (phone) {
      sendWhatsAppMessage(phone, buildWelcomeMessage(full_name)).catch(() => {});
    }

    return NextResponse.json({
      success: true,
      message: `User ${email} created successfully.`,
      user: {
        id: createdUserId,
        email: userData.user.email,
        full_name,
        role: createMasterAdmin ? "master_admin" : role,
      },
      requiresPasswordReset: false,
      employeeProfile,
    });
  } catch (error) {
    console.error("[saas-mobile-server] users/create error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
