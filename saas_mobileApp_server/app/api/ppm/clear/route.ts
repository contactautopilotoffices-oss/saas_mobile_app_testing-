import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { getPropertyOrganizationId } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { auditPpmBulkAction, fetchPropertySchedulesSnapshot, restorePpmBackupRows, summarizePpmRows, writePpmBackupSnapshot } from "@/lib/ppm/scheduleGuard";
import { checkPpmAdminAccess } from "../_lib/ppmAdmin";

/**
 * DELETE /api/ppm/clear
 * Port of web DELETE /api/ppm/clear: removes every PPM schedule of a property.
 * Body: { property_id }
 *
 * Mobile is always property-scoped (web can clear a whole organization when
 * no property is given) and admin only; organization_id comes from the
 * property, never from the client.
 */
export async function DELETE(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const propertyId: string | null = body?.property_id || body?.propertyId || null;
    if (!propertyId) {
      return NextResponse.json({ error: "property_id is required" }, { status: 400 });
    }

    const denied = await checkPpmAdminAccess(auth.user.id, propertyId);
    if (denied) return denied;

    const organizationId = await getPropertyOrganizationId(propertyId);
    if (!organizationId) {
      return NextResponse.json({ error: "Property has no organization" }, { status: 400 });
    }

    // Web scheduleGuard: back up first (stop if that fails), then delete, then audit.
    const existingRows = await fetchPropertySchedulesSnapshot(organizationId, propertyId);
    let backupLogId: number | string | null = null;
    if (existingRows.length > 0) {
      const backup = await writePpmBackupSnapshot({ eventBy: auth.user.id, organizationId, propertyId, triggerAction: "ppm_schedules.cleared", rows: existingRows });
      if (!backup.ok) {
        return NextResponse.json({ error: "Failed to create safety backup before clearing schedules; nothing was deleted." }, { status: 500 });
      }
      backupLogId = backup.backupLogId ?? null;
    }

    const admin = createAdminClient();
    const { error, count } = await admin
      .from("ppm_schedules")
      .delete({ count: "exact" })
      .eq("organization_id", organizationId)
      .eq("property_id", propertyId);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    await auditPpmBulkAction({
      eventBy: auth.user.id,
      propertyId,
      action: "ppm_schedules.cleared",
      payload: { organization_id: organizationId, property_id: propertyId, actor_email: auth.user.email, deleted_count: count ?? existingRows.length, summary: summarizePpmRows(existingRows), backup_audit_log_id: backupLogId },
    });

    return NextResponse.json({ success: true, deleted: count ?? "all" });
  } catch (err) {
    console.error("[saas-mobile-server] ppm clear error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
