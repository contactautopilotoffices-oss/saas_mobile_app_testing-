/**
 * Move-order cart for the stock home (Figma 04 Stock 02 "items in cart" / 03 "Move order").
 *
 * Built on the existing on-device move-order draft (components/stock/move/moveStockDraft): the
 * same per-property draft the scanner (StockScannerModal) saves and resumes, so items picked on
 * the grid and items scanned end up in one order. Nothing is sent to the server until submit.
 *
 * Web rules (saas_one frontend/components/stock/BarcodeScannerModal.tsx):
 *  - one direction per order (IN / OUT), per-item quantity and per-item note;
 *  - submit = one movement POST per item (here stockService.recordMovement → POST /api/stock/movements);
 *  - add / remove need quantity > 0 (web stock/movements route), quantities are any number (step any);
 *  - OUT may not exceed current stock: "Cannot take more than current stock (x)".
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { loadMoveStockDraft, saveMoveStockDraft, clearMoveStockDraft } from '@/components/stock/move/moveStockDraft';
import { baseQty, type Direction, type QueuedItem } from '@/components/stock/move/moveStockTypes';
import { cleanUnitLabel, type EntryUnit } from '@/components/stock/stockUnits';
import type { StockItem } from '@/services/stockService';
import { fmtQty } from './stockLook';

/** Error text for one row, or null when it can be submitted. */
export function cartRowError(item: QueuedItem, direction: Direction): string | null {
  const q = baseQty(item);
  if (!(q > 0)) return 'Enter a quantity above 0';
  if (direction === 'OUT' && q > (Number(item.quantity) || 0)) {
    return `Cannot take more than current stock (${fmtQty(Number(item.quantity) || 0)} ${cleanUnitLabel(item.unit)})`;
  }
  return null;
}

export function toQueued(item: StockItem, qty = 1): QueuedItem {
  return {
    id: item.id,
    name: item.name,
    item_code: item.item_code,
    category: item.category ?? null,
    quantity: Number(item.quantity) || 0,
    unit: item.unit ?? null,
    barcode: item.barcode ?? null,
    min_threshold: item.min_threshold ?? null,
    photo_url: item.photo_url ?? null,
    qty,
    entryUnit: 'base',
    scanMode: 'manual',
  };
}

export function useMoveCart(propertyId: string | undefined) {
  const [direction, setDirectionState] = useState<Direction>('OUT');
  const [items, setItems] = useState<QueuedItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  // Scanner-only order fields, kept so a save from here does not wipe them.
  const extra = useRef({ fromLocation: '', toLocation: '', remarks: '' });
  const dirty = useRef(false);
  const itemsRef = useRef<QueuedItem[]>([]);
  itemsRef.current = items;

  const dirRef = useRef<Direction>('OUT');
  dirRef.current = direction;

  const reload = useCallback(async () => {
    if (!propertyId) return;
    // Stop any pending save first: the scanner may have just saved or cleared this draft.
    dirty.current = false;
    const d = await loadMoveStockDraft(propertyId);
    dirty.current = false;
    if (d && d.items.length) {
      setDirectionState(d.direction);
      setItems(d.items);
      extra.current = { fromLocation: d.fromLocation, toLocation: d.toLocation, remarks: d.remarks };
    } else {
      setItems([]);
      extra.current = { fromLocation: '', toLocation: '', remarks: '' };
    }
    setLoaded(true);
  }, [propertyId]);

  useEffect(() => {
    reload();
  }, [reload]);

  // Save on every user change (after load), clear when the cart empties.
  useEffect(() => {
    if (!propertyId || !loaded || !dirty.current) return;
    const t = setTimeout(() => {
      if (!dirty.current) return; // flushed or reloaded meanwhile
      if (items.length) {
        saveMoveStockDraft(propertyId, { direction, items, ...extra.current }).catch(() => undefined);
      } else {
        clearMoveStockDraft(propertyId);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [propertyId, loaded, direction, items]);

  /** Write the cart now (before the scanner opens and reads the same draft). */
  const flush = useCallback(async () => {
    if (!propertyId || !dirty.current) return;
    dirty.current = false;
    if (itemsRef.current.length) {
      await saveMoveStockDraft(propertyId, { direction: dirRef.current, items: itemsRef.current, ...extra.current }).catch(() => undefined);
    } else {
      await clearMoveStockDraft(propertyId);
    }
  }, [propertyId]);

  const mutate = useCallback((fn: (prev: QueuedItem[]) => QueuedItem[]) => {
    dirty.current = true;
    setItems(fn);
  }, []);

  const add = useCallback(
    (item: StockItem) =>
      mutate((prev) => (prev.some((p) => p.id === item.id) ? prev.map((p) => (p.id === item.id ? { ...p, qty: p.qty + 1, qtyText: undefined } : p)) : [...prev, toQueued(item)])),
    [mutate]
  );
  /** Step by +/-1 in the row's entry unit; at or below 0 the row leaves the cart when `removeAtZero`. */
  const step = useCallback(
    (id: string, delta: number, removeAtZero: boolean) =>
      mutate((prev) =>
        prev.flatMap((p) => {
          if (p.id !== id) return [p];
          const next = Math.round((p.qty + delta) * 1000) / 1000;
          if (next <= 0) return removeAtZero ? [] : [p];
          return [{ ...p, qty: next, qtyText: undefined, error: undefined }];
        })
      ),
    [mutate]
  );
  /** Typed quantity: keep the raw text ("1." / "0.5") and parse it (web parseFloat, step any). */
  const typeQty = useCallback(
    (id: string, text: string) => {
      const clean = text.replace(',', '.').replace(/[^0-9.]/g, '');
      const n = parseFloat(clean);
      mutate((prev) => prev.map((p) => (p.id === id ? { ...p, qtyText: clean, qty: Number.isFinite(n) ? n : 0, error: undefined } : p)));
    },
    [mutate]
  );
  const setNote = useCallback((id: string, note: string) => mutate((prev) => prev.map((p) => (p.id === id ? { ...p, note } : p))), [mutate]);
  const setUnit = useCallback(
    (id: string, entryUnit: EntryUnit) => mutate((prev) => prev.map((p) => (p.id === id ? { ...p, entryUnit, error: undefined } : p))),
    [mutate]
  );
  const remove = useCallback((id: string) => mutate((prev) => prev.filter((p) => p.id !== id)), [mutate]);
  const clear = useCallback(() => mutate(() => []), [mutate]);
  /** After a submit: keep only the failed rows (with their error and fresh stock). */
  const replace = useCallback((next: QueuedItem[]) => mutate(() => next), [mutate]);
  const setDirection = useCallback((d: Direction) => {
    dirty.current = true;
    setDirectionState(d);
  }, []);
  /** Fresh stock numbers from the server list, so the OUT check uses today's quantity. */
  const syncStock = useCallback((list: StockItem[]) => {
    if (!itemsRef.current.length) return;
    const byId = new Map(list.map((i) => [i.id, i]));
    let changed = false;
    const next = itemsRef.current.map((p) => {
      const s = byId.get(p.id);
      if (!s) return p;
      const q = Number(s.quantity) || 0;
      const photo = s.photo_url ?? p.photo_url ?? null;
      if (q === p.quantity && photo === (p.photo_url ?? null)) return p;
      changed = true;
      return { ...p, quantity: q, photo_url: photo };
    });
    if (changed) setItems(next);
  }, []);

  return { direction, setDirection, items, loaded, add, step, typeQty, setNote, setUnit, remove, clear, replace, reload, flush, syncStock };
}

export type MoveCart = ReturnType<typeof useMoveCart>;
