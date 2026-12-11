import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canManageStock } from "@/lib/authorization";
import {
  getPropertyStockSource,
  isLiveStockItem,
  OLD_ITEM_LOCKED_MESSAGE,
  REQUISITION_LIST_LOCKED_MESSAGE,
} from "../../_lib/stockSource";

async function resolvePropertyId(itemId: string) {
  const admin = createAdminClient();
  const { data } = await admin.from("stock_items").select("property_id").eq("id", itemId).maybeSingle();
  return data?.property_id ?? null;
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    const propertyId = request.nextUrl.searchParams.get("propertyId") ?? (await resolvePropertyId(id));
    if (!propertyId) return NextResponse.json({ error: "Property not found" }, { status: 404 });

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    const { data, error } = await admin.from("stock_items").select("*").eq("id", id).eq("property_id", propertyId).maybeSingle();
    if (error || !data) return NextResponse.json({ error: "Stock item not found" }, { status: 404 });
    return NextResponse.json({ item: data });
  } catch (error) {
    console.error("[saas-mobile-server] stock item GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    const propertyId = (await resolvePropertyId(id)) ?? request.nextUrl.searchParams.get("propertyId");
    if (!propertyId) return NextResponse.json({ error: "Property not found" }, { status: 404 });
    if (!(await canManageStock(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();
    const { data: existing } = await admin
      .from("stock_items")
      .select("*")
      .eq("id", id)
      .eq("property_id", propertyId)
      .maybeSingle();
    if (!existing) return NextResponse.json({ error: "Stock item not found" }, { status: 404 });
    if (!(await isLiveStockItem(propertyId, existing))) {
      return NextResponse.json({ error: OLD_ITEM_LOCKED_MESSAGE }, { status: 409 });
    }

    // Same editable fields as web PUT /api/properties/[propertyId]/stock/items/[itemId]:
    // quantity only changes through /api/stock/movements so every change is logged.
    const body = await request.json();
    const { name, category, unit, min_threshold, location, description } = body;

    if (existing.item_source === "catalog" && (
      (name && name !== existing.name) || (category && category !== existing.category) || (unit && unit !== existing.unit)
    )) {
      return NextResponse.json(
        { error: "Name, unit and category of requisition stock items come from Manage Items and cannot be changed here." },
        { status: 409 }
      );
    }

    const payload: Record<string, unknown> = {
      ...(name && { name }),
      ...(category && { category }),
      ...(unit && { unit }),
      ...(min_threshold !== undefined && { min_threshold }),
      ...(location && { location }),
      ...(description && { description }),
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await admin
      .from("stock_items")
      .update(payload)
      .eq("id", id)
      .eq("property_id", propertyId)
      .select("*")
      .single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true, item: data });
  } catch (error) {
    console.error("[saas-mobile-server] stock item PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    const propertyId = (await resolvePropertyId(id)) ?? request.nextUrl.searchParams.get("propertyId");
    if (!propertyId) return NextResponse.json({ error: "Property not found" }, { status: 404 });
    if (!(await canManageStock(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if ((await getPropertyStockSource(propertyId)) === "catalog") {
      return NextResponse.json({ error: REQUISITION_LIST_LOCKED_MESSAGE }, { status: 409 });
    }

    const admin = createAdminClient();
    // Rows on the list the property no longer uses are frozen (web DB guard trigger
    // stock_items_list_guard, which service-role writes skip, so it is enforced here).
    const { data: existing } = await admin
      .from("stock_items")
      .select("*")
      .eq("id", id)
      .eq("property_id", propertyId)
      .maybeSingle();
    if (!existing) return NextResponse.json({ error: "Stock item not found" }, { status: 404 });
    if (!(await isLiveStockItem(propertyId, existing))) {
      return NextResponse.json({ error: OLD_ITEM_LOCKED_MESSAGE }, { status: 409 });
    }

    // Delete cascades to stock_movements due to FK
    const { error } = await admin.from("stock_items").delete().eq("id", id).eq("property_id", propertyId);
    if (error) return NextResponse.json({ error: "Failed to delete stock item" }, { status: 500 });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[saas-mobile-server] stock item DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
