/**
 * Stock item list actions that web StockItemList has per row / per selection:
 *
 * - bulkDeleteStockItems: web handleBulkDelete (DELETE /api/properties/[id]/stock/items,
 *   body { itemIds }) through the mobile route DELETE /api/stock/items
 *   { propertyId, itemIds }. The server applies the single-delete rules: canManageStock,
 *   refused on a requisition-item list, and frozen Old Stock rows are skipped.
 * - shareItemQr: web handleDownloadBarcode (one item's QR), drawn with the same QR
 *   renderer as the QR sheet and shared as a one-page PDF.
 */

import { serverApi } from '@/lib/serverApi';
import { cleanStockError } from '@/services/stockService';
import { buildItemQrHtml, itemQrFileName, type QRSheetItem } from './stockQrSheet';
import { shareStockHtmlAsPdf } from './stockFiles';

export async function bulkDeleteStockItems(propertyId: string, itemIds: string[]): Promise<number> {
  const res = await serverApi.delete<{ success?: boolean; deletedCount?: number; error?: string }>('/api/stock/items', {
    propertyId,
    itemIds,
  });
  if (res.error) throw new Error(cleanStockError(res.error.message, 'Error deleting items'));
  return Number(res.data?.deletedCount) || 0;
}

/** Share one item's QR label as a PDF ('html' when PDF export is not in this build). */
export async function shareItemQr(item: QRSheetItem, propertyName?: string): Promise<'pdf' | 'html'> {
  // Let a spinner paint before the synchronous QR encoding.
  await new Promise((r) => setTimeout(r, 30));
  return shareStockHtmlAsPdf(buildItemQrHtml(item, propertyName), itemQrFileName(item));
}
