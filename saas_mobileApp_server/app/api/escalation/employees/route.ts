import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { getPropertyOrganizationId } from "@/lib/authorization";
import { loadEscalationEmployeePool } from "../_lib/employees";

/**
 * GET /api/escalation/employees?propertyId=
 * Escalation employee pool (same rules as saas_one /api/escalation/employees).
 * The organization is always derived from the property, never taken from the client.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const propertyId = request.nextUrl.searchParams.get("propertyId");
    if (!propertyId || propertyId === "undefined" || propertyId === "null") {
      return NextResponse.json({ error: "propertyId is required" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const organizationId = await getPropertyOrganizationId(propertyId);
    if (!organizationId) return NextResponse.json({ error: "Property not found" }, { status: 404 });

    const admin = createAdminClient();
    const { employees, error } = await loadEscalationEmployeePool(admin, auth.user.id, organizationId, propertyId);
    if (error) return NextResponse.json({ error }, { status: 500 });

    return NextResponse.json({ success: true, employees });
  } catch (error) {
    console.error("[saas-mobile-server] escalation employees GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
