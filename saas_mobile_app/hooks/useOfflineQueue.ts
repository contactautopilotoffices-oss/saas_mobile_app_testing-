import { useState, useEffect, useCallback } from 'react';
import { offlineActionQueue, OfflineAction } from '@/utils/offlineActionQueue';
import { useNetworkStatus } from './useNetworkStatus';

export function useOfflineQueue() {
  const { isOffline } = useNetworkStatus();
  const [queue, setQueue] = useState<OfflineAction[]>([]);
  const [isSyncing, setIsSyncing] = useState(false);

  const refreshQueue = useCallback(async () => {
    const items = await offlineActionQueue.getQueue();
    setQueue(items);
  }, []);

  useEffect(() => {
    refreshQueue();
  }, [refreshQueue]);

  // When connection is restored, automatically trigger synchronization
  useEffect(() => {
    if (!isOffline) {
      setIsSyncing(true);
      offlineActionQueue
        .processQueue()
        .then(() => refreshQueue())
        .finally(() => setIsSyncing(false));
    }
  }, [isOffline, refreshQueue]);

  const enqueue = useCallback(
    async (
      actionType: string,
      endpoint: string,
      method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
      payload: any
    ) => {
      const item = await offlineActionQueue.enqueueAction(actionType, endpoint, method, payload);
      await refreshQueue();
      return item;
    },
    [refreshQueue]
  );

  const syncNow = useCallback(async () => {
    setIsSyncing(true);
    try {
      const res = await offlineActionQueue.processQueue();
      await refreshQueue();
      return res;
    } finally {
      setIsSyncing(false);
    }
  }, [refreshQueue]);

  return {
    queue,
    queueCount: queue.length,
    isSyncing,
    enqueue,
    syncNow,
    refreshQueue,
  };
}
