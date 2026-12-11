/**
 * Safety for bulk-replacing / clearing a property's PPM schedules. Port of saas_one
 * backend/lib/ppm/scheduleGuard.ts (parity audit 2026-11-22: mobile deleted everything, ignored a failed
 * delete and had no backup or audit). Same audit_logs rows as web, so a backup taken here can be restored the
 * same way.
 */
import { createAdminClient } from "@/lib/supabase/admin";

export interface PpmScheduleSummary {
  total: number;
  done: number;
  pending: number;
  postponed: number;
  skipped: number;
  with_attachments: number;
}

export function summarizePpmRows(rows: Record<string, any>[]): PpmScheduleSummary {
  let done = 0;
  let pending = 0;
  let postponed = 0;
  let skipped = 0;
  let withAttachments = 0;
  for (const r of rows) {
    if (r.status === "done") done++;
    else if (r.status === "postponed") postponed++;
    else if (r.status === "skipped") skipped++;
    else pending++;
    const hasAttachmentsObj = r.attachments && typeof r.attachments === "object" && Object.keys(r.attachments).length > 0;
    const hasPhotos = Array.isArray(r.completion_photos) && r.completion_photos.length > 0;
    if (hasAttachmentsObj || hasPhotos || r.completion_doc_url || r.invoice_url) withAttachments++;
  }
  return { total: rows.length, done, pending, postponed, skipped, with_attachments: withAttachments };
}

/** All current rows for a property (paged, so >1,000 rows are never cut off). */
export async function fetchPropertySchedulesSnapshot(organizationId: string, propertyId: string): Promise<Record<string, any>[]> {
  const admin = createAdminClient();
  const all: Record<string, any>[] = [];
  const pageSize = 1000;
  let from = 0;
  while (true) {
    const { data, error } = await admin
      .from("ppm_schedules")
      .select("*")
      .eq("organization_id", organizationId)
      .eq("property_id", propertyId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw new Error(`Snapshot fetch failed: ${error.message}`);
    if (!data || data.length === 0) break;
    all.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return all;
}

/** Full recovery copy in audit_logs; the caller must stop if this fails. */
export async function writePpmBackupSnapshot(params: {
  eventBy: string;
  organizationId: string;
  propertyId: string;
  triggerAction: "ppm_schedules.cleared" | "ppm_schedules.replaced";
  rows: Record<string, any>[];
}): Promise<{ ok: boolean; backupLogId?: number | string | null; error?: string }> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("audit_logs")
    .insert({
      event_by: params.eventBy,
      object_type: "ppm_schedules_backup",
      object_id: params.propertyId,
      action: "ppm_schedules.backup_snapshot",
      payload: {
        organization_id: params.organizationId,
        property_id: params.propertyId,
        trigger_action: params.triggerAction,
        summary: summarizePpmRows(params.rows),
        rows: params.rows,
      },
    })
    .select("id")
    .single();
  if (error) return { ok: false, error: error.message };
  return { ok: true, backupLogId: (data as any)?.id ?? null };
}

/** Undo a failed replacement: remove partial new rows and put the backup back. */
export async function restorePpmBackupRows(organizationId: string, propertyId: string, backupRows: Record<string, any>[]): Promise<{ ok: boolean; error?: string }> {
  const admin = createAdminClient();
  const { error: cleanupError } = await admin.from("ppm_schedules").delete().eq("organization_id", organizationId).eq("property_id", propertyId);
  if (cleanupError) return { ok: false, error: cleanupError.message };
  const BATCH = 200;
  for (let i = 0; i < backupRows.length; i += BATCH) {
    const { error } = await admin.from("ppm_schedules").insert(backupRows.slice(i, i + BATCH));
    if (error) return { ok: false, error: error.message };
  }
  return { ok: true };
}

/** Summary row in audit_logs (web logAudit shape). Never throws. */
export async function auditPpmBulkAction(params: {
  eventBy: string;
  propertyId: string;
  action: "ppm_schedules.cleared" | "ppm_schedules.replaced" | "ppm_schedules.upload_rollback";
  payload: Record<string, unknown>;
}): Promise<void> {
  try {
    const admin = createAdminClient();
    await admin.from("audit_logs").insert({
      event_by: params.eventBy,
      object_type: "ppm_schedules",
      object_id: params.propertyId,
      action: params.action,
      payload: params.payload,
    });
  } catch (e) {
    console.error("[ppm] audit failed:", e);
  }
}
