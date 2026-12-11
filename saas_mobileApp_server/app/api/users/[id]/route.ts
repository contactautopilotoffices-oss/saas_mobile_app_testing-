import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, invalidateAllAccessForUser } from "@/lib/auth";
import { canManageOrganization, canManageProperty, getUserProfile } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendWhatsAppMessage } from "@/lib/whatsapp/whatsappService";
import { buildWelcomeMessage } from "@/lib/whatsapp/welcomeMessage";

interface UpdateUserRequest {
  full_name?: string;
  phone?: string;
  user_photo_url?: string;
  is_active?: boolean;
  organizationId?: string;
  propertyId?: string;
  // Self-only profile fields (web /api/users/profile PATCH + SettingsView vendor shop name).
  // reporting_manager_id is never accepted, same as web.
  employee_code?: string;
  designation?: string;
  department?: string;
  location?: string;
  shop_name?: string;
}

type AdminClient = ReturnType<typeof createAdminClient>;

/**
 * Employee profile fields and reporting manager name, resolved the same way as web
 * GET /api/users/profile. Also the user's vendor row (SettingsView shows Shop Name for vendors).
 */
async function loadEmployeeDetails(admin: AdminClient, userId: string, email: string | null | undefined, isSelf: boolean) {
  const userFilter = email ? `user_id.eq.${userId},email.eq.${email}` : `user_id.eq.${userId}`;
  const [{ data: empProfile }, { data: vendor }] = await Promise.all([
    admin.from("employee_profiles").select("*").or(userFilter).limit(1).maybeSingle(),
    admin.from("vendors").select("id, shop_name").eq("user_id", userId).limit(1).maybeSingle(),
  ]);

  // Web auto-links an employee profile matched only by email
  if (isSelf && empProfile && !empProfile.user_id) {
    admin
      .from("employee_profiles")
      .update({ user_id: userId, reconciliation_status: "linked" })
      .eq("id", empProfile.id)
      .then(() => {}, () => {});
  }

  const withCode = (name: string, code?: string | null) => (code ? `${name} (${code})` : name);
  const nameOf = (prof: any) => {
    const u = Array.isArray(prof?.user) ? prof.user[0] : prof?.user;
    return u?.full_name || `${prof?.first_name || ""} ${prof?.last_name || ""}`.trim();
  };

  let reportingManagerName: string | null = null;
  if (empProfile?.reporting_manager_id) {
    const { data: mgrUser } = await admin
      .from("users")
      .select("full_name, id")
      .eq("id", empProfile.reporting_manager_id)
      .maybeSingle();
    if (mgrUser?.full_name) {
      const { data: mgrProf } = await admin
        .from("employee_profiles")
        .select("employee_code")
        .or(`user_id.eq.${mgrUser.id},id.eq.${empProfile.reporting_manager_id}`)
        .limit(1)
        .maybeSingle();
      reportingManagerName = withCode(mgrUser.full_name, mgrProf?.employee_code);
    } else {
      const { data: mgrEmpProf } = await admin
        .from("employee_profiles")
        .select("first_name, last_name, employee_code, user:users!user_id(full_name)")
        .eq("id", empProfile.reporting_manager_id)
        .maybeSingle();
      const baseName = mgrEmpProf ? nameOf(mgrEmpProf) : "";
      if (baseName) reportingManagerName = withCode(baseName, (mgrEmpProf as any)?.employee_code);
    }
  }
  if (!reportingManagerName && empProfile?.reporting_manager_code) {
    const { data: mgrProf } = await admin
      .from("employee_profiles")
      .select("first_name, last_name, employee_code, user:users!user_id(full_name)")
      .eq("employee_code", empProfile.reporting_manager_code)
      .limit(1)
      .maybeSingle();
    if (mgrProf) {
      const baseName = nameOf(mgrProf);
      if (baseName) reportingManagerName = withCode(baseName, (mgrProf as any).employee_code);
    } else {
      // Web fallback: the code column sometimes holds the manager's name
      reportingManagerName = empProfile.reporting_manager_code;
    }
  }

  return {
    employee_code: empProfile?.employee_code || null,
    department: empProfile?.department || null,
    designation: empProfile?.designation || null,
    location: empProfile?.location || null,
    reporting_manager_name: reportingManagerName,
    vendor: vendor ? { id: vendor.id, shop_name: vendor.shop_name ?? "" } : null,
  };
}

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    if (!id) {
      return NextResponse.json({ error: "User id is required" }, { status: 400 });
    }

    // Same as web /api/users/profile: you can only read your own profile (master admins excepted).
    // Every app caller requests its own id; this stops anyone reading others' email/phone/memberships.
    if (id !== auth.user.id) {
      const profile = await getUserProfile(auth.user.id);
      if (!profile?.is_master_admin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();

    // Fetch user profile
    const { data: user, error } = await admin
      .from("users")
      .select("id, full_name, email, phone, user_photo_url, created_at")
      .eq("id", id)
      .maybeSingle();

    if (error || !user) {
      // Fallback for new users whose trigger hasn't populated public.users yet
      if (id === auth.user.id) {
        return NextResponse.json({
          success: true,
          data: {
            id: auth.user.id,
            full_name: auth.user.email?.split('@')[0] || "User",
            email: auth.user.email || "",
            phone: null,
            user_photo_url: null,
            is_active: true,
            created_at: new Date().toISOString(),
            property_memberships: [],
            organization_memberships: []
          }
        });
      }
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Fetch property memberships
    const { data: propertyMemberships } = await admin
      .from("property_memberships")
      .select("id, property_id, role, is_active, properties(name, code)")
      .eq("user_id", id)
      .eq("is_active", true);

    // Fetch organization memberships
    const { data: orgMemberships } = await admin
      .from("organization_memberships")
      .select("id, organization_id, role, is_active, organizations(name)")
      .eq("user_id", id)
      .eq("is_active", true);

    let employee: Partial<Awaited<ReturnType<typeof loadEmployeeDetails>>> = {};
    try {
      employee = await loadEmployeeDetails(admin, id, user.email, id === auth.user.id);
    } catch (empErr) {
      console.warn("[users/[id]] GET employee details warning:", empErr);
    }

    return NextResponse.json({
      success: true,
      data: {
        ...user,
        ...employee,
        property_memberships: propertyMemberships ?? [],
        organization_memberships: orgMemberships ?? []
      }
    });
  } catch (error: any) {
    console.error("[users/[id]] GET error:", error);
    return NextResponse.json({ error: error.message || "Internal server error" }, { status: 500 });
  }
}

async function canManageTargetUser(actorUserId: string, targetUserId: string) {
  const profile = await getUserProfile(actorUserId);
  if (profile?.is_master_admin) return true;

  const admin = createAdminClient();

  const { data: targetOrgMemberships } = await admin
    .from("organization_memberships")
    .select("organization_id")
    .eq("user_id", targetUserId)
    .eq("is_active", true);

  if (targetOrgMemberships) {
    for (const membership of targetOrgMemberships) {
      if (await canManageOrganization(actorUserId, membership.organization_id)) {
        return true;
      }
    }
  }

  const { data: targetPropMemberships } = await admin
    .from("property_memberships")
    .select("property_id")
    .eq("user_id", targetUserId)
    .eq("is_active", true);

  if (targetPropMemberships) {
    for (const membership of targetPropMemberships) {
      if (await canManageProperty(actorUserId, membership.property_id)) {
        return true;
      }
    }
  }

  return false;
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    const body = (await request.json()) as UpdateUserRequest;
    const { full_name, phone, user_photo_url, is_active, organizationId, propertyId } = body;
    const { employee_code, designation, department, location, shop_name } = body;

    if (!id) {
      return NextResponse.json({ error: "User id is required" }, { status: 400 });
    }

    const isSelfUpdate = auth.user.id === id;
    const canManage = await canManageTargetUser(auth.user.id, id);

    if (!isSelfUpdate && !canManage) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (!isSelfUpdate && (organizationId || propertyId)) {
      const canManageScope = organizationId
        ? await canManageOrganization(auth.user.id, organizationId)
        : propertyId
        ? await canManageProperty(auth.user.id, propertyId)
        : false;
      if (!canManageScope) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    }

    if (isSelfUpdate && is_active !== undefined) {
      return NextResponse.json({ error: "Users cannot change their own active status" }, { status: 403 });
    }

    // Employee/vendor fields are self-service only, like web /api/users/profile
    const hasProfileFields = [employee_code, designation, department, location, shop_name].some((v) => v !== undefined);
    if (hasProfileFields && !isSelfUpdate) {
      return NextResponse.json({ error: "Only your own profile fields can be changed" }, { status: 403 });
    }
    const cleanECode =
      employee_code !== undefined && employee_code !== null ? String(employee_code).trim().toUpperCase() : undefined;

    const admin = createAdminClient();
    const updatePayload: Record<string, unknown> = {};
    if (full_name !== undefined) updatePayload.full_name = full_name ? String(full_name).trim() : null;
    // Same cleaning as web /api/users/profile: keep digits and +
    const cleanPhone = phone !== undefined ? (phone ? String(phone).replace(/[^0-9+]/g, "").trim() || null : null) : undefined;
    if (cleanPhone !== undefined) updatePayload.phone = cleanPhone;
    if (user_photo_url !== undefined) updatePayload.user_photo_url = user_photo_url;

    if (!Object.keys(updatePayload).length && is_active === undefined && !hasProfileFields) {
      return NextResponse.json({ error: "No supported fields to update" }, { status: 400 });
    }

    // Previous phone, to send web's welcome WhatsApp when a phone is set for the first time
    let previousPhone: string | null = null;
    if (isSelfUpdate && cleanPhone) {
      const { data: before } = await admin.from("users").select("phone").eq("id", id).maybeSingle();
      previousPhone = before?.phone ?? null;
    }

    let user = null;
    if (Object.keys(updatePayload).length > 0) {
      const { data, error } = await admin
        .from("users")
        .update(updatePayload)
        .eq("id", id)
        .select("id, full_name, email, phone, user_photo_url, created_at")
        .maybeSingle();

      if (error) {
        console.error("[saas-mobile-server] users/[id] PATCH update error:", error);
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
      user = data;
    } else {
      // Fetch user if we are only updating is_active
      const { data } = await admin.from("users").select("id, full_name, email, phone, user_photo_url, created_at").eq("id", id).maybeSingle();
      user = data;
    }
    
    if (!user) {
      // User doesn't exist in public.users yet, insert them
      const insertPayload = {
        id,
        email: auth.user.email || "",
        full_name: (updatePayload.full_name as string) || auth.user.email?.split("@")[0] || "User",
        phone: (updatePayload.phone as string) || null,
      };
      
      const { data: newUser, error: insertError } = await admin
        .from("users")
        .insert(insertPayload)
        .select("id, full_name, email, phone, user_photo_url, created_at")
        .single();
        
      if (insertError) {
        return NextResponse.json({ error: insertError.message }, { status: 500 });
      }
      user = newUser;
    }

    if (is_active === false && canManage) {
      if (propertyId) {
        await admin
          .from("property_memberships")
          .update({ is_active: false })
          .eq("user_id", id)
          .eq("property_id", propertyId);
      } else if (organizationId) {
        await admin
          .from("organization_memberships")
          .update({ is_active: false })
          .eq("user_id", id)
          .eq("organization_id", organizationId);

        const { data: properties } = await admin
          .from("properties")
          .select("id")
          .eq("organization_id", organizationId);

        if (properties?.length) {
          await admin
            .from("property_memberships")
            .update({ is_active: false })
            .eq("user_id", id)
            .in("property_id", properties.map((property) => property.id));
        }
      }
      await invalidateAllAccessForUser(id);
    }

    // Self-service profile save: same side effects as web /api/users/profile
    if (isSelfUpdate && (updatePayload.full_name !== undefined || cleanPhone !== undefined || hasProfileFields)) {
      try {
        const empUpdates: Record<string, unknown> = { updated_at: new Date().toISOString() };
        const cleanName = updatePayload.full_name as string | null | undefined;
        if (cleanName) {
          const parts = cleanName.split(" ");
          empUpdates.first_name = parts[0];
          empUpdates.last_name = parts.slice(1).join(" ") || "";
        }
        if (cleanPhone !== undefined) empUpdates.phone = cleanPhone;
        if (cleanECode !== undefined) empUpdates.employee_code = cleanECode;
        if (department !== undefined) empUpdates.department = department;
        if (designation !== undefined) empUpdates.designation = designation;
        if (location !== undefined) empUpdates.location = location;
        const email = auth.user.email;
        const { data: existingProf } = await admin
          .from("employee_profiles")
          .select("id")
          .or(email ? `user_id.eq.${id},email.eq.${email}` : `user_id.eq.${id}`)
          .maybeSingle();
        if (existingProf) {
          await admin.from("employee_profiles").update({ ...empUpdates, user_id: id }).eq("id", existingProf.id);
        }
        // Web creates an employee_profiles row only when a name or employee code is given and none exists
        else if (cleanECode || cleanName) {
          const defaultEmailPrefix = email ? email.split("@")[0] : "employee";
          const parts = (cleanName || defaultEmailPrefix).split(" ");
          await admin.from("employee_profiles").insert({
            user_id: id,
            employee_code: cleanECode || `E${Math.floor(100 + Math.random() * 900)}`,
            first_name: parts[0] || "Employee",
            last_name: parts.slice(1).join(" ") || "",
            email: email || "",
            phone: cleanPhone || null,
            department: department || "Operations",
            designation: designation || "Executive",
            location: location || "Lower Parel",
            reconciliation_status: "linked",
            is_active: true,
          });
        }
        const { data: authUserRes } = await admin.auth.admin.getUserById(id);
        await admin.auth.admin.updateUserById(id, {
          user_metadata: {
            ...(authUserRes?.user?.user_metadata || {}),
            ...(cleanName ? { full_name: cleanName } : {}),
            ...(cleanPhone !== undefined ? { phone: cleanPhone } : {}),
            ...(cleanECode !== undefined ? { employee_code: cleanECode } : {}),
          },
        });
      } catch (syncErr) {
        console.warn("[saas-mobile-server] users/[id] profile sync warning:", syncErr);
      }

      // SettingsView updates the caller's own vendor shop name (the vendors row linked to the user)
      if (shop_name !== undefined) {
        const { error: vendorError } = await admin
          .from("vendors")
          .update({ shop_name: String(shop_name ?? "").trim() })
          .eq("user_id", id);
        if (vendorError) {
          console.error("[saas-mobile-server] users/[id] PATCH vendor shop_name error:", vendorError);
          return NextResponse.json({ error: "Failed to update shop name" }, { status: 500 });
        }
      }

      if (cleanPhone && !previousPhone) {
        sendWhatsAppMessage(cleanPhone, buildWelcomeMessage((user as any)?.full_name || "there")).catch(() => {});
      }
    }

    return NextResponse.json({ success: true, user });
  } catch (error: any) {
    console.error("[saas-mobile-server] users/[id] PATCH error:", error);
    return NextResponse.json({ error: error.message || "Internal server error" }, { status: 500 });
  }
}

/**
 * DELETE /api/users/[id]
 * Mirrors web POST /api/users/delete: master admins only; soft delete that keeps the user's data.
 * Marks users.deleted_at + online_status offline, deactivates every membership, unlinks the
 * employee profile (so re-onboarding can auto-link) and writes user_management_audit_logs.
 * The auth user is never deleted; ?hard=true is refused (web has no hard delete).
 * Removing someone from one property/org is POST /api/users/remove-membership.
 */
export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    if (!id) {
      return NextResponse.json({ error: "User id is required" }, { status: 400 });
    }

    if (request.nextUrl.searchParams.get("hard") === "true") {
      return NextResponse.json({ error: "Hard delete is not supported. Users are soft-deleted." }, { status: 400 });
    }

    const profile = await getUserProfile(auth.user.id);
    if (!profile?.is_master_admin) {
      return NextResponse.json({ error: "Forbidden. Only Master Admins can delete users." }, { status: 403 });
    }

    const admin = createAdminClient();

    // Step 1: mark deleted + offline (preserves all their data).
    const now = new Date().toISOString();
    const { error: softDeleteError } = await admin
      .from("users")
      .update({ online_status: "offline", deleted_at: now })
      .eq("id", id);
    if (softDeleteError) {
      // Same fallback as web when deleted_at is unavailable.
      await admin.from("users").update({ online_status: "offline" }).eq("id", id);
    }

    // Step 2: deactivate all memberships so the user disappears from every user management view.
    await admin.from("organization_memberships").update({ is_active: false }).eq("user_id", id);
    await admin.from("property_memberships").update({ is_active: false }).eq("user_id", id);

    // Step 2.2: unlink the employee profile so re-onboarding can auto-link.
    await admin
      .from("employee_profiles")
      .update({ user_id: null, reconciliation_status: "unlinked" })
      .eq("user_id", id);

    // Step 2.5: audit log.
    await admin.from("user_management_audit_logs").insert({
      action: "delete_user",
      target_user_id: id,
      admin_user_id: auth.user.id,
      details: { reason: "Deleted via admin dashboard" },
    });

    await invalidateAllAccessForUser(id);
    return NextResponse.json({ success: true, message: "User deleted successfully" });
  } catch (error: any) {
    console.error("[saas-mobile-server] users/[id] DELETE error:", error);
    return NextResponse.json({ error: error.message || "Internal server error" }, { status: 500 });
  }
}
