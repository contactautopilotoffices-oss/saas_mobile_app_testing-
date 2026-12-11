/**
 * financeSheetsService — clients for the Payment Tracker's finance overview, purchase mailbox
 * digest, payment sheets (builder + approval workspace) and the electricity payment queue.
 *
 * Every route here is a mobile-server port of the web route at the SAME path with the SAME
 * request / response shape (saas_one/app/api/...), so the web components are the contract:
 *   GET   /api/accounts/summary?period=&from=&to=&org_id=          FinanceOverview
 *   PATCH /api/accounts/mailbox/:id  { is_resolved, organization_id } MailDigest
 *   GET   /api/accounts/pos?tab=to_align&page=1&page_size=100       PaymentSheetBuilderModal
 *   POST  /api/accounts/sheets { org_id, title, department, notes, items }
 *   GET   /api/accounts/sheets?org_id=&status=                      ApprovalWorkspace
 *   GET   /api/accounts/sheets/:id?org_id=
 *   PATCH /api/accounts/sheets/:id { org_id, action, item_ids?, reason? }
 *   GET   /api/electricity/payment-runs?org_id=[&run_id=]           ElectricityPaymentQueue
 *   PATCH /api/electricity/payment-runs/:id { action: 'mark_paid', bill_id, payment_date, paid_amount }
 *
 * The mailbox digest LIST is read the way web MailDigest reads it — straight from the
 * mailbox_threads table (web: supabase client; mobile: the /api/query read proxy, scoped by
 * organization_id).
 *
 * Not on mobile: /api/accounts/sheets/import-parse (xlsx/papaparse are not on the mobile
 * server) and /api/accounts/sheets/:id/export-csv | export-cms.
 */
import { financeGet, financeSend, qs } from '@/services/financeApi';
import { serverApi } from '@/lib/serverApi';

// ─── Finance overview (/api/accounts/summary) ────────────────────────────────────────────────

export type Period = 'today' | 'month' | 'all' | 'custom';
export type TrackerTab = 'to_align' | 'aligned' | 'completed';

export interface Bucket { count: number; value: number; }

export interface AlignItem {
  id: string; po_number: string; vendor_name: string | null; department: string | null;
  project_name: string | null; po_amount: number; pending_amount: number;
  po_date: string | null; age_days: number | null; is_critical: boolean;
}

export interface CompleteItem {
  id: string; po_id: string; po_number: string | null; vendor_name: string | null;
  tranche_no: number; requested_amount: number; gst_hold: number; payment_term: string | null;
  aligned_at: string | null; aligned_by_name: string | null; age_days: number | null;
  is_critical: boolean;
}

export interface TopRow { name: string; po_count: number; po_value: number; pending_value: number; }

export interface FinanceSummary {
  period: Period;
  window: { from: string | null; to: string | null };
  can: { align: boolean; complete: boolean };
  totals: { po_count: number; po_value: number };
  buckets: { to_align: Bucket; aligned: Bucket; completed: Bucket };
  queue: {
    align: { total_count: number; total_value: number; critical_count: number; items: AlignItem[] };
    complete: { total_count: number; total_value: number; items: CompleteItem[] };
  };
  top_vendors: TopRow[];
  top_departments: TopRow[];
  scanned: { pos: number; payments: number };
  generated_at: string;
}

export function fetchFinanceSummary(orgId: string | undefined, period: Period, from?: string, to?: string) {
  return financeGet<FinanceSummary>(
    `/api/accounts/summary${qs({
      period,
      org_id: orgId,
      from: period === 'custom' ? from : undefined,
      to: period === 'custom' ? to : undefined,
    })}`,
    'Could not load the finance overview.'
  );
}

// ─── Purchase mailbox digest ─────────────────────────────────────────────────────────────────

export type MailCategory = 'awaiting_reply' | 'unactioned_request' | 'no_discovery' | 'other';

export interface MailThread {
  id: string;
  thread_id: string;
  subject: string | null;
  from_address: string | null;
  participants: string[] | null;
  last_message_at: string | null;
  message_count: number;
  snippet: string | null;
  category: MailCategory;
  waiting_on: string | null;
  classified_by: string | null;
  is_resolved: boolean;
}

/** Web MailDigest PAGE_SIZE — a bounded page paired with a server-side count. */
export const MAIL_PAGE_SIZE = 300;

export interface MailThreadsResult {
  threads: MailThread[];
  total: number;
  resolvedCount: number;
  /** "table does not exist" — the digest was never provisioned (web 42P01 / PGRST205). */
  notProvisioned: boolean;
  /** Any other failure. */
  error: string | null;
}

export async function fetchMailThreads(orgId: string): Promise<MailThreadsResult> {
  const [list, resolved] = await Promise.all([
    serverApi.query<MailThread[]>({
      table: 'mailbox_threads',
      action: 'select',
      select:
        'id, thread_id, subject, from_address, participants, last_message_at, message_count, snippet, category, waiting_on, classified_by, is_resolved',
      selectOptions: { count: 'exact' },
      filters: [{ op: 'eq', column: 'organization_id', value: orgId }],
      // Web orders nullsFirst: false. The read proxy cannot pass nullsFirst (Postgres puts
      // NULLs first on DESC), so the page is re-sorted below to keep NULLs last.
      orders: [{ column: 'last_message_at', ascending: false }],
      limit: MAIL_PAGE_SIZE,
      offset: 0,
    }),
    // Resolved threads are the oldest ones, so they fall off the page above first —
    // counting them server-side keeps the "Show resolved" tally honest.
    serverApi.query<any>({
      table: 'mailbox_threads',
      action: 'select',
      select: 'id',
      selectOptions: { count: 'exact', head: true },
      filters: [
        { op: 'eq', column: 'organization_id', value: orgId },
        { op: 'eq', column: 'is_resolved', value: true },
      ],
    }),
  ]);

  if (list.error) {
    const code = String(list.error.code || '');
    const msg = String(list.error.message || '');
    const notProvisioned =
      code === '42P01' || code === 'PGRST205' || /does not exist|could not find the table/i.test(msg);
    return {
      threads: [],
      total: 0,
      resolvedCount: 0,
      notProvisioned,
      error: notProvisioned ? null : 'Could not load the mailbox digest. Try refreshing.',
    };
  }
  const threads = [...((list.data as MailThread[]) || [])].sort((a, b) => {
    if (!a.last_message_at && !b.last_message_at) return 0;
    if (!a.last_message_at) return 1;
    if (!b.last_message_at) return -1;
    return a.last_message_at < b.last_message_at ? 1 : a.last_message_at > b.last_message_at ? -1 : 0;
  });
  return {
    threads,
    total: list.count ?? threads.length,
    resolvedCount: resolved.count || 0,
    notProvisioned: false,
    error: null,
  };
}

export function setMailThreadResolved(id: string, isResolved: boolean, orgId?: string) {
  return financeSend('PATCH', `/api/accounts/mailbox/${id}`, {
    is_resolved: isResolved,
    ...(orgId ? { organization_id: orgId } : {}),
  }, 'Could not update that thread.');
}

// ─── Payment sheets ──────────────────────────────────────────────────────────────────────────

export interface SheetRow {
  id: string;
  department: string;
  vendor_name: string;
  category: string;
  site_name: string;
  po_number: string;
  total_po_amount: number;
  request_amount: number;
  gst_hold: number;
  tds: number;
  net_payable_amount: number;
  payment_date: string;
  utr_no?: string;
  remarks?: string;
  po_id?: string;
}

/** POs in the to_align tab — the builder's "Select from Zoho POs" list (web: first 100). */
export async function fetchToAlignPos(orgId?: string): Promise<any[]> {
  const res = await financeGet<{ pos?: any[] }>(
    `/api/accounts/pos${qs({ tab: 'to_align', page: 1, page_size: 100, org_id: orgId })}`
  );
  return res?.pos || [];
}

export function createPaymentSheet(body: {
  org_id?: string;
  title: string;
  department: string;
  notes: string;
  items: SheetRow[];
}) {
  return financeSend<{ success: boolean; sheet?: { id: string }; items_count?: number; pre_aligned_count?: number }>(
    'POST',
    '/api/accounts/sheets',
    body,
    'Failed to submit payment sheet'
  );
}

export type SheetListFilter = 'all' | 'pending' | 'approved';

export async function fetchPaymentSheets(orgId: string | undefined, filter: SheetListFilter): Promise<any[]> {
  const status = filter === 'pending' ? 'submitted' : filter === 'approved' ? 'approved' : undefined;
  const res = await financeGet<{ sheets?: any[] }>(`/api/accounts/sheets${qs({ org_id: orgId, status })}`);
  return res?.sheets || [];
}

export function fetchPaymentSheet(id: string, orgId: string) {
  return financeGet<{ sheet: any; items: any[] }>(`/api/accounts/sheets/${id}${qs({ org_id: orgId })}`);
}

export function patchPaymentSheet(
  id: string,
  body: { org_id: string; action: 'approve_all' | 'approve_items' | 'reject_items'; item_ids?: string[]; reason?: string },
  fallback?: string
) {
  return financeSend('PATCH', `/api/accounts/sheets/${id}`, body, fallback);
}

// ─── Electricity payment runs ────────────────────────────────────────────────────────────────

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

export interface PaymentQueueBill {
  id: string;
  run_id: string;
  bill_id: string;
  scenario: PaymentScenario;
  scenario_amount: number;
  pay_by_date: string | null;
  note: string | null;
  bill: {
    id: string;
    billing_month: string;
    total_amount: number | null;
    payment_status: 'pending' | 'paid' | 'disputed';
    payment_date: string | null;
    paid_amount: number | null;
    account: { site_label: string; provider: string; consumer_ref: string | null } | null;
  } | null;
}

export interface RunWithBills { run: PaymentRun; bills: PaymentQueueBill[]; }

/**
 * Web ElectricityPaymentQueue.load: list runs, drop drafts (still with the org super admin),
 * then load each run's bills. `provisioned: false` → the migration is not applied.
 */
export async function fetchElectricityQueue(orgId?: string): Promise<{ provisioned: boolean; runs: RunWithBills[] }> {
  const list = await financeGet<{ provisioned: boolean; runs?: PaymentRun[] }>(
    `/api/electricity/payment-runs${qs({ org_id: orgId })}`,
    'Could not load electricity payment runs'
  );
  if (!list?.provisioned) return { provisioned: false, runs: [] };
  const active = (list.runs || []).filter((r) => r.status !== 'draft');
  const runs = await Promise.all(
    active.map(async (run) => {
      const q = await financeGet<{ bills?: PaymentQueueBill[] }>(
        `/api/electricity/payment-runs${qs({ run_id: run.id, org_id: orgId })}`,
        'Could not load a payment run'
      );
      return { run, bills: q?.bills || [] };
    })
  );
  return { provisioned: true, runs };
}

export function markElectricityBillPaid(
  runId: string,
  body: { bill_id: string; payment_date: string; paid_amount: number; organization_id?: string }
) {
  return financeSend(
    'PATCH',
    `/api/electricity/payment-runs/${runId}`,
    { action: 'mark_paid', ...body },
    'Could not mark the bill paid'
  );
}

// ─── Shared formatting ───────────────────────────────────────────────────────────────────────

const nf = new Intl.NumberFormat('en-IN');
export const fmtNum = (n: number | null | undefined) => nf.format(Number(n || 0));

/** Date-only strings parsed as local, not UTC (web FinanceOverview fmtDay). */
export const fmtDay = (d?: string | null) =>
  d
    ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d}T00:00:00` : d).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : '—';

/** Today in Asia/Kolkata as YYYY-MM-DD (web todayIso). */
export const todayIso = () => {
  const ist = new Date(Date.now() + 5.5 * 3600 * 1000);
  return ist.toISOString().slice(0, 10);
};

/** Electricity month label, e.g. "Oct 2026" (web lib/electricity/trackerTypes monthLabel). */
export const monthLabel = (month: string | null | undefined): string =>
  month
    ? new Date(`${month.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-IN', {
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : '—';
