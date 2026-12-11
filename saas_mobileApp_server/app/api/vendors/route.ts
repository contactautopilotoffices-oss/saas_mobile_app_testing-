import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canManageProperty, getUserProfile } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { istToday, isVendorRole, resolveVendorScope } from "@/app/api/cafeteria/_shared";

type AdminClient = ReturnType<typeof createAdminClient>;

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const propertyId = searchParams.get("propertyId");

    if (!propertyId || propertyId === 'undefined' || propertyId === 'null') {
      return NextResponse.json({ error: 'propertyId is required' }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();

    // Vendor / food_vendor users only see the vendor rows linked to themselves.
    const allowedVendorIds = await resolveVendorScope(admin, access.role, auth.user.id, propertyId);
    if (allowedVendorIds && allowedVendorIds.length === 0) {
      return NextResponse.json({ success: true, vendors: [] });
    }

    let query = admin
      .from("vendors")
      .select("*")
      .eq("property_id", propertyId);
    if (allowedVendorIds) query = query.in("id", allowedVendorIds);

    // Web lists every vendor of the property (any status), by shop name.
    const { data: vendors, error } = await query.order("shop_name", { ascending: true });

    if (error) {
      console.error("[saas-mobile-server] vendors GET error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, vendors: vendors ?? [] });
  } catch (error) {
    console.error("[saas-mobile-server] vendors GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

const ORG_USER_MANAGER_ROLES = new Set(["org_super_admin", "ops_super_admin", "admin", "owner"]);

/**
 * Who may create a login account, as web /api/users/create decides it: a master
 * admin, an active org user-manager of the property's organization, or an active
 * property_admin of the property.
 */
async function canCreateVendorLogin(admin: AdminClient, userId: string, propertyId: string, organizationId: string) {
  const profile = await getUserProfile(userId);
  if (profile?.is_master_admin) return true;

  const { data: orgMembership } = await admin
    .from("organization_memberships")
    .select("role")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle();
  if (orgMembership?.role && ORG_USER_MANAGER_ROLES.has(String(orgMembership.role))) return true;

  const { data: propMembership } = await admin
    .from("property_memberships")
    .select("role")
    .eq("property_id", propertyId)
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle();
  return propMembership?.role === "property_admin";
}

/**
 * Optional vendor login (web VendorManagementModal -> /api/users/create with
 * role 'vendor'): an auth user with the email and the password the admin typed,
 * an approved 'vendor' property membership, and the profile marked approved.
 * The auth user is removed again if the membership cannot be written.
 */
async function createVendorLogin(
  admin: AdminClient,
  params: { email: string; password: string; fullName: string; propertyId: string; organizationId: string; createdBy: string }
): Promise<{ userId?: string; error?: string; status?: number }> {
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email: params.email,
    password: params.password,
    email_confirm: true,
    user_metadata: {
      full_name: params.fullName,
      username: params.email.split("@")[0],
      created_by: params.createdBy,
      organization_id: params.organizationId,
    },
  });

  if (createError || !created?.user) {
    const msg = createError?.message || "User creation failed";
    const duplicate =
      (createError as any)?.code === "email_exists" ||
      msg.toLowerCase().includes("already registered") ||
      msg.toLowerCase().includes("already been registered");
    return duplicate
      ? { error: `A user with email "${params.email}" is already registered.`, status: 409 }
      : { error: msg, status: 400 };
  }

  const userId = created.user.id;
  const { error: memberError } = await admin.from("property_memberships").insert({
    property_id: params.propertyId,
    organization_id: params.organizationId,
    user_id: userId,
    role: "vendor",
    is_active: true,
    approval_status: "approved",
  });
  if (memberError) {
    await admin.auth.admin.deleteUser(userId);
    return { error: `User created but property membership failed. Reason: ${memberError.message}`, status: 500 };
  }

  // Created by an authorised admin: auto-approved, onboarding done (web does the same).
  const nowIso = new Date().toISOString();
  await admin
    .from("users")
    .update({
      onboarding_completed: true,
      is_approved: true,
      approval_status: "approved",
      approved_by: params.createdBy,
      approved_at: nowIso,
    } as any)
    .eq("id", userId);

  return { userId };
}

function addDaysIso(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * POST /api/vendors — web properties/[propertyId]/vendors POST.
 * Body: { property_id, shop_name, commission_rate?, payment_gateway_enabled?, email?, password? }
 * - Property managers create a vendor shop, optionally with a login account.
 * - A vendor user ("Add Shop" in the vendor portal) may add a shop linked to
 *   their own account only (no login fields).
 * Like the web, the first 15-day commission cycle is created right away.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;

    const body = await request.json().catch(() => ({}));
    const propertyId = String(body.property_id || body.propertyId || "");
    const shopName = String(body.shop_name || "").trim();
    const rate = body.commission_rate === undefined || body.commission_rate === null || body.commission_rate === ""
      ? 10
      : Number(body.commission_rate);
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");

    if (!propertyId) return NextResponse.json({ error: "property_id is required" }, { status: 400 });
    if (!shopName) return NextResponse.json({ error: "Shop name is required" }, { status: 400 });
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      return NextResponse.json({ error: "Commission rate must be between 0 and 100" }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: property } = await admin
      .from("properties")
      .select("organization_id")
      .eq("id", propertyId)
      .maybeSingle();
    if (!property) return NextResponse.json({ error: "Property not found" }, { status: 400 });

    const isManager = await canManageProperty(userId, propertyId);
    let vendorUserId: string | null = null;
    let effectiveRate = rate;

    if (!isManager) {
      const access = await getPropertyAccess(userId, propertyId);
      if (!access.authorized || !isVendorRole(access.role)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      if (email || password) {
        return NextResponse.json({ error: "Only an admin can create a vendor login" }, { status: 403 });
      }
      // Vendor self-serve: the new shop belongs to the caller. The commission rate is
      // the property's business, so a vendor cannot pick it: the new shop gets the
      // rate of the vendor's existing shop here (default 10%, as on web).
      vendorUserId = userId;
      const { data: existing } = await admin
        .from("vendors")
        .select("commission_rate")
        .eq("property_id", propertyId)
        .eq("user_id", userId)
        .order("created_at", { ascending: true })
        .limit(1);
      const existingRate = Number((existing ?? [])[0]?.commission_rate);
      effectiveRate = Number.isFinite(existingRate) && (existing ?? []).length > 0 ? existingRate : 10;
    } else if (email || password) {
      if (!email || !password) {
        return NextResponse.json({ error: "Enter both email and password to create a login" }, { status: 400 });
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return NextResponse.json({ error: "Invalid email format" }, { status: 400 });
      }
      if (password.length < 8) {
        return NextResponse.json({ error: "Password must be at least 8 characters" }, { status: 400 });
      }
      if (!(await canCreateVendorLogin(admin, userId, propertyId, property.organization_id))) {
        return NextResponse.json({ error: "Forbidden. Only an organization or property admin can create logins." }, { status: 403 });
      }
      const login = await createVendorLogin(admin, {
        email,
        password,
        fullName: shopName,
        propertyId,
        organizationId: property.organization_id,
        createdBy: userId,
      });
      if (login.error) return NextResponse.json({ error: login.error }, { status: login.status || 500 });
      vendorUserId = login.userId ?? null;
    }

    const { data: vendor, error: vendorError } = await admin
      .from("vendors")
      .insert({
        organization_id: property.organization_id,
        property_id: propertyId,
        user_id: vendorUserId,
        shop_name: shopName,
        vendor_name: shopName, // web maps this to satisfy the DB constraint
        commission_rate: effectiveRate,
        payment_gateway_enabled: !!body.payment_gateway_enabled,
        status: "active",
      } as any)
      .select()
      .single();

    if (vendorError || !vendor) {
      console.error("[saas-mobile-server] vendors POST error:", vendorError);
      // Do not leave a login behind for a shop that was never created.
      if (isManager && vendorUserId) {
        await admin.from("property_memberships").delete().eq("user_id", vendorUserId).eq("property_id", propertyId);
        await admin.auth.admin.deleteUser(vendorUserId);
      }
      return NextResponse.json({ error: vendorError?.message || "Failed to create vendor" }, { status: 500 });
    }

    // First commission cycle: 15 days starting today (IST).
    const cycleStart = istToday();
    const { error: cycleError } = await admin.from("commission_cycles").insert({
      vendor_id: vendor.id,
      property_id: propertyId,
      cycle_number: 1,
      cycle_start: cycleStart,
      cycle_end: addDaysIso(cycleStart, 14),
      commission_rate: effectiveRate,
      status: "in_progress",
    } as any);
    if (cycleError) console.error("[saas-mobile-server] vendors POST cycle error:", cycleError);

    return NextResponse.json({ success: true, vendor, loginCreated: isManager && !!vendorUserId }, { status: 201 });
  } catch (error) {
    console.error("[saas-mobile-server] vendors POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * PATCH /api/vendors — web vendors PATCH. Body: { id, property_id, shop_name?,
 * commission_rate?, payment_gateway_enabled?, status? }. Property managers only.
 */
export async function PATCH(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const vendorId = String(body.id || "");
    const propertyId = String(body.property_id || body.propertyId || "");
    if (!vendorId) return NextResponse.json({ error: "Vendor ID required" }, { status: 400 });
    if (!propertyId) return NextResponse.json({ error: "property_id is required" }, { status: 400 });

    if (!(await canManageProperty(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (body.shop_name !== undefined) {
      const shopName = String(body.shop_name).trim();
      if (!shopName) return NextResponse.json({ error: "Shop name is required" }, { status: 400 });
      update.shop_name = shopName;
      update.vendor_name = shopName;
    }
    if (body.commission_rate !== undefined) {
      const rate = Number(body.commission_rate);
      if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
        return NextResponse.json({ error: "Commission rate must be between 0 and 100" }, { status: 400 });
      }
      update.commission_rate = rate;
    }
    if (body.payment_gateway_enabled !== undefined) update.payment_gateway_enabled = !!body.payment_gateway_enabled;
    if (body.status !== undefined) {
      if (!["active", "inactive", "suspended"].includes(String(body.status))) {
        return NextResponse.json({ error: "Invalid status" }, { status: 400 });
      }
      update.status = body.status;
    }

    const admin = createAdminClient();
    const { data, error } = await admin
      .from("vendors")
      .update(update as any)
      .eq("id", vendorId)
      .eq("property_id", propertyId)
      .select()
      .maybeSingle();

    if (error) {
      console.error("[saas-mobile-server] vendors PATCH error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (!data) return NextResponse.json({ error: "Vendor not found" }, { status: 404 });

    return NextResponse.json({ success: true, vendor: data });
  } catch (error) {
    console.error("[saas-mobile-server] vendors PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * DELETE /api/vendors?id=&propertyId= — web vendors DELETE: removes the vendor's
 * payments, daily revenue and commission cycles, then the vendor row.
 * Property managers only; the vendor must belong to the property.
 */
export async function DELETE(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const vendorId = searchParams.get("id");
    const propertyId = searchParams.get("propertyId");
    if (!vendorId) return NextResponse.json({ error: "Vendor ID required" }, { status: 400 });
    if (!propertyId) return NextResponse.json({ error: "propertyId is required" }, { status: 400 });

    if (!(await canManageProperty(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();
    const { data: vendor } = await admin
      .from("vendors")
      .select("id")
      .eq("id", vendorId)
      .eq("property_id", propertyId)
      .maybeSingle();
    if (!vendor) return NextResponse.json({ error: "Vendor not found" }, { status: 404 });

    // Dependent rows first (foreign keys), in an order that never leaves a payment without its cycle.
    for (const table of ["vendor_payments", "vendor_daily_revenue", "commission_cycles"] as const) {
      const { error } = await admin.from(table).delete().eq("vendor_id", vendorId);
      if (error) {
        console.error(`[saas-mobile-server] vendors DELETE ${table} error:`, error);
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
    }

    const { error } = await admin.from("vendors").delete().eq("id", vendorId).eq("property_id", propertyId);
    if (error) {
      console.error("[saas-mobile-server] vendors DELETE error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[saas-mobile-server] vendors DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
