import { createAdminClient } from '@/lib/supabase/admin';
import type { PettyCashAccess } from './access';
import { randomUUID } from 'crypto';

export async function applyPettyCashAction(
  access: PettyCashAccess,
  id: string,
  action: string,
  body: Record<string, unknown>
) {
  const admin = createAdminClient();
  const payload: Record<string, unknown> = { ...body, organization_id: access.organizationId };

  if (action === 'pay') {
    const docs = Array.isArray(payload.documents) ? payload.documents : [];
    if (docs.length === 0) {
      const voucherId = randomUUID();
      // storage_path is UNIQUE, so each voucher needs its own path (web actions.ts).
      const { error: voucherError } = await admin.from('petty_cash_uploads').insert({
        id: voucherId,
        organization_id: access.organizationId,
        uploaded_by: access.user.id,
        storage_path: `${access.organizationId}/${access.user.id}/disbursement_voucher_${voucherId}.txt`,
        file_name: `Disbursement Voucher (${body.paid_mode || 'Cash'})`,
        file_type: 'text/plain',
      });
      if (voucherError) return { data: null, error: voucherError };
      payload.documents = [
        { upload_id: voucherId, file_name: `Disbursement Voucher (${body.paid_mode || 'Cash'})` },
      ];
    }
  }

  const { data, error } = await admin.rpc('pc_action', {
    actor: access.user.id,
    rid: id,
    action,
    body: payload,
  });

  return { data, error };
}
