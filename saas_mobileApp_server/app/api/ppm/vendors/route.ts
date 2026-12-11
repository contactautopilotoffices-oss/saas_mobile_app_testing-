import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkPpmWriteAccess } from "../_lib/ppmShared";
import { checkVendorAdmin, pickVendorFields } from "./_vendorShared";

/**
 * GET /api/ppm/vendors?propertyId=
 *   Active maintenance vendors of the property's organization (vendor picker).
 *
 * GET /api/ppm/vendors?propertyId=&manage=1
 *   Vendors tab — port of web GET /api/vendors/maintenance?property_id=:
 *   vendors assigned to this property (vendor_property_assignments), active or
 *   not, with their PPM task counts at this property. Hidden from read-only
 *   (tenant) roles, like web where tenants have no Vendors tab.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const propertyId = request.nextUrl.searchParams.get("propertyId");
    if (!propertyId) {
      return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });
    }
    const manage = request.nextUrl.searchParams.get("manage") === "1";

    if (manage) {
      const denied = await checkPpmWriteAccess(auth.user.id, propertyId);
      if (denied) return denied;
    } else {
      const access = await getPropertyAccess(auth.user.id, propertyId);
      if (!access.authorized) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    }

    const admin = createAdminClient();

    const { data: property } = await admin
      .from("properties")
      .select("organization_id")
      .eq("id", propertyId)
      .maybeSingle();

    if (!property) {
      return NextResponse.json({ error: "Property not found" }, { status: 404 });
    }

    if (!manage) {
      const { data: vendors, error } = await admin
        .from("maintenance_vendors")
        .select("id, company_name, contact_person, phone, email, specialization, is_active")
        .eq("organization_id", property.organization_id)
        .eq("is_active", true)
        .order("company_name", { ascending: true });

      if (error) {
        console.error("[saas-mobile-server] ppm vendors GET error:", error);
        return NextResponse.json({ error: error.message }, { status: 500 });
      }

      return NextResponse.json({ success: true, vendors: vendors ?? [] });
    }

    const { data: rows, error } = await admin
      .from("vendor_property_assignments")
      .select("vendor_id, maintenance_vendors!inner(*)")
      .eq("maintenance_vendors.organization_id", property.organization_id)
      .eq("property_id", propertyId);
    if (error) {
      console.error("[saas-mobile-server] ppm vendors manage GET error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const vendors = ((rows || []) as any[])
      .map((r) => r.maintenance_vendors)
      .filter(Boolean)
      .sort((a: any, b: any) => String(a.company_name || "").localeCompare(String(b.company_name || "")));

    const taskCounts: Record<string, { total: number; pending: number; done: number }> = {};
    const vendorIds = vendors.map((v: any) => v.id);
    if (vendorIds.length > 0) {
      const { data: tasks } = await admin
        .from("ppm_schedules")
        .select("vendor_id, status")
        .in("vendor_id", vendorIds)
        .eq("property_id", propertyId);
      ((tasks || []) as any[]).forEach((t) => {
        if (!taskCounts[t.vendor_id]) taskCounts[t.vendor_id] = { total: 0, pending: 0, done: 0 };
        taskCounts[t.vendor_id].total++;
        if (t.status === "pending") taskCounts[t.vendor_id].pending++;
        if (t.status === "done") taskCounts[t.vendor_id].done++;
      });
    }

    return NextResponse.json({
      success: true,
      vendors: vendors.map((v: any) => ({
        ...v,
        task_counts: taskCounts[v.id] || { total: 0, pending: 0, done: 0 },
      })),
    });
  } catch (error) {
    console.error("[saas-mobile-server] ppm vendors GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * POST /api/ppm/vendors
 * Port of web POST /api/vendors/maintenance (vendor profile part):
 * body { property_id, company_name, contact_person, phone, email?,
 * whatsapp_number?, specialization? }. Creates the maintenance_vendors row in
 * the property's organization, assigns it to the property and links existing
 * PPM tasks by vendor name (match_vendor_name_to_id RPC, else name match).
 *
 * Not ported: web also creates a vendor login account (temp password sent
 * over WhatsApp) when an email is given. That stays on web.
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

    const denied = await checkVendorAdmin(auth.user.id, propertyId);
    if (denied) return denied;

    const picked = pickVendorFields(body, true);
    if (!picked.ok) return NextResponse.json({ error: picked.error }, { status: 400 });
    const v = picked.values;

    const admin = createAdminClient();
    const { data: property } = await admin
      .from("properties")
      .select("organization_id")
      .eq("id", propertyId as string)
      .maybeSingle();
    const organizationId = property?.organization_id;
    if (!organizationId) return NextResponse.json({ error: "Property has no organization" }, { status: 400 });

    const { data: vendor, error: vendorError } = await admin
      .from("maintenance_vendors")
      .insert({
        organization_id: organizationId,
        company_name: v.company_name,
        contact_person: v.contact_person,
        phone: v.phone,
        email: v.email ?? null,
        whatsapp_number: v.whatsapp_number || v.phone,
        specialization: v.specialization ?? [],
        user_id: null,
        created_by: auth.user.id,
      })
      .select()
      .single();

    if (vendorError || !vendor) {
      return NextResponse.json({ error: vendorError?.message || "Failed to create vendor" }, { status: 500 });
    }

    const { error: assignError } = await admin
      .from("vendor_property_assignments")
      .insert({ vendor_id: vendor.id, property_id: propertyId });
    if (assignError) console.error("[saas-mobile-server] vendor assignment error:", assignError.message);

    // Auto-link existing ppm_schedules by vendor name (same as web).
    const { error: rpcError } = await admin.rpc("match_vendor_name_to_id", {
      p_org_id: organizationId,
      p_company_name: vendor.company_name,
      p_vendor_id: vendor.id,
    });
    if (rpcError) {
      await admin
        .from("ppm_schedules")
        .update({ vendor_id: vendor.id })
        .eq("organization_id", organizationId)
        .ilike("vendor_name", vendor.company_name)
        .is("vendor_id", null);
    }

    return NextResponse.json(
      { success: true, vendor: { ...vendor, task_counts: { total: 0, pending: 0, done: 0 } } },
      { status: 201 }
    );
  } catch (error) {
    console.error("[saas-mobile-server] ppm vendors POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
