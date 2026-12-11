/**
 * Shared types and pure helpers for the Move Stock flow.
 */
import { cleanUnitLabel, formatQty, getUnitConversion, toBaseQuantity, type EntryUnit } from '@/components/stock/stockUnits';

export type Direction = 'IN' | 'OUT';
export type ScanSource = 'camera' | 'photo' | 'manual';

/** The fields of a stock item the flow uses (server row, possibly with extra columns). */
export interface MoveStockItem {
  id: string;
  name: string;
  item_code: string;
  category?: string | null;
  quantity: number;
  unit?: string | null;
  barcode?: string | null;
  min_threshold?: number | null;
  /** Not a stock_items column today; shown when a row ever carries one. */
  image_url?: string | null;
}

export interface QueuedItem extends MoveStockItem {
  qty: number;
  /** Raw text while the quantity is typed, so "1." / "0.5" survive (web: parseFloat, step any). */
  qtyText?: string;
  /** 'sub' = typed in the sub-unit (ml for a litre item), see stockUnits. */
  entryUnit: EntryUnit;
  scanMode: ScanSource;
  /** Per-item note (web BarcodeScannerModal cart "Add note (optional)…"), sent as that movement's notes. */
  note?: string;
  /** Catalog photo for the move-order rows (getItems withInsights; stock_items has no photo column). */
  photo_url?: string | null;
  /** Server error from the last submit (the item stays in the queue). */
  error?: string;
}

export interface MoveStockDraft {
  version: 1;
  direction: Direction;
  items: QueuedItem[];
  fromLocation: string;
  toLocation: string;
  remarks: string;
  savedAt: number;
}

/** Map the UI direction to the DB action (stock_movements.action). */
export const toDbAction = (direction: Direction): 'add' | 'remove' => (direction === 'IN' ? 'add' : 'remove');

/** Quantity in the item's own unit (what the server receives). */
export const baseQty = (item: QueuedItem): number => toBaseQuantity(item.qty, item.unit, item.entryUnit);

export const hasSubUnit = (item: MoveStockItem): boolean => !!getUnitConversion(item.unit);

export type StockLevel = 'ok' | 'low' | 'over';

/** 'over' when an OUT quantity is more than the item has; 'low' at/below its minimum. */
export function stockLevel(item: QueuedItem, direction: Direction): StockLevel {
  if (direction === 'OUT' && baseQty(item) > item.quantity) return 'over';
  const min = item.min_threshold ?? 0;
  if (item.quantity <= 0 || (min > 0 && item.quantity <= min)) return 'low';
  return 'ok';
}

export const stockLabel = (item: MoveStockItem): string =>
  `Stock: ${formatQty(Number(item.quantity) || 0)} ${cleanUnitLabel(item.unit)}`;

/** Codes that identify an item in the queue (scanned value, barcode, item code, id). */
export const itemCodes = (item: MoveStockItem): string[] =>
  [item.barcode, item.item_code, item.id].filter((c): c is string => !!c);

/**
 * Movement notes: "From: X → To: Y" in front of the remarks (stock_movements has no
 * location columns, so the route's existing `notes` field carries them).
 */
export function buildMovementNotes(fromLocation: string, toLocation: string, remarks: string, fallback: string): string {
  const from = fromLocation.trim();
  const to = toLocation.trim();
  const text = remarks.trim();
  const parts: string[] = [];
  if (from || to) parts.push(`From: ${from || '-'} → To: ${to || '-'}`);
  if (text) parts.push(text);
  return parts.length ? parts.join(' | ') : fallback;
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
