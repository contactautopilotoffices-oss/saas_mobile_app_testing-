/**
 * Move Stock drafts: one per property, kept on the device with the app's storage
 * wrapper (MMKV, AsyncStorage fallback). Nothing is sent to the server.
 */
import { mmkvAsyncStorage } from '@/utils/storage';
import type { MoveStockDraft } from './moveStockTypes';

const keyFor = (propertyId: string) => `@stock_move_draft:${propertyId}`;

export async function loadMoveStockDraft(propertyId: string): Promise<MoveStockDraft | null> {
  if (!propertyId) return null;
  try {
    const raw = await mmkvAsyncStorage.getItem(keyFor(propertyId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MoveStockDraft;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.items)) return null;
    return {
      ...parsed,
      direction: parsed.direction === 'OUT' ? 'OUT' : 'IN',
      fromLocation: parsed.fromLocation ?? '',
      toLocation: parsed.toLocation ?? '',
      remarks: parsed.remarks ?? '',
      items: parsed.items.map(i => ({ ...i, entryUnit: i.entryUnit === 'sub' ? 'sub' : 'base', error: undefined })),
    };
  } catch {
    return null;
  }
}

export async function saveMoveStockDraft(propertyId: string, draft: Omit<MoveStockDraft, 'version' | 'savedAt'>): Promise<MoveStockDraft> {
  const full: MoveStockDraft = {
    ...draft,
    items: draft.items.map(i => ({ ...i, error: undefined })),
    version: 1,
    savedAt: Date.now(),
  };
  await mmkvAsyncStorage.setItem(keyFor(propertyId), JSON.stringify(full));
  return full;
}

export async function clearMoveStockDraft(propertyId: string): Promise<void> {
  try {
    await mmkvAsyncStorage.removeItem(keyFor(propertyId));
  } catch {
    // nothing to clear
  }
}

/** "just now", "5 min ago", "2 h ago", "3 days ago". */
export function draftAge(savedAt: number): string {
  const mins = Math.max(0, Math.round((Date.now() - savedAt) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}
