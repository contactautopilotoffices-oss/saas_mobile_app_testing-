import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { getPropertyOrganizationId } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkPpmWriteAccess } from "@/app/api/ppm/_lib/ppmShared";
import { AMC_SELECT, computeAmcStatus, pickAmcFields } from "../_lib/amcShared";

/**
 * GET /api/amc/contracts?propertyId=
 * Port of web GET /api/amc/contracts (property-scoped): contracts of the
 * property with their amc_documents, newest first.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const propertyId =
      request.nextUrl.searchParams.get("propertyId") || request.nextUrl.searchParams.get("property_id");
    if (!propertyId) return NextResponse.json({ error: "propertyId is required" }, { status: 400 });

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    const { data, error } = await admin
      .from("amc_contracts")
      .select(AMC_SELECT)
      .eq("property_id", propertyId)
      .order("created_at", { ascending: false });

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ contracts: data || [] });
  } catch (err) {
    console.error("[saas-mobile-server] amc contracts GET error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * POST /api/amc/contracts
 * Port of web POST /api/amc/contracts. Body: property_id, system_name,
 * vendor_name, contract_start_date, contract_end_date (required), vendor_contact,
 * contract_value, payment_terms, scope_of_work, notes.
 * Status is computed from the end date like web. organization_id comes from
 * the property. Write gate: property access and not a read-only (tenant) role.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid body" }, { status: 400 });
    }
    const propertyId: string | null = body.property_id || body.propertyId || null;

    const denied = await checkPpmWriteAccess(auth.user.id, propertyId);
    if (denied) return denied;

    const fields = pickAmcFields(body);
    if (!fields.ok) return NextResponse.json({ error: fields.error }, { status: 400 });
    const v = fields.values;
    if (!v.system_name || !v.vendor_name || !v.contract_start_date || !v.contract_end_date) {
      return NextResponse.json(
        { error: "system_name, vendor_name, contract_start_date, contract_end_date are required" },
        { status: 400 }
      );
    }

    const organizationId = await getPropertyOrganizationId(propertyId as string);
    if (!organizationId) return NextResponse.json({ error: "Property has no organization" }, { status: 400 });

    const admin = createAdminClient();
    const { data, error } = await admin
      .from("amc_contracts")
      .insert({
        organization_id: organizationId,
        property_id: propertyId,
        system_name: v.system_name,
        vendor_name: v.vendor_name,
        vendor_contact: v.vendor_contact ?? null,
        contract_start_date: v.contract_start_date,
        contract_end_date: v.contract_end_date,
        contract_value: v.contract_value ?? null,
        payment_terms: v.payment_terms ?? null,
        scope_of_work: v.scope_of_work ?? null,
        notes: v.notes ?? null,
        status: computeAmcStatus(v.contract_end_date as string),
      })
      .select(AMC_SELECT)
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ contract: data }, { status: 201 });
  } catch (err) {
    console.error("[saas-mobile-server] amc contracts POST error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
