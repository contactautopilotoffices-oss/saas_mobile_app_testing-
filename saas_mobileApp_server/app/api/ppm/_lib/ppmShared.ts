/**
 * Shared PPM write logic for the mobile server.
 *
 * Mirrors the saas_one web app:
 *   - PATCH /api/ppm/schedules/[id]   (status bookkeeping + notification)
 *   - TenantDashboard → <PPMCalendar readOnly />  (tenant roles cannot edit PPM)
 *
 * `_lib` is a private folder, so nothing here is routed.
 */

import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getPropertyAccess } from "@/lib/auth";
import { sendPushNotification, NOTIFICATION_TYPES } from "@/lib/notificationService";
import { canAdministerPpmProperty } from "./ppmAdmin";

export const PPM_VALID_STATUSES = ["pending", "done", "postponed", "skipped"] as const;
export type PPMStatus = (typeof PPM_VALID_STATUSES)[number];

/** ppm_schedules.verification_status values (web PPMSchedule type). */
export const PPM_VERIFICATION_STATUSES = ["pending", "submitted", "verified", "rejected"] as const;
export type PPMVerificationStatus = (typeof PPM_VERIFICATION_STATUSES)[number];

export const PPM_SCHEDULE_SELECT =
  "*, maintenance_vendors(id, company_name, contact_person, phone, is_active)";

/**
 * Roles that get the web's read-only PPM view. On web these roles land on
 * TenantDashboard (UnifiedDashboard: tenant, tenant_user, client, resident,
 * tenant_admin), which renders <PPMCalendar readOnly={true} />. super_tenant has
 * no PPM editor on web at all, so it is read-only here too.
 */
export const PPM_READ_ONLY_ROLES = new Set([
  "tenant",
  "tenant_user",
  "client",
  "resident",
  "tenant_admin",
  "super_tenant",
]);

export function isPpmReadOnlyRole(role: string | null | undefined): boolean {
  return !!role && PPM_READ_ONLY_ROLES.has(role.toLowerCase());
}

/**
 * Property access check for PPM writes: the caller must have access to the
 * property AND must not be on a read-only (tenant) role.
 * Returns a NextResponse to send back on failure, or null when allowed.
 */
export async function checkPpmWriteAccess(
  userId: string,
  propertyId: string | null | undefined
): Promise<NextResponse | null> {
  if (!propertyId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const access = await getPropertyAccess(userId, propertyId);
  if (!access.authorized) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (isPpmReadOnlyRole(access.role)) {
    return NextResponse.json(
      { error: "Your role has read-only access to PPM" },
      { status: 403 }
    );
  }
  return null;
}

/** IST calendar day (YYYY-MM-DD). The business runs on IST. */
export function todayIST(): string {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

export interface PpmUpdateInput {
  status?: unknown;
  done_date?: unknown;
  remark?: unknown;
  verification_status?: unknown;
  vendor_id?: unknown;
  vendor_name?: unknown;
  vendor_phone?: unknown;
  vendor_contact_person?: unknown;
  // Task-structure fields web PATCH /api/ppm/schedules/[id] accepts (d980609a).
  // Changing any of them needs PPM admin rights (see applyPpmScheduleUpdate).
  system_name?: unknown;
  detail_name?: unknown;
  scope_of_work?: unknown;
  frequency?: unknown;
  location?: unknown;
  maker?: unknown;
  checker?: unknown;
  planned_date?: unknown;
}

/**
 * Port of web backend/lib/audit.ts logAudit: one audit_logs row, written with
 * the admin client. Failures are swallowed — audit logging must never break
 * the main request flow.
 */
export async function logPpmAudit(params: {
  eventBy: string;
  objectId: string;
  action: "ppm_schedule.created" | "ppm_schedule.updated" | "ppm_schedule.deleted";
  payload: Record<string, unknown>;
}): Promise<void> {
  try {
    const admin = createAdminClient();
    const { error } = await admin.from("audit_logs").insert({
      event_by: params.eventBy,
      object_type: "ppm_schedule",
      object_id: params.objectId,
      action: params.action,
      payload: params.payload,
    });
    if (error) console.error("[PPM] audit log insert failed:", error.message);
  } catch (err) {
    console.error("[PPM] audit log failed:", err);
  }
}

/** Actor name/email for PPM audit trails (web: full_name || email || 'Team Member'). */
export async function getPpmActor(
  userId: string
): Promise<{ name: string; email: string | null }> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("users")
    .select("full_name, email")
    .eq("id", userId)
    .maybeSingle();
  return { name: data?.full_name || data?.email || "Team Member", email: data?.email || null };
}

const PPM_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PPM_STRUCTURE_FIELDS = [
  "system_name",
  "detail_name",
  "scope_of_work",
  "frequency",
  "location",
  "maker",
  "checker",
  "planned_date",
] as const;

export type PpmUpdateResult =
  | { ok: true; schedule: any }
  | { ok: false; status: number; error: string };

/**
 * Apply a PPM schedule update with the same bookkeeping as web
 * PATCH /api/ppm/schedules/[id]: partial payload, completion stamp in the
 * attachments JSON on "done", cleared when un-marking, and a status-change
 * notification. The caller has already loaded `existing` and checked access.
 */
export async function applyPpmScheduleUpdate(
  existing: any,
  input: PpmUpdateInput,
  userId: string
): Promise<PpmUpdateResult> {
  const {
    status,
    done_date,
    remark,
    verification_status,
    vendor_id,
    vendor_name,
    vendor_phone,
    vendor_contact_person,
    system_name,
    detail_name,
    scope_of_work,
    frequency,
    location,
    maker,
    checker,
    planned_date,
  } = input;

  // Structure fields (web d980609a accepts them on PATCH). Validate types so a
  // bad value can never crash the .trim() calls web makes.
  for (const f of PPM_STRUCTURE_FIELDS) {
    const v = input[f];
    if (v !== undefined && v !== null && typeof v !== "string") {
      return { ok: false, status: 400, error: `${f} must be a string` };
    }
  }
  if (system_name !== undefined && !String(system_name ?? "").trim()) {
    return { ok: false, status: 400, error: "system_name cannot be empty" };
  }
  if (planned_date !== undefined && !PPM_DATE_RE.test(String(planned_date ?? ""))) {
    return { ok: false, status: 400, error: "planned_date must be YYYY-MM-DD" };
  }
  if (frequency !== undefined && !String(frequency ?? "").trim()) {
    return { ok: false, status: 400, error: "frequency cannot be empty" };
  }

  // Editing the task itself (not just its status / remark / vendor) is a PPM
  // admin action: same roles that may add / import / clear PPM on web
  // (scheduleGuard canAdministerPpmProperty, ops_super_admin per 181e88c1).
  // Only fields whose value actually changes count, so a client re-sending
  // the unchanged values is not blocked.
  const structureChanged = PPM_STRUCTURE_FIELDS.some((f) => {
    const v = input[f];
    if (v === undefined) return false;
    const next = typeof v === "string" ? v.trim() || null : null;
    const prev = existing[f] == null ? null : String(existing[f]);
    return next !== prev;
  });
  if (structureChanged && !(await canAdministerPpmProperty(userId, existing.property_id))) {
    return {
      ok: false,
      status: 403,
      error: "Only property or organization admins can edit PPM task details",
    };
  }

  if (status !== undefined && !PPM_VALID_STATUSES.includes(status as PPMStatus)) {
    return {
      ok: false,
      status: 400,
      error: `Invalid status. Must be one of: ${PPM_VALID_STATUSES.join(", ")}`,
    };
  }

  if (
    verification_status !== undefined &&
    !PPM_VERIFICATION_STATUSES.includes(verification_status as PPMVerificationStatus)
  ) {
    return {
      ok: false,
      status: 400,
      error: `Invalid verification_status. Must be one of: ${PPM_VERIFICATION_STATUSES.join(", ")}`,
    };
  }

  // Web PPMCalendar offers Approve / Reject only on "Vendor Submitted Proof"
  // (verification_status = submitted). Approve -> verified; Reject -> rejected
  // with the task back to pending. Enforce that review only happens on a
  // submitted completion.
  if (
    (verification_status === "verified" || verification_status === "rejected") &&
    verification_status !== existing.verification_status &&
    existing.verification_status !== "submitted"
  ) {
    return {
      ok: false,
      status: 409,
      error: "Only a submitted completion can be verified or rejected",
    };
  }

  const admin = createAdminClient();

  // Audit trail — port of web PATCH /api/ppm/schedules/[id] (d980609a):
  // change summary, an activity_logs entry appended to attachments, and an
  // audit_logs row (ppm_schedule.updated).
  const actor = await getPpmActor(userId);
  const nowIso = new Date().toISOString();

  const changesSummary: string[] = [];
  if (status !== undefined && status !== existing.status) {
    changesSummary.push(`status: ${existing.status} → ${status}`);
  }
  if (planned_date !== undefined && planned_date !== existing.planned_date) {
    changesSummary.push(`date: ${existing.planned_date} → ${planned_date}`);
  }
  if (system_name !== undefined && system_name !== existing.system_name) {
    changesSummary.push(`system name: "${existing.system_name}" → "${system_name}"`);
  }
  if (detail_name !== undefined && detail_name !== existing.detail_name) {
    changesSummary.push(`detail name updated`);
  }
  if (location !== undefined && location !== existing.location) {
    changesSummary.push(`location: "${existing.location || "none"}" → "${location}"`);
  }
  if (vendor_name !== undefined && vendor_name !== existing.vendor_name) {
    changesSummary.push(`vendor: "${existing.vendor_name || "none"}" → "${vendor_name}"`);
  }
  if (remark !== undefined && remark !== existing.remark) {
    changesSummary.push(`remark updated`);
  }
  if (verification_status !== undefined && verification_status !== existing.verification_status) {
    changesSummary.push(
      `verification: ${existing.verification_status || "none"} → ${verification_status}`
    );
  }
  const changeDetails = changesSummary.length > 0 ? changesSummary.join(", ") : "Task details updated";

  const changes = {
    ...(status !== undefined && status !== existing.status
      ? { old_status: existing.status, new_status: status }
      : {}),
    ...(planned_date !== undefined && planned_date !== existing.planned_date
      ? { old_date: existing.planned_date, new_date: planned_date }
      : {}),
    ...(remark !== undefined && remark !== existing.remark
      ? { old_remark: existing.remark, new_remark: remark }
      : {}),
    ...(system_name !== undefined && system_name !== existing.system_name
      ? { old_system: existing.system_name, new_system: system_name }
      : {}),
  };

  const updateLogEntry = {
    action: "updated",
    user_id: userId,
    user_name: actor.name,
    user_email: actor.email,
    timestamp: nowIso,
    details: changeDetails,
    changes,
  };

  const updatePayload: Record<string, unknown> = {
    updated_at: nowIso,
  };

  const trimOrNull = (v: unknown) => (typeof v === "string" ? v.trim() || null : null);
  if (system_name !== undefined) updatePayload.system_name = String(system_name).trim();
  if (detail_name !== undefined) updatePayload.detail_name = trimOrNull(detail_name);
  if (scope_of_work !== undefined) updatePayload.scope_of_work = trimOrNull(scope_of_work);
  if (frequency !== undefined) updatePayload.frequency = String(frequency).trim();
  if (location !== undefined) updatePayload.location = trimOrNull(location);
  if (maker !== undefined) updatePayload.maker = trimOrNull(maker);
  if (checker !== undefined) updatePayload.checker = trimOrNull(checker);
  if (planned_date !== undefined) updatePayload.planned_date = planned_date;
  if (status !== undefined) updatePayload.status = status;
  if (done_date !== undefined) updatePayload.done_date = done_date || null;
  if (remark !== undefined) updatePayload.remark = remark || null;
  if (verification_status !== undefined) updatePayload.verification_status = verification_status;
  if (vendor_id !== undefined) updatePayload.vendor_id = vendor_id || null;
  if (vendor_name !== undefined) updatePayload.vendor_name = vendor_name || null;
  if (vendor_phone !== undefined) updatePayload.vendor_phone = vendor_phone || null;
  if (vendor_contact_person !== undefined)
    updatePayload.vendor_contact_person = vendor_contact_person || null;

  let finalAttachments: Record<string, any> = { ...(existing.attachments || {}) };
  const existingLogs = Array.isArray(finalAttachments.activity_logs)
    ? finalAttachments.activity_logs
    : [];
  finalAttachments.activity_logs = [...existingLogs, updateLogEntry];

  if (status === "done") {
    finalAttachments = {
      ...finalAttachments,
      completed_by: userId,
      completed_by_name: actor.name,
      completed_at: nowIso,
    };
  } else if (status !== undefined) {
    // Clear completion info if un-marking as done
    const { completed_by, completed_by_name, completed_at, ...rest } = finalAttachments;
    finalAttachments = rest;
  }

  updatePayload.attachments = finalAttachments;

  const { data: updated, error: updateError } = await admin
    .from("ppm_schedules")
    .update(updatePayload)
    .eq("id", existing.id)
    .select(PPM_SCHEDULE_SELECT)
    .single();

  if (updateError || !updated) {
    console.error("[saas-mobile-server] ppm update error:", updateError);
    return { ok: false, status: 500, error: updateError?.message || "Failed to update schedule" };
  }

  await logPpmAudit({
    eventBy: userId,
    objectId: existing.id,
    action: "ppm_schedule.updated",
    payload: {
      schedule_id: existing.id,
      property_id: existing.property_id,
      organization_id: existing.organization_id,
      system_name: updatePayload.system_name || existing.system_name,
      detail_name:
        updatePayload.detail_name !== undefined ? updatePayload.detail_name : existing.detail_name,
      updated_by_id: userId,
      updated_by_name: actor.name,
      updated_at: nowIso,
      details: changeDetails,
      changes,
    },
  });

  if (status && status !== existing.status) {
    sendPPMUpdateNotification(updated, existing.status, userId).catch((err) =>
      console.error("[PPM] Update notification error:", err)
    );
  }

  return { ok: true, schedule: updated };
}

// ── Notifications (aligned with web sendPPMUpdateNotification) ───────────────

const STATUS_EMOJI: Record<string, string> = {
  done: "✅",
  postponed: "⏸️",
  skipped: "⏭️",
  pending: "⏳",
};

function formatDateIN(date: string): string {
  return new Date(date + "T12:00:00").toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export async function sendPPMUpdateNotification(
  schedule: any,
  previousStatus: string,
  updatedByUserId: string
): Promise<void> {
  const admin = createAdminClient();
  const recipientIds = new Set<string>();

  // Org admins — same role list as web (ops_super_admin added in web 181e88c1)
  if (schedule.organization_id) {
    const { data: orgAdmins } = await admin
      .from("organization_memberships")
      .select("user_id")
      .eq("organization_id", schedule.organization_id)
      .in("role", ["org_super_admin", "ops_super_admin", "owner", "admin", "org_admin"])
      .neq("is_active", false);
    (orgAdmins || []).forEach((m: any) => recipientIds.add(m.user_id));
  }

  // Property admins
  if (schedule.property_id) {
    const { data: propAdmins } = await admin
      .from("property_memberships")
      .select("user_id")
      .eq("property_id", schedule.property_id)
      .eq("role", "property_admin")
      .eq("is_active", true);
    (propAdmins || []).forEach((m: any) => recipientIds.add(m.user_id));
  }

  if (recipientIds.size === 0) return;

  const { data: updater } = await admin
    .from("users")
    .select("full_name")
    .eq("id", updatedByUserId)
    .single();
  const updaterName = updater?.full_name || "A team member";

  const newStatus = String(schedule.status || "");
  const emoji = STATUS_EMOJI[newStatus] || "📋";

  const lines = [
    `${emoji} *PPM Task Updated*`,
    "",
    `📋 *${schedule.system_name}*${schedule.detail_name ? ` — ${schedule.detail_name}` : ""}`,
    schedule.scope_of_work ? `🔧 ${schedule.scope_of_work}` : "",
    schedule.vendor_name ? `🏭 Vendor: ${schedule.vendor_name}` : "",
    schedule.location ? `📍 ${schedule.location}` : "",
    `📅 Planned: ${formatDateIN(schedule.planned_date)}`,
    "",
    `📊 Status: *${String(previousStatus || "").toUpperCase()}* → *${newStatus.toUpperCase()}*`,
    schedule.done_date ? `✅ Completed on: ${formatDateIN(schedule.done_date)}` : "",
    schedule.remark ? `💬 Remark: "${schedule.remark}"` : "",
    "",
    `👤 Updated by: ${updaterName}`,
  ]
    .filter(Boolean)
    .join("\n");

  const userIds = Array.from(recipientIds);

  // In-app + push (mobile addition; stored with the real notifications columns)
  try {
    const result = await sendPushNotification({
      userIds,
      type: newStatus === "done" ? NOTIFICATION_TYPES.PPM_COMPLETED : "ppm_status_update",
      title: "PPM Task Updated",
      message: `${schedule.system_name} updated to ${newStatus.toUpperCase()}`,
      deepLink: `/property/${schedule.property_id}/ppm`,
      propertyId: schedule.property_id,
      organizationId: schedule.organization_id ?? undefined,
    });
    if (result.errors?.length) {
      console.warn("[PPM] Push/in-app notification issues:", result.errors);
    }
  } catch (err) {
    console.error("[PPM] Push/in-app notification error:", err);
  }

  // WhatsApp — same event as web (WhatsAppQueueService.enqueue PPM_STATUS_UPDATE)
  try {
    await enqueuePpmWhatsApp({
      userIds,
      message: lines,
      eventType: "PPM_STATUS_UPDATE",
      organizationId: schedule.organization_id ?? null,
    });
  } catch (err) {
    console.error("[PPM] WhatsApp enqueue error:", err);
  }
}

/**
 * Minimal port of web WhatsAppQueueService.enqueue for PPM events:
 * honours the global / ppm-module switches in system_config, looks up recipient
 * phones, and inserts 'pending' rows into whatsapp_queue for the queue
 * processor to send. (Web additionally attempts an immediate dispatch; here the
 * queue processor delivers the rows.)
 */
async function enqueuePpmWhatsApp(payload: {
  userIds: string[];
  message: string;
  eventType: string;
  organizationId: string | null;
}): Promise<void> {
  if (payload.userIds.length === 0) return;
  const admin = createAdminClient();

  const keys = ["whatsapp_notifications_enabled", "whatsapp_ppm_enabled"];
  const { data: configs } = await admin.from("system_config").select("key, value").in("key", keys);
  const configMap: Record<string, boolean> = {};
  for (const row of (configs || []) as Array<{ key: string; value: unknown }>) {
    configMap[row.key] = row.value === true;
  }
  if (configMap["whatsapp_notifications_enabled"] === false) return;
  if (configMap["whatsapp_ppm_enabled"] === false) return;

  const { data: users } = await admin.from("users").select("id, phone").in("id", payload.userIds);
  const rows = (users || [])
    .filter((u: any) => u.phone && String(u.phone).trim())
    .map((u: any) => ({
      ticket_id: null,
      user_id: u.id,
      phone: String(u.phone).trim(),
      message: payload.message,
      media_url: null,
      media_type: null,
      event_type: payload.eventType,
      status: "pending",
      organization_id: payload.organizationId,
    }));

  if (rows.length === 0) return;

  const { error } = await admin.from("whatsapp_queue").insert(rows);
  if (error) {
    console.error("[PPM] whatsapp_queue insert failed:", error.message);
  }
}
