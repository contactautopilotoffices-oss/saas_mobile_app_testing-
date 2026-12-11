import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolvePettyCashAccess, isPettyCashAccessError, readOrgId } from '@/lib/pettyCash/access';
import { pcRequest, pcError, isUuid } from '@/lib/pettyCash/api';
import { detectDuplicateExpense } from '@/lib/pettyCash/fraudDetection';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const body = await request.json().catch(() => null);
  const access = await resolvePettyCashAccess(request, readOrgId(request, body));
  if (isPettyCashAccessError(access)) return access;

  const { id } = await params;
  if (!isUuid(id) || !body) {
    return NextResponse.json({ error: 'Invalid expense' }, { status: 400 });
  }

  const req = (await pcRequest(access, id)) as any;
  if (!req || req.requester_id !== access.user.id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const paymentRef = typeof body.payment_ref === 'string' ? body.payment_ref.trim() : '';
  const paymentMode = typeof body.payment_mode === 'string' ? body.payment_mode : 'Cash';
  const amount = Number(body.amount);
  const vendor = typeof body.vendor === 'string' ? body.vendor.trim() : '';
  const expenseDate = typeof body.expense_date === 'string' ? body.expense_date : '';

  // Multi-layer fraud and duplicate prevention check
  const dupCheck = await detectDuplicateExpense({
    organizationId: access.organizationId,
    paymentRef,
    paymentMode,
    amount,
    vendor,
    expenseDate,
    requestId: id,
  });

  if (dupCheck.isDuplicate) {
    return NextResponse.json(
      {
        error:
          dupCheck.reason ||
          'Duplicate transaction detected. Submitting the same expense or UTR again is blocked by Fraud Guard.',
      },
      { status: 409 }
    );
  }

  const admin = createAdminClient();

  // Check if uploaded document was already attached to an active expense
  // (web 36bf47e7: a rejected / withdrawn expense no longer blocks reusing its receipt)
  if (Array.isArray(body.documents) && body.documents.length > 0) {
    const uploadIds = body.documents.map((d: any) => d.upload_id).filter(Boolean);
    if (uploadIds.length > 0) {
      const { data: existingDoc } = await admin
        .from('petty_cash_documents')
        .select('id, upload_id, request_id, file_name, expense_id, request:petty_cash_requests(request_no)')
        .in('upload_id', uploadIds)
        .not('expense_id', 'is', null)
        .limit(1)
        .maybeSingle();

      if (existingDoc && existingDoc.expense_id) {
        const { data: docExpense } = await admin
          .from('petty_cash_expenses')
          .select('review_status')
          .eq('id', existingDoc.expense_id)
          .maybeSingle();

        if (docExpense && !['rejected', 'withdrawn'].includes(docExpense.review_status)) {
          const reqNo = (existingDoc.request as any)?.request_no || 'another request';
          return NextResponse.json(
            {
              error: `Duplicate receipt file: '${existingDoc.file_name}' was already claimed for an expense in ${reqNo}. Reusing bills/receipts is blocked.`,
            },
            { status: 409 }
          );
        }
      }
    }
  }

  const { data, error } = await admin.rpc('pc_expense', {
    actor: access.user.id,
    rid: id,
    body,
  });

  if (!error && data) {
    // Web: link this request's recent Vision OCR file hashes (and any Fraud Guard warning) to the saved
    // expense's activity row, so a re-used receipt is caught by the file-hash check next time.
    try {
      const { data: recentScans } = await admin
        .from('petty_cash_activity')
        .select('metadata')
        .eq('request_id', id)
        .eq('action', 'vision_ocr_scan')
        .order('created_at', { ascending: false })
        .limit(5);

      const fileHashes = (recentScans || []).map((s) => (s.metadata as any)?.file_hash).filter(Boolean);

      if (fileHashes.length > 0 || dupCheck.warning) {
        const { data: lastAct } = await admin
          .from('petty_cash_activity')
          .select('id, remark, metadata')
          .eq('request_id', id)
          .eq('action', 'expense_recorded')
          .eq('metadata->>expense_id', (data as { id: string }).id)
          .limit(1)
          .maybeSingle();

        if (lastAct) {
          // A fuzzy fraud match is saved, not blocked; the remark shows it on the timeline accounts reviews.
          await admin
            .from('petty_cash_activity')
            .update({
              ...(dupCheck.warning ? { remark: `${lastAct.remark || ''} [Fraud Guard: ${dupCheck.warning}]`.trim() } : {}),
              metadata: {
                ...((lastAct.metadata as any) || {}),
                ...(fileHashes.length > 0 ? { file_hashes: fileHashes } : {}),
                ...(dupCheck.warning ? { fraud_warning: dupCheck.warning } : {}),
              },
            })
            .eq('id', lastAct.id);
        }
      }
    } catch (e) {
      console.warn('Metadata linking warning:', e);
    }
  }
  if (error) return pcError(error);
  return NextResponse.json(
    { expense: data, ...(dupCheck.warning ? { warning: dupCheck.warning } : {}) },
    { status: 201 }
  );
}
