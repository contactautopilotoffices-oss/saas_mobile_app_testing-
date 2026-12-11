import { createAdminClient } from "@/lib/supabase/admin";

// Mirrors saas_one frontend/lib/meetingRooms/creditFreeRoles.ts: HR, CRM, IT, Design and Tech bookings never touch
// credits ('tech': owner 2026-11-17, web 6e828548 — the Tech console's Meeting Room tab).
export const CREDIT_FREE_BOOKING_ROLES = ["hr", "hr_head", "hr_manager", "hr_ops", "bd_rep", "bd_admin", "bd_super_admin", "it", "design", "tech"];

// Mirrors saas_one backend/lib/meetingRooms/bookingVisibility.ts: only these roles see every booking at a property.
export const VIEW_ALL_BOOKINGS_ROLES = ["property_admin", "ops_super_admin", "org_super_admin"];

/** Booking date/time are stored as IST wall-clock values (same as web backend/utils/timezone.ts). */
export function getBookingDateTimeIST(dateStr: string, timeStr: string): Date {
  if (!dateStr || !timeStr) return new Date(NaN);
  const [year, month, day] = String(dateStr).split("T")[0].split("-").map(Number);
  const [hours, minutes] = String(timeStr).split(":").map(Number);
  if ([year, month, day, hours, minutes].some((n) => isNaN(n))) return new Date(NaN);
  return new Date(Date.UTC(year, month - 1, day, hours - 5, minutes - 30, 0, 0));
}

/**
 * True when the user holds an HR or CRM role in the organization (web backend/lib/meetingRooms/creditExempt.ts).
 * Read from organization_memberships, never from user-editable metadata.
 */
export async function isCreditExemptBooker(userId: string | null | undefined, organizationId: string | null | undefined) {
  if (!userId || !organizationId) return false;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("organization_memberships")
    .select("role")
    .eq("user_id", userId)
    .eq("organization_id", organizationId)
    .eq("is_active", true);
  if (error) {
    console.error("[saas-mobile-server] credit-exempt role lookup failed:", error);
    return false;
  }
  return (data ?? []).some((m: any) => !!m.role && CREDIT_FREE_BOOKING_ROLES.includes(String(m.role).toLowerCase()));
}

/**
 * True when the user may see all bookings for the property: a master admin, or a holder of one of
 * VIEW_ALL_BOOKINGS_ROLES on the property or on the organization that owns it (web canViewAllBookings).
 */
export async function canViewAllBookings(userId: string, propertyId: string | null | undefined): Promise<boolean> {
  const admin = createAdminClient();
  const { data: profile } = await admin.from("users").select("is_master_admin").eq("id", userId).maybeSingle();
  if (profile?.is_master_admin) return true;

  if (!propertyId) return false;

  const [propMemberRes, propertyRes] = await Promise.all([
    admin
      .from("property_memberships")
      .select("role")
      .eq("user_id", userId)
      .eq("property_id", propertyId)
      .eq("is_active", true),
    admin.from("properties").select("organization_id").eq("id", propertyId).maybeSingle()
  ]);

  if ((propMemberRes.data ?? []).some((m: any) => VIEW_ALL_BOOKINGS_ROLES.includes(String(m.role).toLowerCase()))) {
    return true;
  }

  const orgId = propertyRes.data?.organization_id;
  if (!orgId) return false;

  const { data: orgMembers } = await admin
    .from("organization_memberships")
    .select("role")
    .eq("user_id", userId)
    .eq("organization_id", orgId)
    .eq("is_active", true);

  return (orgMembers ?? []).some((m: any) => VIEW_ALL_BOOKINGS_ROLES.includes(String(m.role).toLowerCase()));
}
