import { createAdminClient } from "@/lib/supabase/admin";

// Role lists copied from saas_one app/api/meeting-rooms/[id]/route.ts (checkMeetingRoomPermission).
const GLOBAL_ROOM_ADMIN_ROLES = ["master_admin", "ops_super_admin", "org_admin", "admin", "super_admin"];
const PROPERTY_ROOM_ADMIN_ROLES = ["property_admin", "staff", "mst", "admin", "super_admin", "ops_super_admin", "org_admin"];
const ORG_ROOM_ADMIN_ROLES = ["org_admin", "org_super_admin", "admin", "master_admin"];

/** Who may create, edit or deactivate meeting rooms on a property (same rules as web). */
export async function canManageMeetingRooms(userId: string, propertyId: string): Promise<boolean> {
  const admin = createAdminClient();

  const { data: userRecord } = await admin
    .from("users")
    .select("role, is_master_admin")
    .eq("id", userId)
    .maybeSingle();
  if (userRecord?.is_master_admin) return true;
  if (userRecord?.role && GLOBAL_ROOM_ADMIN_ROLES.includes(userRecord.role)) return true;

  const { data: membership } = await admin
    .from("property_memberships")
    .select("role")
    .eq("user_id", userId)
    .eq("property_id", propertyId)
    .maybeSingle();
  if (membership?.role && PROPERTY_ROOM_ADMIN_ROLES.includes(membership.role)) return true;

  const { data: property } = await admin
    .from("properties")
    .select("organization_id")
    .eq("id", propertyId)
    .maybeSingle();
  if (property?.organization_id) {
    const { data: orgMembership } = await admin
      .from("organization_memberships")
      .select("role")
      .eq("user_id", userId)
      .eq("organization_id", property.organization_id)
      .maybeSingle();
    if (orgMembership?.role && ORG_ROOM_ADMIN_ROLES.includes(orgMembership.role)) return true;
  }

  return false;
}
