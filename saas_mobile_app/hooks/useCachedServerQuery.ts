import { useState, useEffect, useCallback, useRef } from 'react';
import { useAsyncStorageCache } from './useAsyncStorageCache';
import { mmkvAsyncStorage } from '@/utils/storage';

const STALE_TIME_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Whether a fresh entry for this key/property is on disk.
 *
 * Read directly (same key and entry shape as useAsyncStorageCache) because that
 * hook's load is asynchronous and does not report when it has finished: on the
 * first render it always says "no cache", which is why the old effect fetched
 * unconditionally even when a fresh cache existed.
 */
async function hasFreshCache(key: string, propertyId: string): Promise<boolean> {
  try {
    const raw = await mmkvAsyncStorage.getItem(`@autopilot_cache:${key}`);
    if (!raw) return false;
    const entry = JSON.parse(raw) as { timestamp?: number; propertyId?: string };
    if (entry.propertyId !== propertyId || typeof entry.timestamp !== 'number') return false;
    return Date.now() - entry.timestamp <= STALE_TIME_MS;
  } catch {
    return false;
  }
}

interface UseCachedServerQueryOptions<T> {
  key: string;
  propertyId: string;
  fetcher: () => Promise<T>;
  enabled?: boolean;
}

interface UseCachedServerQueryResult<T> {
  data: T | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  hasCache: boolean;
}

/**
 * Wraps a serverApi call with AsyncStorage caching.
 *
 * On first mount:
 *   1. Returns cached data immediately (if available)
 *   2. Calls serverApi in background
 *   3. Updates cache + UI when server responds
 *
 * This makes screens feel INSTANT on app reopen while keeping
 * serverApi as the security layer.
 */
export function useCachedServerQuery<T>(
  options: UseCachedServerQueryOptions<T>
): UseCachedServerQueryResult<T> {
  const { key, propertyId, fetcher, enabled = true } = options;

  const { cachedData, hasCache, saveCache } = useAsyncStorageCache<T>({
    key,
    propertyId,
    staleTime: STALE_TIME_MS,
  });

  const [data, setData] = useState<T | null>(cachedData ?? null);
  const [loading, setLoading] = useState(!hasCache);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Callers usually pass an inline fetcher, and cachedData changes after every
  // save. Reading both through refs keeps executeFetch stable, so the initial
  // fetch effect below runs once per key instead of after every render/save
  // (which previously re-fetched in a loop).
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const cachedDataRef = useRef(cachedData);
  cachedDataRef.current = cachedData;

  // Hydrate from cache on mount
  useEffect(() => {
    if (cachedData && hasCache) {
      setData(cachedData);
    }
  }, [cachedData, hasCache]);

  const executeFetch = useCallback(
    async (isRefresh = false) => {
      if (!enabled) return;
      if (!isRefresh) setLoading(true);
      setError(null);

      try {
        const result = await fetcherRef.current();
        setData(result);
        await saveCache(result);
      } catch (err: any) {
        setError(err?.message ?? 'Failed to fetch');
        // On error, keep cached data if available
        if (cachedDataRef.current) {
          setData(cachedDataRef.current);
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [enabled, saveCache]
  );

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await executeFetch(true);
  }, [executeFetch]);

  // Initial fetch: skipped while the on-disk cache is still fresh (staleTime),
  // background if a stale cache exists, blocking if there is none.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    hasFreshCache(key, propertyId).then((fresh) => {
      if (cancelled) return;
      if (fresh) {
        setLoading(false);
        return;
      }
      executeFetch();
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, key, propertyId, executeFetch]);

  return {
    data,
    loading,
    refreshing,
    error,
    refresh,
    hasCache,
  };
}
