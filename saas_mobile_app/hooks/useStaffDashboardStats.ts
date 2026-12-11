import { useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { serverApi } from '@/lib/serverApi';
import { queryClient } from '@/utils/queryClient';
import { useServerQuery } from '@/hooks/useServerQuery';

/**
 * Numbers for the MST / Staff / Soft-Service dashboards, from GET /api/dashboard/staff-stats.
 *
 * That route replaces the full /api/checklist dataset (fetched only to count today's daily
 * checklists) and three joined /api/tickets calls (fetched only for their totals) with head
 * counts and minimal selects, under the same access rules.
 */

export type StaffDashboardTimeFilter = 'today' | 'month' | 'all_time';
export type StaffDashboardScopeFilter = 'property' | 'my_tasks';

export interface StaffDashboardTicketCounts {
  total: number;
  open: number;
  closed: number;
}

export interface StaffDashboardChecklistStats {
  completed: number;
  total: number;
}

interface StaffStatsResponse {
  checklist?: StaffDashboardChecklistStats | null;
  tickets?: StaffDashboardTicketCounts | null;
}

const STATS_STALE_TIME = 1000 * 60;

/** created_at range for the time filter, in IST, as the dashboards always sent it. */
function getCountDateRange(timeFilter: StaffDashboardTimeFilter): { dateFrom?: string; dateTo?: string } {
  if (timeFilter === 'all_time') return {};
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  if (timeFilter === 'today') {
    const d = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    return { dateFrom: `${d}T00:00:00+05:30`, dateTo: `${d}T23:59:59+05:30` };
  }
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const d = `${monthStart.getFullYear()}-${pad(monthStart.getMonth() + 1)}-${pad(monthStart.getDate())}`;
  return { dateFrom: `${d}T00:00:00+05:30` };
}

export async function fetchStaffDashboardTicketCounts(
  propertyId: string,
  scopeFilter: StaffDashboardScopeFilter,
  timeFilter: StaffDashboardTimeFilter,
  userId?: string,
): Promise<StaffDashboardTicketCounts> {
  const res = await serverApi.get<StaffStatsResponse>('/api/dashboard/staff-stats', {
    propertyId,
    sections: 'tickets',
    // "My tasks" was only applied when the user id was known.
    scope: scopeFilter === 'my_tasks' && userId ? 'my_tasks' : 'property',
    ...getCountDateRange(timeFilter),
  });
  const counts = res.data?.tickets;
  return { total: counts?.total ?? 0, open: counts?.open ?? 0, closed: counts?.closed ?? 0 };
}

export async function fetchStaffDashboardChecklistStats(propertyId: string): Promise<StaffDashboardChecklistStats> {
  const res = await serverApi.get<StaffStatsResponse>('/api/dashboard/staff-stats', {
    propertyId,
    sections: 'checklist',
    // Same "today" the dashboards used to match completions against (UTC date).
    today: new Date().toISOString().split('T')[0],
  });
  const stats = res.data?.checklist;
  return { completed: stats?.completed ?? 0, total: stats?.total ?? 0 };
}

const ticketCountsKey = (
  propertyId: string,
  scopeFilter: StaffDashboardScopeFilter,
  timeFilter: StaffDashboardTimeFilter,
  userId?: string,
) => ['mst-dashboard-ticket-counts', propertyId, scopeFilter, timeFilter, userId || ''] as const;

const checklistStatsKey = (propertyId: string, userId?: string) =>
  ['mst-dashboard-lovable', propertyId, 'checklist-stats', userId || ''] as const;

export function useStaffDashboardStats({
  propertyId,
  userId,
  scopeFilter,
  timeFilter,
}: {
  propertyId: string;
  userId?: string;
  scopeFilter: StaffDashboardScopeFilter;
  timeFilter: StaffDashboardTimeFilter;
}) {
  // Exact ticket counts, not capped by the dashboard's 100-row ticket list.
  const { data: ticketCounts } = useQuery({
    queryKey: ticketCountsKey(propertyId, scopeFilter, timeFilter, userId),
    queryFn: () => fetchStaffDashboardTicketCounts(propertyId, scopeFilter, timeFilter, userId),
    enabled: !!propertyId,
    staleTime: STATS_STALE_TIME,
  });

  // Cached data shows instantly on return visits and refreshes in the background once stale.
  const { data: checklistStats } = useServerQuery<StaffDashboardChecklistStats>(
    checklistStatsKey(propertyId, userId),
    () => fetchStaffDashboardChecklistStats(propertyId),
    { enabled: !!propertyId, staleTime: STATS_STALE_TIME },
  );

  /** Pull-to-refresh: refetch every ticket-count variant and the checklist numbers. */
  const refreshStats = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['mst-dashboard-ticket-counts'] });
    queryClient.invalidateQueries({ queryKey: checklistStatsKey(propertyId, userId) });
  }, [propertyId, userId]);

  return { ticketCounts, checklistStats, refreshStats };
}
