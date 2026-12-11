import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Catalog with site-specific prices for the monthly requisition sheet.
 * Ported from web saas_one/backend/lib/procurement/pricingAndAliasService.ts
 * (normalizeText + getCatalogWithSitePrices), same filters, merge and order.
 */

export function normalizeText(text: string): string {
  if (!text) return "";
  return text
    .toLowerCase()
    .replace(/[\-_,\.\(\)\[\]\/]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface CatalogItemWithPrice {
  id: string;
  name: string;
  normalized_name: string;
  category: string;
  brand: string;
  details: string;
  unit: string;
  base_price: number;
  unit_price: number;
  is_site_specific: boolean;
  photo_url: string;
  sort_order: number;
  lifecycle: string;
  item_code: string | null;
  assigned_property_ids: string[];
}

export async function getCatalogWithSitePrices(
  organizationId: string,
  propertyId?: string | null
): Promise<CatalogItemWithPrice[]> {
  const admin = createAdminClient();

  // Only items on the current standard list are offered (lifecycle filtered in JS,
  // as web does, so a database without the column still works).
  const { data: rawItems, error: itemsErr } = await admin
    .from("procurement_catalog")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("is_active", true)
    .order("name");

  if (itemsErr) {
    console.error("[requisitionPricing] Error fetching catalog items:", itemsErr);
    return [];
  }

  const items = (rawItems || []).filter((item: { lifecycle?: string; assigned_property_ids?: string[] }) => {
    if (item.lifecycle && item.lifecycle !== "standard") return false;
    if (propertyId && Array.isArray(item.assigned_property_ids) && item.assigned_property_ids.length > 0) {
      const hasAll = item.assigned_property_ids.includes("ALL");
      if (!hasAll && !item.assigned_property_ids.includes(propertyId)) return false;
    }
    return true;
  });

  const sitePricesMap: Record<string, number> = {};
  if (propertyId) {
    const { data: sitePrices } = await admin
      .from("item_site_prices")
      .select("*")
      .eq("organization_id", organizationId)
      .eq("property_id", propertyId)
      .eq("is_active", true);

    (sitePrices || []).forEach((sp: { item_id: string; unit_price: number | string; is_superseded?: boolean }) => {
      if (sp.is_superseded) return;
      sitePricesMap[sp.item_id] = Number(sp.unit_price) || 0;
    });
  }

  const merged: CatalogItemWithPrice[] = items.map((item: any) => {
    const hasSitePrice = Boolean(propertyId) && sitePricesMap[item.id] !== undefined;
    const effectivePrice = hasSitePrice
      ? sitePricesMap[item.id]
      : (Number(item.unit_price) || Number(item.estimated_price) || 0);
    return {
      id: item.id,
      name: item.name,
      normalized_name: normalizeText(item.name),
      category: item.category || "HK",
      brand: item.brand || "NA",
      details: item.color_size_details || "",
      unit: item.unit || "pcs",
      base_price: Number(item.unit_price) || Number(item.estimated_price) || 0,
      unit_price: effectivePrice,
      is_site_specific: hasSitePrice,
      photo_url: item.photo_url || "",
      sort_order: Number(item.sort_order) || 0,
      lifecycle: item.lifecycle || "standard",
      item_code: item.item_code || null,
      assigned_property_ids: item.assigned_property_ids || [],
    };
  });

  // In the Sr. No. order procurement uploaded; items without one go last.
  return merged.sort((a, b) => {
    const aOrder = a.sort_order > 0 ? a.sort_order : Number.MAX_SAFE_INTEGER;
    const bOrder = b.sort_order > 0 ? b.sort_order : Number.MAX_SAFE_INTEGER;
    if (aOrder !== bOrder) return aOrder - bOrder;
    return a.name.localeCompare(b.name);
  });
}

/** Server-verified price per normalized item name (web POST / export price resolution). */
export async function verifiedPriceMap(organizationId: string, propertyId?: string | null): Promise<Map<string, number>> {
  const catalog = await getCatalogWithSitePrices(organizationId, propertyId);
  const map = new Map<string, number>();
  catalog.forEach((item) => map.set(normalizeText(item.name), item.unit_price));
  return map;
}
