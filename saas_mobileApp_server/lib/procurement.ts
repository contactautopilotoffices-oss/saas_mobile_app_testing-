import { createAdminClient } from "@/lib/supabase/admin";

const ALWAYS_ALLOWED_ORG_ROLES = new Set(["procurement", "org_super_admin", "master_admin"]);

type PropertyMembership = { role: string | null; property_id: string | null };
type VisibilitySetting = { property_id: string | null; roles: string[] | null; users: string[] | null };

function loadOrgRole(userId: string, organizationId: string): Promise<string> {
  return Promise.resolve(
    createAdminClient()
      .from("organization_memberships")
      .select("role")
      .eq("user_id", userId)
      .eq("organization_id", organizationId)
      .eq("is_active", true)
      .maybeSingle()
  ).then((res) => (res.data?.role as string | undefined) ?? "");
}

function loadPropertyMemberships(userId: string): Promise<PropertyMembership[]> {
  return Promise.resolve(
    createAdminClient()
      .from("property_memberships")
      .select("role, property_id")
      .eq("user_id", userId)
      .eq("is_active", true)
  ).then((res) => (res.data ?? []) as PropertyMembership[]);
}

function loadVisibilitySettings(organizationId: string): Promise<VisibilitySetting[]> {
  return Promise.resolve(
    createAdminClient()
      .from("procurement_price_visibility")
      .select("property_id, roles, users")
      .eq("organization_id", organizationId)
  ).then((res) => (res.data ?? []) as VisibilitySetting[]);
}

/** The visibility rule itself, over already-loaded data. */
function evaluatePriceVisibility(
  userId: string,
  orgRole: string,
  propertyMemberships: PropertyMembership[],
  settings: VisibilitySetting[],
  propertyId?: string
): boolean {
  if (!settings.length) {
    return false;
  }

  for (const config of settings) {
    if (config.users?.includes(userId)) {
      return true;
    }

    if (propertyId && config.property_id !== propertyId) {
      continue;
    }

    if (orgRole && config.roles?.includes(orgRole)) {
      return true;
    }

    const propertyRole = propertyMemberships.find((membership) => membership.property_id === config.property_id)?.role;
    if (propertyRole && config.roles?.includes(propertyRole)) {
      return true;
    }
  }

  return false;
}

export async function canUserSeePrices(
  userId: string,
  organizationId: string,
  propertyId?: string
): Promise<boolean> {
  if (!userId || !organizationId) {
    return false;
  }

  const [orgRole, propertyMemberships] = await Promise.all([
    loadOrgRole(userId, organizationId),
    loadPropertyMemberships(userId),
  ]);

  if (ALWAYS_ALLOWED_ORG_ROLES.has(orgRole)) {
    return true;
  }

  const settings = await loadVisibilitySettings(organizationId);
  return evaluatePriceVisibility(userId, orgRole, propertyMemberships, settings, propertyId);
}

/**
 * canUserSeePrices for many (organization, property) pairs in one request.
 *
 * Same rule and same reads as canUserSeePrices, but each read happens once per request:
 * the caller's property memberships once, and the org membership / visibility settings once
 * per organization, instead of 2–3 queries for every row being masked.
 */
export function createPriceVisibilityChecker(userId: string) {
  let propertyMemberships: Promise<PropertyMembership[]> | null = null;
  const orgRoles = new Map<string, Promise<string>>();
  const orgSettings = new Map<string, Promise<VisibilitySetting[]>>();
  const results = new Map<string, Promise<boolean>>();

  const resolve = async (organizationId: string, propertyId?: string): Promise<boolean> => {
    if (!orgRoles.has(organizationId)) orgRoles.set(organizationId, loadOrgRole(userId, organizationId));
    propertyMemberships ??= loadPropertyMemberships(userId);
    const [orgRole, memberships] = await Promise.all([orgRoles.get(organizationId)!, propertyMemberships]);

    if (ALWAYS_ALLOWED_ORG_ROLES.has(orgRole)) {
      return true;
    }

    if (!orgSettings.has(organizationId)) orgSettings.set(organizationId, loadVisibilitySettings(organizationId));
    const settings = await orgSettings.get(organizationId)!;
    return evaluatePriceVisibility(userId, orgRole, memberships, settings, propertyId);
  };

  return (organizationId: string, propertyId?: string): Promise<boolean> => {
    if (!userId || !organizationId) return Promise.resolve(false);
    const key = `${organizationId}:${propertyId ?? ""}`;
    if (!results.has(key)) results.set(key, resolve(organizationId, propertyId));
    return results.get(key)!;
  };
}
