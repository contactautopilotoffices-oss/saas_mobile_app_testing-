import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { getPropertyOrganizationId } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { auditPpmBulkAction, fetchPropertySchedulesSnapshot, restorePpmBackupRows, summarizePpmRows, writePpmBackupSnapshot } from "@/lib/ppm/scheduleGuard";
import { checkPpmAdminAccess } from "../_lib/ppmAdmin";
import { readFirstSheetRows, parseExcelSerial, type CellValue } from "../_lib/xlsxReader";

/**
 * POST /api/ppm/upload
 * Port of web POST /api/ppm/upload: parses a 52-week PPM Excel file and
 * replaces the property's ppm_schedules with its rows.
 *
 * multipart/form-data: file (.xlsx), property_id
 *
 * Expected Excel format (row 3 = headers, row 4+ = data):
 * Col A: SI No | Col B: System Name | Col C: Details | Col D: Scope of Work
 * Col E: Frequency | Col F: Vendor Name | Col G: Location | Col H: Scope (repeat)
 * Col I: Maker | Col J: Checker
 * Then triplets: Planned Date | Done Date | Remark  (for each month Oct-Sep)
 *
 * Differences from web (deliberate):
 *  - property-scoped: property_id is required and organization_id comes from
 *    the property, never from the client (web takes organization_id from the
 *    form and can wipe a whole organization when property_id is empty);
 *  - admin only (canManageProperty, not a read-only role);
 *  - .xlsx only (read with a built-in OOXML reader; legacy .xls is rejected).
 */

const MONTH_START_COL = 10; // col K
const MONTHS_COUNT = 12;
const MAX_BYTES = 10 * 1024 * 1024;

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json(
        { error: "Expected multipart/form-data with file and property_id" },
        { status: 400 }
      );
    }
    const file = formData.get("file") as File | null;
    const propertyId = (formData.get("property_id") as string | null) || null;

    if (!file || !propertyId) {
      return NextResponse.json({ error: "file and property_id are required" }, { status: 400 });
    }

    const denied = await checkPpmAdminAccess(auth.user.id, propertyId);
    if (denied) return denied;

    const organizationId = await getPropertyOrganizationId(propertyId);
    if (!organizationId) {
      return NextResponse.json({ error: "Property has no organization" }, { status: 400 });
    }

    if (file.size > MAX_BYTES) {
      return NextResponse.json({ error: "File is too large (max 10 MB)" }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    // .xlsx is a zip ("PK"); legacy .xls (OLE2) is not supported here.
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
      return NextResponse.json(
        { error: "Please upload an .xlsx file (Excel 2007 or later)" },
        { status: 400 }
      );
    }

    let rows: CellValue[][];
    try {
      rows = readFirstSheetRows(buffer);
    } catch (err: any) {
      return NextResponse.json(
        { error: `Could not read the Excel file: ${err?.message || "invalid file"}` },
        { status: 400 }
      );
    }

    const records: Record<string, unknown>[] = [];

    for (let r = 3; r < rows.length; r++) {
      const row = rows[r];
      if (!row || (!row[1] && !row[2])) continue; // skip empty rows

      const siNo = row[0] != null ? String(row[0]).trim() : null;
      const systemName = row[1] != null ? String(row[1]).trim() : row[2] ? "" : null;
      const detailName = row[2] != null ? String(row[2]).trim() : null;
      const scopeOfWork = row[3] != null ? String(row[3]).trim() : null;
      const frequency = row[4] != null ? String(row[4]).trim() : "Quarterly";
      const vendorName = row[5] != null ? String(row[5]).trim() : null;
      const location = row[6] != null ? String(row[6]).trim() : null;
      const maker = row[8] != null ? String(row[8]).trim() : null;
      const checker = row[9] != null ? String(row[9]).trim() : null;

      const effectiveSystemName = systemName || detailName;
      if (!effectiveSystemName) continue;

      for (let m = 0; m < MONTHS_COUNT; m++) {
        const colBase = MONTH_START_COL + m * 3;
        const rawPlanned = row[colBase];
        if (!rawPlanned) continue;

        const plannedDate = parseExcelDate(rawPlanned);
        if (!plannedDate) continue;

        const rawDone = row[colBase + 1];
        const doneDate = rawDone ? parseExcelDate(rawDone) : null;
        const remark = row[colBase + 2] ? String(row[colBase + 2]).trim() : null;

        let status = "pending";
        if (doneDate) status = "done";
        else if (remark?.toLowerCase().includes("postponed")) status = "postponed";

        records.push({
          organization_id: organizationId,
          property_id: propertyId,
          si_no: siNo,
          system_name: effectiveSystemName,
          detail_name: detailName,
          scope_of_work: scopeOfWork,
          frequency,
          vendor_name: vendorName,
          location,
          maker,
          checker,
          planned_date: plannedDate,
          done_date: doneDate,
          remark,
          status,
        });
      }
    }

    if (records.length === 0) {
      return NextResponse.json({ error: "No valid PPM records found in the file" }, { status: 400 });
    }

    // Web scheduleGuard (parity audit 2026-11-22): back up the current schedules, stop if the backup or the
    // delete fails, restore them if any insert fails, and write the audit trail.
    const eventBy = auth.user.id;
    const existingRows = await fetchPropertySchedulesSnapshot(organizationId, propertyId);
    const previousSummary = summarizePpmRows(existingRows);
    let backupLogId: number | string | null = null;
    if (existingRows.length > 0) {
      const backup = await writePpmBackupSnapshot({ eventBy, organizationId, propertyId, triggerAction: "ppm_schedules.replaced", rows: existingRows });
      if (!backup.ok) {
        console.error("[saas-mobile-server] ppm upload backup failed:", backup.error);
        return NextResponse.json({ error: "Failed to create safety backup before replacing schedules; existing data was kept." }, { status: 500 });
      }
      backupLogId = backup.backupLogId ?? null;
      const { error: deleteError } = await createAdminClient()
        .from("ppm_schedules")
        .delete()
        .eq("organization_id", organizationId)
        .eq("property_id", propertyId);
      if (deleteError) {
        console.error("[saas-mobile-server] ppm upload delete error:", deleteError);
        return NextResponse.json({ error: `Failed to replace existing schedules: ${deleteError.message}` }, { status: 500 });
      }
    }

    const admin = createAdminClient();
    const BATCH = 200;
    for (let i = 0; i < records.length; i += BATCH) {
      const { error: insertError } = await admin.from("ppm_schedules").insert(records.slice(i, i + BATCH));
      if (insertError) {
        console.error("[saas-mobile-server] ppm upload insert error:", insertError);
        let rolledBack = false;
        if (existingRows.length > 0) {
          const rollback = await restorePpmBackupRows(organizationId, propertyId, existingRows);
          rolledBack = rollback.ok;
          if (!rollback.ok) console.error("[saas-mobile-server] ppm upload rollback failed:", rollback.error);
          await auditPpmBulkAction({
            eventBy,
            propertyId,
            action: "ppm_schedules.upload_rollback",
            payload: { organization_id: organizationId, property_id: propertyId, actor_email: auth.user.email, insert_error: insertError.message, rolled_back: rolledBack, backup_audit_log_id: backupLogId },
          });
        }
        return NextResponse.json(
          { error: rolledBack ? `Insert failed (previous schedules restored): ${insertError.message}` : `Insert failed: ${insertError.message}` },
          { status: 500 },
        );
      }
    }

    await auditPpmBulkAction({
      eventBy,
      propertyId,
      action: "ppm_schedules.replaced",
      payload: { organization_id: organizationId, property_id: propertyId, actor_email: auth.user.email, deleted_count: existingRows.length, inserted_count: records.length, previous_summary: previousSummary, backup_audit_log_id: backupLogId },
    });

    return NextResponse.json({ success: true, inserted: records.length });
  } catch (err) {
    console.error("[saas-mobile-server] ppm upload error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/** Same conversion as web parseExcelDate: no timezone conversion. */
function parseExcelDate(value: CellValue): string | null {
  if (!value) return null;

  if (typeof value === "number") {
    const date = parseExcelSerial(value);
    if (date && date.y > 1900) {
      return `${date.y}-${String(date.m).padStart(2, "0")}-${String(date.d).padStart(2, "0")}`;
    }
    return null;
  }

  if (typeof value === "string") {
    const parts = value.trim().split(/[-/.]/);
    if (parts.length === 3) {
      const [a, b, c] = parts;
      if (c.length === 4) return `${c}-${b.padStart(2, "0")}-${a.padStart(2, "0")}`; // DD-MM-YYYY
      if (a.length === 4) return `${a}-${b.padStart(2, "0")}-${c.padStart(2, "0")}`; // YYYY-MM-DD
    }
    return null;
  }

  return null;
}
