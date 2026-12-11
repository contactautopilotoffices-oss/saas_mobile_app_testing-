import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/users/onboarding
 * Mirrors web POST /api/onboarding/complete: self-onboarding only ever writes the
 * caller's own rows, and every membership is created inactive until an
 * administrator approves it.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized. Please sign in again." }, { status: 401 });
    }
    const userId = auth.user.id;

    const body = await request.json();
    const {
      selectedPropertyId,
      selectedRole,
      selectedSkills = [],
      phoneNumber,
      userName,
      orgId, // client hint (EXPO_PUBLIC_AUTOPILOT_ORG_ID); web reads the same value from its env
    } = body;

    if (!selectedRole) {
      return NextResponse.json({ error: "Role is required" }, { status: 400 });
    }

    // Restrict high-privilege roles from self-signup
    if (selectedRole === "org_super_admin" || selectedRole === "master_admin") {
      return NextResponse.json({
        error: "Unauthorized role. Org Super Admins and Master Admins cannot self-register."
      }, { status: 403 });
    }

    const skills: string[] = Array.isArray(selectedSkills) ? selectedSkills : [];
    const admin = createAdminClient();

    // 1. Resolve property and organization
    let finalPropId: string | null = selectedPropertyId ?? null;
    let targetOrgId: string | null = orgId && UUID_REGEX.test(orgId) ? orgId : null;

    if (selectedRole === "accounts") {
      // Finance joins the organization, without a property assignment.
      finalPropId = null;
    } else if (!finalPropId || finalPropId === "default") {
      let propQuery = admin.from("properties").select("id, organization_id").limit(1);
      if (targetOrgId) propQuery = propQuery.eq("organization_id", targetOrgId);
      const { data: realProp } = await propQuery.maybeSingle();

      if (realProp) {
        finalPropId = realProp.id;
        targetOrgId = realProp.organization_id || targetOrgId;
      } else {
        return NextResponse.json({ error: "No properties found in workspace." }, { status: 400 });
      }
    } else {
      if (!UUID_REGEX.test(finalPropId)) {
        return NextResponse.json({ error: "Invalid property ID." }, { status: 400 });
      }
      const { data: propData } = await admin
        .from("properties")
        .select("organization_id")
        .eq("id", finalPropId)
        .maybeSingle();

      if (!propData) {
        return NextResponse.json({ error: "Property not found." }, { status: 400 });
      }
      if (propData.organization_id) targetOrgId = propData.organization_id;
    }

    if (!targetOrgId) {
      const { data: org } = await admin
        .from("organizations")
        .select("id")
        .or("code.eq.autopilot,name.ilike.%autopilot%")
        .limit(1)
        .maybeSingle();
      if (org) targetOrgId = org.id;
    }

    if (!targetOrgId) {
      return NextResponse.json({ error: "Organization is not configured." }, { status: 400 });
    }

    // 2. Determine final role
    const finalRole = (selectedRole === "staff" && skills.includes("soft_service_manager"))
      ? "soft_service_manager"
      : selectedRole;

    // 3. Memberships stay pending (is_active: false) until an administrator approves.
    if (selectedRole === "accounts") {
      const { error: orgMembErr } = await admin
        .from("organization_memberships")
        .upsert({
          user_id: userId,
          organization_id: targetOrgId,
          role: "accounts",
          is_active: false
        }, { onConflict: "user_id,organization_id" });

      if (orgMembErr) {
        return NextResponse.json({ error: orgMembErr.message }, { status: 500 });
      }
    } else {
      const { error: propMembErr } = await admin
        .from("property_memberships")
        .upsert({
          user_id: userId,
          organization_id: targetOrgId,
          property_id: finalPropId,
          role: finalRole,
          is_active: false
        }, { onConflict: "user_id,property_id" });

      if (propMembErr && !propMembErr.message.toLowerCase().includes("duplicate key")) {
        console.error("[saas-mobile-server] onboarding property_memberships upsert failed:", propMembErr);
        return NextResponse.json({ error: propMembErr.message }, { status: 500 });
      }
    }

    // 4. Role-specific organization memberships
    if (selectedRole === "ops_super_admin") {
      await admin
        .from("organization_memberships")
        .upsert({
          user_id: userId,
          organization_id: targetOrgId,
          role: "ops_super_admin",
          is_active: false
        }, { onConflict: "user_id,organization_id" });

      const { data: allProps } = await admin
        .from("properties")
        .select("id")
        .eq("organization_id", targetOrgId);

      if (allProps && allProps.length > 0) {
        await admin
          .from("property_memberships")
          .upsert(allProps.map((p) => ({
            user_id: userId,
            organization_id: targetOrgId,
            property_id: p.id,
            role: "ops_super_admin",
            is_active: false
          })), { onConflict: "user_id,property_id" });
      }
    }

    if (selectedRole === "procurement" || selectedRole === "bd_rep" || selectedRole === "bd_admin") {
      await admin
        .from("organization_memberships")
        .upsert({
          user_id: userId,
          organization_id: targetOrgId,
          role: selectedRole,
          is_active: false
        }, { onConflict: "user_id,organization_id" });
    }

    // 5. Vendor record
    if (selectedRole === "vendor") {
      const { data: dbUser } = await admin
        .from("users")
        .select("full_name")
        .eq("id", userId)
        .maybeSingle();

      await admin
        .from("vendors")
        .upsert({
          user_id: userId,
          property_id: finalPropId,
          shop_name: `${userName || "Vendor"}'s Shop`,
          vendor_name: dbUser?.full_name || userName || "Vendor",
          commission_rate: 10,
          status: "pending"
        }, { onConflict: "user_id,property_id" });
    }

    // 6. MST skills & resolver stats
    if (skills.length > 0) {
      await admin
        .from("mst_skills")
        .upsert(skills.map((code) => ({ user_id: userId, skill_code: code })), { onConflict: "user_id,skill_code" });

      const VALID_MST_SKILLS = ["technical", "plumbing", "vendor"];
      const VALID_STAFF_SKILLS = ["soft_services"];
      const skillsForResolver = selectedRole === "mst"
        ? skills.filter((s) => VALID_MST_SKILLS.includes(s))
        : (selectedRole === "staff" ? skills.filter((s) => VALID_STAFF_SKILLS.includes(s)) : []);

      if (skillsForResolver.length > 0 && finalPropId) {
        const { data: skillGroups } = await admin
          .from("skill_groups")
          .select("id, code")
          .eq("is_active", true)
          .in("code", skillsForResolver);

        if (skillGroups && skillGroups.length > 0) {
          await admin
            .from("resolver_stats")
            .upsert(skillGroups.map((sg) => ({
              user_id: userId,
              property_id: finalPropId,
              skill_group_id: sg.id,
              current_floor: 1,
              avg_resolution_minutes: 60,
              total_resolved: 0,
              is_available: true
            })), { onConflict: "user_id,property_id,skill_group_id" });
        }
      }
    }

    // 7. Profile: pending approval + phone. Upsert (own row only) as a safety net for
    // sign-up paths that never created the users row; web relies on the row existing.
    // The client falls back to the auth metadata name when userName is empty (web does this server-side).
    const profile: Record<string, unknown> = {
      id: userId,
      email: auth.user.email ?? "",
      onboarding_completed: true,
      is_approved: false,
      approval_status: "pending",
      ...(userName ? { full_name: userName } : {})
    };
    if (typeof phoneNumber === "string" && phoneNumber.trim().length >= 10) {
      profile.phone = phoneNumber.trim();
    }

    const { error: userErr } = await admin
      .from("users")
      .upsert(profile, { onConflict: "id" });

    if (userErr) {
      console.error("[saas-mobile-server] onboarding users upsert error:", userErr);
      return NextResponse.json({ error: "Failed to update profile" }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      message: "Onboarding completed. Awaiting administrator approval."
    });
  } catch (error) {
    console.error("[saas-mobile-server] POST /api/users/onboarding error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
