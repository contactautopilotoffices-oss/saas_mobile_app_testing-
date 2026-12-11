import { createAdminClient } from "@/lib/supabase/admin";
import { sendPushNotification } from "@/lib/notificationService";

/**
 * Monthly requisition feedback notification, mirrored from web
 * saas_one/backend/services/NotificationService.ts afterMonthlyFeedbackSubmitted.
 *
 * Web resolves recipients through the WhatsApp omnichannel matrix (feature key
 * `monthly_requisition_feedback_submitted`, default roles procurement / purchase_manager /
 * org_super_admin) and then sends WhatsApp, email, in-app/push and voice. The mobile server
 * has no WhatsApp/email/voice resolver, so only the in-app/push channel is sent here, to the
 * same recipients (matrix roles + configured user ids, or the default roles) plus the
 * submitter. Same type, title, message and deep link as web.
 *
 * Swallows its own errors: a notification failure must never fail the submission.
 */

const FEATURE_KEY = "monthly_requisition_feedback_submitted";
const DEFAULT_ROLES = ["procurement", "purchase_manager", "org_super_admin"];
const ORG_SCOPED_ROLES = new Set([
  "org_super_admin", "master_admin", "procurement", "procurement_user", "org_admin", "owner", "admin",
  "bd_admin", "bd_super_admin", "bd_rep", "sales", "sales_executive", "accounts",
]);
const MONTH_NAMES = ["", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

async function resolveRecipients(organizationId: string, propertyId: string): Promise<{ enabled: boolean; userIds: string[] }> {
  const admin = createAdminClient();
  const { data: orgData } = await admin
    .from("organization_settings")
    .select("notification_matrix, whatsapp_service_config")
    .eq("organization_id", organizationId)
    .maybeSingle();

  const matrix = (orgData as any)?.notification_matrix || {};
  let rule: any = null;
  for (const mod of Object.values(matrix)) {
    if (mod && typeof mod === "object" && (mod as any)[FEATURE_KEY]) {
      rule = (mod as any)[FEATURE_KEY];
      break;
    }
  }

  let enabled = true;
  let roles: string[] = DEFAULT_ROLES;
  let userIds: string[] = [];
  if (rule) {
    const override = rule.property_overrides?.[propertyId] || null;
    const masterEnabled = override && override.enabled !== undefined ? override.enabled !== false : rule.enabled !== false;
    const waEnabled =
      override?.channels?.whatsapp !== undefined ? override.channels.whatsapp === true : rule.channels?.whatsapp === true;
    enabled = masterEnabled && waEnabled;
    roles = override?.roles || rule.roles || [];
    userIds = override?.user_ids || rule.user_ids || [];
  } else {
    const legacy = (orgData as any)?.whatsapp_service_config?.[FEATURE_KEY];
    if (legacy) {
      enabled = legacy.enabled !== false;
      roles = legacy.roles || [];
      userIds = legacy.user_ids || [];
    }
  }
  if (!enabled) return { enabled: false, userIds: [] };

  const ids = new Set<string>(userIds.filter((id) => typeof id === "string" && id.trim()).map((id) => id.trim()));
  const orgRoles = roles.filter((r) => ORG_SCOPED_ROLES.has(String(r).toLowerCase()));
  const propRoles = roles.filter((r) => !ORG_SCOPED_ROLES.has(String(r).toLowerCase()));

  const [orgRes, propRes] = await Promise.all([
    orgRoles.length
      ? admin.from("organization_memberships").select("user_id").eq("organization_id", organizationId).eq("is_active", true).in("role", orgRoles)
      : Promise.resolve({ data: [] as any[] }),
    propRoles.length
      ? admin.from("property_memberships").select("user_id").eq("property_id", propertyId).eq("is_active", true).in("role", propRoles)
      : Promise.resolve({ data: [] as any[] }),
  ]);
  (orgRes.data || []).forEach((m: any) => m?.user_id && ids.add(m.user_id));
  (propRes.data || []).forEach((m: any) => m?.user_id && ids.add(m.user_id));

  return { enabled: true, userIds: Array.from(ids) };
}

export async function afterMonthlyFeedbackSubmitted(feedbackId: string): Promise<void> {
  try {
    const admin = createAdminClient();
    const { data: fb, error } = await admin
      .from("monthly_requisition_feedback")
      .select("*, properties(name, organization_id), submitter:users!submitted_by(full_name, email, phone)")
      .eq("id", feedbackId)
      .single();
    if (error || !fb) return;

    const f = fb as any;
    const organizationId = f.organization_id || f.properties?.organization_id;
    const propertyName = f.properties?.name || "Property";
    const submitterName = f.submitter?.full_name || "Property Admin";
    const monthStr = `${MONTH_NAMES[f.month] || f.month} ${f.year}`;

    const recipients = organizationId ? await resolveRecipients(organizationId, f.property_id) : { enabled: false, userIds: [] };
    const targetUserIds = Array.from(new Set([...recipients.userIds, f.submitted_by])).filter(Boolean);
    if (targetUserIds.length === 0) return;

    await sendPushNotification({
      userIds: targetUserIds,
      propertyId: f.property_id,
      organizationId,
      type: "MONTHLY_FEEDBACK_SUBMITTED",
      title: "Monthly Requisition Feedback Submitted 📋",
      message: `Monthly requisition feedback for ${propertyName} (${monthStr}) submitted by ${submitterName}.`,
      deepLink: `/procurement?tab=feedback&id=${f.id}`,
    });
  } catch (err) {
    console.error("[Notifications] afterMonthlyFeedbackSubmitted error:", err);
  }
}
