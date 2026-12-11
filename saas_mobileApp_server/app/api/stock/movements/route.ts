import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canManageStock } from "@/lib/authorization";
import {
  getPropertyStockSource,
  isLiveStockItem,
  itemSourceOf,
  movementsForItems,
  OLD_ITEM_LOCKED_MESSAGE,
  toItemSource,
} from "../_lib/stockSource";

const MOVEMENT_SELECT =
  "id, item_id, action, quantity_change, quantity_before, quantity_after, notes, created_at, user_id, users:user_id(full_name)";

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const propertyId = request.nextUrl.searchParams.get("propertyId");
    const itemId = request.nextUrl.searchParams.get("itemId");
    const limit = Number(request.nextUrl.searchParams.get("limit") || "50");
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    // Like web: ?startDate / ?endDate bound created_at (web stock/movements GET).
    const startDate = request.nextUrl.searchParams.get("startDate");
    const endDate = request.nextUrl.searchParams.get("endDate");
    // ?source=legacy reads the old list; default is the list the property uses (web StockDashboard).
    const requestedSource = request.nextUrl.searchParams.get("source");
    const source = requestedSource ? toItemSource(requestedSource) : await getPropertyStockSource(propertyId);

    const admin = createAdminClient();
    const run = (filtered: boolean) => {
      // On requisition items, filter in the query so the latest N are all from this list.
      const listFilter = filtered && source === "catalog";
      let query = admin
        .from("stock_movements")
        // The unfiltered retry selects stock_items(*) so a database without item_source still works.
        .select(`${MOVEMENT_SELECT}, stock_items:item_id${listFilter ? "!inner" : ""}(${filtered ? "name, item_code, unit, item_source" : "*"})`)
        .eq("property_id", propertyId);
      if (listFilter) query = query.eq("stock_items.item_source", "catalog");
      if (itemId) query = query.eq("item_id", itemId);
      if (startDate) query = query.gte("created_at", startDate);
      if (endDate) query = query.lte("created_at", endDate);
      return query.order("created_at", { ascending: false }).limit(limit);
    };
    let result = await run(true);
    if (result.error) result = await run(false);
    const { data, error } = result;
    if (error) return NextResponse.json({ error: "Failed to fetch stock movements" }, { status: 500 });

    // Only movements of items on the list this property uses (web movementsForItems).
    type Row = { item_id: string | null; stock_items: { item_source?: string | null } | null };
    const rows = (data ?? []) as unknown as Row[];
    const liveIds = new Set(
      rows
        .filter((m) => m.item_id && m.stock_items && itemSourceOf(m.stock_items) === source)
        .map((m) => m.item_id as string)
    );
    const movements = movementsForItems(rows, liveIds, source);
    return NextResponse.json({ movements, item_source: source });
  } catch (error) {
    console.error("[saas-mobile-server] stock movements GET error:", error);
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
    const propertyId = body.propertyId || body.property_id;
    const itemId = body.itemId || body.item_id;
    const action = body.action;
    const rawQuantity = body.quantity ?? body.quantity_change;
    if (!propertyId || !itemId || !action || rawQuantity === undefined || rawQuantity === null) {
      return NextResponse.json({ error: "Missing movement fields" }, { status: 400 });
    }
    if (!(await canManageStock(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    // intake / outflow are the app's aliases for add / remove.
    const normalizedAction = action === "intake" ? "add" : action === "outflow" ? "remove" : action;
    if (!["add", "remove", "adjust"].includes(normalizedAction)) {
      return NextResponse.json({ error: "action must be add, remove, or adjust" }, { status: 400 });
    }
    // Web rule (saas_one app/api/properties/[propertyId]/stock/movements/route.ts:96-103): add/remove
    // need more than 0; adjust sets the count and may be 0, never negative. No abs(): a negative is refused.
    const quantity = Number(rawQuantity);
    if (!Number.isFinite(quantity) || (normalizedAction === "adjust" ? quantity < 0 : quantity <= 0)) {
      return NextResponse.json(
        { error: normalizedAction === "adjust" ? "quantity cannot be negative" : "quantity must be more than 0" },
        { status: 400 }
      );
    }

    const admin = createAdminClient();
    const { data: item, error: itemError } = await admin
      .from("stock_items")
      .select("*")
      .eq("id", itemId)
      .eq("property_id", propertyId)
      .single();
    if (itemError || !item) return NextResponse.json({ error: "Stock item not found" }, { status: 404 });

    // Items on the list the property no longer uses are frozen (web 409 OLD_ITEM_LOCKED).
    // The DB guard trigger skips service-role writes, so this route must enforce it.
    if (!(await isLiveStockItem(propertyId, item))) {
      return NextResponse.json({ error: OLD_ITEM_LOCKED_MESSAGE }, { status: 409 });
    }

    const quantityBefore = Number(item.quantity ?? 0);
    const quantityAfter =
      normalizedAction === "add" ? quantityBefore + quantity :
      normalizedAction === "remove" ? quantityBefore - quantity :
      quantity;
    if (quantityAfter < 0) {
      return NextResponse.json({ error: "Cannot reduce stock below zero" }, { status: 400 });
    }

    const signedChange =
      normalizedAction === "remove" ? -quantity :
      normalizedAction === "adjust" ? quantityAfter - quantityBefore :
      quantity;

    const { data: movement, error: movementError } = await admin
      .from("stock_movements")
      .insert({
        property_id: propertyId,
        organization_id: item.organization_id,
        item_id: itemId,
        action: normalizedAction,
        quantity_change: signedChange,
        quantity_before: quantityBefore,
        quantity_after: quantityAfter,
        notes: body.notes ?? null,
        user_id: auth.user.id,
      })
      .select("id, item_id, action, quantity_change, quantity_before, quantity_after, notes, created_at, stock_items:item_id(name, item_code, unit), users:user_id(full_name)")
      .single();
    if (movementError) return NextResponse.json({ error: "Failed to record stock movement" }, { status: 500 });

    const { data: updatedItem, error: updateError } = await admin
      .from("stock_items")
      .update({ quantity: quantityAfter, updated_at: new Date().toISOString() })
      .eq("id", itemId)
      .select("*")
      .single();
    if (updateError) return NextResponse.json({ error: "Failed to update stock item quantity" }, { status: 500 });

    return NextResponse.json({ success: true, movement, item: updatedItem }, { status: 201 });
  } catch (error) {
    console.error("[saas-mobile-server] stock movements POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
