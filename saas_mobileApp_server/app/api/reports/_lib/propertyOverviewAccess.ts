import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  EXTERNAL_ROLES,
  getPropertyOrgId,
  isTicketStaff,
  loadTicketCaller,
  type TicketCaller,
} from "@/lib/ticketing/staffAccess";

/**
 * The two guards web GET /api/reports/property-overview uses, ported from web
 * backend/lib/auth/callerAccess.ts as-is. Only authentication differs: web accepts the
 * browser cookie or a Bearer token, mobile accepts the Bearer token.
 *   guardProperty  signed in, and master admin / internal member of the property's
 *                  organisation / internal member of the property (web canUseProperty).
 *   guardOrg       signed in, and an internal member of the organisation, at organisation
 *                  level or through one of its properties (web isInternalOrgMember).
 * Each returns the response to send when refused, or null to continue.
 */

const forbidden = (message: string) => NextResponse.json({ error: message }, { status: 403 });
const isInternal = (role: string) => !EXTERNAL_ROLES.includes(role);

async function resolveCaller(request: NextRequest): Promise<TicketCaller | NextResponse> {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user) {
    return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return await loadTicketCaller(auth.user.id);
  } catch (e) {
    console.error("[property-overview] membership lookup failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Could not check your access" }, { status: 500 });
  }
}

/** Web isInternalOrgMember. */
async function isInternalOrgMember(c: TicketCaller, orgId: string): Promise<boolean> {
  if (c.isMasterAdmin) return true;
  if (c.orgMemberships.some(m => m.organization_id === orgId && isInternal(m.role))) return true;
  const props = c.propertyMemberships.filter(m => isInternal(m.role));
  if (props.some(m => m.organization_id === orgId)) return true;
  const legacyIds = props.filter(m => !m.organization_id).map(m => m.property_id);
  if (!legacyIds.length) return false;
  const { data } = await createAdminClient().from("properties").select("id").in("id", legacyIds).eq("organization_id", orgId).limit(1);
  return !!data?.length;
}

/** Web guardProperty (without allowExternal). */
export async function guardProperty(request: NextRequest, propertyId: string): Promise<NextResponse | null> {
  const caller = await resolveCaller(request);
  if (caller instanceof NextResponse) return caller;
  const orgId = await getPropertyOrgId(propertyId);
  if (!orgId) return NextResponse.json({ error: "Property not found" }, { status: 404 });
  return isTicketStaff(caller, propertyId, orgId) ? null : forbidden("Forbidden: no access to this property");
}

/** Web guardOrg. */
export async function guardOrg(request: NextRequest, orgId: string): Promise<NextResponse | null> {
  const caller = await resolveCaller(request);
  if (caller instanceof NextResponse) return caller;
  return (await isInternalOrgMember(caller, orgId)) ? null : forbidden("Forbidden: no access to this organization");
}
