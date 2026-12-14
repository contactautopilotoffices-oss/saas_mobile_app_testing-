import { useCallback, useRef, useState } from 'react';
import { useTheme } from '@/context';
import { showNetworkPill } from '@/components/shared/NetworkPill';

export interface PullToRefreshResult {
  refreshing: boolean;
  onRefresh: () => void;
  /** iOS spinner tint */
  tintColor: string;
  /** Android spinner color array */
  colors: string[];
  /** Android circular spinner background */
  progressBackgroundColor: string;
}

/**
 * Drives a RefreshControl from an explicit user gesture with automatic
 * Android & iOS dark-mode theme support.
 *
 * Usage:
 *   const pull = usePullToRefresh(refetch);
 *   <RefreshControl {...pull} />
 */
export function usePullToRefresh(
  refresh: () => unknown | Promise<unknown>
): PullToRefreshResult {
  const [refreshing, setRefreshing] = useState(false);
  const inFlight = useRef(false);
  const { colors } = useTheme();
  const primary = colors.primary || '#708F96';
  const surface = colors.surface || '#1E1E1E';

  const onRefresh = useCallback(() => {
    if (inFlight.current) return;
    inFlight.current = true;
    setRefreshing(true);

    void (async () => {
      try {
        await refresh();
        // Owner 2026-12-14 (loading animations): say the refresh finished.
        showNetworkPill('updated');
      } catch {
        // Swallowed on purpose: the query itself owns error reporting, and the
        // spinner must come down either way.
      } finally {
        inFlight.current = false;
        setRefreshing(false);
      }
    })();
  }, [refresh]);

  return {
    refreshing,
    onRefresh,
    tintColor: primary,
    colors: [primary],
    progressBackgroundColor: surface,
  };
}

export default usePullToRefresh;
