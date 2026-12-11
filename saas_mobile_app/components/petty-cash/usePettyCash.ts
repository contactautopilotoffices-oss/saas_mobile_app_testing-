/**
 * Shared Petty Cash hooks/helpers.
 *
 *   const ctx = usePettyCashContext();   // GET /api/petty-cash/context for the active org (cached)
 *   await openPettyCashDocument(orgId, doc.id, doc.file_name);
 */
import * as Sharing from 'expo-sharing';
import { useAuth } from '@/hooks/useAuth';
import { useServerQuery } from '@/hooks/useServerQuery';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import { pettyCashService, type PettyCashContext } from '@/services/pettyCashService';

export const PC_KEYS = {
  all: ['petty-cash'] as const,
  context: (org: string) => ['petty-cash', 'context', org] as const,
  list: (org: string, tab: string, page: number) => ['petty-cash', 'list', org, tab, String(page)] as const,
  detail: (org: string, id: string) => ['petty-cash', 'detail', org, id] as const,
};

/** The active organisation's petty-cash context. Web always passes org_id; mobile uses membership.org_id. */
export function usePettyCashContext() {
  const { membership } = useAuth();
  const org = membership?.org_id || '';
  const query = useServerQuery<PettyCashContext>(PC_KEYS.context(org), () => pettyCashService.getContext(org || null), {
    staleTime: 30 * 1000,
  });
  return { ...query, requestedOrg: org };
}

/** Download a request document through the server (same access check as web) and open the share sheet. */
export async function openPettyCashDocument(orgId: string, docId: string, fileName?: string | null) {
  try {
    const uri = await pettyCashService.downloadDocument(orgId, docId, fileName);
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(uri, { dialogTitle: fileName || 'Petty cash document' });
    } else {
      toast.info('Document downloaded', fileName || undefined);
    }
  } catch (e) {
    toast.error(friendlyError(e, 'Could not open the document'));
  }
}
