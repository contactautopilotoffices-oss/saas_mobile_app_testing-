import { supabaseAdmin } from "@/lib/supabase/lazyAdmin";
import { EmailService } from "@/lib/services/EmailService";
import { AiSensyService, sanitizeWhatsAppParam } from "@/lib/services/AiSensyService";
import { MONTH_NAMES } from "./requisitionApproval";

/**
 * "PO issued" alerts for a monthly requisition. Mirrors web
 * saas_one/app/api/procurement/requisitions/[id]/route.ts (the `updateStatus === 'ordered'` block):
 *
 *  - Email: EmailRecipientResolver.resolveRecipients({ featureKey: 'requisition_po_issued',
 *    contextualEmails: [uploader email] }) then EmailService.sendGenericNotificationEmail with
 *    web's subject, title and body.
 *  - WhatsApp: WhatsAppEventProcessor.dispatch({ featureKey / templateEventKey
 *    'requisition_po_issued', contextualUserIds: { requesterId: uploaded_by } }) — recipient
 *    resolution (WhatsAppRecipientResolver), org template map (default campaign
 *    requisition_po_issued_v1, 7 params), per-recipient user_name, then
 *    WhatsAppQueueService.enqueue (system_config switches, 2-minute dedup per entity + phone +
 *    template, whatsapp_queue row, atomic claim, AiSensy template send, status update).
 *
 * Not ported: web's opportunistic write-back of phones found in employee_profiles / auth into
 * users.phone (the found phone is used directly instead).
 *
 * Never throws: a notification failure must not fail the PO.
 */

const FEATURE_KEY = "requisition_po_issued";
const EVENT_TYPE = "REQUISITION_PO_ISSUED";
const DEFAULT_CAMPAIGN = "requisition_po_issued_v1";
const PARAM_KEYS = ["user_name", "month", "year", "property", "vendor_name", "po_number", "total_amount"];

/** web DEFAULT_EMAIL_SERVICE_CONFIG / DEFAULT_WHATSAPP_SERVICE_CONFIG requisition_po_issued (identical). */
const DEFAULT_CONFIG = { enabled: true, roles: ["property_admin"], user_ids: [] as string[], notify_requester: true };

const ORG_SCOPED_ROLES = new Set([
  "org_super_admin", "master_admin", "procurement", "procurement_user", "org_admin", "owner", "admin",
  "bd_admin", "bd_super_admin", "bd_rep", "sales", "sales_executive", "accounts",
]);

const VALID_APP_ROLES = new Set([
  "master_admin", "org_super_admin", "property_admin", "staff", "tenant",
  "food_vendor", "mst", "security", "vendor", "soft_service_staff",
  "soft_service_supervisor", "soft_service_manager", "super_tenant",
  "maintenance_vendor", "procurement", "bd_rep", "bd_admin", "org_admin",
  "accounts", "ops_super_admin", "hr", "hr_head", "tech", "it", "design",
]);

type AnyRecord = Record<string, any>;

interface FeatureConfig {
  enabled: boolean;
  roles: string[];
  user_ids: string[];
  custom_emails: string[];
  notify_assignee?: boolean;
  notify_requester?: boolean;
  notify_approver?: boolean;
}

export interface PoIssuedContext {
  requisition: AnyRecord; // the row before the update (web `existing`)
  propertyName: string;
  uploader: { id?: string; full_name?: string | null; email?: string | null } | null;
  poInfo: AnyRecord;
}

function normalizeAndFilterRoles(roles: string[]): string[] {
  const out = new Set<string>();
  for (const r of roles) {
    const lower = (r || "").trim().toLowerCase();
    if (lower === "soft_services" || lower === "staff_soft_services") {
      out.add("soft_service_staff");
      out.add("soft_service_manager");
      out.add("soft_service_supervisor");
    } else if (VALID_APP_ROLES.has(lower)) {
      out.add(lower);
    }
  }
  return Array.from(out);
}

const contextualFlag = (overrideVal: any, ruleVal: any, fallback: boolean): boolean => {
  if (overrideVal !== undefined) return overrideVal === true;
  if (ruleVal !== undefined) return ruleVal === true;
  return fallback;
};

/** Shared matrix / legacy-config lookup of both web resolvers, for one channel. */
function featureConfig(orgData: AnyRecord | null, channel: "email" | "whatsapp", propertyId: string | null): FeatureConfig {
  const matrix = orgData?.notification_matrix || {};
  let rule: AnyRecord | null = null;
  for (const mod of Object.values(matrix)) {
    if (mod && typeof mod === "object" && (mod as AnyRecord)[FEATURE_KEY]) {
      rule = (mod as AnyRecord)[FEATURE_KEY];
      break;
    }
  }

  if (rule) {
    const override = propertyId && rule.property_overrides?.[propertyId] ? rule.property_overrides[propertyId] : null;
    const masterEnabled = override && override.enabled !== undefined ? override.enabled !== false : rule.enabled !== false;
    const channelEnabled = masterEnabled && (
      override?.channels && override.channels[channel] !== undefined
        ? override.channels[channel] === true
        : rule.channels?.[channel] === true
    );
    return {
      enabled: channelEnabled,
      roles: override?.roles || rule.roles || [],
      user_ids: override?.user_ids || rule.user_ids || [],
      custom_emails: override?.custom_emails || rule.custom_emails || [],
      notify_assignee: contextualFlag(override?.notify_assignee, rule.notify_assignee, true),
      notify_requester: contextualFlag(override?.notify_requester, rule.notify_requester, true),
      notify_approver: contextualFlag(override?.notify_approver, rule.notify_approver, true),
    };
  }

  const legacyMap = channel === "email" ? orgData?.email_service_config : orgData?.whatsapp_service_config;
  let config: AnyRecord = legacyMap?.[FEATURE_KEY] || DEFAULT_CONFIG;
  if (propertyId && config.property_overrides?.[propertyId]) {
    const override = config.property_overrides[propertyId];
    config = { ...config, ...override, enabled: override.enabled !== undefined ? override.enabled : config.enabled };
  }
  return {
    // Email resolver treats an unset flag as off; WhatsApp resolver as on (web).
    enabled: channel === "email" ? Boolean(config.enabled) : config.enabled !== false,
    roles: config.roles || [],
    user_ids: config.user_ids || [],
    custom_emails: config.custom_emails || [],
    notify_assignee: config.notify_assignee,
    notify_requester: config.notify_requester,
    notify_approver: config.notify_approver,
  };
}

function splitRoles(roles: string[]) {
  const target = normalizeAndFilterRoles(roles);
  return {
    target,
    orgRoles: target.filter((r) => ORG_SCOPED_ROLES.has(r)),
    propertyRoles: target.filter((r) => !ORG_SCOPED_ROLES.has(r)),
  };
}

function emailOf(row: AnyRecord): string | null {
  return row?.users?.email || (Array.isArray(row?.users) ? row.users[0]?.email : null) || null;
}

/** web EmailRecipientResolver.resolveRecipients (legacy contextualEmails form, as the web route calls it). */
async function resolveEmails(orgData: AnyRecord | null, organizationId: string, propertyId: string | null, contextualEmails: string[]): Promise<string[]> {
  const config = featureConfig(orgData, "email", propertyId);
  if (!config.enabled) return [];
  const { target, orgRoles, propertyRoles } = splitRoles(config.roles);
  const emails = new Set<string>();
  const add = (e: unknown) => { if (typeof e === "string" && e.trim()) emails.add(e.trim().toLowerCase()); };

  config.custom_emails.forEach(add);
  if (config.notify_requester !== false || config.notify_assignee !== false || config.notify_approver !== false) {
    contextualEmails.forEach(add);
  }

  const [orgRes, propRes, directRes, procurementRes] = await Promise.all([
    orgRoles.length
      ? supabaseAdmin.from("organization_memberships").select("users:user_id(email)")
          .eq("organization_id", organizationId).eq("is_active", true).in("role", orgRoles)
      : Promise.resolve({ data: null as any }),
    propertyId && propertyRoles.length
      ? supabaseAdmin.from("property_memberships").select("users:user_id(email)")
          .eq("property_id", propertyId).eq("is_active", true).in("role", propertyRoles)
      : Promise.resolve({ data: null as any }),
    config.user_ids.length
      ? supabaseAdmin.from("users").select("email").in("id", config.user_ids)
      : Promise.resolve({ data: null as any }),
    target.some((r) => r.includes("procurement"))
      ? supabaseAdmin.from("users").select("email, role")
          .or("role.eq.procurement,role.eq.procurement_user,email.ilike.%procurement%,email.ilike.%purchase%")
      : Promise.resolve({ data: null as any }),
  ]);
  ((orgRes as any).data || []).forEach((m: AnyRecord) => add(emailOf(m)));
  ((propRes as any).data || []).forEach((m: AnyRecord) => add(emailOf(m)));
  ((directRes as any).data || []).forEach((u: AnyRecord) => add(u?.email));
  ((procurementRes as any).data || []).forEach((u: AnyRecord) => add(u?.email));
  return Array.from(emails);
}

const cleanPhone = (raw: unknown) => (raw ? String(raw).replace(/[^0-9+]/g, "").trim() : "");
const usablePhone = (raw: unknown) => {
  const s = raw ? String(raw).trim() : "";
  return s && s.toLowerCase() !== "n/a" ? s : "";
};
/** web alertClassification.normalizePhoneKey */
const phoneKey = (phone?: string | null) => {
  const raw = phone ? String(phone).replace(/[^0-9]/g, "") : "";
  return raw.length > 10 && raw.startsWith("91") ? raw.slice(-10) : raw;
};

interface WaRecipient { id: string; phone: string; name: string | null }

/** web WhatsAppRecipientResolver.resolveRecipients + the contextual part of WhatsAppEventProcessor.dispatch. */
async function resolveWhatsApp(orgData: AnyRecord | null, organizationId: string, propertyId: string | null, requesterId: string | null): Promise<WaRecipient[]> {
  const config = featureConfig(orgData, "whatsapp", propertyId);
  if (!config.enabled) return [];
  const { orgRoles, propertyRoles } = splitRoles(config.roles);

  const ids = new Set<string>();
  config.user_ids.forEach((id) => { if (typeof id === "string" && id.trim()) ids.add(id.trim()); });
  if (config.notify_requester && requesterId) ids.add(requesterId.trim());

  const [orgRes, propRes] = await Promise.all([
    orgRoles.length
      ? supabaseAdmin.from("organization_memberships").select("user_id")
          .eq("organization_id", organizationId).eq("is_active", true).in("role", orgRoles)
      : Promise.resolve({ data: null as any }),
    propertyId && propertyRoles.length
      ? supabaseAdmin.from("property_memberships").select("user_id")
          .eq("property_id", propertyId).eq("is_active", true).in("role", propertyRoles)
      : Promise.resolve({ data: null as any }),
  ]);
  ((orgRes as any).data || []).forEach((m: AnyRecord) => m?.user_id && ids.add(m.user_id));
  ((propRes as any).data || []).forEach((m: AnyRecord) => m?.user_id && ids.add(m.user_id));
  if (ids.size === 0) return [];

  const { data: users } = await supabaseAdmin.from("users").select("id, phone, full_name").in("id", Array.from(ids));
  const map = new Map<string, WaRecipient>();
  ((users || []) as AnyRecord[]).forEach((u) => map.set(u.id, { id: u.id, phone: cleanPhone(usablePhone(u.phone)), name: u.full_name || null }));

  // Phone fallbacks, as web: employee_profiles, then the auth user.
  let missing = Array.from(ids).filter((id) => (map.get(id)?.phone || "").length < 10);
  if (missing.length) {
    try {
      const { data: emps } = await supabaseAdmin.from("employee_profiles").select("user_id, phone, full_name").in("user_id", missing);
      ((emps || []) as AnyRecord[]).forEach((e) => {
        const phone = cleanPhone(e?.phone);
        if (phone.length >= 10) map.set(e.user_id, { id: e.user_id, phone, name: e.full_name || map.get(e.user_id)?.name || null });
      });
    } catch {
      // ignore, as web
    }
    missing = missing.filter((id) => (map.get(id)?.phone || "").length < 10);
    await Promise.all(missing.map(async (uid) => {
      try {
        const { data } = await supabaseAdmin.auth.admin.getUserById(uid);
        const raw = data?.user?.phone || data?.user?.user_metadata?.phone;
        const phone = cleanPhone(raw);
        if (phone.length >= 10) map.set(uid, { id: uid, phone, name: data?.user?.user_metadata?.full_name || map.get(uid)?.name || null });
      } catch {
        // ignore, as web
      }
    }));
  }

  // One copy per phone number (web dispatch dedup).
  const seen = new Set<string>();
  const out: WaRecipient[] = [];
  for (const u of map.values()) {
    if (u.phone.length < 10) continue;
    const key = phoneKey(u.phone);
    if (key.length >= 10 && !seen.has(key)) {
      seen.add(key);
      out.push(u);
    }
  }
  return out;
}

/** web WhatsAppQueueService.enqueue (template branch) for one recipient. */
async function enqueueAndSend(input: {
  recipient: WaRecipient; organizationId: string; entityId: string; message: string; templateName: string; templateParams: string[];
}): Promise<void> {
  const { recipient, organizationId, entityId, message, templateName, templateParams } = input;

  try {
    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    const { data: recent } = await supabaseAdmin.from("whatsapp_queue")
      .select("phone, template_name, event_type")
      .eq("entity_id", entityId).in("phone", [recipient.phone])
      .gte("created_at", twoMinutesAgo);
    if ((recent || []).some((r: AnyRecord) => `${r.phone}_${r.template_name || r.event_type}` === `${recipient.phone}_${templateName}`)) return;
  } catch (e) {
    console.warn("[PoIssuedNotifications] dedup check warning:", e);
  }

  const { data: inserted, error } = await supabaseAdmin.from("whatsapp_queue").insert({
    ticket_id: null,
    user_id: recipient.id,
    phone: recipient.phone,
    message,
    media_url: null,
    media_type: null,
    event_type: EVENT_TYPE,
    status: "pending",
    organization_id: organizationId,
    template_name: templateName,
    template_params: templateParams.map((p) => sanitizeWhatsAppParam(p)),
    entity_id: entityId,
  }).select("id, phone, template_params").maybeSingle();
  if (error || !inserted) {
    if (error) console.error("[PoIssuedNotifications] queue insert failed:", error.message);
    return;
  }

  // Atomic claim, as web: only a still-pending, unclaimed row is sent here.
  const { data: claimed } = await supabaseAdmin.from("whatsapp_queue")
    .update({ processed_at: new Date().toISOString() })
    .eq("id", inserted.id).eq("status", "pending").is("processed_at", null)
    .select("id").maybeSingle();
  if (!claimed) return;

  const res = await AiSensyService.sendTemplate({
    phone: inserted.phone,
    campaignName: templateName,
    templateParams: (Array.isArray(inserted.template_params) ? inserted.template_params : templateParams).map((p: unknown) => sanitizeWhatsAppParam(p)),
  });
  await supabaseAdmin.from("whatsapp_queue").update({
    status: res.success ? "sent" : "failed",
    sent_at: res.success ? new Date().toISOString() : null,
    error_message: res.error || null,
    retry_count: res.success ? 0 : 1,
  }).eq("id", inserted.id);
}

async function whatsappEnabledBySystemConfig(): Promise<boolean> {
  const { data } = await supabaseAdmin.from("system_config").select("key, value")
    .in("key", ["whatsapp_notifications_enabled", "whatsapp_procurement_enabled"]);
  const map = ((data || []) as AnyRecord[]).reduce((acc, row) => ({ ...acc, [row.key]: row.value === true }), {} as Record<string, boolean>);
  return map.whatsapp_notifications_enabled !== false && map.whatsapp_procurement_enabled !== false;
}

export async function notifyRequisitionPoIssued(ctx: PoIssuedContext): Promise<void> {
  const { requisition: existing, uploader, poInfo } = ctx;
  const organizationId: string = existing.organization_id;
  const propertyId: string | null = existing.property_id || null;
  if (!organizationId) return;

  const monthName = MONTH_NAMES[(existing.requisition_month || 1) - 1];
  const floorTag = existing.floor_tag && existing.floor_tag !== "All Floors" ? ` (${existing.floor_tag})` : "";
  const propertyDisplay = `${ctx.propertyName || "Site Property"}${floorTag}`;

  let orgData: AnyRecord | null = null;
  try {
    const { data } = await supabaseAdmin.from("organization_settings")
      .select("notification_matrix, email_service_config, whatsapp_service_config, whatsapp_templates")
      .eq("organization_id", organizationId).maybeSingle();
    orgData = data as AnyRecord | null;
  } catch (e) {
    console.error("[PoIssuedNotifications] settings read failed:", e);
  }

  // ── Email (web wording) ──
  try {
    const emails = await resolveEmails(orgData, organizationId, propertyId, uploader?.email ? [uploader.email] : []);
    if (emails.length > 0) {
      await EmailService.sendGenericNotificationEmail({
        emailTo: emails.join(", "),
        subject: `[PO Issued] Monthly Requisition #${poInfo.po_number} for ${propertyDisplay}`,
        title: `Purchase Order Issued 🛒`,
        htmlBody: `
                                <p>Hello,</p>
                                <p>The Purchase Order for the <b>${propertyDisplay}</b> (${monthName} ${existing.requisition_year}) monthly requisition has been officially issued to <b>${poInfo.vendor_name}</b>.</p>
                                <ul>
                                    <li><b>PO Number:</b> #${poInfo.po_number}</li>
                                    <li><b>Vendor:</b> ${poInfo.vendor_name}</li>
                                    <li><b>Total Amount:</b> ₹${Number(poInfo.total_po_amount).toLocaleString("en-IN")}</li>
                                    ${poInfo.expected_delivery_date ? `<li><b>Expected Delivery:</b> ${poInfo.expected_delivery_date}</li>` : ""}
                                    ${poInfo.file_url ? `<li><b>PO Document:</b> <a href="${poInfo.file_url}" target="_blank">Download PO</a></li>` : ""}
                                </ul>
                                <p>Items will be delivered to site as per schedule. Please conduct physical stock verification upon arrival.</p>
                            `,
      });
    }
  } catch (e) {
    console.error("[PoIssuedNotifications] email failed:", e);
  }

  // ── WhatsApp (web template + params) ──
  try {
    if (!(await whatsappEnabledBySystemConfig())) return;
    const recipients = await resolveWhatsApp(orgData, organizationId, propertyId, existing.uploaded_by || null);
    if (recipients.length === 0) return;

    const templateName: string = orgData?.whatsapp_templates?.[FEATURE_KEY]?.campaign_name || DEFAULT_CAMPAIGN;
    const paramValues: Record<string, string> = {
      user_name: uploader?.full_name || "Site Admin",
      month: monthName,
      year: String(existing.requisition_year || new Date().getFullYear()),
      property: propertyDisplay,
      vendor_name: poInfo.vendor_name || "Vendor",
      po_number: poInfo.po_number || "PO-1001",
      total_amount: Number(poInfo.total_po_amount || 0).toLocaleString("en-IN"),
    };
    const message = `PO #${poInfo.po_number} issued to ${poInfo.vendor_name} for ${propertyDisplay}`;

    await Promise.allSettled(recipients.map((recipient) => {
      const values: Record<string, string> = { ...paramValues, user_name: recipient.name?.trim() || paramValues.user_name || "Team" };
      return enqueueAndSend({
        recipient,
        organizationId,
        entityId: String(existing.id),
        message,
        templateName,
        templateParams: PARAM_KEYS.map((key) => sanitizeWhatsAppParam(values[key])),
      });
    }));
  } catch (e) {
    console.error("[PoIssuedNotifications] WhatsApp failed:", e);
  }
}
