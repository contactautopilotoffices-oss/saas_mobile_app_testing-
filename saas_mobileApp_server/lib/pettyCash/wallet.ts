export interface WalletTotals {
  received: number;
  spent: number;
  returned: number;
  balance: number;
}

export function requestWalletTotals(entries: { kind: string; amount: string | number }[]): WalletTotals {
  const cents = { received: 0, spent: 0, returned: 0 };
  for (const entry of entries) {
    const amount = Math.round(Number(entry.amount) * 100);
    if (entry.kind === 'credit') cents.received += amount;
    if (entry.kind === 'debit') cents.spent += amount;
    if (entry.kind === 'reversal') cents.spent -= amount; // a withdrawn expense (web migration 20261030000001)
    if (entry.kind === 'return') cents.returned += amount;
  }
  return {
    received: cents.received / 100,
    spent: cents.spent / 100,
    returned: cents.returned / 100,
    balance: (cents.received - cents.spent - cents.returned) / 100,
  };
}

/**
 * This month's money flow for a set of pc_report rows, by WHEN the money moved (owner 2026-11-24: the
 * Ops home petty cash tile was wrong — a request raised in October and paid in November was missing
 * from November's "Given" and "Spent").
 *
 * - Wallet requests (workflow_version 2): the wallet ledger, entries dated on/after `monthStartIso`:
 *   given = credits, spent = debits − reversals (same rules as requestWalletTotals).
 * - Older requests (no ledger): pc_report has no payout/spend dates, so they keep the request's
 *   creation month (`createdInMonth`).
 */
export async function monthMoneyFlow(
  admin: any,
  rows: any[],
  monthStartIso: string,
  createdInMonth: (row: any) => boolean,
): Promise<{ given: number; spent: number }> {
  let given = 0;
  let spent = 0;
  const walletIds: string[] = [];
  for (const r of rows) {
    if (Number(r.workflow_version) === 2) walletIds.push(r.id);
    else if (createdInMonth(r)) {
      given += Number(r.paid) || 0;
      spent += Number(r.spent) || 0;
    }
  }
  for (let i = 0; i < walletIds.length; i += 200) {
    const { data, error } = await admin
      .from('petty_cash_wallet_entries')
      .select('kind, amount')
      .in('request_id', walletIds.slice(i, i + 200))
      .gte('created_at', monthStartIso)
      .limit(20000);
    if (error) throw error;
    const t = requestWalletTotals((data ?? []) as { kind: string; amount: string | number }[]);
    given += t.received;
    spent += t.spent;
  }
  return { given: Math.round(given), spent: Math.round(spent) };
}
