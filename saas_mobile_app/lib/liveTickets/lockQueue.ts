/** Tickets waiting on the lock-screen alert (written by the background push handler, read by LockAlert). */
import { mmkvAsyncStorage } from '@/utils/storage';
import type { LiveTicket } from './tracker';

const KEY = 'live_tickets:lock_queue:v1';

export async function readLockQueue(): Promise<LiveTicket[]> {
  try {
    const list = JSON.parse((await mmkvAsyncStorage.getItem(KEY)) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export async function addToLockQueue(t: LiveTicket) {
  const list = (await readLockQueue()).filter((x) => x.id !== t.id);
  list.push(t);
  await mmkvAsyncStorage.setItem(KEY, JSON.stringify(list.slice(-5)));
}

export async function removeFromLockQueue(id: string) {
  const list = (await readLockQueue()).filter((x) => x.id !== id);
  await mmkvAsyncStorage.setItem(KEY, JSON.stringify(list));
}
