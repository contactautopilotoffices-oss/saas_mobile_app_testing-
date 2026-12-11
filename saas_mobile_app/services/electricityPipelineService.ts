/**
 * Electricity bill pipeline — mobile client for the remaining web tracker routes, ported to the
 * mobile server with the same request/response shapes:
 *
 *   GET  /api/electricity/cycle?org_id=                 cycle clock + savings target
 *   POST /api/electricity/targets                       { org_id, target_amount }
 *   GET  /api/electricity/documents?org_id=             Inbox (parse failures, unmatched, quarantined)
 *   PATCH /api/electricity/documents?org_id=            { id, account_id } | { id, action:'release', trust_sender }
 *   GET/POST/PATCH /api/electricity/validations         queue · re-run { billId } · sign-off { billId }
 *   GET  /api/electricity/disputes?organization_id=     thread list
 *   POST /api/electricity/disputes                      { bill_id, validation_id, reason }
 *   PATCH /api/electricity/disputes                     { id, resolution }
 *   POST /api/electricity/disputes/:id/respond          multipart { body, files[] }
 *   POST /api/electricity/tracker/explain               { org_id, bill_id | reconciliation_month }
 *   GET  /api/electricity/report?org_id=&month=         the monthly pack (HTML → PDF on the phone)
 *
 * Types mirror saas_one frontend/lib/electricity/{trackerTypes,cycleTypes}.ts.
 */
import { NativeModules, Platform } from 'react-native';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import { financeGet, financeSend, financeDownload, qs, FinanceError, FINANCE_SERVER_URL } from '@/services/financeApi';
import { getSupabaseToken } from '@/utils/supabase/mobile-auth';
import type { WorkflowStatus } from '@/services/electricityTrackerService';

// ---------------------------------------------------------------------------
// Cycle clock + target (web cycleTypes.ts)
// ---------------------------------------------------------------------------

export type ClockStatus = 'settled' | 'overdue' | 'discount_lost' | 'critical' | 'tight' | 'on_track';

export interface CycleRow {
  id: string;
  account_id: string;
  site_label: string;
  provider: string;
  consumer_ref: string | null;
  billing_month: string;
  workflow_status: string;
  payment_status: string;
  received_at: string | null;
  early_payment_date: string | null;
  due_date: string | null;
  total_amount: number | null;
  early_payment_amount: number | null;
  after_due_date_amount: number | null;
  payment_date: string | null;
  cycle_completed_at: string | null;
  stage_entered_at: string | null;
  days_in_stage: number | null;
  cycle_days: number | null;
  days_to_early: number | null;
  days_to_due: number | null;
  discount_still_winnable: number | null;
  clock_status: ClockStatus;
}

export interface CycleSummary {
  open: number;
  critical: number;
  tight: number;
  discount_lost: number;
  overdue: number;
  winnable_now: number;
  forfeited_open: number;
  median_cycle_days: number | null;
  unmeasurable: number;
}

export interface StalledBill {
  id: string;
  site_label: string;
  billing_month: string;
  workflow_status: string;
  days_in_stage: number;
  days_to_early: number | null;
  discount_still_winnable: number;
  why: string;
}

export interface SavingsTargetRecord {
  id: string;
  period_start: string;
  period_end: string;
  label: string | null;
  target_amount: number;
  owner_user_id: string | null;
  owner_label: string | null;
  owner_name?: string | null;
  notes: string | null;
  is_active: boolean;
}

export interface TargetProgress {
  target: SavingsTargetRecord;
  captured: number;
  missed: number;
  unverifiable: number;
  available: number;
  attainment_pct: number;
  pace_expected: number;
  pace_delta: number;
  on_pace: boolean;
  projected: number;
  projected_shortfall: number;
  period_elapsed_pct: number;
  days_remaining: number;
  required_run_rate_monthly: number;
  by_month: Array<{ month: string; captured: number; missed: number; cumulative: number }>;
}

export interface CyclePayload {
  provisioned: boolean;
  reason?: string;
  rows: CycleRow[];
  summary: CycleSummary;
  stalled: StalledBill[];
  stage_dwell: Array<{ stage: string; bills: number; avg_days: number }>;
  target: TargetProgress | null;
  target_provisioned: boolean;
}

export const CLOCK_META: Record<ClockStatus, { label: string; tone: 'error' | 'warning' | 'success' | 'muted' | 'amber' }> = {
  critical: { label: 'Critical', tone: 'error' },
  overdue: { label: 'Overdue', tone: 'error' },
  discount_lost: { label: 'Discount lost', tone: 'amber' },
  tight: { label: 'Tight', tone: 'warning' },
  on_track: { label: 'On track', tone: 'success' },
  settled: { label: 'Settled', tone: 'muted' },
};

export const STAGE_LABELS: Record<string, string> = {
  ingested: 'Ingested',
  needs_manual_entry: 'Needs manual entry',
  parsed: 'Parsed',
  validating: 'Validating',
  validated: 'Validated',
  chasing: 'Chasing readings',
  disputed: 'In dispute',
  verified: 'Verified',
  scenario_selected: 'Scenario selected',
  sent_to_accounts: 'With accounts',
  paid: 'Paid',
  aop_linked: 'AOP linked',
};

/** Web CycleTracker applyFilters. */
export function applyCycleFilters(rows: CycleRow[], month: string, site: string, status: string): CycleRow[] {
  return rows.filter((r) => {
    if (month !== 'all' && r.billing_month !== month) return false;
    if (site !== 'all' && r.site_label !== site) return false;
    if (status === 'open' && r.clock_status === 'settled') return false;
    if (status !== 'all' && status !== 'open' && r.clock_status !== status) return false;
    return true;
  });
}

/** Web CycleTracker summarise() (client mirror of lib/electricity/cycle.ts). */
export function summariseCycle(rows: CycleRow[]): CycleSummary {
  const s: CycleSummary = {
    open: 0, critical: 0, tight: 0, discount_lost: 0, overdue: 0,
    winnable_now: 0, forfeited_open: 0, median_cycle_days: null, unmeasurable: 0,
  };
  const cycles: number[] = [];
  for (const r of rows) {
    if (r.clock_status !== 'settled') {
      s.open++;
      s.winnable_now += Number(r.discount_still_winnable || 0);
      if (r.clock_status === 'critical') s.critical++;
      if (r.clock_status === 'tight') s.tight++;
      if (r.clock_status === 'overdue') s.overdue++;
      if (r.clock_status === 'discount_lost') {
        s.discount_lost++;
        s.forfeited_open += Math.max(0, Number(r.total_amount || 0) - Number(r.early_payment_amount || 0));
      }
    }
    if (r.cycle_days !== null && r.cycle_completed_at) cycles.push(r.cycle_days);
    else if (r.received_at === null && r.payment_status === 'paid') s.unmeasurable++;
  }
  s.winnable_now = Math.round(s.winnable_now);
  s.forfeited_open = Math.round(s.forfeited_open);
  if (cycles.length) {
    const sorted = [...cycles].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    s.median_cycle_days = sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  }
  return s;
}

/** Web CycleTracker stageDwell(). */
export function stageDwell(rows: CycleRow[]) {
  const acc = new Map<string, { bills: number; total: number }>();
  for (const r of rows) {
    if (r.clock_status === 'settled') continue;
    const cur = acc.get(r.workflow_status) || { bills: 0, total: 0 };
    cur.bills++;
    cur.total += r.days_in_stage ?? 0;
    acc.set(r.workflow_status, cur);
  }
  return [...acc.entries()]
    .map(([stage, v]) => ({ stage, bills: v.bills, avg_days: Math.round((v.total / v.bills) * 10) / 10 }))
    .sort((a, b) => b.avg_days - a.avg_days);
}

/** Web RaceTable order: open bills by urgency, then nearest early date; settled last. */
export function raceOrder(rows: CycleRow[]): CycleRow[] {
  const rank: Record<string, number> = { critical: 0, overdue: 1, tight: 2, discount_lost: 3, on_track: 4, settled: 5 };
  return [...rows].sort((a, b) =>
    (rank[a.clock_status] ?? 9) - (rank[b.clock_status] ?? 9) || (a.days_to_early ?? 999) - (b.days_to_early ?? 999));
}

// ---------------------------------------------------------------------------
// Inbox (trackerTypes Phase 1)
// ---------------------------------------------------------------------------

export interface BillDocument {
  id: string;
  account_id: string | null;
  bill_id: string | null;
  mailbox_message_id: string | null;
  from_address: string | null;
  subject: string | null;
  received_at: string | null;
  storage_path: string | null;
  file_name: string | null;
  mime_type: string | null;
  ocr_status: 'pending' | 'parsed' | 'failed' | 'manual';
  ocr_payload: { raw?: Record<string, unknown> } | null;
  ocr_confidence: number | null;
  created_at: string;
  sender_status?: 'allowed' | 'quarantined' | 'released';
  quarantine_reason?: string | null;
  field_confidence?: Record<string, number> | null;
  lowest_confidence_field?: string | null;
  lowest_confidence?: number | null;
  needs_field_review?: boolean;
}

export interface DocumentsPayload {
  provisioned: boolean;
  documents: BillDocument[];
}

export const OCR_FIELD_LABELS: Record<string, string> = {
  provider: 'Provider',
  consumer_number: 'Consumer number',
  billing_month: 'Billing month',
  bill_date: 'Bill date',
  due_date: 'Due date',
  total_amount: 'Amount on due date',
  early_payment_date: 'Early-payment date',
  early_payment_amount: 'Early-payment amount',
  after_due_amount: 'After-due amount',
  billed_units: 'Billed units',
  billed_units_unit: 'Unit',
};

// ---------------------------------------------------------------------------
// Validation + disputes (trackerTypes Phases 2–3)
// ---------------------------------------------------------------------------

export interface ValidationRun {
  id: string;
  run_at: string;
  method: 'auto' | 'manual';
  billed_units: number | null;
  logged_units: number | null;
  variance_pct: number | null;
  tolerance_pct: number;
  missing_dates: string[] | null;
  readings_counted: number | null;
  readings_excluded: number | null;
  result: 'pass' | 'variance' | 'incomplete_data' | 'no_meter_link';
  checked_by: string | null;
  checked_at: string | null;
  checker_note: string | null;
}

export interface ValidationQueueRow {
  id: string;
  account_id: string;
  billing_month: string;
  bill_date: string | null;
  due_date: string | null;
  total_amount: number | null;
  billed_units: number | null;
  billed_units_unit: string | null;
  workflow_status: WorkflowStatus;
  electricity_billing_accounts: { provider: string; site_label: string; consumer_ref: string | null } | null;
  latest_validation: ValidationRun | null;
}

export interface ValidationsPayload {
  provisioned: boolean;
  queue: ValidationQueueRow[];
  can_check: boolean;
}

export interface DisputeAttachment { storage_path: string; file_name: string; mime_type: string }

export interface DisputeResponse {
  id: string;
  dispute_id: string;
  author_id: string | null;
  body: string;
  attachments: DisputeAttachment[] | null;
  created_at: string;
}

export interface Dispute {
  id: string;
  organization_id: string;
  bill_id: string;
  validation_id: string | null;
  raised_by: string | null;
  raised_at: string;
  reason: string;
  status: 'open' | 'responded' | 'accepted' | 'rejected' | 'withdrawn';
  assigned_property_admin: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  resolution_note: string | null;
  electricity_dispute_responses: DisputeResponse[];
}

export interface DisputesPayload {
  provisioned: boolean;
  scope?: 'org' | 'assigned';
  disputes: Dispute[];
}

/** Web DisputeTracker canCheck (accept/reject buttons; the route enforces it). */
export const DISPUTE_CHECK_ROLES = ['ops_super_admin', 'org_super_admin', 'master_admin', 'owner'];

export interface ExplainResult {
  provisioned?: boolean;
  explanation?: string | null;
  error?: string;
  cached?: boolean;
}

export interface UploadFile { uri: string; name: string; mimeType: string }

// ---------------------------------------------------------------------------
// PDF (monthly report) — landscape A4 like web's puppeteer page
// ---------------------------------------------------------------------------

const RNHTMLtoPDF: { convert?: (o: Record<string, unknown>) => Promise<{ filePath?: string }> } | undefined =
  (NativeModules as any).RNHTMLtoPDF;

async function shareHtmlAsLandscapePdf(html: string, base: string): Promise<'pdf' | 'html'> {
  if (RNHTMLtoPDF?.convert) {
    const res = await RNHTMLtoPDF.convert({
      html,
      fileName: base,
      directory: Platform.OS === 'ios' ? 'Documents' : undefined,
      base64: false,
      width: 842,
      height: 595,
      padding: 0,
    });
    if (!res?.filePath) throw new Error('Could not create the PDF');
    const uri = res.filePath.startsWith('file://') ? res.filePath : `file://${res.filePath}`;
    if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
    await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: `${base}.pdf`, UTI: 'com.adobe.pdf' });
    return 'pdf';
  }
  // No native module (Expo Go): share the HTML so it can still be printed.
  const file = new File(Paths.cache, `${base}.html`);
  if (file.exists) file.delete();
  file.create();
  file.write(html);
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
  await Sharing.shareAsync(file.uri, { mimeType: 'text/html', dialogTitle: `${base}.html`, UTI: 'public.html' });
  return 'html';
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

export const electricityPipelineService = {
  fetchCycle(orgId: string): Promise<CyclePayload> {
    return financeGet<CyclePayload>(`/api/electricity/cycle${qs({ org_id: orgId })}`, 'Could not load the cycle clock');
  },

  saveTarget(orgId: string, targetAmount: number) {
    return financeSend('POST', '/api/electricity/targets', { org_id: orgId, target_amount: targetAmount }, 'Could not save the target');
  },

  fetchDocuments(orgId: string): Promise<DocumentsPayload> {
    return financeGet<DocumentsPayload>(`/api/electricity/documents${qs({ org_id: orgId })}`, 'Could not load the bill inbox');
  },

  linkDocument(orgId: string, id: string, accountId: string) {
    return financeSend('PATCH', `/api/electricity/documents${qs({ org_id: orgId })}`, { id, account_id: accountId }, 'Could not link the document');
  },

  releaseDocument(orgId: string, id: string, trustSender: boolean) {
    return financeSend('PATCH', `/api/electricity/documents${qs({ org_id: orgId })}`, { id, action: 'release', trust_sender: trustSender }, 'Could not release this document');
  },

  fetchValidations(orgId: string): Promise<ValidationsPayload> {
    return financeGet<ValidationsPayload>(`/api/electricity/validations${qs({ org_id: orgId })}`, 'Could not load the validation queue');
  },

  rerunValidation(orgId: string, billId: string) {
    return financeSend('POST', `/api/electricity/validations${qs({ org_id: orgId })}`, { billId }, 'Validation re-run failed');
  },

  approveValidation(orgId: string, billId: string) {
    return financeSend('PATCH', `/api/electricity/validations${qs({ org_id: orgId })}`, { billId }, 'Sign-off failed');
  },

  fetchDisputes(orgId: string): Promise<DisputesPayload> {
    return financeGet<DisputesPayload>(`/api/electricity/disputes${qs({ organization_id: orgId })}`, 'Could not load disputes');
  },

  openDispute(orgId: string, billId: string, validationId: string | null, reason: string) {
    return financeSend('POST', `/api/electricity/disputes${qs({ organization_id: orgId })}`,
      { bill_id: billId, validation_id: validationId, reason }, 'Could not open the dispute');
  },

  resolveDispute(orgId: string, id: string, resolution: 'accepted' | 'rejected') {
    return financeSend('PATCH', `/api/electricity/disputes${qs({ organization_id: orgId })}`, { id, resolution }, 'Could not resolve the dispute');
  },

  /** Web: multipart { body, files[] } — RN FormData carries the local files. */
  async respondToDispute(disputeId: string, body: string, files: UploadFile[]) {
    const fd = new FormData();
    fd.append('body', body);
    files.forEach((f) => fd.append('files', { uri: f.uri, name: f.name, type: f.mimeType } as any));
    const send = async (refresh: boolean) => {
      const token = await getSupabaseToken(refresh);
      return fetch(`${FINANCE_SERVER_URL}/api/electricity/disputes/${encodeURIComponent(disputeId)}/respond`, {
        method: 'POST',
        body: fd,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
    };
    let res = await send(false);
    if (res.status === 401) res = await send(true);
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new FinanceError(payload?.error || 'Could not send the response', res.status, payload);
    return payload;
  },

  explain(orgId: string, subject: { billId?: string; reconciliationMonth?: string }): Promise<ExplainResult> {
    return financeSend<ExplainResult>('POST', '/api/electricity/tracker/explain', {
      org_id: orgId, bill_id: subject.billId, reconciliation_month: subject.reconciliationMonth,
    }, 'Could not fetch the explanation');
  },

  /** Open a file in the private electricity-bills bucket (web electricityFileUrl). */
  async openStoredFile(orgId: string, storagePath: string, fileName: string, mimeType?: string | null) {
    const uri = await financeDownload(`/api/electricity/files${qs({ path: storagePath, org_id: orgId })}`, fileName || 'electricity-file');
    if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
    await Sharing.shareAsync(uri, { mimeType: mimeType || undefined, dialogTitle: fileName });
  },

  /** Web: GET /api/electricity/report → Chromium PDF. Mobile: same HTML, printed on the phone. */
  async downloadMonthlyReport(orgId: string, month: string): Promise<'pdf' | 'html'> {
    const res = await financeGet<{ provisioned: boolean; html?: string; error?: string }>(
      `/api/electricity/report${qs({ org_id: orgId, month })}`, 'Could not build the report');
    if (!res.provisioned || !res.html) throw new FinanceError(res.error || 'Electricity module not provisioned');
    return shareHtmlAsLandscapePdf(res.html, `electricity-report-${month}`);
  },
};
