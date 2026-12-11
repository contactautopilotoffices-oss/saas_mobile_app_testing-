/** Drill-down data for the Ops screens: GET /api/dashboard/ops-detail (contract: components/ops/detailTypes.ts). */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { serverApi } from '@/lib/serverApi';
import { useAuth } from '@/hooks/useAuth';
import type { DetailMap, DetailSection } from '@/components/ops/detailTypes';
import { useOpsProperties } from '@/hooks/useOpsDashboard';

/** The property chosen on the Ops home, passed to drill-downs as ?propertyId=. */
export function useOpsScope() {
  const params = useLocalSearchParams<{ propertyId?: string }>();
  const properties = useOpsProperties();
  const propertyId = typeof params.propertyId === 'string' && params.propertyId ? params.propertyId : null;
  const property = propertyId ? properties.find((p) => p.id === propertyId) ?? null : null;
  return { propertyId, property, properties, scopeLabel: property ? property.name : 'All properties' };
}

export function useOpsDetail<S extends DetailSection>(section: S, opts: { propertyId: string | null; period?: string; enabled?: boolean }) {
  const { membership } = useAuth();
  const orgId = membership?.org_id ?? '';
  const qc = useQueryClient();
  const key = ['ops', 'detail', section, orgId, opts.propertyId ?? 'all', opts.period ?? ''];
  const q = useQuery({
    queryKey: key,
    enabled: !!orgId && opts.enabled !== false,
    staleTime: 60_000,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const res = await serverApi.get<DetailMap[S]>(
        '/api/dashboard/ops-detail',
        {
          orgId,
          section,
          propertyId: opts.propertyId ?? undefined,
          period: opts.period,
        },
        { timeoutMs: 20_000 }
      );
      if (res.error) throw new Error(res.error.message);
      return res.data as DetailMap[S];
    },
  });
  return {
    data: q.data,
    isLoading: q.isLoading,
    isFetching: q.isFetching,
    isPlaceholderData: q.isPlaceholderData,
    isRefetching: q.isRefetching && !q.isLoading && !q.isPlaceholderData,
    error: q.error,
    refetch: () => void q.refetch(),
    /** After an approve/reject: refresh this screen, the home numbers and the approvals inbox. */
    invalidateAll: () => {
      qc.invalidateQueries({ queryKey: ['ops'] });
    },
  };
}
