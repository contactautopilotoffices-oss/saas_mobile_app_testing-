'use client';
import { useState, useEffect, useCallback } from 'react';
import { keepPreviousData, useQueryClient } from '@tanstack/react-query';
import { useServerQuery } from '@/hooks/useServerQuery';
import { getLeaderboard, getMyGamificationStats, LeaderboardEntry, MyStatsResponse } from '@/utils/api/mobileApi';
export type { LeaderboardEntry };
import { supabase } from '@/utils/supabase/client';

export interface GamificationState {
  leaderboard: LeaderboardEntry[];
  myStats: MyStatsResponse | null;
  loading: boolean;
  error: string | null;
  period: 'daily' | 'weekly';
  refetch: () => void;
  setPeriod: (p: 'daily' | 'weekly') => void;
}

const NO_ENTRIES: LeaderboardEntry[] = [];

/**
 * Cache layout (all rooted at ['mst-gamification', propertyId]):
 *   ['mst-gamification', propertyId, 'leaderboard', period]
 *   ['mst-gamification', propertyId, 'my-stats']
 * Realtime score changes and refetch() invalidate the whole property subtree.
 */
export function useGamification(propertyId: string): GamificationState {
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState<'daily' | 'weekly'>('daily');

  const leaderboardQuery = useServerQuery<LeaderboardEntry[]>(
    ['mst-gamification', propertyId, 'leaderboard', period],
    async () => {
      const res = await getLeaderboard(propertyId, period);
      if (res.error) throw new Error(res.error);
      return res.leaderboard;
    },
    // Switching daily <-> weekly keeps the current board on screen until the
    // other period arrives.
    { enabled: !!propertyId, placeholderData: keepPreviousData }
  );

  const statsQuery = useServerQuery<MyStatsResponse>(
    ['mst-gamification', propertyId, 'my-stats'],
    async () => {
      const res = await getMyGamificationStats(propertyId);
      if (res.error) {
        console.warn('[useGamification] myStats error:', res.error);
        throw new Error(res.error);
      }
      return res;
    },
    { enabled: !!propertyId }
  );

  // Subscribe to realtime score updates
  useEffect(() => {
    if (!propertyId) return;

    const channel = supabase
      .channel(`mst_gamification_${propertyId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'mst_daily_scores',
          filter: `property_id=eq.${propertyId}`,
        },
        () => {
          queryClient.invalidateQueries({ queryKey: ['mst-gamification', propertyId] });
        }
      )
      .subscribe();

    return () => {
      channel.unsubscribe();
    };
  }, [propertyId, queryClient]);

  const refetch = useCallback(() => {
    if (!propertyId) return;
    queryClient.invalidateQueries({ queryKey: ['mst-gamification', propertyId] });
  }, [propertyId, queryClient]);

  return {
    leaderboard: leaderboardQuery.data ?? NO_ENTRIES,
    myStats: statsQuery.data ?? null,
    loading: leaderboardQuery.isLoading,
    error: leaderboardQuery.error ? leaderboardQuery.error.message : null,
    period,
    refetch,
    setPeriod,
  };
}
