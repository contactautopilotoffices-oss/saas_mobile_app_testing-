import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";
import { canManageStock } from "@/lib/authorization";
import { getPropertyStockSource, itemSourceOf } from "../_lib/stockSource";

/**
 * POST /api/stock/current - Update Current Stock (port of web
 * POST /api/properties/[propertyId]/stock/current).
 *
 * The site team types today's count for many items at once. Each changed item gets
 * a stock_movements row, 'initial' for its first ever entry and 'adjust' for a
 * recount, so every number has a history line.
 *
 * Body: { propertyId, counts: [{ itemId, quantity }] }
 *
 * Web relies on RLS (user client); this server uses the service role, so it checks
 * canManageStock and only accepts items on the list the property currently uses
 * (old-list rows stay frozen, like the web 409).
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const propertyId = String(body?.propertyId || body?.property_id || "");
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });

    const counts: { itemId: string; quantity: unknown }[] = Array.isArray(body?.counts) ? body.counts : [];
    if (counts.length === 0) {
      return NextResponse.json({ error: "counts array is required" }, { status: 400 });
    }

    if (!(await canManageStock(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const wanted = new Map<string, number>();
    for (const c of counts) {
      const raw = c?.quantity;
      const qty = typeof raw === "number" || (typeof raw === "string" && raw.trim() !== "") ? Number(raw) : NaN;
      if (!c?.itemId || !Number.isFinite(qty) || qty < 0) {
        return NextResponse.json({ error: "Each count needs an item and a quantity of 0 or more" }, { status: 400 });
      }
      wanted.set(String(c.itemId), qty);
    }

    const source = await getPropertyStockSource(propertyId);
    const admin = createAdminClient();

    const ids = [...wanted.keys()];
    const items: any[] = [];
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await admin
        .from("stock_items")
        .select("*")
        .eq("property_id", propertyId)
        .in("id", ids.slice(i, i + 100));
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      items.push(...(data || []));
    }

    const liveItems = items.filter((i) => itemSourceOf(i) === source);
    if (liveItems.length !== wanted.size) {
      return NextResponse.json(
        { error: "Your stock list has changed since this screen was opened. Refresh and enter the counts again." },
        { status: 409 }
      );
    }

    const changed = liveItems.filter((i) => Number(i.quantity) !== wanted.get(i.id));
    if (changed.length === 0) {
      return NextResponse.json({ success: true, updated: 0 });
    }

    const hasHistory = new Set<string>();
    const changedIds = changed.map((i) => i.id as string);
    for (let i = 0; i < changedIds.length; i += 100) {
      const { data: moved } = await admin
        .from("stock_movements")
        .select("item_id")
        .in("item_id", changedIds.slice(i, i + 100));
      for (const m of moved || []) hasHistory.add(m.item_id as string);
    }

    let updated = 0;
    const failed: string[] = [];
    for (const item of changed) {
      const before = Number(item.quantity) || 0;
      const after = wanted.get(item.id)!;

      const { error: updateError } = await admin
        .from("stock_items")
        .update({ quantity: after, updated_at: new Date().toISOString() })
        .eq("id", item.id)
        .eq("property_id", propertyId);

      if (updateError) {
        failed.push(item.name);
        continue;
      }

      const firstEntry = !hasHistory.has(item.id);
      const { error: movementError } = await admin.from("stock_movements").insert({
        item_id: item.id,
        property_id: propertyId,
        organization_id: item.organization_id,
        action: firstEntry ? "initial" : "adjust",
        quantity_change: after - before,
        quantity_before: before,
        quantity_after: after,
        user_id: auth.user.id,
        notes: firstEntry ? "Current stock entry" : "Stock count updated",
      });

      if (movementError) failed.push(item.name);
      else updated++;
    }

    if (failed.length > 0) {
      return NextResponse.json(
        { error: `Could not save ${failed.length} item(s): ${failed.slice(0, 5).join(", ")}`, updated },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, updated });
  } catch (error) {
    console.error("[saas-mobile-server] stock current POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
