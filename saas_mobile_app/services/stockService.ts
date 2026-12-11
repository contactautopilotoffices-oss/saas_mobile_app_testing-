/**
 * Stock Service - Complete stock/inventory management
 *
 * Features:
 * - CRUD for stock items
 * - Stock movements (add/remove/adjust)
 * - Barcode & QR code support (cross-platform compatible)
 * - Bulk import/export
 */

import { serverApi } from '@/lib/serverApi';
import { ApiResponse } from '@/types';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface StockItem {
  id: string;
  property_id: string;
  organization_id?: string;
  item_code: string;
  name: string;
  description?: string | null;
  category?: string | null;
  quantity: number;
  unit?: string | null;
  min_threshold: number;
  per_unit_cost: number;
  location?: string | null;
  barcode?: string | null;
  barcode_format?: string | null;
  qr_code_data?: QRCodeData | null;
  barcode_generated_at?: string | null;
  created_by?: string;
  created_at: string;
  updated_at: string;
  /** 'legacy' | 'catalog' (stock_items.item_source; generated DB types are stale here). */
  item_source?: string | null;
  catalog_item_id?: string | null;
  /** Only with getItems(..., { withInsights: true }): procurement catalog photo and units used in the last 30 days. */
  photo_url?: string | null;
  used_30d?: number;
}

/** Which stock list a property uses (property_stock_settings.item_source), like web. */
export type StockItemSource = 'legacy' | 'catalog';

export interface QRCodeData {
  id: string;
  item_code: string;
  name: string;
  category?: string;
}

export interface StockMovement {
  id: string;
  item_id: string;
  property_id: string;
  organization_id?: string;
  action: 'add' | 'remove' | 'adjust' | 'initial';
  quantity_change: number;
  quantity_before: number;
  quantity_after: number;
  notes?: string | null;
  user_id?: string | null;
  created_at: string;
  stock_items?: { name: string; item_code: string; unit?: string } | null;
  users?: { full_name: string } | null;
}

export interface StockStats {
  totalItems: number;
  lowStock: number;
  outOfStock: number;
  totalValue: number;
}

export interface CreateItemPayload {
  property_id: string;
  name: string;
  category?: string;
  unit?: string;
  quantity?: number;
  min_threshold?: number;
  per_unit_cost?: number;
  location?: string;
  description?: string;
  item_code?: string;
}

export interface MovementPayload {
  property_id: string;
  item_id: string;
  action: 'add' | 'remove' | 'adjust';
  quantity_change: number;
  notes?: string;
}

// Category options (matches web app)
export const CATEGORY_OPTIONS = [
  'HK Material Equipment',
  'HK Chemical',
  'Mineral Water Expenses Sources',
  'Tea and Coffee Expenses',
  'Tissue Paper Expenses',
  'Supplies',
  'Safety',
  'Other',
];

// Unit options (matches web app)
export const UNIT_OPTIONS = [
  'units', 'kg', 'g', 'litre', 'ml',
  'pieces', 'boxes', 'rolls', 'packs',
  'bottles', 'sheets'
];

/** Stock list switch for one property (GET /api/stock/settings, web stock/settings). */
export interface PropertyStockSettings {
  itemSource: StockItemSource;
  oldItemCount: number;
  organizationId: string | null;
  /** Procurement / org super admin / master admin (web Stock Settings panel). */
  canManageSettings: boolean;
  propertyName: string | null;
  propertyCode: string | null;
}

/** One property row of the org Stock Settings list (web StockSettingsPanel). */
export interface PropertyStockRow {
  id: string;
  name: string;
  code?: string | null;
  item_source: StockItemSource;
  switched_at: string | null;
  switched_by: string | null;
  old_item_count: number;
  requisition_item_count: number;
}

/** "Server error 409: {"error":"..."}" (serverApi) -> "...". */
export function cleanStockError(message?: string | null, fallback = 'Request failed'): string {
  const raw = message || fallback;
  const m = raw.match(/^Server error \d+:\s*([\s\S]*)$/);
  if (!m) return raw;
  try {
    const parsed = JSON.parse(m[1]);
    return parsed?.error || parsed?.message || fallback;
  } catch {
    return m[1] && m[1].length < 200 ? m[1] : fallback;
  }
}

// ---------------------------------------------------------------------------
// Stock Service
// ---------------------------------------------------------------------------

export const stockService = {
  // ── Fetch all items ──────────────────────────────────────────────────────
  // GET /api/stock/items returns only the list the property currently uses
  // (web GET /api/properties/[id]/stock/items: liveItems by item_source).
  async getItems(propertyId: string, filters?: {
    category?: string;
    lowStockOnly?: boolean;
    search?: string;
    /** 'legacy' reads the Old Stock list (web ?source=legacy); default is the list in use. */
    source?: StockItemSource;
    withInsights?: boolean;
  }): Promise<ApiResponse<StockItem[]> & { itemSource?: StockItemSource }> {
    try {
      const res = await serverApi.get<{ items: StockItem[]; item_source?: StockItemSource }>('/api/stock/items', {
        propertyId,
        category: filters?.category || undefined,
        search: filters?.search || undefined,
        lowStockOnly: filters?.lowStockOnly ? 'true' : undefined,
        source: filters?.source,
        withInsights: filters?.withInsights ? 'true' : undefined,
      });

      if (res.error) throw new Error(res.error.message);

      const items = res.data?.items ?? [];
      const itemSource: StockItemSource = res.data?.item_source === 'catalog' ? 'catalog' : 'legacy';
      return { success: true, data: items, status: 200, itemSource };
    } catch (err: any) {
      return { success: false, data: null, error: err.message, status: 500 };
    }
  },

  // ── Requisition items → stock ─────────────────────────────────────────────
  // Like web StockDashboard: when a requisition-list property opens stock, add a
  // quantity-0 row for any requisition item procurement added since the last visit.
  async syncRequisitionItems(propertyId: string): Promise<ApiResponse<{ added: number; total: number }>> {
    try {
      const res = await serverApi.post<{ success: boolean; added: number; total: number }>(
        '/api/stock/requisition-items',
        { propertyId }
      );
      if (res.error) throw new Error(res.error.message);
      return { success: true, data: { added: res.data?.added ?? 0, total: res.data?.total ?? 0 }, status: 200 };
    } catch (err: any) {
      return { success: false, data: null, error: err.message, status: 500 };
    }
  },

  // ── Fetch single item by barcode/item_code ─────────────────────────────────
  // Uses the dedicated server endpoint which has the correct Supabase .or() call,
  // matching the web app's lookup at /api/properties/[propertyId]/stock/items?barcode=X
  async getItemByBarcode(propertyId: string, barcode: string): Promise<ApiResponse<StockItem>> {
    try {
      // GET /api/stock/items/by-barcode?propertyId=X&code=Y
      // Server responds: { item: StockItem | null }
      const res = await serverApi.get<{ item: StockItem | null }>('/api/stock/items/by-barcode', {
        propertyId,
        code: barcode,
      });

      if (res.error) throw new Error(res.error.message);

      // serverApi.get passes the response as res.data = { item: StockItem | null }
      const responseData = res.data as any;
      const item = responseData?.item ?? null;

      if (!item) {
        return { success: false, data: null, error: 'Item not found', status: 404 };
      }

      return { success: true, data: item as StockItem, status: 200 };
    } catch (err: any) {
      return { success: false, data: null, error: err.message, status: 500 };
    }
  },

  // ── Create item ───────────────────────────────────────────────────────────
  // POST /api/stock/items mirrors web: item_code/barcode/QR data, initial movement, requisition-list lock.
  async createItem(payload: CreateItemPayload): Promise<ApiResponse<StockItem>> {
    try {
      const res = await serverApi.post<{ success: boolean; item: StockItem }>('/api/stock/items', {
        property_id: payload.property_id,
        name: payload.name,
        item_code: payload.item_code,
        category: payload.category ?? null,
        unit: payload.unit ?? 'units',
        quantity: payload.quantity ?? 0,
        min_threshold: payload.min_threshold ?? 10,
        per_unit_cost: payload.per_unit_cost ?? 0,
        location: payload.location ?? null,
        description: payload.description ?? null,
      });

      if (res.error) throw new Error(res.error.message);
      return { success: true, data: res.data?.item ?? null, status: 201 };
    } catch (err: any) {
      return { success: false, data: null, error: err.message, status: 500 };
    }
  },

  // ── Update item ───────────────────────────────────────────────────────────
  // Like web PUT, only name/category/unit/min_threshold/location/description are editable;
  // quantity changes go through recordMovement so they are logged.
  async updateItem(itemId: string, propertyId: string, payload: Partial<StockItem>): Promise<ApiResponse<StockItem>> {
    try {
      const res = await serverApi.patch<{ success: boolean; item: StockItem }>(
        `/api/stock/items/${itemId}?propertyId=${propertyId}`,
        payload
      );

      if (res.error) throw new Error(res.error.message);
      return { success: true, data: res.data?.item ?? null, status: 200 };
    } catch (err: any) {
      return { success: false, data: null, error: err.message, status: 500 };
    }
  },

  // ── Delete item ───────────────────────────────────────────────────────────
  // DELETE /api/stock/items/[id]: canManageStock, refused (409) on a requisition list
  // (web StockItemList handleDelete; delete is only offered on the old-style list).
  async deleteItem(itemId: string, propertyId: string): Promise<ApiResponse<{ success: boolean }>> {
    const res = await serverApi.delete<{ success: boolean }>(
      `/api/stock/items/${itemId}?propertyId=${encodeURIComponent(propertyId)}`
    );
    if (res.error) {
      return { success: false, data: null, error: cleanStockError(res.error.message, 'Error deleting item'), status: 500 };
    }
    return { success: true, data: { success: true }, status: 200 };
  },

  // ── Stock list switch for this property ──────────────────────────────────
  async getStockSettings(propertyId: string): Promise<ApiResponse<PropertyStockSettings>> {
    const res = await serverApi.get<{
      item_source?: string;
      old_item_count?: number;
      organization_id?: string;
      can_manage_settings?: boolean;
      property_name?: string | null;
      property_code?: string | null;
    }>('/api/stock/settings', { propertyId });
    if (res.error) {
      return { success: false, data: null, error: cleanStockError(res.error.message, 'Could not load stock settings'), status: 500 };
    }
    return {
      success: true,
      status: 200,
      data: {
        itemSource: res.data?.item_source === 'catalog' ? 'catalog' : 'legacy',
        oldItemCount: Number(res.data?.old_item_count) || 0,
        organizationId: res.data?.organization_id ?? null,
        canManageSettings: Boolean(res.data?.can_manage_settings),
        propertyName: res.data?.property_name ?? null,
        propertyCode: res.data?.property_code ?? null,
      },
    };
  },

  // ── Update Current Stock (bulk recount) ──────────────────────────────────
  // POST /api/stock/current (port of web stock/current): each changed item is logged
  // as 'initial' (first entry) or 'adjust' (recount).
  async updateCurrentStock(
    propertyId: string,
    counts: { itemId: string; quantity: number }[]
  ): Promise<ApiResponse<{ updated: number }>> {
    const res = await serverApi.post<{ success: boolean; updated?: number }>('/api/stock/current', { propertyId, counts });
    if (res.error) {
      return { success: false, data: null, error: cleanStockError(res.error.message, 'Could not save the stock count'), status: 500 };
    }
    return { success: true, data: { updated: res.data?.updated ?? 0 }, status: 200 };
  },

  // ── Org Stock Settings (web StockSettingsPanel) ──────────────────────────
  async getOrgStockSettings(organizationId: string): Promise<ApiResponse<{ properties: PropertyStockRow[]; schemaReady: boolean }>> {
    const res = await serverApi.get<{ properties?: PropertyStockRow[]; schema_ready?: boolean }>(
      `/api/organizations/${organizationId}/stock/settings`
    );
    if (res.error) {
      return { success: false, data: null, error: cleanStockError(res.error.message, 'Could not load stock settings'), status: 500 };
    }
    return {
      success: true,
      status: 200,
      data: { properties: res.data?.properties ?? [], schemaReady: res.data?.schema_ready !== false },
    };
  },

  async setPropertyStockSource(
    organizationId: string,
    propertyId: string,
    itemSource: StockItemSource
  ): Promise<ApiResponse<{ added: number }>> {
    const res = await serverApi.request(`/api/organizations/${organizationId}/stock/settings`, 'PUT', {
      property_id: propertyId,
      item_source: itemSource,
    }).then(
      (data: any) => ({ data, error: null as null | { message: string } }),
      (err: any) => ({ data: null, error: { message: String(err?.message || err) } })
    );
    if (res.error) {
      return { success: false, data: null, error: cleanStockError(res.error.message, 'Could not change the stock list'), status: 500 };
    }
    return { success: true, data: { added: Number(res.data?.added) || 0 }, status: 200 };
  },

  // ── Fetch movements ────────────────────────────────────────────────────────
  // GET /api/stock/movements returns only movements of the list the property uses
  // (web StockDashboard movementsForItems), with item name/code/unit and who made it.
  async getMovements(
    propertyId: string,
    limit = 50,
    range?: { startDate?: string; endDate?: string; itemId?: string; source?: StockItemSource }
  ): Promise<ApiResponse<StockMovement[]>> {
    try {
      const res = await serverApi.get<{ movements: StockMovement[] }>('/api/stock/movements', {
        propertyId,
        limit,
        itemId: range?.itemId,
        startDate: range?.startDate,
        endDate: range?.endDate,
        source: range?.source,
      });

      if (res.error) throw new Error(res.error.message);
      return { success: true, data: res.data?.movements ?? [], status: 200 };
    } catch (err: any) {
      return { success: false, data: null, error: err.message, status: 500 };
    }
  },

  // ── Bulk Import ───────────────────────────────────────────────────────────
  // POST /api/stock/items/bulk-import (port of web items/bulk-import): validated and
  // inserted server-side, all-or-nothing on duplicate item codes.
  async bulkImport(
    propertyId: string,
    items: (Omit<CreateItemPayload, 'property_id'> & { property_id?: string })[]
  ): Promise<ApiResponse<{ imported: number; skipped: number; errors: string[] }>> {
    try {
      const res = await serverApi.post<{
        success: boolean;
        imported?: number;
        skipped?: number;
        errors?: { row: number; field: string; message: string }[];
        error?: string;
      }>('/api/stock/items/bulk-import', {
        propertyId,
        items: items.map(({ property_id: _p, ...rest }) => rest),
      });

      if (res.error) throw new Error(res.error.message);
      const errors = (res.data?.errors ?? []).map(e => `Row ${e.row} ${e.field}: ${e.message}`);
      return {
        success: true,
        data: { imported: res.data?.imported ?? 0, skipped: res.data?.skipped ?? 0, errors },
        status: 200,
      };
    } catch (err: any) {
      return { success: false, data: null, error: err.message, status: 500 };
    }
  },

  // ── Get QR Code Data ─────────────────────────────────────────────────────
  getQRCodeData(item: StockItem): QRCodeData {
    return {
      id: item.id,
      item_code: item.item_code,
      name: item.name,
      category: item.category ?? undefined,
    };
  },

  // ── Parse scanned QR/Barcode ─────────────────────────────────────────────
  parseScannedCode(scannedValue: string): { type: 'id' | 'item_code' | 'barcode'; value: string } | null {
    if (!scannedValue) return null;

    // Try to parse as JSON (QR code data from web or mobile app)
    try {
      const data = JSON.parse(scannedValue);
      // Web app qr_code_data format: { item_id, item_code, name, property_id, barcode }
      if (data.item_id) {
        return { type: 'id', value: data.item_id };
      }
      // Mobile app QRCodeData format: { id, item_code, name, category }
      if (data.id) {
        return { type: 'id', value: data.id };
      }
      // Fallback: try barcode field from web qr_code_data
      if (data.barcode) {
        return { type: 'barcode', value: data.barcode };
      }
      if (data.item_code) {
        return { type: 'item_code', value: data.item_code };
      }
    } catch {
      // Not JSON, continue with plain text parsing
    }

    // Check if it's a barcode format (PROPERTYCODE-ITEMCODE-TIMESTAMP)
    if (scannedValue.includes('-')) {
      return { type: 'barcode', value: scannedValue };
    }

    // Treat as item_code
    return { type: 'item_code', value: scannedValue };
  },

  // ── Scan barcode (for stock scan screen) ─────────────────────────────────
  async scanBarcode(propertyId: string, barcode: string): Promise<ApiResponse<{ item: StockItem }>> {
    try {
      // Try to find by barcode, item_code, or parsed QR data
      let item: StockItem | null = null;

      // First try direct barcode lookup
      const byBarcode = await this.getItemByBarcode(propertyId, barcode);
      if (byBarcode.success && byBarcode.data) {
        item = byBarcode.data;
      }

      // If not found, try parsing QR code data (handles JSON QR and plain barcode strings)
      if (!item) {
        const parsed = this.parseScannedCode(barcode);
        if (parsed) {
          if (parsed.type === 'id') {
            const res = await serverApi.query<StockItem[]>({
              table: 'stock_items',
              action: 'select',
              filters: [
                { op: 'eq', column: 'id', value: parsed.value },
                { op: 'eq', column: 'property_id', value: propertyId },
              ],
              limit: 1,
            });
            if (res.data && res.data.length > 0) {
              item = res.data[0];
            }
          } else if (parsed.type === 'item_code') {
            const res = await serverApi.query<StockItem[]>({
              table: 'stock_items',
              action: 'select',
              filters: [
                { op: 'eq', column: 'item_code', value: parsed.value },
                { op: 'eq', column: 'property_id', value: propertyId },
              ],
              limit: 1,
            });
            if (res.data && res.data.length > 0) {
              item = res.data[0];
            }
          } else if (parsed.type === 'barcode') {
            // Retry barcode/item_code lookup with parsed value (safety net)
            const res = await serverApi.query<StockItem[]>({
              table: 'stock_items',
              action: 'select',
              filters: [
                { op: 'eq', column: 'property_id', value: propertyId },
                { op: 'or', expression: `barcode.eq.${parsed.value},item_code.eq.${parsed.value}` },
              ],
              limit: 1,
            });
            if (res.data && res.data.length > 0) {
              item = res.data[0];
            }
          }
        }
      }

      if (!item) {
        return { success: false, data: null, error: 'Item not found', status: 404 };
      }

      return { success: true, data: { item }, status: 200 };
    } catch (err: any) {
      return { success: false, data: null, error: err.message, status: 500 };
    }
  },

  // ── Record movement (for stock scan screen) ──────────────────────────────
  async recordMovement(params: {
    propertyId: string;
    itemId: string;
    action: 'add' | 'remove' | 'adjust';
    quantityChange: number;
    quantityBefore: number;
    quantityAfter: number;
    notes?: string;
    userId?: string;
  }): Promise<ApiResponse<{ quantityAfter: number }>> {
    try {
      // Record movement via the dedicated server endpoint, which properly updates stock_items quantity
      const res = await serverApi.post<{ success: boolean; movement: any; item: { quantity: number } }>('/api/stock/movements', {
        propertyId: params.propertyId,
        itemId: params.itemId,
        action: params.action,
        // add / remove: the amount (the backend infers sign from action).
        // adjust: the new total count, which the server sets as quantity_after
        // (saas_mobileApp_server app/api/stock/movements/route.ts; web stock/movements/route.ts:128-129).
        quantity: params.action === 'adjust' ? params.quantityAfter : Math.abs(params.quantityChange),
        notes: params.notes,
      });

      if (res.error) throw new Error(res.error.message);

      // Backend returns { success, movement, item } — item.quantity is the new total
      const newQty = res.data?.item?.quantity ?? params.quantityAfter;

      return {
        success: true,
        data: { quantityAfter: newQty },
        status: 200,
      };
    } catch (err: any) {
      return { success: false, data: null, error: err.message, status: 500 };
    }
  },

  // ── Generate item code ──────────────────────────────────────────────────
  generateItemCode(propertyCode: string): string {
    const timestamp = Date.now().toString(36).toUpperCase();
    const random = Math.random().toString(36).substring(2, 6).toUpperCase();
    return `${propertyCode}-${timestamp}${random}`;
  },

  // ── Get barcode info for an item ─────────────────────────────────────────
  async getBarcode(itemId: string): Promise<ApiResponse<{
    barcode: string;
    barcode_format: string | null;
    qr_code_data: QRCodeData | null;
    item_name: string;
    item_code: string;
  }>> {
    try {
      const res = await serverApi.query<StockItem[]>({
        table: 'stock_items',
        action: 'select',
        select: 'id, name, item_code, barcode, barcode_format, qr_code_data',
        filters: [{ op: 'eq', column: 'id', value: itemId }],
        limit: 1,
      });

      if (res.error) throw new Error(res.error.message);
      if (!res.data || res.data.length === 0) {
        return { success: false, data: null, error: 'Item not found', status: 404 };
      }

      const item = res.data[0];
      return {
        success: true,
        data: {
          barcode: item.barcode || item.item_code || item.id,
          barcode_format: item.barcode_format,
          qr_code_data: item.qr_code_data,
          item_name: item.name,
          item_code: item.item_code,
        },
        status: 200,
      };
    } catch (err: any) {
      return { success: false, data: null, error: err.message, status: 500 };
    }
  },

  // ── Regenerate barcode for an item ──────────────────────────────────────
  async regenerateBarcode(itemId: string): Promise<ApiResponse<{
    barcode: string;
    barcode_format: string | null;
    qr_code_data: QRCodeData | null;
    item_name: string;
    item_code: string;
  }>> {
    try {
      const res = await serverApi.post<{
        barcode: string;
        barcode_format?: string | null;
        qr_code_data: QRCodeData | null;
        item_name: string;
        item_code: string;
      }>(`/api/stock/items/${itemId}/barcode`);

      if (res.error) throw new Error(res.error.message);
      if (!res.data?.barcode) throw new Error('Failed to regenerate barcode');

      return {
        success: true,
        data: {
          barcode: res.data.barcode,
          barcode_format: res.data.barcode_format ?? 'CODE128',
          qr_code_data: res.data.qr_code_data ?? null,
          item_name: res.data.item_name,
          item_code: res.data.item_code,
        },
        status: 200,
      };
    } catch (err: any) {
      return { success: false, data: null, error: err.message, status: 500 };
    }
  },
};

export default stockService;
