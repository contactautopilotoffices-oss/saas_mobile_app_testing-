import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { isMissingSchemaError, isValidUuid, requisitionNotes } from "./requisitionApproval";

/**
 * What a monthly requisition ordered, and how much delivery challans brought in.
 * Ported from web saas_one/backend/lib/procurement/requisitionDelivery.ts.
 *
 * The two stock pre-steps the challan POST needs (which list the property uses,
 * and making sure each received catalog item has a stock row) are re-implemented
 * here from web saas_one/backend/lib/stock/propertyStock.ts + frontend/lib/stock/itemSource.ts,
 * line for line, so the mobile stock module is neither imported nor edited.
 * Stock quantities themselves change only inside the DB RPC confirm_requisition_delivery.
 */

export interface OrderedLine {
  catalog_item_id: string;
  item_name: string;
  unit: string;
  category: string;
  ordered_qty: number;
}

export interface DeliverySummary {
  state: "none" | "partial" | "delivered";
  items_ordered: number;
  items_complete: number;
  challans: number;
}

/** The lines a property actually asked for, keyed by catalog item id (row id 'cat-<id>'). */
export function orderedLines(record: Record<string, unknown>): Map<string, OrderedLine> {
  const notes = requisitionNotes(record as Record<string, any>) as { items?: unknown };
  const items = Array.isArray(notes.items) ? notes.items : [];
  const lines = new Map<string, OrderedLine>();

  for (const raw of items as Record<string, unknown>[]) {
    const qty = Number(raw?.requested_qty) || 0;
    if (qty <= 0) continue;
    const rowId = String(raw?.id || "");
    const catalogId = String(raw?.catalog_item_id || (rowId.startsWith("cat-") ? rowId.slice(4) : ""));
    if (!isValidUuid(catalogId)) continue;

    const existing = lines.get(catalogId);
    if (existing) {
      existing.ordered_qty += qty;
      continue;
    }
    lines.set(catalogId, {
      catalog_item_id: catalogId,
      item_name: String(raw?.name || "Item"),
      unit: String(raw?.unit || ""),
      category: String(raw?.category || ""),
      ordered_qty: qty,
    });
  }
  return lines;
}

/** Delivery progress for each requisition with at least one confirmed challan. */
export async function deliverySummaries(
  admin: SupabaseClient,
  records: Record<string, unknown>[]
): Promise<Map<string, DeliverySummary>> {
  const summaries = new Map<string, DeliverySummary>();
  const ids = records.map((r) => String(r.id || "")).filter(isValidUuid);
  if (ids.length === 0) return summaries;

  const received = new Map<string, Map<string, number>>();
  const challans = new Map<string, number>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await admin
      .from("requisition_deliveries")
      .select("requisition_id, items:requisition_delivery_items(catalog_item_id, received_qty)")
      .eq("status", "confirmed")
      .in("requisition_id", ids.slice(i, i + 100));
    if (error) {
      if (isMissingSchemaError(error)) return summaries;
      throw error;
    }
    for (const d of (data || []) as { requisition_id: string; items: { catalog_item_id: string | null; received_qty: number }[] | null }[]) {
      challans.set(d.requisition_id, (challans.get(d.requisition_id) || 0) + 1);
      const perItem = received.get(d.requisition_id) || new Map<string, number>();
      for (const item of d.items || []) {
        if (!item.catalog_item_id) continue;
        perItem.set(item.catalog_item_id, (perItem.get(item.catalog_item_id) || 0) + Number(item.received_qty || 0));
      }
      received.set(d.requisition_id, perItem);
    }
  }

  for (const record of records) {
    const id = String(record.id || "");
    if (!challans.has(id)) continue;
    const lines = [...orderedLines(record).values()];
    const got = received.get(id) || new Map<string, number>();
    const complete = lines.filter((l) => (got.get(l.catalog_item_id) || 0) >= l.ordered_qty).length;
    summaries.set(id, {
      state: lines.length > 0 && complete === lines.length ? "delivered" : "partial",
      items_ordered: lines.length,
      items_complete: complete,
      challans: challans.get(id) || 0,
    });
  }
  return summaries;
}

// ── Stock pre-steps (mirror of web propertyStock.ts) ──────────────────────────

export type StockItemSource = "legacy" | "catalog";

/** web propertyStock.getPropertyStockSource: missing row / migration → 'legacy'. */
export async function getPropertyStockSource(propertyId: string): Promise<StockItemSource> {
  const { data, error } = await createAdminClient()
    .from("property_stock_settings")
    .select("item_source")
    .eq("property_id", propertyId)
    .maybeSingle();
  if (error && !isMissingSchemaError(error)) throw error;
  if (!data) return "legacy";
  return data.item_source === "catalog" ? "catalog" : "legacy";
}

/** web itemSource.requisitionStockCode. */
function requisitionStockCode(catalogItem: { id: string; item_code?: string | null }): string {
  const base = catalogItem.item_code || `ITM-${catalogItem.id.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
  return `REQ-${base}`;
}

export interface CatalogItemForStock {
  id: string;
  name: string;
  item_code?: string | null;
  category?: string | null;
  unit?: string | null;
}

const PAGE_SIZE = 1000;

/**
 * web propertyStock.ensureStockRowsForCatalogItems: each catalog item gets a
 * requisition-list stock row at this property (quantity 0 when new). Existing
 * rows are left exactly as they are; safe to repeat.
 */
export async function ensureStockRowsForCatalogItems(
  supabase: SupabaseClient,
  input: { organizationId: string; propertyId: string; propertyCode?: string | null; userId?: string | null },
  catalogItems: CatalogItemForStock[]
): Promise<number> {
  const { organizationId, propertyId, propertyCode, userId } = input;
  if (catalogItems.length === 0) return 0;

  for (let attempt = 0; attempt < 2; attempt++) {
    const existing: { catalog_item_id: string | null }[] = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await supabase
        .from("stock_items")
        .select("catalog_item_id")
        .eq("property_id", propertyId)
        .eq("item_source", "catalog")
        .order("id")
        .range(from, from + PAGE_SIZE - 1);
      if (error) throw error;
      existing.push(...((data || []) as { catalog_item_id: string | null }[]));
      if (!data || data.length < PAGE_SIZE) break;
    }

    const have = new Set(existing.map((i) => i.catalog_item_id).filter((id): id is string => Boolean(id)));
    const missing = catalogItems.filter((c) => !have.has(c.id));
    if (missing.length === 0) return 0;

    const prefix = (propertyCode || "PROP").toUpperCase();
    const now = new Date().toISOString();
    const rows = missing.map((c) => {
      const itemCode = requisitionStockCode(c);
      const barcode = `${prefix}-${itemCode}`;
      return {
        organization_id: organizationId,
        property_id: propertyId,
        catalog_item_id: c.id,
        item_source: "catalog",
        item_code: itemCode,
        name: c.name,
        category: c.category || "General",
        unit: c.unit || "pcs",
        quantity: 0,
        barcode,
        barcode_format: "CODE128",
        barcode_generated_at: now,
        qr_code_data: { item_code: itemCode, name: c.name, property_id: propertyId, barcode },
        created_by: userId || null,
      };
    });

    const { error: insertError } = await supabase.from("stock_items").insert(rows);
    if (!insertError) return rows.length;
    // Someone else added the same items a moment ago: re-read and try once more.
    if (insertError.code !== "23505" || attempt === 1) throw insertError;
  }
  return 0;
}
