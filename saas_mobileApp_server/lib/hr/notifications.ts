/**
 * HR in-app + push notifications — port of web NotificationService.afterHrTicket* (NS:2794-3146).
 *
 * In-app rows + FCM push only. WhatsApp / email keep flowing from the DB outbox trigger
 * (trg_hr_tickets_outbox) + the web outbox processor; this module never sends them.
 * Rows use web's deep links so the web bell opens them too; the app maps both `id` and `ticketId`.
 * `ticketId` is not passed: notifications.ticket_id references facility tickets.
 */
import { sendPushNotification } from "@/lib/notificationService";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  ANON_NAME,
  type Admin,
  computeAccess,
  designatedIds,
  hrCallersForUsers,
  internalMemberIds,
  loadHrConfig,
  resolveConfigUserIds,
  stepAssignees,
} from "./core";

const ticketLink = (id: string) => `/hr-tickets?tab=tickets&id=${id}`;
const commentLink = (orgId: string | null, id: string) => (orgId ? `/${orgId}/hr-tickets?ticketId=${id}` : `/hr-tickets?ticketId=${id}`);

async function send(userId: string, orgId: string | null, type: string, title: string, message: string, deepLink: string) {
  try {
    const r = await sendPushNotification({ userId, organizationId: orgId || undefined, type, title, message, deepLink });
    if (!r.success && r.errors?.length) console.warn(`[hr-notify] ${type} → ${userId}:`, r.errors.join("; "));
  } catch (err) {
    console.error(`[hr-notify] ${type} failed:`, err);
  }
}

async function loadTicket(admin: Admin, id: string) {
  const { data } = await admin
    .from("hr_tickets")
    .select(
      "*, category:hr_ticket_categories(category_name), raised_by:users!raised_by_user_id(id, full_name, email), assigned_to:users!assigned_to_user_id(id, full_name, email), resolved_by:users!resolved_by_user_id(id, full_name, email)"
    )
    .eq("id", id)
    .maybeSingle();
  return data as any;
}

/**
 * Every owner of a level: primary assignee + Admin Config step assignees, never the submitter (NS:2794-2836).
 * Only active internal members of the ticket's org (S-H1).
 */
export async function resolveHrLevelRecipients(admin: Admin, ticket: any, level: number): Promise<string[]> {
  const out = new Set<string>();
  try {
    if (ticket.assigned_to_user_id && (await internalMemberIds(admin, ticket.organization_id, [ticket.assigned_to_user_id])).size) {
      out.add(ticket.assigned_to_user_id);
    }
    const cfg = await loadHrConfig(admin, ticket.organization_id);
    // Property-aware (web NS:2810 getTicketLevelAssigneeIds): the ticket property's rule people, else defaults.
    const ids = stepAssignees(cfg, ticket.ticket_type || "grievance", level, ticket);
    (await resolveConfigUserIds(admin, ids, ticket.organization_id)).forEach((u) => out.add(u));
  } catch (err) {
    console.error("[hr-notify] resolveHrLevelRecipients error:", err);
  }
  if (ticket.raised_by_user_id) out.delete(ticket.raised_by_user_id);
  return [...out];
}

/** Keep only recipients who may read internal notes on this ticket (same computeAccess as the detail view, S-M2). */
async function filterInternalReaders(admin: Admin, t: any, ids: string[]): Promise<string[]> {
  if (!t.organization_id || ids.length === 0) return [];
  const cfg = await loadHrConfig(admin, t.organization_id);
  const callers = await hrCallersForUsers(admin, t.organization_id, ids);
  // Team scope is not needed: internal notes require super admin, HR or (past) handler (computeAccess).
  return ids.filter((id) => {
    const c = callers.get(id);
    return Boolean(c && computeAccess(c, t, cfg, null).canViewInternal);
  });
}

const submitterNameOf = (t: any) => (t.is_anonymous ? ANON_NAME : t.employee_snapshot?.name || t.raised_by?.full_name || "Employee");

/** NS.afterHrTicketCreated */
export async function afterHrTicketCreated(ticketId: string) {
  const admin = createAdminClient();
  const t = await loadTicket(admin, ticketId);
  if (!t) return;
  const categoryName = t.category?.category_name || String(t.ticket_type || "").replace(/_/g, " ") || "Grievance";
  const assigneeName = t.assigned_to?.full_name || t.assigned_to?.email || `Level ${t.current_level} Authority`;
  if (t.raised_by_user_id) {
    await send(
      t.raised_by_user_id,
      t.organization_id,
      "HR_TICKET_CREATED",
      `HR Ticket #${t.ticket_number} Submitted`,
      `Your HR request "${t.subject}" (${categoryName}) has been successfully submitted and assigned to ${assigneeName} for Level ${t.current_level} review.`,
      ticketLink(t.id)
    );
  }
  for (const uid of await resolveHrLevelRecipients(admin, t, t.current_level || 1)) {
    await send(
      uid,
      t.organization_id,
      "HR_TICKET_ASSIGNED",
      `New HR Ticket Assigned #${t.ticket_number}`,
      `New HR request "${t.subject}" assigned to you for Level ${t.current_level} review. Submitter: ${submitterNameOf(t)}, Priority: ${String(t.priority || "").toUpperCase()}.`,
      ticketLink(t.id)
    );
  }
}

/** NS.afterHrTicketEscalated (manual escalation) */
export async function afterHrTicketEscalated(ticketId: string, toLevel: number) {
  const admin = createAdminClient();
  const t = await loadTicket(admin, ticketId);
  if (!t) return;
  const newAssigneeName = t.assigned_to?.full_name || t.assigned_to?.email || `Level ${toLevel} Authority`;
  for (const uid of await resolveHrLevelRecipients(admin, t, toLevel)) {
    await send(
      uid,
      t.organization_id,
      "HR_TICKET_ESCALATED",
      `⚠️ HR Ticket Escalated to Level ${toLevel} #${t.ticket_number}`,
      `HR Ticket "${t.subject}" has been ESCALATED to Level ${toLevel} (${newAssigneeName}) by handler escalation. Submitter: ${submitterNameOf(t)}.`,
      ticketLink(t.id)
    );
  }
  if (t.raised_by_user_id) {
    await send(
      t.raised_by_user_id,
      t.organization_id,
      "HR_TICKET_ESCALATED",
      `HR Ticket #${t.ticket_number} Escalated to Level ${toLevel}`,
      `Your HR request "${t.subject}" has been escalated to Level ${toLevel} for higher-level review by ${newAssigneeName}.`,
      ticketLink(t.id)
    );
  }
}

/** NS.afterHrTicketStatusUpdated (in progress, resolved/force-closed → please acknowledge, reopened) */
export async function afterHrTicketStatusUpdated(ticketId: string, newStatus: string) {
  const admin = createAdminClient();
  const t = await loadTicket(admin, ticketId);
  if (!t || !t.raised_by_user_id) return;
  const isPendingAck = newStatus === "pending_acknowledgement" || newStatus === "resolved";
  const isClosed = newStatus === "closed";
  const resolverName = t.resolved_by?.full_name || "HR Handler";
  let title = `HR Ticket #${t.ticket_number} Status Updated`;
  let message = `Status changed to ${newStatus.toUpperCase().replace(/_/g, " ")}.`;
  if (isPendingAck) {
    title = `✅ HR Ticket #${t.ticket_number} Resolved — Please Acknowledge`;
    message = `Your HR request "${t.subject}" has been marked RESOLVED at Level ${t.current_level} by ${resolverName}.${t.resolution_note ? ` Note: "${t.resolution_note}".` : ""} Please review and confirm acknowledgment.`;
  } else if (isClosed) {
    title = `✅ HR Ticket #${t.ticket_number} Closed`;
    message = `Your HR request "${t.subject}" has been confirmed and closed.`;
  }
  await send(
    t.raised_by_user_id,
    t.organization_id,
    isPendingAck ? "HR_TICKET_RESOLVED" : isClosed ? "HR_TICKET_ACKNOWLEDGED" : "HR_TICKET_STATUS_UPDATED",
    title,
    message,
    ticketLink(t.id)
  );
}

/** NS.afterHrTicketAcknowledged — the submitter closed it; tell the handler. */
export async function afterHrTicketAcknowledged(ticketId: string) {
  const admin = createAdminClient();
  const t = await loadTicket(admin, ticketId);
  if (!t || !t.assigned_to_user_id || t.assigned_to_user_id === t.raised_by_user_id) return;
  if (!(await internalMemberIds(admin, t.organization_id, [t.assigned_to_user_id])).size) return; // S-H1
  await send(
    t.assigned_to_user_id,
    t.organization_id,
    "HR_TICKET_ACKNOWLEDGED",
    `🎉 Ticket Closed & Acknowledged #${t.ticket_number}`,
    `${submitterNameOf(t)} reviewed and acknowledged resolution for "${t.subject}". Status is now CLOSED.`,
    ticketLink(t.id)
  );
}

/** Mobile-only: the new handler of a reassigned ticket (web has no reassign UI; WhatsApp comes from the trigger). */
export async function afterHrTicketReassigned(ticketId: string) {
  const admin = createAdminClient();
  const t = await loadTicket(admin, ticketId);
  if (!t || !t.assigned_to_user_id || t.assigned_to_user_id === t.raised_by_user_id) return;
  await send(
    t.assigned_to_user_id,
    t.organization_id,
    "HR_TICKET_ASSIGNED",
    `New HR Ticket Assigned #${t.ticket_number}`,
    `HR request "${t.subject}" has been reassigned to you for Level ${t.current_level} review. Submitter: ${submitterNameOf(t)}.`,
    ticketLink(t.id)
  );
}

/**
 * NS.afterHrTicketCommentAdded. `senderIsSubmitter` comes from the route (the bearer user), because an anonymous
 * submitter's reply is stored without a sender id (web then wrongly notified the submitter, hr.md §6).
 */
export async function afterHrTicketCommentAdded(
  ticketId: string,
  comment: { content: string; sender_name: string; is_internal: boolean },
  senderUserId: string,
  senderIsSubmitter: boolean
) {
  const admin = createAdminClient();
  const t = await loadTicket(admin, ticketId);
  if (!t) return;
  const orgId: string | null = t.organization_id || null;
  const link = commentLink(orgId, t.id);
  const content = String(comment.content || "");
  const snippet = content.substring(0, 75) + (content.length > 75 ? "..." : "");

  if (comment.is_internal) {
    const recipients = new Set<string>();
    (await resolveHrLevelRecipients(admin, t, t.current_level || 1)).forEach((u) => recipients.add(u));
    if (orgId) {
      const { data: hr } = await admin
        .from("organization_memberships")
        .select("user_id")
        .eq("organization_id", orgId)
        .eq("is_active", true)
        .in("role", ["hr", "hr_head", "hr_manager", "org_super_admin"]);
      (hr || []).forEach((m: any) => m.user_id && recipients.add(m.user_id));
    }
    recipients.delete(senderUserId);
    // Internal notes never reach the submitter, and only reach people who can read internal notes on this ticket
    // (no blanket org_admin; conf/anon limited to super admin / handlers / designated — S-M2).
    if (t.raised_by_user_id) recipients.delete(t.raised_by_user_id);
    for (const uid of await filterInternalReaders(admin, t, [...recipients])) {
      await send(uid, orgId, "HR_TICKET_INTERNAL_NOTE", `🔒 Internal Note: Ticket #${t.ticket_number}`, `${comment.sender_name || "HR Handler"}: "${snippet}"`, link);
    }
    return;
  }

  if (senderIsSubmitter) {
    const recipients = new Set<string>(await resolveHrLevelRecipients(admin, t, t.current_level || 1));
    if (((t.current_level || 1) >= 2 || !t.assigned_to_user_id) && orgId) {
      const { data: hr } = await admin
        .from("organization_memberships")
        .select("user_id")
        .eq("organization_id", orgId)
        .eq("is_active", true)
        .in("role", ["hr", "hr_head", "hr_manager"]);
      (hr || []).forEach((m: any) => m.user_id && recipients.add(m.user_id));
    }
    recipients.delete(senderUserId);
    for (const uid of await filterConfAnonRecipients(admin, t, [...recipients])) {
      await send(uid, orgId, "HR_TICKET_COMMENT_ADDED", `💬 New Reply on #${t.ticket_number}`, `${comment.sender_name || "Employee"}: "${snippet}"`, link);
    }
    return;
  }

  if (t.raised_by_user_id && t.raised_by_user_id !== senderUserId) {
    await send(
      t.raised_by_user_id,
      orgId,
      "HR_TICKET_COMMENT_ADDED",
      `💬 Reply from HR on #${t.ticket_number}`,
      `${comment.sender_name || "HR Team"}: "${snippet}"`,
      link
    );
  }
}

/**
 * Org HR members are added as comment recipients on web. For confidential / anonymous tickets that would tell
 * normal HR about a ticket they may not open (owner decision 3), so keep only handlers, configured handlers of the
 * type, and org super admins.
 */
async function filterConfAnonRecipients(admin: Admin, t: any, ids: string[]): Promise<string[]> {
  const confOrAnon = Boolean(t.is_confidential || t.is_anonymous || t.ticket_type === "confidential_feedback" || t.ticket_type === "anonymous_feedback");
  if (!confOrAnon || ids.length === 0) return ids;
  const allowed = new Set<string>([t.assigned_to_user_id, ...(Array.isArray(t.assigned_history) ? t.assigned_history : [])].filter(Boolean));
  const cfg = await loadHrConfig(admin, t.organization_id);
  const cfgIds = [...designatedIds(cfg, String(t.ticket_type || ""))];
  (await resolveConfigUserIds(admin, cfgIds, t.organization_id)).forEach((u) => allowed.add(u));
  const { data: supers } = await admin
    .from("organization_memberships")
    .select("user_id")
    .eq("organization_id", t.organization_id)
    .eq("is_active", true)
    .in("role", ["org_super_admin", "master_admin", "super_admin"]);
  (supers || []).forEach((m: any) => m.user_id && allowed.add(m.user_id));
  return ids.filter((id) => allowed.has(id));
}
