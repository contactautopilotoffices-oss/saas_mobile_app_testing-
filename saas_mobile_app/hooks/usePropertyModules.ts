import { useCallback } from 'react';
import { useServerQuery } from '@/hooks/useServerQuery';
import { propertyService } from '@/services/propertyService';

const NO_MODULES: string[] = [];

/**
 * Fetches the organization's available_modules for a given property.
 * Mirrors saas_one's module licensing system.
 *
 * Cached under ['property-modules', propertyId] (persisted for cold start).
 */
export function usePropertyModules(propertyId?: string) {
  const query = useServerQuery<string[]>(
    ['property-modules', propertyId ?? ''],
    async () => {
      const result = await propertyService.getPropertyFeatures(propertyId as string);
      if (result.success && result.data) {
        return result.data.map((m) => m.module);
      }
      console.error('[usePropertyModules] Failed to fetch:', result.error);
      const msg = typeof result.error === 'string' ? result.error : result.error?.message;
      throw new Error(msg || 'Failed to fetch property modules');
    },
    { enabled: !!propertyId, staleTime: 1000 * 60 * 5 }
  );

  const { refetch } = query;
  const refresh = useCallback(async () => {
    await refetch();
  }, [refetch]);

  // Fail-open: if modules can't be fetched (or no property), callers get [] and
  // treat every module as enabled — same as before. The failure is logged above
  // and kept on the query rather than cached as a successful empty list.
  return {
    modules: propertyId ? query.data ?? NO_MODULES : NO_MODULES,
    isLoading: query.isLoading,
    refresh,
  };
}
