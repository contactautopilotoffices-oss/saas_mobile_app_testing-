import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolvePettyCashAccess, isPettyCashAccessError, readOrgId } from '@/lib/pettyCash/access';
import { pcRequest, pcError, isUuid } from '@/lib/pettyCash/api';
import { requestWalletTotals } from '@/lib/pettyCash/wallet';
import { applyPettyCashAction } from '@/lib/pettyCash/actions';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const access = await resolvePettyCashAccess(request, readOrgId(request));
  if (isPettyCashAccessError(access)) return access;

  const { id } = await params;
  const admin = createAdminClient();

  try {
    const req = await pcRequest(access, id);
    if (!req) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const [docs, activity, expenses, ledger, reconciliation] = await Promise.all([
      admin.from('petty_cash_documents').select('*').eq('request_id', id),
      admin
        .from('petty_cash_activity')
        .select('*,actor:users(full_name)')
        .eq('request_id', id)
        .order('created_at'),
      admin
        .from('petty_cash_expenses')
        .select('*')
        .eq('request_id', id)
        .order('expense_date', { ascending: false })
        .order('created_at', { ascending: false })
        .order('id', { ascending: false }),
      admin.from('petty_cash_wallet_entries').select('*').eq('request_id', id),
      admin.from('petty_cash_settlement_status').select('*').eq('request_id', id).maybeSingle(),
    ]);

    const error =
      docs.error || activity.error || expenses.error || ledger.error || reconciliation.error;
    if (error) return pcError(error);

    const wallet = requestWalletTotals(ledger.data || []);
    return NextResponse.json({
      request: req,
      documents: docs.data || [],
      activity: activity.data || [],
      expenses: expenses.data || [],
      balance: wallet.balance,
      wallet,
      reconciliation: reconciliation.data,
    });
  } catch (error) {
    return pcError({ message: error instanceof Error ? error.message : 'Could not load request' });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const body = await request.json().catch(() => null);
  const access = await resolvePettyCashAccess(request, readOrgId(request, body));
  if (isPettyCashAccessError(access)) return access;

  const { id } = await params;
  if (!isUuid(id) || !body?.action) {
    return NextResponse.json({ error: 'Valid request and action required' }, { status: 400 });
  }

  const { data, error } = await applyPettyCashAction(access, id, body.action, body);
  return error ? pcError(error) : NextResponse.json({ request: data });
}
