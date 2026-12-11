import { mmkvAsyncStorage } from './storage';
import { serverApi } from '@/lib/serverApi';
import { queryClient } from './queryClient';
import NetInfo from '@react-native-community/netinfo';

export interface OfflineAction {
  id: string; // Idempotency key
  actionType: string; // e.g. 'ticket_comment', 'ticket_status', 'draft_save'
  endpoint: string;
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  payload: any;
  timestamp: number;
  retries: number;
  status: 'pending' | 'syncing' | 'failed' | 'completed';
  error?: string;
}

const OFFLINE_ACTION_KEY = 'autopilot_offline_action_queue';
let isProcessing = false;

export const offlineActionQueue = {
  async getQueue(): Promise<OfflineAction[]> {
    try {
      const raw = await mmkvAsyncStorage.getItem(OFFLINE_ACTION_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  },

  async saveQueue(queue: OfflineAction[]): Promise<void> {
    try {
      await mmkvAsyncStorage.setItem(OFFLINE_ACTION_KEY, JSON.stringify(queue));
    } catch (e) {
      console.warn('[OfflineActionQueue] Failed to save queue:', e);
    }
  },

  async enqueueAction(
    actionType: string,
    endpoint: string,
    method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    payload: any
  ): Promise<OfflineAction> {
    const queue = await this.getQueue();

    // Prevent duplicate submission with same endpoint and payload within 10 seconds
    const existing = queue.find(
      (a) =>
        a.endpoint === endpoint &&
        a.method === method &&
        JSON.stringify(a.payload) === JSON.stringify(payload) &&
        Date.now() - a.timestamp < 10000
    );

    if (existing) {
      return existing;
    }

    const action: OfflineAction = {
      id: `act_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
      actionType,
      endpoint,
      method,
      payload,
      timestamp: Date.now(),
      retries: 0,
      status: 'pending',
    };

    queue.push(action);
    await this.saveQueue(queue);

    // Try processing if online
    this.processQueue().catch(() => {});

    return action;
  },

  async processQueue(): Promise<{ synced: number; failed: number }> {
    if (isProcessing) return { synced: 0, failed: 0 };

    const net = await NetInfo.fetch();
    if (!net.isConnected || net.isInternetReachable === false) {
      return { synced: 0, failed: 0 };
    }

    isProcessing = true;
    let synced = 0;
    let failed = 0;

    try {
      const queue = await this.getQueue();
      const remaining: OfflineAction[] = [];

      for (const item of queue) {
        if (item.status === 'completed') continue;

        try {
          item.status = 'syncing';
          let res: any;

          if (item.method === 'POST') {
            res = await serverApi.post(item.endpoint, item.payload);
          } else if (item.method === 'PATCH') {
            res = await serverApi.patch(item.endpoint, item.payload);
          } else if (item.method === 'DELETE') {
            res = await serverApi.delete(item.endpoint, item.payload);
          }

          if (res?.error) {
            throw new Error(res.error.message || 'Request failed');
          }

          synced++;
        } catch (err: any) {
          item.retries += 1;
          item.error = err?.message || 'Sync failed';
          if (item.retries >= 3) {
            item.status = 'failed';
            failed++;
          } else {
            item.status = 'pending';
          }
          remaining.push(item);
        }
      }

      await this.saveQueue(remaining);

      if (synced > 0) {
        queryClient.invalidateQueries();
      }
    } finally {
      isProcessing = false;
    }

    return { synced, failed };
  },

  async clearQueue(): Promise<void> {
    await mmkvAsyncStorage.removeItem(OFFLINE_ACTION_KEY);
  },
};
