import { createAdminClient } from "@/lib/supabase/admin";

type AdminClient = ReturnType<typeof createAdminClient>;

/** Today's date (YYYY-MM-DD) in IST. */
export function istToday(): string {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

/** First day of the current IST month (YYYY-MM-01). */
export function istMonthStart(): string {
  return `${istToday().slice(0, 7)}-01`;
}

/** Roles that are vendors themselves and may only see their own vendor rows. */
const VENDOR_ROLES = new Set(["vendor", "food_vendor"]);

export function isVendorRole(role: string | null | undefined): boolean {
  return !!role && VENDOR_ROLES.has(role.toLowerCase());
}

/**
 * Vendor isolation, as the web app does it: a vendor user (vendor OR food_vendor)
 * only ever sees the vendor rows linked to their own user_id.
 * Returns null when the caller is not a vendor (no restriction), else the allowed ids
 * (possibly empty).
 */
export async function resolveVendorScope(
  admin: AdminClient,
  role: string | null | undefined,
  userId: string,
  propertyId: string
): Promise<string[] | null> {
  if (!isVendorRole(role)) return null;
  const { data } = await admin
    .from("vendors")
    .select("id")
    .eq("property_id", propertyId)
    .eq("user_id", userId);
  return (data ?? []).map((v: { id: string }) => v.id);
}

/**
 * Same as the web vendor-revenue POST: add the change in revenue (new - old) to
 * the vendor's in_progress cycle total, whatever the entry date, and recompute
 * commission_due = total x rate / 100 (unrounded).
 */
export async function applyCycleRevenueDelta(admin: AdminClient, vendorId: string, delta: number): Promise<void> {
  if (!delta) return;

  const { data: activeCycle, error } = await admin
    .from("commission_cycles")
    .select("id, total_revenue, commission_rate")
    .eq("vendor_id", vendorId)
    .eq("status", "in_progress")
    .maybeSingle();

  if (error) {
    console.error("[saas-mobile-server] cafeteria cycle lookup error:", error);
    return;
  }
  if (!activeCycle) return;

  const newTotal = (Number(activeCycle.total_revenue) || 0) + delta;
  const newCommission = newTotal * ((Number(activeCycle.commission_rate) || 0) / 100);

  const { error: updateError } = await admin
    .from("commission_cycles")
    .update({
      total_revenue: newTotal,
      commission_due: newCommission,
      updated_at: new Date().toISOString(),
    } as any)
    .eq("id", activeCycle.id);

  if (updateError) {
    console.error("[saas-mobile-server] cafeteria cycle update error:", updateError);
  }
}
