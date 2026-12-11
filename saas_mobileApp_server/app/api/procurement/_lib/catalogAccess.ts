import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Shared role gate and org resolution for the procurement catalog routes.
 * Port of web saas_one/backend/lib/procurement/catalogAccess.ts.
 *
 * `_lib` is a private folder, so nothing here is routed.
 */

const CATALOG_MANAGER_ROLES = ["procurement", "org_super_admin", "master_admin"];

export function isValidUuid(value: string | null | undefined): boolean {
  return !!value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/** Web isProcurementUser: active org membership with procurement / org_super_admin / master_admin. */
export async function isProcurementUser(userId: string, organizationId: string): Promise<boolean> {
  if (!isValidUuid(organizationId)) return false;

  const adminSupabase = createAdminClient();
  const { data } = await adminSupabase
    .from("organization_memberships")
    .select("role")
    .eq("user_id", userId)
    .eq("organization_id", organizationId)
    .eq("is_active", true)
    .maybeSingle();

  return CATALOG_MANAGER_ROLES.includes(data?.role || "");
}

/** Web resolveOrganizationId: the supplied id, else the user's first active org membership. */
export async function resolveOrganizationId(userId: string, providedId: string | null | undefined): Promise<string | null> {
  if (providedId && isValidUuid(providedId)) return providedId;

  const adminSupabase = createAdminClient();
  const { data } = await adminSupabase
    .from("organization_memberships")
    .select("organization_id")
    .eq("user_id", userId)
    .eq("is_active", true)
    .limit(1)
    .maybeSingle();

  return data?.organization_id || null;
}

/**
 * Mobile-only read gate (web relies on login alone): master admin, an active org
 * membership, or an active membership on any property of the organization.
 */
export async function hasOrganizationReadAccess(userId: string, organizationId: string): Promise<boolean> {
  if (!isValidUuid(organizationId)) return false;
  const admin = createAdminClient();

  const [{ data: profile }, { data: orgMembership }] = await Promise.all([
    admin.from("users").select("is_master_admin").eq("id", userId).maybeSingle(),
    admin
      .from("organization_memberships")
      .select("role")
      .eq("user_id", userId)
      .eq("organization_id", organizationId)
      .or("is_active.eq.true,is_active.is.null")
      .maybeSingle(),
  ]);
  if (profile?.is_master_admin || orgMembership) return true;

  const { data: propMembership } = await admin
    .from("property_memberships")
    .select("property_id, property:properties!inner(organization_id)")
    .eq("user_id", userId)
    .eq("property.organization_id", organizationId)
    .or("is_active.eq.true,is_active.is.null")
    .limit(1);
  return (propMembership ?? []).length > 0;
}

/**
 * Web ProcurementModule `isSuperAdmin` (the gate on the procurement Settings tab):
 * master admin, or org role org_super_admin / owner / master_admin.
 * Used by the settings and budgets writes.
 */
export async function isOrganizationSuperAdmin(userId: string, organizationId: string): Promise<boolean> {
  if (!isValidUuid(organizationId)) return false;
  const admin = createAdminClient();
  const [{ data: profile }, { data: membership }] = await Promise.all([
    admin.from("users").select("is_master_admin").eq("id", userId).maybeSingle(),
    admin
      .from("organization_memberships")
      .select("role")
      .eq("user_id", userId)
      .eq("organization_id", organizationId)
      .eq("is_active", true)
      .maybeSingle(),
  ]);
  if (profile?.is_master_admin) return true;
  return ["org_super_admin", "owner", "master_admin"].includes(String(membership?.role || "").toLowerCase());
}

/** The property's organization id, or null when the property does not exist. */
export async function getPropertyOrganization(propertyId: string): Promise<string | null> {
  if (!isValidUuid(propertyId)) return null;
  const { data } = await createAdminClient()
    .from("properties")
    .select("organization_id")
    .eq("id", propertyId)
    .maybeSingle();
  return data?.organization_id ?? null;
}

/**
 * Message shown when the standard-items schema is missing (web wording).
 */
export const MISSING_SCHEMA_MESSAGE =
  "The standard items upgrade has not been applied to this database yet. " +
  "Run the pending Supabase migrations dated 2026-09-19 (`npx supabase db push`) and try again.";

/** Does this Postgres/PostgREST error mean the new schema is not there yet? */
export function isMissingSchemaError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;

  // 42703 undefined_column · 42P01 undefined_table · PGRST20x schema-cache misses
  if (["42703", "42P01", "PGRST204", "PGRST205"].includes(error.code || "")) return true;

  return /column .* does not exist|relation .* does not exist|could not find the .* column/i.test(error.message || "");
}

/** Bucket holding catalog item photos. Public, already used by catalog/route.ts. */
export const CATALOG_PHOTO_BUCKET = "procurement-items";

export async function ensureCatalogPhotoBucket(): Promise<void> {
  const adminSupabase = createAdminClient();
  const { error } = await adminSupabase.storage.getBucket(CATALOG_PHOTO_BUCKET);
  if (!error) return;

  await adminSupabase.storage.createBucket(CATALOG_PHOTO_BUCKET, {
    public: true,
    allowedMimeTypes: ["image/webp", "image/png", "image/jpeg", "image/gif"],
  });
}
