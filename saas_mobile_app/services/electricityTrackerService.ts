/**
 * Electricity bill tracker — mobile client for the web tracker routes (ported to the mobile
 * server with the same request/response shapes):
 *
 *   GET   /api/electricity/tracker?org_id=            one payload: register, deadlines,
 *                                                     discount performance, reconciliation
 *   PATCH /api/electricity/tracker                    { org_id, bill_id, payment_status?, payment_date? }
 *   GET   /api/electricity/bills/:billId/trail?org_id= the bill's audit trail
 *   GET   /api/electricity/files?doc=|path=&org_id=   the source bill PDF (private bucket)
 *
 * Types and formatters mirror saas_one frontend/lib/electricity/trackerTypes.ts.
 * Uses the finance helpers because these routes return raw JSON (no `data` unwrap).
 */
import { financeGet, financeSend, financeDownload, qs } from '@/services/financeApi';

export type Urgency = 'overdue' | 'due_soon' | 'discount_expiring' | 'discount_missed' | 'ok' | 'settled';
export type PaymentStatus = 'pending' | 'paid' | 'disputed';
export type WorkflowStatus =
  | 'ingested' | 'needs_manual_entry' | 'parsed' | 'validating' | 'validated'
  | 'chasing' | 'disputed' | 'verified' | 'scenario_selected'
  | 'sent_to_accounts' | 'paid' | 'aop_linked';

/** Web ELECTRICITY_ROLES (lib/electricity/access.ts) — the tracker audience. */
export const ELECTRICITY_ROLES = ['org_super_admin', 'master_admin', 'accounts', 'procurement', 'ops_super_admin'];

export interface BillRow {
  id: string;
  account_id: string;
  site_label: string;
  provider: string;
  consumer_ref: string | null;
  property_id: string | null;
  billing_month: string;
  bill_date: string | null;
  due_date: string | null;
  total_amount: number | null;
  early_payment_date: string | null;
  early_payment_amount: number | null;
  after_due_date_amount: number | null;
  payment_status: PaymentStatus;
  payment_date: string | null;
  workflow_status?: WorkflowStatus | null;
  document_id?: string | null;
  days_to_early_payment: number | null;
  days_to_due: number | null;
  discount_at_risk: number | null;
  penalty_exposure: number | null;
  urgency: Urgency;
}

export interface AccountLite {
  id: string;
  site_label: string;
  provider: string;
  consumer_ref: string | null;
  property_id: string | null;
  early_payment_discount_pct: number | null;
}

export interface DeadlineBucketRow {
  id: string;
  account_id: string;
  site_label: string;
  provider: string;
  consumer_ref: string | null;
  billing_month: string;
  cutoff_date: string | null;
  amount_due: number | null;
  money_at_risk: number;
  urgency: Urgency;
}

export interface Deadlines {
  overdue: DeadlineBucketRow[];
  due_soon: DeadlineBucketRow[];
  discount_expiring: DeadlineBucketRow[];
  upcoming: DeadlineBucketRow[];
  money_at_risk: { discount_at_risk: number; penalty_exposure: number };
  open_value: number;
}

export interface DiscountFigures {
  available: number;
  captured: number;
  missed: number;
  unverifiable: number;
}

export interface DiscountPerformance {
  totals: DiscountFigures;
  by_month: Array<{ month: string } & DiscountFigures>;
  by_account: Array<{ account_id: string; site_label: string; provider: string; consumer_ref: string | null } & DiscountFigures>;
}

export interface ReconciliationRow {
  month: string;
  billed_total: number | null;
  aop_actual: number | null;
  delta: number | null;
  delta_pct: number | null;
  flagged: boolean;
}

export interface TrackerPayload {
  provisioned: boolean;
  reason?: string;
  months: string[];
  accounts: AccountLite[];
  register: { rows: BillRow[]; total: number };
  deadlines: Deadlines;
  discount_performance: DiscountPerformance;
  reconciliation: { rows: ReconciliationRow[]; aop_provisioned: boolean; aop_line_item_found: boolean };
}

/** electricity_bill_events row (server lib/electricity/audit.ts BillEvent). */
export interface BillEvent {
  id: string;
  bill_id: string;
  event_type: string;
  from_status: string | null;
  to_status: string | null;
  actor_id: string | null;
  actor_label: string | null;
  note: string | null;
  created_at: string;
  actor_name?: string | null;
}

// ---------------------------------------------------------------------------
// Formatting — same conventions as web trackerTypes.ts
// ---------------------------------------------------------------------------

export function inr(value: number | null | undefined, compact = false): string {
  if (value === null || value === undefined) return '—';
  const v = Number(value) || 0;
  if (compact) {
    const abs = Math.abs(v);
    const sign = v < 0 ? '-' : '';
    if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(abs >= 1e8 ? 0 : 2)}cr`;
    if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(abs >= 1e6 ? 0 : 1)}L`;
    if (abs >= 1e3) return `${sign}₹${(abs / 1e3).toFixed(0)}k`;
  }
  return `₹${Math.round(v).toLocaleString('en-IN')}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-08-01" → "Aug 2026" (UTC, like web's toLocaleDateString with timeZone UTC). */
export function monthLabel(month: string | null | undefined): string {
  if (!month) return '—';
  const [y, m] = month.slice(0, 7).split('-').map(Number);
  if (!y || !m) return '—';
  return `${MONTHS[m - 1]} ${y}`;
}

/** "2026-08-14" → "14/08/2026" (web dfmt: dd/MM/yyyy). */
export function dmy(d: string | null | undefined): string {
  if (!d) return '—';
  const [y, m, day] = d.slice(0, 10).split('-');
  return y && m && day ? `${day}/${m}/${y}` : '—';
}

export type Tone = 'error' | 'warning' | 'success' | 'muted';

export const URGENCY_META: Record<Urgency, { label: string; tone: Tone }> = {
  overdue: { label: 'Overdue', tone: 'error' },
  due_soon: { label: 'Due soon', tone: 'warning' },
  discount_expiring: { label: 'Discount expiring', tone: 'warning' },
  discount_missed: { label: 'Discount missed', tone: 'muted' },
  ok: { label: 'Open', tone: 'muted' },
  settled: { label: 'Settled', tone: 'success' },
};

export const STATUS_META: Record<PaymentStatus, { label: string; tone: Tone }> = {
  pending: { label: 'Pending', tone: 'warning' },
  paid: { label: 'Paid', tone: 'success' },
  disputed: { label: 'Disputed', tone: 'error' },
};

export const PAYMENT_STATUSES: PaymentStatus[] = ['pending', 'paid', 'disputed'];

// ---------------------------------------------------------------------------
// Phase 6 — payment scenario form (GET/POST /api/electricity/payment-runs, PATCH /:id)
// ---------------------------------------------------------------------------

export type PaymentScenario = 'early' | 'due' | 'late';

export interface PaymentRun {
  id: string;
  organization_id: string;
  period_month: string;
  status: 'draft' | 'submitted' | 'in_payment' | 'completed';
  submitted_by: string | null;
  submitted_at: string | null;
  completed_at: string | null;
}

export interface PaymentSelection {
  id: string;
  run_id: string;
  bill_id: string;
  scenario: PaymentScenario;
  scenario_amount: number;
  pay_by_date: string | null;
  note: string | null;
  selected_by: string | null;
  selected_at: string;
}

export interface PaymentFormRow {
  bill_id: string;
  account_id: string;
  site_label: string;
  provider: string;
  consumer_ref: string | null;
  billing_month: string;
  early_payment_date: string | null;
  due_date: string | null;
  early_payment_amount: number | null;
  total_amount: number | null;
  after_due_date_amount: number | null;
  selection: PaymentSelection | null;
}

export interface PaymentRunsPayload {
  provisioned: boolean;
  runs: PaymentRun[];
  draft_run?: PaymentRun | null;
  form: PaymentFormRow[] | null;
}

/** Web ElectricityPaymentScenarioForm isSuperAdmin (selecting and submitting are accepter-only). */
export const SCENARIO_ROLES = ['org_super_admin', 'master_admin', 'owner'];

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

export const electricityTrackerService = {
  fetchTracker(orgId: string): Promise<TrackerPayload> {
    return financeGet<TrackerPayload>(`/api/electricity/tracker${qs({ org_id: orgId })}`, 'Could not load the electricity tracker');
  },

  /** Web Register inline edit: omitted fields are untouched, null clears. */
  updateBill(orgId: string, billId: string, patch: { payment_status?: PaymentStatus; payment_date?: string | null }) {
    return financeSend<{ bill: { id: string; payment_status: PaymentStatus; payment_date: string | null } }>(
      'PATCH', '/api/electricity/tracker', { org_id: orgId, bill_id: billId, ...patch }, 'Could not save the change',
    );
  },

  fetchTrail(orgId: string, billId: string): Promise<{ provisioned: boolean; events: BillEvent[] }> {
    return financeGet(`/api/electricity/bills/${encodeURIComponent(billId)}/trail${qs({ org_id: orgId })}`, 'Could not load the bill trail');
  },

  /** Download the source bill PDF into the cache (web: paperclip → /api/electricity/files?doc=). */
  downloadBillDocument(orgId: string, documentId: string): Promise<string> {
    return financeDownload(`/api/electricity/files${qs({ doc: documentId, org_id: orgId })}`, `electricity-bill-${documentId.slice(0, 8)}.pdf`);
  },
  // ── Payments tab (web ElectricityPaymentScenarioForm) ──────────────────────
  fetchPaymentForm(orgId: string, month: string): Promise<PaymentRunsPayload> {
    return financeGet<PaymentRunsPayload>(`/api/electricity/payment-runs${qs({ org_id: orgId, month })}`, 'Could not load the payment form');
  },

  openPaymentRun(orgId: string, month: string) {
    return financeSend('POST', '/api/electricity/payment-runs', { period_month: month, organization_id: orgId }, 'Could not open the payment run');
  },

  selectScenario(orgId: string, runId: string, billId: string, scenario: PaymentScenario) {
    return financeSend<{ selection: PaymentSelection }>(
      'PATCH', `/api/electricity/payment-runs/${encodeURIComponent(runId)}${qs({ org_id: orgId })}`,
      { action: 'select', bill_id: billId, scenario }, 'Could not save the selection',
    );
  },

  submitPaymentRun(orgId: string, runId: string) {
    return financeSend('PATCH', `/api/electricity/payment-runs/${encodeURIComponent(runId)}${qs({ org_id: orgId })}`, { action: 'submit' }, 'Could not submit the run');
  },
};
