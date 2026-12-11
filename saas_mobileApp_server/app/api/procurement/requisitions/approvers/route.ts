import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";
import { APPROVER_ROLES, isValidUuid } from "../../_lib/requisitionApproval";

/**
 * GET /api/procurement/requisitions/approvers?organization_id= — mirror of web.
 * Active org super admins / ops super admins of the organization. Caller must be a
 * master admin or hold one of web's requester roles (org or property membership).
 */
const REQUESTER_ROLES = ["org_super_admin", "ops_super_admin", "master_admin", "procurement",
  "purchase_manager", "purchase_executive", "property_admin", "property_manager"];
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const organizationId = request.nextUrl.searchParams.get("organization_id") || "";
    if (!isValidUuid(organizationId)) {
      return NextResponse.json({ error: "Select a valid organization" }, { status: 400 });
    }
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;
    const admin = createAdminClient();

    const { data: profile, error: profileError } = await admin.from("users")
      .select("is_master_admin,deleted_at").eq("id", userId).maybeSingle();
    if (profileError) throw profileError;
    if (!profile || profile.deleted_at) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    if (!profile.is_master_admin) {
      const memberships = await Promise.all(["organization_memberships", "property_memberships"].map((table) =>
        admin.from(table).select("role").eq("user_id", userId).eq("organization_id", organizationId).eq("is_active", true)));
      if (memberships.some((result) => result.error)) throw new Error("Access check unavailable");
      if (!memberships.some((result) => result.data?.some((member: { role: string }) => REQUESTER_ROLES.includes(member.role)))) {
        return NextResponse.json({ error: "Procurement or admin access to this organization is required" }, { status: 403 });
      }
    }

    const users = new Map<string, { id: string; full_name: string; email: string; role: string }>();
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await admin.from("organization_memberships")
        .select("role,user:users!user_id(id,full_name,email,deleted_at)")
        .eq("organization_id", organizationId).eq("is_active", true).in("role", APPROVER_ROLES)
        .order("user_id").range(offset, offset + pageSize - 1);
      if (error) throw error;
      for (const member of (data || []) as any[]) {
        const u = Array.isArray(member.user) ? member.user[0] : member.user;
        if (!u?.id || u.deleted_at) continue;
        users.set(u.id, { id: u.id, full_name: u.full_name || "", email: u.email || "", role: member.role });
      }
      if (!data || data.length < pageSize) break;
    }
    const approvers = [...users.values()].sort((a, b) =>
      (a.full_name || a.email).localeCompare(b.full_name || b.email) || a.id.localeCompare(b.id));
    return NextResponse.json({ approvers }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Could not load approvers. Please retry." }, { status: 503 });
  }
}
