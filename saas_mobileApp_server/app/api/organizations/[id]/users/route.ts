import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { EXTERNAL_ROLES, loadTicketCaller } from "@/lib/ticketing/staffAccess";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id: orgId } = await context.params;
    if (!orgId) {
      return NextResponse.json({ error: "Organization id is required" }, { status: 400 });
    }

    // Member list includes emails and phones: only master admins and internal (staff) members of this
    // organisation, at org level or at one of its properties, may read it. Tenants/vendors/clients may not.
    const caller = await loadTicketCaller(auth.user.id);
    const isInternal = (role: string) => !EXTERNAL_ROLES.includes(role);
    const allowed =
      caller.isMasterAdmin ||
      caller.orgMemberships.some((m) => m.organization_id === orgId && isInternal(m.role)) ||
      caller.propertyMemberships.some((m) => m.organization_id === orgId && isInternal(m.role));
    if (!allowed) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();

    const { data, error } = await admin
      .from("organization_memberships")
      .select("role, is_active, created_at, users!user_id(id, full_name, email, phone)")
      .eq("organization_id", orgId)
      .order("created_at", { ascending: false });

    if (error) {
      console.error("[organizations/[id]/users] error:", error);
      return NextResponse.json({ error: "Failed to fetch users" }, { status: 500 });
    }

    return NextResponse.json({ success: true, data: data ?? [] });
  } catch (error) {
    console.error("[organizations/[id]/users] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
