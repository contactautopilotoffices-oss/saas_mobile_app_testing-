import type { SupabaseClient } from "@supabase/supabase-js";

export interface EscalationEmployee {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  membership_role: string | null;
  property_id: string | null;
  department: string | null;
  status: "active";
}

/**
 * Employee pool for the escalation builder — mirrors saas_one GET /api/escalation/employees:
 *  - every org super admin of the organization, plus
 *  - ACTIVE property members (tenants and vendors excluded): all properties of the org
 *    when the requester is an active org_super_admin, otherwise only `propertyId`.
 * Deduplicated by user id, org super admins first.
 */
export async function loadEscalationEmployeePool(
  admin: SupabaseClient,
  requesterId: string,
  organizationId: string,
  propertyId: string | null,
): Promise<{ employees: EscalationEmployee[]; error?: string }> {
  const { data: myOrgRole } = await admin
    .from("organization_memberships")
    .select("role")
    .eq("user_id", requesterId)
    .eq("organization_id", organizationId)
    .eq("is_active", true)
    .maybeSingle();
  const isOrgSuperAdmin = myOrgRole?.role === "org_super_admin";

  let propQuery = admin
    .from("property_memberships")
    .select("role, property_id, user:users(id, full_name, email, phone, metadata), property:properties!inner(organization_id)")
    .eq("property.organization_id", organizationId)
    .eq("is_active", true)
    .not("role", "in", "(tenant,vendor)");
  if (!isOrgSuperAdmin && propertyId) {
    propQuery = propQuery.eq("property_id", propertyId);
  }

  const [orgAdminsRes, propMemsRes] = await Promise.all([
    admin
      .from("organization_memberships")
      .select("role, is_active, user:users(id, full_name, email, phone, metadata)")
      .eq("organization_id", organizationId)
      .eq("role", "org_super_admin"),
    propQuery,
  ]);

  if (orgAdminsRes.error) return { employees: [], error: orgAdminsRes.error.message };
  if (propMemsRes.error) return { employees: [], error: propMemsRes.error.message };

  const seen = new Set<string>();
  const employees: EscalationEmployee[] = [];
  for (const m of [...(orgAdminsRes.data ?? []), ...(propMemsRes.data ?? [])] as any[]) {
    const u = Array.isArray(m.user) ? m.user[0] : m.user;
    if (!u?.id || seen.has(u.id)) continue;
    seen.add(u.id);
    employees.push({
      id: u.id,
      full_name: u.full_name || "Unknown",
      email: u.email || "",
      phone: u.phone || "",
      membership_role: m.role ?? null,
      property_id: m.property_id || null,
      department: u.metadata?.department || null,
      status: "active",
    });
  }
  return { employees };
}
