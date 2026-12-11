import { invalidateAllAccessForUser } from "@/lib/auth";
// Membership soft-removal shared by users/remove-membership, property-memberships and
// organization-memberships. Mirrors web POST /api/users/remove-membership: memberships are
// set is_active=false (never deleted) and every removal is written to user_management_audit_logs.
import { createAdminClient } from "@/lib/supabase/admin";

const REASON = "Removed from User Management dashboard";

async function writeAudit(action: string, targetUserId: string, adminUserId: string, details: Record<string, unknown>) {
  const { error } = await createAdminClient().from("user_management_audit_logs").insert({
    action,
    target_user_id: targetUserId,
    admin_user_id: adminUserId,
    details,
  });
  if (error) console.error(`[users/_lib/memberships] audit log (${action}) error:`, error);
}

export async function removePropertyMembership(params: {
  userId: string;
  propertyId: string;
  actorId: string;
  action?: string;
}): Promise<{ found: boolean }> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("property_memberships")
    .update({ is_active: false })
    .eq("user_id", params.userId)
    .eq("property_id", params.propertyId)
    .select("user_id");
  if (error) throw error;
  if (!data || data.length === 0) return { found: false };

  await writeAudit(params.action ?? "remove_property_membership", params.userId, params.actorId, {
    propertyId: params.propertyId,
    reason: REASON,
  });
  await invalidateAllAccessForUser(params.userId);
  return { found: true };
}

export async function removeOrganizationMembership(params: {
  userId: string;
  organizationId: string;
  actorId: string;
  action?: string;
}): Promise<{ found: boolean }> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("organization_memberships")
    .update({ is_active: false })
    .eq("user_id", params.userId)
    .eq("organization_id", params.organizationId)
    .select("user_id");
  if (error) throw error;

  // Web also deactivates the user in every property of the organization.
  const { data: props, error: propsError } = await admin
    .from("properties")
    .select("id")
    .eq("organization_id", params.organizationId);
  if (propsError) throw propsError;

  let propertyRows = 0;
  if (props && props.length > 0) {
    const { data: propRows, error: propError } = await admin
      .from("property_memberships")
      .update({ is_active: false })
      .eq("user_id", params.userId)
      .in("property_id", props.map((p: { id: string }) => p.id))
      .select("user_id");
    if (propError) throw propError;
    propertyRows = propRows?.length ?? 0;
  }

  const found = (data?.length ?? 0) > 0 || propertyRows > 0;
  if (found) {
    await writeAudit(params.action ?? "remove_org_membership", params.userId, params.actorId, {
      orgId: params.organizationId,
      reason: REASON,
    });
    await invalidateAllAccessForUser(params.userId);
  }
  return { found };
}

export { writeAudit as writeUserManagementAudit };
