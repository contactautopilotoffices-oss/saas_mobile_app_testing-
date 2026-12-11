import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canManageOrganization } from "@/lib/authorization";
import {
  isProcurementUser,
  isOrganizationSuperAdmin,
  getPropertyOrganization,
  isValidUuid,
} from "../_lib/catalogAccess";

/**
 * /api/procurement/settings — price visibility, port of web app/api/procurement/settings/route.ts.
 *
 * GET ?propertyId=  -> { roles, users }          (caller needs access to the property)
 * GET ?organizationId= -> bare array of rows    (org manager or catalog role for the org)
 * POST { property_id, organization_id, price_visibility_roles, price_visibility_users } -> { success }
 *
 * Web requires only a login. Mobile: POST is limited to the org super admin (web shows the
 * Settings tab only to isSuperAdmin), and the property must belong to the organization.
 */

const clean = (v: string | null) => (v && v !== "undefined" && v !== "null" ? v : null);

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const searchParams = request.nextUrl.searchParams;
    const propertyId = clean(searchParams.get("propertyId"));
    const organizationId = clean(searchParams.get("organizationId"));

    if (!propertyId && !organizationId) {
      return NextResponse.json({ error: "Property ID or Organization ID is required" }, { status: 400 });
    }

    if (propertyId) {
      const access = await getPropertyAccess(auth.user.id, propertyId);
      if (!access.authorized) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    } else {
      const allowed =
        isValidUuid(organizationId) &&
        ((await canManageOrganization(auth.user.id, organizationId!)) ||
          (await isProcurementUser(auth.user.id, organizationId!)));
      if (!allowed) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    }

    const admin = createAdminClient();
    let query = admin.from("procurement_price_visibility").select("*");
    query = propertyId ? query.eq("property_id", propertyId) : query.eq("organization_id", organizationId!);

    const { data, error } = await query;
    if (error) {
      // Web logs and carries on with an empty result.
      console.error("[saas-mobile-server] procurement settings GET visibility error:", error);
    }

    if (propertyId) {
      const record = data?.[0] ?? {};
      return NextResponse.json({
        roles: record.roles ?? [],
        users: record.users ?? [],
      });
    }

    return NextResponse.json(data ?? []);
  } catch (error) {
    console.error("[saas-mobile-server] procurement settings GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const { property_id, organization_id, price_visibility_roles, price_visibility_users } = body ?? {};

    if (!property_id || !organization_id) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    if (!(await isOrganizationSuperAdmin(auth.user.id, organization_id))) {
      return NextResponse.json({ error: "Forbidden: super admin required" }, { status: 403 });
    }

    const propertyOrg = await getPropertyOrganization(property_id);
    if (!propertyOrg || propertyOrg !== organization_id) {
      return NextResponse.json({ error: "Property does not belong to this organization" }, { status: 400 });
    }

    const toStringArray = (v: unknown) =>
      Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : [];

    // Same as web: the call only writes when one of the two lists was sent.
    if (price_visibility_roles !== undefined || price_visibility_users !== undefined) {
      const admin = createAdminClient();
      const { error } = await admin.from("procurement_price_visibility").upsert({
        property_id,
        organization_id,
        roles: toStringArray(price_visibility_roles),
        users: toStringArray(price_visibility_users),
        updated_at: new Date().toISOString(),
      });

      if (error) {
        console.error("[saas-mobile-server] procurement settings POST error:", error);
        return NextResponse.json({ error: "Failed to save some settings" }, { status: 500 });
      }
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[saas-mobile-server] procurement settings POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
