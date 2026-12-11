/**
 * Admin gate for destructive PPM operations (52-week Excel import, clear data)
 * and for editing a task's structure (system / detail name, planned date,
 * location, maker, checker, frequency, scope of work).
 *
 * Port of saas_one backend/lib/ppm/scheduleGuard.ts canAdministerPpmProperty
 * (web commit 181e88c1 added ops_super_admin) with ORG_ADMIN_ROLES from
 * backend/lib/auth/callerAccess.ts:
 *   - master admin flag (users.is_master_admin), or
 *   - an org-level role in ORG_ADMIN_ROLES, or org-level ops_super_admin /
 *     admin / owner, in the property's organisation, or
 *   - a property-level role in PPM_PROPERTY_ADMIN_ROLES on this property.
 * MST and staff are NOT PPM admins (web MstDashboard / StaffDashboard pass
 * allowUpload={false}); they keep normal PPM writes via checkPpmWriteAccess.
 * Memberships count unless is_active is false (web resolveCaller).
 *
 * Kept PPM-local on purpose: lib/authorization.ts is shared by other modules.
 * `_lib` is a private folder, so nothing here is routed.
 */

import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

/** web backend/lib/auth/callerAccess.ts ORG_ADMIN_ROLES (after 181e88c1). */
export const PPM_ORG_ADMIN_ROLES = [
  "org_super_admin",
  "ops_super_admin",
  "org_admin",
  "super_admin",
  "master_admin",
];

/** Extra org-level roles web canAdministerPpmProperty accepts. */
const PPM_EXTRA_ORG_ROLES = ["ops_super_admin", "admin", "owner"];

/** web backend/lib/ppm/scheduleGuard.ts PPM_PROPERTY_ADMIN_ROLES. */
export const PPM_PROPERTY_ADMIN_ROLES = [
  "property_admin",
  "admin",
  "owner",
  "ops_super_admin",
  ...PPM_ORG_ADMIN_ROLES,
];

const normRole = (r: unknown) => String(r || "").toLowerCase().trim();

/** True when the user may administer PPM for this property (web canAdministerPpmProperty). */
export async function canAdministerPpmProperty(
  userId: string,
  propertyId: string
): Promise<boolean> {
  const admin = createAdminClient();
  const [profileRes, propertyRes, propMemRes] = await Promise.all([
    admin.from("users").select("is_master_admin").eq("id", userId).maybeSingle(),
    admin.from("properties").select("organization_id").eq("id", propertyId).maybeSingle(),
    admin
      .from("property_memberships")
      .select("role, is_active")
      .eq("user_id", userId)
      .eq("property_id", propertyId),
  ]);

  if (profileRes.data?.is_master_admin) return true;

  const organizationId: string | null = propertyRes.data?.organization_id ?? null;
  if (organizationId) {
    const { data: orgMems } = await admin
      .from("organization_memberships")
      .select("role, is_active")
      .eq("user_id", userId)
      .eq("organization_id", organizationId);
    const orgRoles = (orgMems || [])
      .filter((m: any) => m.is_active !== false)
      .map((m: any) => normRole(m.role));
    if (orgRoles.some((r) => PPM_ORG_ADMIN_ROLES.includes(r) || PPM_EXTRA_ORG_ROLES.includes(r))) {
      return true;
    }
  }

  return (propMemRes.data || [])
    .filter((m: any) => m.is_active !== false)
    .some((m: any) => PPM_PROPERTY_ADMIN_ROLES.includes(normRole(m.role)));
}

export async function checkPpmAdminAccess(
  userId: string,
  propertyId: string | null | undefined
): Promise<NextResponse | null> {
  if (!propertyId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (!(await canAdministerPpmProperty(userId, propertyId))) {
    return NextResponse.json(
      { error: "Only property or organization admins can do this" },
      { status: 403 }
    );
  }
  return null;
}
