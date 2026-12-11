/**
 * Snag Intake API + file picking (web: frontend/components/snags/*).
 *
 * Server routes (mobile server, ports of the web routes):
 *   GET  /api/tickets/bulk-import?propertyId=   → { canImport }
 *   POST /api/tickets/bulk-import  (multipart)   → preview / import
 *   PATCH /api/tickets/:id/override              → move to another department
 *   POST /api/tickets/bulk-assign                → intelligent auto-assignment
 *   POST /api/tickets/batch-assign               → manual assignment
 *
 * The phone can't parse .xlsx, so the file goes to the server for the preview and
 * again for the import (same as web, which re-uploads the File on confirm).
 * File picking copies the expo-file-system File.pickFileAsync pattern of the other
 * import modals (components/water/serverFile.ts).
 */
import { File } from 'expo-file-system';
import { serverApi, ServerApiError } from '@/lib/serverApi';
import { getSupabaseToken } from '@/utils/supabase/mobile-auth';

const MOBILE_SERVER_URL = process.env.EXPO_PUBLIC_MOBILE_SERVER_URL ?? 'http://192.168.31.236:3000';

export const SNAG_MAX_BYTES = 5 * 1024 * 1024;

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type SkillGroupCode = 'technical' | 'plumbing' | 'soft_services' | 'vendor';

/** Web dashboard columns, same order and titles. */
export const SKILL_COLUMNS: { key: SkillGroupCode; title: string; color: string }[] = [
  { key: 'technical', title: 'Technical', color: '#3B82F6' },
  { key: 'plumbing', title: 'Plumbing', color: '#06B6D4' },
  { key: 'soft_services', title: 'Soft Services', color: '#A855F7' },
  { key: 'vendor', title: 'Vendor', color: '#F59E0B' },
];

export function skillColor(code?: string | null): string {
  return SKILL_COLUMNS.find((c) => c.key === code)?.color ?? '#94A3B8';
}

export function skillTitle(code?: string | null): string {
  return SKILL_COLUMNS.find((c) => c.key === code)?.title ?? (code ? code.replace(/_/g, ' ') : 'Unclassified');
}

export interface SnagRow {
  rowNum?: number;
  issue_description: string;
  issue_date: string;
  skill_group?: string;
  issue_code?: string | null;
  confidence?: string;
  isValid?: boolean;
  validationErrors?: string[];
}

export interface SnagPreview {
  totalRows: number;
  validRows: number;
  invalidRows: number;
  rows: SnagRow[];
  errors: string[];
}

export interface IntakeTicket {
  id: string;
  ticket_number: string | null;
  title: string;
  description: string;
  status: string;
  priority: string;
  skill_group_code: string | null;
  assigned_to: string | null;
  assignee_name: string | null;
  issue_date: string | null;
}

export interface ImportResult {
  success: boolean;
  importBatchId: string | null;
  ticketsCreated: number;
  assignmentSummary: { total: number; assigned: number; unassigned: number; errors: number } | null;
  tickets: IntakeTicket[];
}

export interface BulkAssignResult {
  success: boolean;
  summary: { total: number; assigned: number; unassigned: number; errors: number };
  results: { ticketId: string; assignedTo: string | null; status: string; error?: string }[];
  assignees: Record<string, string>;
}

export interface PickedSnagFile {
  uri: string;
  name: string;
  mimeType: string;
  size: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────────────────────────────────────

/** Error whose message is the server's `{ error }` text, with the HTTP status kept. */
export class IntakeError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'IntakeError';
    this.status = status;
  }
}

function errorFromBody(text: string, fallback: string): string {
  if (!text) return fallback;
  try {
    const parsed = JSON.parse(text);
    return parsed?.error || parsed?.message || fallback;
  } catch {
    return text.length < 200 ? text : fallback;
  }
}

function toIntakeError(err: unknown, fallback: string): IntakeError {
  if (err instanceof IntakeError) return err;
  if (err instanceof ServerApiError) {
    const m = err.message.match(/^Server error \d+:\s*([\s\S]*)$/);
    return new IntakeError(m ? errorFromBody(m[1], fallback) : fallback, err.statusCode);
  }
  return new IntakeError((err as any)?.message || fallback);
}

// ─────────────────────────────────────────────────────────────────────────────
// File picking + multipart upload
// ─────────────────────────────────────────────────────────────────────────────

const EXT_TO_MIME: Record<string, string> = {
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
};

/**
 * System file picker (File.pickFileAsync), CSV / Excel only. Resolves null when
 * cancelled; throws with a readable message for a wrong type or a big file.
 */
export async function pickSnagFile(): Promise<PickedSnagFile | null> {
  // expo-file-system 58: pickFileAsync() resolves { result, canceled } (a
  // cancel resolves { result: null, canceled: true } instead of throwing).
  let file: File | undefined;
  try {
    const r = await File.pickFileAsync();
    if (r.canceled || !r.result) return null;
    const picked = r.result as File | File[];
    file = Array.isArray(picked) ? picked[0] : picked;
  } catch (err: any) {
    const msg = String(err?.message || err?.code || err || '').toLowerCase();
    if (msg.includes('cancel')) return null;
    throw new Error('Could not open the file picker');
  }
  if (!file) return null;

  let name = '';
  let type = '';
  let size = 0;
  try { name = decodeURIComponent(file.name || ''); } catch { name = file.name || ''; }
  try { type = (file.type || '').toLowerCase(); } catch { type = ''; }
  try { size = file.size || 0; } catch { size = 0; }

  const allowed = Object.keys(EXT_TO_MIME);
  const nameExt = (name.includes('.') ? name.split('.').pop() : '')?.toLowerCase() || '';
  const mimeExt = allowed.find((k) => EXT_TO_MIME[k] === type) || '';
  const ext = allowed.includes(nameExt) ? nameExt : mimeExt || nameExt;

  // Web: 'Invalid file type. Please upload a CSV or Excel file.'
  if (!allowed.includes(ext)) throw new Error('Invalid file type. Please upload a CSV or Excel file.');
  if (size > SNAG_MAX_BYTES) throw new Error('File is too large (max 5 MB)');

  // The server picks the parser by extension, so the upload name must carry it.
  const baseName = name && nameExt === ext ? name : `${(name || 'snags').replace(/\.[^.]*$/, '')}.${ext}`;
  return { uri: file.uri, name: baseName.replace(/[\\/:]/g, '_'), mimeType: EXT_TO_MIME[ext], size };
}

async function uploadSnagFile(file: PickedSnagFile, fields: Record<string, string>, fallback: string): Promise<any> {
  const send = async (forceRefresh: boolean) => {
    const token = await getSupabaseToken(forceRefresh);
    const form = new FormData();
    Object.entries(fields).forEach(([k, v]) => form.append(k, v));
    form.append('file', { uri: file.uri, name: file.name, type: file.mimeType } as any);
    return fetch(`${MOBILE_SERVER_URL}/api/tickets/bulk-import`, {
      method: 'POST',
      body: form,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  };
  let res = await send(false);
  if (res.status === 401) res = await send(true);
  const text = await res.text().catch(() => '');
  if (!res.ok) throw new IntakeError(errorFromBody(text, fallback), res.status);
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new IntakeError(fallback, res.status);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Calls
// ─────────────────────────────────────────────────────────────────────────────

export async function getIntakeCapability(propertyId: string): Promise<{ canImport: boolean }> {
  try {
    const res = (await serverApi.request(
      `/api/tickets/bulk-import?propertyId=${encodeURIComponent(propertyId)}`,
      'GET',
    )) as { canImport?: boolean };
    return { canImport: !!res?.canImport };
  } catch (err) {
    throw toIntakeError(err, "Couldn't check your access.");
  }
}

/** Upload for preview only (web confirmImport 'false'). Nothing is written. */
export async function previewSnagFile(propertyId: string, file: PickedSnagFile): Promise<SnagPreview> {
  const data = await uploadSnagFile(file, { propertyId, confirmImport: 'false' }, 'Upload failed');
  return {
    totalRows: Number(data?.totalRows) || 0,
    validRows: Number(data?.validRows) || 0,
    invalidRows: Number(data?.invalidRows) || 0,
    rows: Array.isArray(data?.rows) ? data.rows : [],
    errors: Array.isArray(data?.errors) ? data.errors : [],
  };
}

/** Re-upload with confirmImport 'true': creates the tickets and auto-assigns them. */
export async function importSnagFile(propertyId: string, file: PickedSnagFile): Promise<ImportResult> {
  const data = await uploadSnagFile(file, { propertyId, confirmImport: 'true' }, 'Import failed');
  return {
    success: !!data?.success,
    importBatchId: data?.importBatchId ?? null,
    ticketsCreated: Number(data?.ticketsCreated) || 0,
    assignmentSummary: data?.assignmentSummary ?? null,
    tickets: Array.isArray(data?.tickets) ? data.tickets : [],
  };
}

export async function overrideSkillGroup(ticketId: string, skillGroupCode: SkillGroupCode): Promise<void> {
  try {
    await serverApi.request(`/api/tickets/${ticketId}/override`, 'PATCH', { skill_group_code: skillGroupCode });
  } catch (err) {
    throw toIntakeError(err, "Couldn't move the ticket.");
  }
}

export interface SnagAssignee {
  id: string;
  full_name: string | null;
  team?: string | null;
  is_checked_in?: boolean;
  skill_group_id?: string | null;
  skill_group_name?: string | null;
}

export async function getAssignmentCandidates(propertyId: string) {
  const { data, error } = await serverApi.get<{
    mstGroups?: { mst: SnagAssignee }[];
    viewer?: { canAssign?: boolean };
  }>('/api/tickets/flow', { property_id: propertyId });
  if (error || !data) {
    const message = error?.message.replace(/^Server error \d+:\s*/, '') ?? '';
    throw new IntakeError(errorFromBody(message, "Couldn't load the team."));
  }
  // The route also returns existing assignees outside the active team without a skill_group_name field.
  const candidates = (data.mstGroups ?? []).map(({ mst }) => mst)
    .filter((member) => !!member?.id && 'skill_group_name' in member)
    .sort((a, b) =>
      Number(!!b.is_checked_in) - Number(!!a.is_checked_in) ||
      (a.full_name ?? '').localeCompare(b.full_name ?? '')
    );
  return { candidates, canAssign: data.viewer?.canAssign === true };
}

/** Assign up to 100 tickets per request using the assignee's skill group. */
export async function assignToMember(
  ticketIds: string[],
  memberId: string,
): Promise<{ updated: string[]; failures: { ticket_id: string; error: string }[] }> {
  const updated: string[] = [];
  const failures: { ticket_id: string; error: string }[] = [];
  for (let i = 0; i < ticketIds.length; i += 100) {
    const chunk = ticketIds.slice(i, i + 100);
    try {
      const res = (await serverApi.request('/api/tickets/batch-assign', 'POST', {
        assignments: chunk.map((id) => ({ ticket_id: id, assigned_to: memberId })),
      })) as { failures?: { ticket_id: string; error: string }[] };
      const failed = new Set((res?.failures || []).map((f) => f.ticket_id));
      (res?.failures || []).forEach((f) => failures.push(f));
      chunk.forEach((id) => { if (!failed.has(id)) updated.push(id); });
    } catch (err) {
      if (updated.length === 0 && i === 0 && ticketIds.length <= 100) throw toIntakeError(err, 'Assignment failed');
      const e = toIntakeError(err, 'Assignment failed');
      chunk.forEach((id) => failures.push({ ticket_id: id, error: e.message }));
    }
  }
  return { updated, failures };
}

export async function bulkAutoAssign(propertyId: string, ticketIds: string[]): Promise<BulkAssignResult> {
  try {
    const res = (await serverApi.request('/api/tickets/bulk-assign', 'POST', {
      ticket_ids: ticketIds,
      property_id: propertyId,
    })) as BulkAssignResult;
    return {
      success: !!res?.success,
      summary: res?.summary ?? { total: 0, assigned: 0, unassigned: 0, errors: 0 },
      results: Array.isArray(res?.results) ? res.results : [],
      assignees: res?.assignees ?? {},
    };
  } catch (err) {
    throw toIntakeError(err, 'Assignment failed');
  }
}
