import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { processIntelligentAssignment } from "@/lib/ticketing/assignment";

/**
 * Duty on / off (the app's shift toggle). Same steps as web saas_one app/api/staff/check-in/route.ts
 * (parity audit 2026-11-22); request / response shape unchanged for the app:
 *   POST ?propertyId=…  { is_checked_in: boolean }  →  { success, data: { is_checked_in } }
 *
 * Check-in: shift log; resolver eligibility from the property role + skills (MST: technical / plumbing /
 * vendor, staff and soft service supervisor: soft_services) → resolver_stats with skill_group_id,
 * is_checked_in and is_available; then waitlisted tickets matching the skills are auto-assigned.
 * Check-out: shift log closed, is_checked_in and is_available off.
 * Not eligible: web leaves resolver_stats alone; here only is_checked_in is kept (no skill group, not
 * available for auto-assign) so the app's duty switch still shows the person's state.
 */
const VALID_MST_SKILLS = ["technical", "plumbing", "vendor"];
const VALID_STAFF_SKILLS = ["soft_services"];
const SOFT_SERVICE_ROLES = ["staff", "soft_service_supervisor"];

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const propertyId = searchParams.get("propertyId");
    if (!propertyId || propertyId === "undefined" || propertyId === "null") {
      return NextResponse.json({ error: "propertyId is required" }, { status: 400 });
    }
    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await request.json();
    const isCheckedIn = !!body.is_checked_in;
    const userId = auth.user.id;
    const admin = createAdminClient();
    const now = new Date().toISOString();

    if (isCheckedIn) {
      const { error: shiftError } = await admin
        .from("shift_logs")
        .insert({ user_id: userId, property_id: propertyId, status: "active", check_in_at: now });
      if (shiftError) throw shiftError;

      const { data: userData } = await admin
        .from("users")
        .select("id, property_memberships!property_memberships_user_id_fkey(role, property_id), mst_skills(skill_code)")
        .eq("id", userId)
        .single();
      const role = (userData as any)?.property_memberships?.find((pm: any) => pm.property_id === propertyId)?.role;
      const skills: string[] = ((userData as any)?.mst_skills ?? []).map((s: any) => s.skill_code);
      const eligible =
        role === "mst"
          ? skills.some((s) => VALID_MST_SKILLS.includes(s))
          : SOFT_SERVICE_ROLES.includes(role)
            ? skills.some((s) => VALID_STAFF_SKILLS.includes(s))
            : false;

      let skillGroupId: string | null = null;
      if (eligible) {
        const { data: skillGroup } = await admin
          .from("skill_groups")
          .select("id")
          .in("code", role === "mst" ? VALID_MST_SKILLS : VALID_STAFF_SKILLS)
          .eq("is_active", true)
          .limit(1)
          .maybeSingle();
        skillGroupId = skillGroup?.id ?? null;
      }

      const { data: existing } = await admin
        .from("resolver_stats")
        .select("id")
        .eq("user_id", userId)
        .eq("property_id", propertyId)
        .limit(1);
      const patch: Record<string, unknown> = eligible && skillGroupId
        ? { is_checked_in: true, is_available: true, skill_group_id: skillGroupId }
        : { is_checked_in: true };
      const { error: statsError } = existing && existing.length
        ? await admin.from("resolver_stats").update(patch).eq("id", existing[0].id)
        : await admin.from("resolver_stats").insert({ user_id: userId, property_id: propertyId, ...patch });
      if (statsError) throw statsError;

      // Web: auto-assign waitlisted tickets that match this resolver's skills (never fails the check-in).
      if (eligible && skills.length > 0) {
        try {
          const { data: waitlisted } = await admin
            .from("tickets")
            .select("id, property_id, skill_group_code")
            .eq("property_id", propertyId)
            .eq("status", "waitlist")
            .or(`skill_group_code.in.(${skills.join(",")}),skill_group_code.is.null`);
          if (waitlisted && waitlisted.length > 0) {
            await processIntelligentAssignment(admin, waitlisted as any, propertyId);
          }
        } catch (assignErr) {
          console.error("[shift-status] auto-assignment failed:", assignErr);
        }
      }
    } else {
      const { error: shiftError } = await admin
        .from("shift_logs")
        .update({ status: "completed", check_out_at: now })
        .eq("user_id", userId)
        .eq("property_id", propertyId)
        .eq("status", "active");
      if (shiftError) throw shiftError;

      const { error: statsError } = await admin
        .from("resolver_stats")
        .update({ is_checked_in: false, is_available: false })
        .eq("user_id", userId)
        .eq("property_id", propertyId);
      if (statsError) throw statsError;
    }

    return NextResponse.json({ success: true, data: { is_checked_in: isCheckedIn } });
  } catch (error: any) {
    console.error("[saas-mobile-server] shift-status error:", error);
    return NextResponse.json({ error: error.message || "Internal server error" }, { status: 500 });
  }
}
