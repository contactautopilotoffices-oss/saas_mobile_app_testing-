import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";
import {
  applyPpmScheduleUpdate,
  checkPpmWriteAccess,
  getPpmActor,
  logPpmAudit,
} from "../_lib/ppmShared";

/**
 * PATCH /api/ppm/[id]
 * Update a PPM schedule entry — aligned with saas_one PATCH /api/ppm/schedules/[id].
 *
 * Body fields (all optional):
 *   status, done_date, remark, verification_status,
 *   vendor_id, vendor_name, vendor_phone, vendor_contact_person,
 *   system_name, detail_name, scope_of_work, frequency, location, maker,
 *   checker, planned_date (web d980609a; changing these needs PPM admin)
 * Every update appends to attachments.activity_logs and writes an
 * audit_logs row (ppm_schedule.updated), like web.
 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));

    const admin = createAdminClient();
    const { data: existing, error: fetchError } = await admin
      .from("ppm_schedules")
      .select("*")
      .eq("id", id)
      .single();

    if (fetchError || !existing) {
      return NextResponse.json({ error: "PPM schedule not found" }, { status: 404 });
    }

    // Property access + read-only (tenant) role gate
    const denied = await checkPpmWriteAccess(auth.user.id, existing.property_id);
    if (denied) return denied;

    const result = await applyPpmScheduleUpdate(
      existing,
      {
        status: body.status,
        done_date: body.done_date,
        remark: body.remark,
        verification_status: body.verification_status,
        vendor_id: body.vendor_id,
        vendor_name: body.vendor_name,
        vendor_phone: body.vendor_phone,
        vendor_contact_person: body.vendor_contact_person,
        system_name: body.system_name,
        detail_name: body.detail_name,
        scope_of_work: body.scope_of_work,
        frequency: body.frequency,
        location: body.location,
        maker: body.maker,
        checker: body.checker,
        planned_date: body.planned_date,
      },
      auth.user.id
    );

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({ success: true, schedule: result.schedule });
  } catch (error) {
    console.error("[saas-mobile-server] ppm PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * DELETE /api/ppm/[id]
 * Delete a PPM schedule entry. Port of web DELETE /api/ppm/schedules/[id]
 * (d980609a, 276e159a): snapshot the task, write an audit_logs row
 * (ppm_schedule.deleted, with the full task_snapshot) BEFORE deleting, then
 * delete with the admin client.
 */
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    const admin = createAdminClient();

    // Pre-delete snapshot (web: select('*') before deletion)
    const { data: existing } = await admin
      .from("ppm_schedules")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json({ error: "Task not found" }, { status: 404 });
    }

    const denied = await checkPpmWriteAccess(auth.user.id, existing.property_id);
    if (denied) return denied;

    const actor = await getPpmActor(auth.user.id);
    const nowIso = new Date().toISOString();

    // 1. Record in audit_logs before deleting (web order)
    await logPpmAudit({
      eventBy: auth.user.id,
      objectId: id,
      action: "ppm_schedule.deleted",
      payload: {
        schedule_id: id,
        property_id: existing.property_id,
        organization_id: existing.organization_id,
        system_name: existing.system_name,
        detail_name: existing.detail_name,
        frequency: existing.frequency,
        location: existing.location,
        planned_date: existing.planned_date,
        deleted_by_id: auth.user.id,
        deleted_by_name: actor.name,
        deleted_at: nowIso,
        task_snapshot: existing,
      },
    });

    // 2. Delete with the admin client
    const { error } = await admin.from("ppm_schedules").delete().eq("id", id);

    if (error) {
      console.error("[PPM] delete failed:", error.message);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      message: "PPM task deleted successfully",
      deleted_task: {
        id: existing.id,
        system_name: existing.system_name,
        detail_name: existing.detail_name,
        deleted_by: actor.name,
        deleted_at: nowIso,
      },
    });
  } catch (error) {
    console.error("[saas-mobile-server] ppm DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
