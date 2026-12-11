/**
 * Shared maintenance-vendor helpers for the PPM "Vendors" tab
 * (mirrors saas_one app/api/vendors/maintenance/**, VendorManagement.tsx).
 *
 * Files starting with "_" are not routed by Next.js.
 */

import { NextResponse } from "next/server";
import { canManageOrganization, canManageProperty, getPropertyOrganizationId } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkPpmWriteAccess } from "../_lib/ppmShared";

export const VENDOR_SPECIALIZATIONS = ["electrical", "hvac", "fire", "ups", "civil", "it", "plumbing", "all"];
export const VENDOR_KYC_STATUSES = ["pending", "submitted", "verified", "rejected"];

/**
 * Write gate for vendor management: property access, not a read-only role,
 * and canManageProperty (property admin / manager, org admin, MST, master admin).
 */
export async function checkVendorAdmin(
  userId: string,
  propertyId: string | null | undefined
): Promise<NextResponse | null> {
  const denied = await checkPpmWriteAccess(userId, propertyId);
  if (denied) return denied;
  if (!(await canManageProperty(userId, propertyId as string))) {
    return NextResponse.json({ error: "Only property or organization admins can manage vendors" }, { status: 403 });
  }
  return null;
}

/**
 * The vendor must belong to the property's organization AND be assigned to the
 * property, unless the caller is an organization admin.
 */
export async function checkVendorInScope(
  userId: string,
  propertyId: string,
  vendorId: string
): Promise<{ vendor: any } | { response: NextResponse }> {
  const admin = createAdminClient();
  const { data: vendor } = await admin.from("maintenance_vendors").select("*").eq("id", vendorId).maybeSingle();
  if (!vendor) return { response: NextResponse.json({ error: "Vendor not found" }, { status: 404 }) };

  const orgId = await getPropertyOrganizationId(propertyId);
  if (!orgId || vendor.organization_id !== orgId) {
    return { response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }

  const { data: assignment } = await admin
    .from("vendor_property_assignments")
    .select("vendor_id")
    .eq("vendor_id", vendorId)
    .eq("property_id", propertyId)
    .maybeSingle();
  if (!assignment && !(await canManageOrganization(userId, orgId))) {
    return { response: NextResponse.json({ error: "Vendor is not assigned to this property" }, { status: 403 }) };
  }
  return { vendor };
}

type Picked = { ok: true; values: Record<string, unknown> } | { ok: false; error: string };

/**
 * Editable vendor fields an admin may set (web PATCH admin whitelist, minus
 * bank details which mobile does not edit). Only keys present are returned.
 */
export function pickVendorFields(body: any, requireCore: boolean): Picked {
  const values: Record<string, unknown> = {};
  for (const k of ["company_name", "contact_person", "phone"]) {
    if (!(k in body) && !requireCore) continue;
    const v = typeof body[k] === "string" ? body[k].trim() : "";
    if (!v) return { ok: false, error: `${k} is required` };
    values[k] = v;
  }
  for (const k of ["email", "whatsapp_number", "kyc_rejection_reason"]) {
    if (!(k in body)) continue;
    const v = body[k];
    if (v !== null && v !== undefined && typeof v !== "string") return { ok: false, error: `${k} must be a string` };
    values[k] = typeof v === "string" && v.trim() ? v.trim() : null;
  }
  if (typeof values.email === "string" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) {
    return { ok: false, error: "email is not valid" };
  }
  if ("specialization" in body) {
    const s = body.specialization;
    if (!Array.isArray(s) || !s.every((x) => typeof x === "string" && VENDOR_SPECIALIZATIONS.includes(x))) {
      return { ok: false, error: `specialization must be a list of: ${VENDOR_SPECIALIZATIONS.join(", ")}` };
    }
    values.specialization = s;
  }
  if ("is_active" in body) {
    if (typeof body.is_active !== "boolean") return { ok: false, error: "is_active must be true or false" };
    values.is_active = body.is_active;
  }
  if ("kyc_status" in body) {
    if (!VENDOR_KYC_STATUSES.includes(body.kyc_status)) {
      return { ok: false, error: `kyc_status must be one of: ${VENDOR_KYC_STATUSES.join(", ")}` };
    }
    values.kyc_status = body.kyc_status;
  }
  return { ok: true, values };
}
