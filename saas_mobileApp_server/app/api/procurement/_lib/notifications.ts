import { createAdminClient } from "@/lib/supabase/admin";
import { sendPushNotification } from "@/lib/notificationService";

/**
 * Material-request notifications, mirrored from web
 * saas_one/backend/services/NotificationService.ts (afterMaterialRequestCreated,
 * afterMaterialRequestEscalated, afterMaterialRequestAssigned). Same recipients,
 * types, titles, messages and deep link; push + in-app via sendPushNotification.
 *
 * Every function swallows its own errors: a notification failure must never fail
 * the request that triggered it.
 */

const DEEP_LINK = "/procurement?tab=orders";

async function loadRequest(requestId: string) {
  const { data, error } = await createAdminClient()
    .from("material_requests")
    .select("*, requester:users!material_requests_requested_by_fkey(full_name), properties(name)")
    .eq("id", requestId)
    .single();
  if (error || !data) return null;
  return data as any;
}

function formatAmount(total: unknown): string {
  return total ? `(₹${Number(total).toLocaleString()})` : "";
}

/** Target approver(s) + property admins/procurement + org procurement. */
async function approverAndProcurementRecipients(request: any, recipientIds: Set<string>) {
  if (Array.isArray(request.target_approver_ids) && request.target_approver_ids.length > 0) {
    request.target_approver_ids.forEach((id: string) => recipientIds.add(String(id)));
  } else if (request.target_approver_id) {
    recipientIds.add(String(request.target_approver_id));
  }

  const admin = createAdminClient();
  const { data: propMembers } = await admin
    .from("property_memberships")
    .select("user_id, role")
    .eq("property_id", request.property_id)
    .in("role", ["property_admin", "procurement"]);
  (propMembers || []).forEach((m: any) => recipientIds.add(String(m.user_id)));

  // Procurement users are stored in organization_memberships, not property_memberships
  if (request.organization_id) {
    const { data: orgMembers } = await admin
      .from("organization_memberships")
      .select("user_id, role")
      .eq("organization_id", request.organization_id)
      .eq("role", "procurement");
    (orgMembers || []).forEach((m: any) => recipientIds.add(String(m.user_id)));
  }
}

export async function afterMaterialRequestCreated(requestId: string): Promise<void> {
  try {
    const request = await loadRequest(requestId);
    if (!request) return;

    const recipientIds = new Set<string>();
    if (request.assignee_uid) recipientIds.add(String(request.assignee_uid));
    await approverAndProcurementRecipients(request, recipientIds);
    if (recipientIds.size === 0) return;

    await sendPushNotification({
      userIds: Array.from(recipientIds),
      ticketId: request.ticket_id ?? undefined,
      propertyId: request.property_id ?? undefined,
      organizationId: request.organization_id ?? undefined,
      type: "MATERIAL_REQUEST_PENDING",
      title: "Material Request Pending Quotation 📥",
      message: `${request.requester?.full_name || "A team member"} has requested materials ${formatAmount(request.total_amount)} for ${request.properties?.name || "the property"}. Please add vendor quotation.`,
      deepLink: DEEP_LINK,
      priority: "HIGH",
    });
  } catch (err) {
    console.error("[Notifications] afterMaterialRequestCreated error:", err);
  }
}

export async function afterMaterialRequestEscalated(requestId: string): Promise<void> {
  try {
    const request = await loadRequest(requestId);
    if (!request) return;

    const recipientIds = new Set<string>();
    await approverAndProcurementRecipients(request, recipientIds);
    const amount = formatAmount(request.total_amount);

    // The original requester is told the request went up for approval.
    if (request.requested_by) {
      await sendPushNotification({
        userId: String(request.requested_by),
        ticketId: request.ticket_id ?? undefined,
        propertyId: request.property_id ?? undefined,
        organizationId: request.organization_id ?? undefined,
        type: "MATERIAL_REQUEST_STATUS_CHANGE",
        title: "Material Request Escalated ⏳",
        message: `Your material request ${amount} has been escalated to higher management for approval.`,
        deepLink: DEEP_LINK,
        priority: "NORMAL",
      });
    }

    if (recipientIds.size > 0) {
      await sendPushNotification({
        userIds: Array.from(recipientIds),
        ticketId: request.ticket_id ?? undefined,
        propertyId: request.property_id ?? undefined,
        organizationId: request.organization_id ?? undefined,
        type: "MATERIAL_REQUEST_PENDING",
        title: "Material Request Escalated — Approval Needed 📥",
        message: `A material request from ${request.requester?.full_name || "a team member"} ${amount} has been escalated to you for approval at ${request.properties?.name || "the property"}. Please review and approve.`,
        deepLink: DEEP_LINK,
        priority: "HIGH",
      });
    }
  } catch (err) {
    console.error("[Notifications] afterMaterialRequestEscalated error:", err);
  }
}

export async function afterMaterialRequestAssigned(requestId: string): Promise<void> {
  try {
    const request = await loadRequest(requestId);
    if (!request || !request.assignee_uid) return;

    await sendPushNotification({
      userId: String(request.assignee_uid),
      ticketId: request.ticket_id ?? undefined,
      propertyId: request.property_id ?? undefined,
      organizationId: request.organization_id ?? undefined,
      type: "MATERIAL_REQUEST_ASSIGNED",
      title: "Material Request Approved — Action Required 📦",
      message: `A material request from ${request.requester?.full_name || "someone"} has been approved and assigned to you for ${request.properties?.name || "the property"}. Please proceed with ordering.`,
      deepLink: DEEP_LINK,
      priority: "HIGH",
    });
  } catch (err) {
    console.error("[Notifications] afterMaterialRequestAssigned error:", err);
  }
}

/** Web NotificationService.afterMaterialRequestQuoted: requester + assignee. */
export async function afterMaterialRequestQuoted(requestId: string): Promise<void> {
  try {
    const request = await loadRequest(requestId);
    if (!request) return;
    const recipientIds = new Set<string>();
    if (request.requested_by) recipientIds.add(String(request.requested_by));
    if (request.assignee_uid) recipientIds.add(String(request.assignee_uid));
    if (recipientIds.size === 0) return;

    await sendPushNotification({
      userIds: Array.from(recipientIds),
      ticketId: request.ticket_id ?? undefined,
      propertyId: request.property_id ?? undefined,
      organizationId: request.organization_id ?? undefined,
      type: "MATERIAL_REQUEST_QUOTED",
      title: "Quotation Added & Budget Deducted ✅",
      message: `Procurement has added a quotation ${formatAmount(request.total_amount)} for ${request.properties?.name || "the property"}. Budget has been deducted.`,
      deepLink: DEEP_LINK,
      priority: "NORMAL",
    });
  } catch (err) {
    console.error("[Notifications] afterMaterialRequestQuoted error:", err);
  }
}

/** Web NotificationService.afterMaterialRequestAcknowledged: the requester only. */
export async function afterMaterialRequestAcknowledged(requestId: string): Promise<void> {
  try {
    const request = await loadRequest(requestId);
    if (!request || !request.requested_by) return;

    await sendPushNotification({
      userId: String(request.requested_by),
      ticketId: request.ticket_id ?? undefined,
      propertyId: request.property_id ?? undefined,
      organizationId: request.organization_id ?? undefined,
      type: "MATERIAL_REQUEST_ACKNOWLEDGED",
      title: "Request Acknowledged 👀",
      message: `Your material request for ${request.properties?.name || "the property"} has been seen and acknowledged by the Procurement team.`,
      deepLink: `/tickets/${request.ticket_id}`,
    });
  } catch (err) {
    console.error("[Notifications] afterMaterialRequestAcknowledged error:", err);
  }
}

/**
 * Web NotificationService.afterMaterialRequestStatusChanged: requester + assignee; for
 * ordered/delivered also property admins/procurement and org procurement.
 */
export async function afterMaterialRequestStatusChanged(requestId: string, status: string): Promise<void> {
  try {
    const request = await loadRequest(requestId);
    if (!request) return;

    const recipientIds = new Set<string>();
    if (request.requested_by) recipientIds.add(String(request.requested_by));
    if (request.assignee_uid) recipientIds.add(String(request.assignee_uid));

    if (["ordered", "delivered"].includes(status)) {
      const admin = createAdminClient();
      const { data: propMembers } = await admin
        .from("property_memberships")
        .select("user_id")
        .eq("property_id", request.property_id)
        .in("role", ["property_admin", "procurement"]);
      (propMembers || []).forEach((m: any) => recipientIds.add(String(m.user_id)));
      if (request.organization_id) {
        const { data: orgMembers } = await admin
          .from("organization_memberships")
          .select("user_id")
          .eq("organization_id", request.organization_id)
          .eq("role", "procurement");
        (orgMembers || []).forEach((m: any) => recipientIds.add(String(m.user_id)));
      }
    }
    if (recipientIds.size === 0) return;

    const statusMap: Record<string, string> = {
      pending_quotation: "Pending Quotation ⏳",
      quoted: "Quoted & Budget Deducted ✅",
      approved: "Approved ✅",
      rejected: "Rejected ❌",
      ordered: "Ordered 📦",
      delivered: "Delivered/Received 🚚",
      cancelled: "Cancelled 🚫",
    };
    const statusLabel = statusMap[status] || String(status).replace("_", " ");

    await sendPushNotification({
      userIds: Array.from(recipientIds),
      ticketId: request.ticket_id ?? undefined,
      propertyId: request.property_id ?? undefined,
      organizationId: request.organization_id ?? undefined,
      type: "MATERIAL_REQUEST_STATUS_CHANGE",
      title: `Material Request ${statusLabel}`,
      message: `Material request for ${request.properties?.name || "the property"} has been marked as ${statusLabel}.`,
      deepLink: DEEP_LINK,
    });
  } catch (err) {
    console.error("[Notifications] afterMaterialRequestStatusChanged error:", err);
  }
}
