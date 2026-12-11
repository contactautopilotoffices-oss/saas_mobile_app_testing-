/**
 * Reports: API helpers and export utilities (CSV / PDF share) for the property
 * Reports screens. Mirrors web saas_one:
 *   app/property/[propertyId]/reports/requests/page.tsx
 *   app/property/[propertyId]/reports/[importId]/page.tsx
 *   frontend/components/shared/ExecutiveSummaryPanel.tsx
 *   frontend/components/snags/ImportReportsView.tsx
 *   frontend/components/dashboard/AppUsageReport.tsx
 *   frontend/components/reports/PropertyOverviewReport.tsx
 *
 * Web builds PDFs in the browser with jspdf/html2canvas; here the report is rendered
 * as HTML, turned into a PDF with react-native-html-to-pdf and handed to the share sheet.
 */
import { NativeModules, Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as ImageManipulator from 'expo-image-manipulator';
import { apiFetch, SnagTicket } from '@/utils/api/mobileApi';
import { resolveStorageUrl } from '@/lib/storageUrl';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type RequestsFilter = 'all' | 'open' | 'pending_validation' | 'internal' | 'external';

export interface ReportTicket extends SnagTicket {
  internal: boolean;
}

export interface RequestsReport {
  success: boolean;
  month: { value: string; label: string };
  property: { id?: string; name: string; code: string; address?: string };
  kpis: {
    totalSnags: number;
    closedSnags: number;
    openSnags: number;
    pendingValidationCount?: number;
    isValidationEnabled?: boolean;
    closureRate: number;
  };
  charts: {
    floor: { labels: string[]; data: number[] };
    department: { labels: string[]; open: number[]; closed: number[] };
  };
  tickets: ReportTicket[];
}

export type RequestsPeriod =
  | { mode: 'month'; month: string }
  | { mode: 'custom'; startDate: string; endDate: string };

export interface MonthStats {
  label: string;
  shortLabel: string;
  yearMonth: string;
  total: number;
  closed: number;
  open: number;
  pending: number;
  rate: number;
  topCategories: { name: string; count: number }[];
}

export interface ExecutiveRange {
  startMonth: string;
  endMonth: string;
  label: string;
  includeInternal: boolean;
  allTimeTotal: number;
  months: MonthStats[];
  period: {
    total: number;
    closed: number;
    open: number;
    pending: number;
    rate: number;
    topCategories: { name: string; count: number }[];
    daily: number[];
  };
  latest: MonthStats | null;
  floorChart: { labels: string[]; series: { label: string; data: number[]; color: string }[] };
}

export interface ExecutiveSummary {
  property: { id: string; name: string; code: string };
  range: ExecutiveRange;
}

export type SnagImportStatus = 'pending' | 'processing' | 'completed' | 'failed';

export interface SnagImportRow {
  id: string;
  property_id: string;
  filename: string;
  total_rows: number;
  valid_rows: number;
  error_rows: number | null;
  status: SnagImportStatus | null;
  created_at: string;
  completed_at: string | null;
  imported_by: string | null;
  importer: { full_name: string; email: string };
}

export interface SnagImportsPage {
  imports: SnagImportRow[];
  total: number;
  offset: number;
  limit: number;
  summary: { totalImports: number; snagsLoaded: number; completed: number; failed: number };
}

export interface SnagExportRows {
  imports: { id: string; filename: string; created_at: string; status: string | null }[];
  tickets: {
    id: string; title: string; description: string | null; category: string | null; status: string;
    priority: string; floor_number: number | null; location: string | null; created_at: string;
    import_batch_id: string; assigneeName: string | null;
  }[];
}

export interface ReportCapabilities {
  organizationId: string | null;
  canViewAppUsage: boolean;
  canAssignSpoc: boolean;
  canSendWhatsAppSummary: boolean;
  canDeleteSnagImports: boolean;
}

export type Cadence = 'scheduled' | 'daily' | 'weekly' | 'monthly';
export interface UsageSpoc { userId: string; name: string; active: boolean }
export interface UsageCell {
  actions: number; pct: number | null; done?: number | null; expected?: number | null; detail: string;
  spoc?: UsageSpoc | null; lastEntry?: { userId: string | null; name: string | null; at: string } | null;
}
export interface UsageUser {
  userId: string; name: string; email: string | null; role: string | null; propertyId: string | null;
  byModule: Record<string, number>; total: number; activeDays: number; lastActive: string | null;
}
export interface AppUsageReportData {
  organizationId: string;
  range: { from: string; to: string; days: number; weeks: number; months: number };
  properties: { id: string; name: string }[];
  capexHidden?: string[];
  modules: { key: string; label: string; cadence: Cadence }[];
  cells: Record<string, Record<string, UsageCell>>;
  orgWide: { key: string; label: string; actions: number; users: number | null; available: boolean }[];
  users: UsageUser[];
  daily: { date: string; activeUsers: number; actions: number }[];
  members?: Record<string, { userId: string; name: string; role: string }[]>;
  spocsAvailable?: boolean;
  unavailable: string[];
  truncated: string[];
  generatedAt: string;
}

// Property Overview report (web PropertyOverviewReport.tsx, GET /api/reports/property-overview)
export type OverviewCount = { name: string; count: number };
export type OverviewSection<T> = ({ available: true; truncated?: boolean } & T) | { available: false; reason: string };
export type OverviewMetricUnit = 'pct' | 'count' | 'inr' | 'hours' | 'units' | 'days';
export interface OverviewComparativeMetric { key: string; label: string; module: string; unit: OverviewMetricUnit; higherIsBetter: boolean }
export interface PropertyOverviewReport {
  scope: 'property' | 'organization';
  property: { id: string; name: string; code: string | null; address: string | null; city: string | null; is_active: boolean | null };
  properties: { id: string; name: string; city: string | null }[];
  /** Per-property figures, only in organisation scope. */
  comparative: { metrics: OverviewComparativeMetric[]; values: Record<string, Record<string, number | null>> } | null;
  range: { from: string; to: string; days: number };
  generated_at: string;
  sections: {
    tickets: OverviewSection<{
      total: number; open: number; closed: number; pending_validation: number; internal: number; open_now: number;
      sla_breached: number; closure_rate: number | null; avg_resolution_hours: number | null;
      by_category: OverviewCount[]; by_priority: OverviewCount[]; by_status: OverviewCount[]; by_floor: OverviewCount[];
      daily: { date: string; raised: number; closed: number }[];
      heatmap: number[][]; resolution_buckets: OverviewCount[];
    }>;
    guest_requests: OverviewSection<{ total: number; pending: number; in_progress: number; resolved: number; by_category: OverviewCount[] }>;
    sop: OverviewSection<{ scheduled: number; completed: number; late: number; missed: number; pending: number; completion_rate: number | null; templates: number; daily: { date: string; on_time: number; late: number; missed: number; pending: number }[] }>;
    ppm: OverviewSection<{ total: number; done: number; pending: number; postponed: number; skipped: number; compliance: number | null; overdue_now: number; by_system: { name: string; total: number; done: number }[] }>;
    electricity: OverviewSection<{ readings: number; days_logged: number; days_in_range: number; meters: number; units: number; cost: number; unit_label: string; daily: { date: string; units: number; cost: number }[]; by_meter: { name: string; units: number; cost: number }[] }>;
    diesel: OverviewSection<{ readings: number; days_logged: number; days_in_range: number; litres: number; cost: number; daily: { date: string; litres: number; cost: number }[]; by_generator: { name: string; litres: number; cost: number }[] }>;
    water: OverviewSection<{ sources: number; readings: number; days_logged: number; days_in_range: number; quantity: number; cost: number; daily: { date: string; quantity: number; cost: number }[]; by_source: { name: string; quantity: number; cost: number }[] }>;
    stock: OverviewSection<{ items: number; low_stock: number; low_stock_items: { name: string; quantity: number; min: number }[]; movements: number; added: number; removed: number; days_with_movement: number; daily: { date: string; added: number; removed: number }[] }>;
    assets: OverviewSection<{ total: number; active: number; under_repair: number; inactive: number; warranty_expiring_90d: number; amc_required: number; purchase_value: number; events_in_range: number; by_category: OverviewCount[] }>;
    amc: OverviewSection<{ total: number; active: number; expired: number; expiring_60d: number; total_value: number; expiring_list: { system: string; vendor: string; ends: string }[] }>;
    visitors: OverviewSection<{ total: number; checked_in: number; checked_out: number; per_day: number; daily: { date: string; visitors: number }[]; by_weekday: number[] }>;
    meeting_rooms: OverviewSection<{ rooms: number; bookings: number; confirmed: number; cancelled: number; hours_booked: number; by_status: OverviewCount[]; daily: { date: string; bookings: number; hours: number }[]; by_room: { name: string; bookings: number; hours: number }[] }>;
    petty_cash: OverviewSection<{ requests: number; requested_amount: number; approved_amount: number; paid_amount: number; pending_approval: number; rejected: number; closed: number; by_status: OverviewCount[] }>;
    procurement: OverviewSection<{ requests: number; pending: number; approved: number; delivered: number; rejected: number; total_amount: number; by_status: OverviewCount[] }>;
    requisitions: OverviewSection<{ months_in_range: number; expected?: number; submitted: number; acknowledged: number; missing_months: string[] }>;
    roster: OverviewSection<{ shifts: number; staff_rostered: number; reliever_shifts: number; days_covered: number; days_in_range: number }>;
    tasks: OverviewSection<{ total: number; completed: number; in_progress: number; pending: number; completion_rate: number | null }>;
    audit: OverviewSection<{ items: number; compliant: number; pending_review: number; missing: number; not_applicable: number; compliance: number | null }>;
    team: OverviewSection<{ members: number; by_role: OverviewCount[] }>;
  };
}

export interface WhatsAppSummaryResult {
  success: boolean;
  recipients: number;
  sent: number;
  failed: number;
  open_tickets: number;
  pending_validation: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// API
// ─────────────────────────────────────────────────────────────────────────────

/** apiFetch throws "API 403: {json}"; pull the server's own `error` text out of that. */
export function reportErrorMessage(err: unknown, fallback = 'Something went wrong'): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  const match = raw.match(/^API \d+:\s*([\s\S]*)$/);
  const body = match ? match[1] : raw;
  try {
    const parsed = JSON.parse(body);
    if (parsed && typeof parsed.error === 'string') return parsed.error;
  } catch { /* not JSON */ }
  return body || fallback;
}

export function getRequestsReportForPeriod(propertyId: string, period: RequestsPeriod): Promise<RequestsReport> {
  const params = new URLSearchParams({ propertyId });
  if (period.mode === 'custom') {
    params.set('startDate', period.startDate);
    params.set('endDate', period.endDate);
  } else {
    params.set('month', period.month);
  }
  return apiFetch<RequestsReport>(`/api/reports/requests-report?${params.toString()}`);
}

export function getExecutiveSummaryRange(
  propertyId: string, startMonth: string, endMonth: string, includeInternal: boolean,
): Promise<ExecutiveSummary> {
  const params = new URLSearchParams({ propertyId, startMonth, endMonth, includeInternal: String(includeInternal) });
  return apiFetch<ExecutiveSummary>(`/api/reports/executive-summary?${params.toString()}`);
}

export function listSnagImports(propertyId: string, status: string, offset: number, limit = 20): Promise<SnagImportsPage> {
  const params = new URLSearchParams({ propertyId, status, offset: String(offset), limit: String(limit) });
  return apiFetch<SnagImportsPage>(`/api/reports/snag-imports?${params.toString()}`);
}

export function getSnagExportRows(propertyId: string, scope: { importId: string } | { status: string }): Promise<SnagExportRows> {
  const params = new URLSearchParams({ propertyId });
  if ('importId' in scope) params.set('importId', scope.importId);
  else params.set('status', scope.status);
  return apiFetch<SnagExportRows>(`/api/reports/snag-imports/export?${params.toString()}`);
}

export function deleteSnagImport(importId: string): Promise<{ success: boolean }> {
  return apiFetch<{ success: boolean }>(`/api/reports/snag-report/${importId}`, { method: 'DELETE' });
}

export function getReportCapabilities(propertyId: string): Promise<ReportCapabilities> {
  return apiFetch<ReportCapabilities>(`/api/reports/capabilities?propertyId=${encodeURIComponent(propertyId)}`);
}

export function getAppUsageReport(orgId: string, from: string, to: string): Promise<AppUsageReportData> {
  const params = new URLSearchParams({ orgId, from, to });
  return apiFetch<AppUsageReportData>(`/api/reports/app-usage?${params.toString()}`);
}

/**
 * Web PropertyOverviewReport load(): one property (`propertyId`) or every active property of
 * the organisation (`orgId`). `fresh` skips the server's two-minute cache (web Refresh button).
 */
export function getPropertyOverviewReport(
  scope: { propertyId: string } | { orgId: string }, from: string, to: string, fresh = false,
): Promise<PropertyOverviewReport> {
  const params = new URLSearchParams('propertyId' in scope ? { propertyId: scope.propertyId } : { orgId: scope.orgId });
  params.set('from', from);
  params.set('to', to);
  if (fresh) params.set('fresh', '1');
  return apiFetch<PropertyOverviewReport>(`/api/reports/property-overview?${params.toString()}`);
}

export function assignAppUsageSpoc(
  orgId: string, propertyId: string, moduleKey: string, userId: string | null,
): Promise<{ ok: boolean; spoc: UsageSpoc | null }> {
  return apiFetch(`/api/reports/app-usage/spoc`, {
    method: 'POST',
    body: JSON.stringify({ orgId, propertyId, moduleKey, userId }),
  });
}

export function sendWhatsAppSummary(propertyId: string, organizationId?: string | null): Promise<WhatsAppSummaryResult> {
  return apiFetch<WhatsAppSummaryResult>(`/api/reports/send-whatsapp-summary`, {
    method: 'POST',
    body: JSON.stringify({ propertyId, organizationId: organizationId || undefined }),
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Requests filters (web requests/page.tsx:1175-1197)
// ─────────────────────────────────────────────────────────────────────────────

export const FILTER_LABEL: Record<RequestsFilter, string> = {
  all: 'All Tickets',
  open: 'Open & In Progress',
  pending_validation: 'Pending Validation',
  internal: 'Internal Tickets',
  external: 'Client Tickets',
};

export function filterTickets<T extends { status: string; internal?: boolean | null }>(tickets: T[], filter: RequestsFilter): T[] {
  return tickets.filter(t => {
    if (filter === 'open') return !['closed', 'resolved', 'pending_validation'].includes(t.status);
    if (filter === 'pending_validation') return t.status === 'pending_validation';
    if (filter === 'internal') return t.internal === true;
    if (filter === 'external') return t.internal === false || t.internal === null || t.internal === undefined;
    return true;
  });
}

/** KPIs recomputed from the filtered tickets, like web's filtTotal/filtClosed/... */
export function ticketKpis(tickets: { status: string }[]) {
  const total = tickets.length;
  const closed = tickets.filter(t => t.status === 'closed' || t.status === 'resolved').length;
  const pending = tickets.filter(t => t.status === 'pending_validation').length;
  const open = tickets.filter(t => !['closed', 'resolved', 'pending_validation'].includes(t.status)).length;
  const rate = total > 0 ? ((closed / total) * 100).toFixed(1) : '0';
  return { total, closed, open, pending, rate };
}

// ─────────────────────────────────────────────────────────────────────────────
// Formatting (same output as web)
// ─────────────────────────────────────────────────────────────────────────────

export function formatReportDate(value: string | null | undefined): string {
  if (!value) return '-';
  const d = new Date(value);
  if (isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatReportTime(value: string | null | undefined): string {
  if (!value) return '-';
  const d = new Date(value);
  if (isNaN(d.getTime())) return '-';
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: true });
}

export function formatReportDateTime(value: string | null | undefined): string {
  if (!value) return '-';
  const d = new Date(value);
  if (isNaN(d.getTime())) return '-';
  const dateStr = d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const timeStr = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: true });
  return `${dateStr} ${timeStr.toUpperCase()}`;
}

export function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Web buildPdfFileName: PropertyName_Status_Period_Report.pdf */
export function buildRequestsFileName(propertyName: string, filter: RequestsFilter, period: RequestsPeriod, suffix?: string): string {
  const propertyPart = (propertyName || 'Property').trim().replace(/\s+/g, '_');
  const statusPart = filter === 'open' ? 'Open_WIP_Ticket'
    : filter === 'pending_validation' ? 'Needs_Review'
      : filter === 'internal' ? 'Internal'
        : filter === 'external' ? 'Client'
          : 'All_Tickets';
  const periodPart = period.mode === 'custom'
    ? `${period.startDate}_to_${period.endDate}`
    : (() => {
      const [y, m] = period.month.split('-');
      return new Date(Number(y), Number(m) - 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' }).replace(' ', '_');
    })();
  return `${propertyPart}_${statusPart}_${periodPart}${suffix ? `_${suffix}` : ''}_Report.pdf`;
}

// ─────────────────────────────────────────────────────────────────────────────
// CSV
// ─────────────────────────────────────────────────────────────────────────────

/** Web writes every cell as "value"; inner quotes are doubled here so the file stays valid. */
export function toCsv(headers: string[], rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [headers.join(','), ...rows.map(r => r.map(cell).join(','))].join('\n');
}

/** Web requests/snag report CSV columns (requests/page.tsx handleExportCSV). */
export function ticketsReportCsv(tickets: SnagTicket[]): string {
  const headers = ['ticket id', 'title', 'description', 'category', 'floor', 'location', 'status', 'priority', 'raised by', 'assigned person', 'raised date & time', 'closure date & time'];
  const rows = tickets.map(t => [
    t.ticketNumberDisplay, t.title, t.description?.replace(/,/g, ';') || '',
    t.category, t.floorLabel, t.location || '-', t.status, t.priority,
    t.spocName || 'Unknown', t.assigneeName || 'Unassigned',
    formatReportDateTime(t.reportedDate), formatReportDateTime(t.closedDate),
  ]);
  return toCsv(headers, rows);
}

export async function shareCsv(fileName: string, csv: string): Promise<void> {
  const file = new File(Paths.cache, fileName);
  if (file.exists) file.delete();
  file.create();
  file.write(csv);
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, { mimeType: 'text/csv', dialogTitle: fileName, UTI: 'public.comma-separated-values-text' });
  } else {
    throw new Error('Sharing is not available on this device');
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// PDF
// ─────────────────────────────────────────────────────────────────────────────

const RNHTMLtoPDF: { convert?: (o: Record<string, unknown>) => Promise<{ filePath?: string }> } | undefined =
  (NativeModules as any).RNHTMLtoPDF;

/**
 * Renders the report HTML to a PDF and opens the share sheet. When the native PDF
 * module is not in this build (e.g. Expo Go), the HTML itself is shared so the
 * report can still be opened and printed from a browser.
 */
export async function shareHtmlAsPdf(html: string, fileName: string): Promise<'pdf' | 'html'> {
  const base = fileName.replace(/\.pdf$/i, '').replace(/[^\w.-]+/g, '_');
  if (RNHTMLtoPDF?.convert) {
    const res = await RNHTMLtoPDF.convert({
      html,
      fileName: base,
      directory: Platform.OS === 'ios' ? 'Documents' : undefined,
      base64: false,
      width: 595,
      height: 842,
      padding: 0,
    });
    if (!res?.filePath) throw new Error('Could not create the PDF');
    const uri = res.filePath.startsWith('file://') ? res.filePath : `file://${res.filePath}`;
    if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
    await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: `${base}.pdf`, UTI: 'com.adobe.pdf' });
    return 'pdf';
  }
  const file = new File(Paths.cache, `${base}.html`);
  if (file.exists) file.delete();
  file.create();
  file.write(html);
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
  await Sharing.shareAsync(file.uri, { mimeType: 'text/html', dialogTitle: `${base}.html`, UTI: 'public.html' });
  return 'html';
}

const VIDEO_RE = /\.(mp4|mov|m4v|webm|3gp)(\?|$)/i;

/**
 * Downloads and shrinks a photo to a JPEG data URI (web loadImage: max 1200px, 0.8),
 * so the PDF does not depend on the renderer fetching remote images. Falls back to
 * the remote URL when it cannot be read; videos are left out like web.
 */
export async function photoForPdf(rawUrl: string | null | undefined): Promise<string | null> {
  // Web uploads are stored as relative `/api/storage/...` links; map them to the public object URL.
  const url = resolveStorageUrl(rawUrl);
  if (!url) return null;
  if (VIDEO_RE.test(url)) return null;
  try {
    // Unique per call: the same photo can be both a ticket's before and after image
    const name = `rpt_${Math.abs(hashCode(url))}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.jpg`;
    const dest = new File(Paths.cache, name);
    if (dest.exists) dest.delete();
    const downloaded = await File.downloadFileAsync(url, dest);
    const out = await ImageManipulator.manipulateAsync(downloaded.uri, [{ resize: { width: 1000 } }], {
      compress: 0.7,
      format: ImageManipulator.SaveFormat.JPEG,
      base64: true,
    });
    try { downloaded.delete(); } catch { /* cache file, fine to leave */ }
    return out.base64 ? `data:image/jpeg;base64,${out.base64}` : url;
  } catch {
    return url;
  }
}

/** Resolves photos for many tickets, a few at a time, reporting progress 0-100. */
export async function resolvePhotos(
  tickets: { id: string; beforePhoto: string | null; afterPhoto: string | null }[],
  onProgress?: (pct: number) => void,
  isCancelled?: () => boolean,
): Promise<Record<string, { before: string | null; after: string | null }>> {
  const out: Record<string, { before: string | null; after: string | null }> = {};
  let done = 0;
  const queue = [...tickets];
  const worker = async () => {
    while (queue.length) {
      if (isCancelled?.()) return;
      const t = queue.shift()!;
      const [before, after] = await Promise.all([photoForPdf(t.beforePhoto), photoForPdf(t.afterPhoto)]);
      out[t.id] = { before, after };
      done++;
      onProgress?.(Math.round((done / Math.max(1, tickets.length)) * 100));
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, tickets.length) }, worker));
  return out;
}

function hashCode(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}

export function escapeHtml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
