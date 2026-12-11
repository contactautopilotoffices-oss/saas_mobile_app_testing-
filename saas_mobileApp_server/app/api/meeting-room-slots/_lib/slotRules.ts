import { createAdminClient } from "@/lib/supabase/admin";

// Same rule as saas_one app/api/meeting-room-slots: slots are global, so any org_admin organization membership
// or any property_admin / staff / mst property membership may create, edit or delete them.
const SLOT_ORG_ROLES = ["org_admin"];
const SLOT_PROPERTY_ROLES = ["property_admin", "staff", "mst"];

export async function canManageMeetingRoomSlots(userId: string): Promise<boolean> {
  const admin = createAdminClient();
  const [orgRes, propRes] = await Promise.all([
    admin
      .from("organization_memberships")
      .select("role")
      .eq("user_id", userId)
      .in("role", SLOT_ORG_ROLES)
      .or("is_active.eq.true,is_active.is.null")
      .limit(1),
    admin
      .from("property_memberships")
      .select("role")
      .eq("user_id", userId)
      .in("role", SLOT_PROPERTY_ROLES)
      .or("is_active.eq.true,is_active.is.null")
      .limit(1)
  ]);
  return (orgRes.data?.length ?? 0) > 0 || (propRes.data?.length ?? 0) > 0;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

/** Normalises "HH:MM" or "HH:MM:SS" to "HH:MM:SS"; returns null when the value is not a time. */
export function normaliseSlotTime(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (!TIME_RE.test(v)) return null;
  return v.length === 5 ? `${v}:00` : v;
}
