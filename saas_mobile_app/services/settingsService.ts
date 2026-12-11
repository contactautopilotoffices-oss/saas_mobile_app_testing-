/**
 * Property settings / profile calls (parity with web PropertyManagement, PropertyFeaturesModal,
 * ticket-config, SettingsView and WallpaperSettings). All go through the mobile server.
 */
import { apiFetch } from '@/utils/api/mobileApi';

// ─── Property ────────────────────────────────────────────────────────────────

export interface PropertyDetails {
  id: string;
  organization_id: string;
  code?: string | null;
  name: string;
  status?: string | null;
  image_url?: string | null;
  address?: string | null;
}

export const PROPERTY_STATUSES = ['active', 'inactive', 'maintenance'] as const;

export async function getPropertyDetails(propertyId: string): Promise<{ property: PropertyDetails | null; canManage: boolean }> {
  const res = await apiFetch<{ property?: PropertyDetails; can_manage?: boolean }>(`/api/properties/${propertyId}`);
  return { property: res.property ?? null, canManage: !!res.can_manage };
}

/** Same body as web EditPropertyModal: { name, status, image_url } */
export async function updateProperty(
  propertyId: string,
  patch: { name: string; status: string; image_url: string | null }
): Promise<PropertyDetails> {
  const res = await apiFetch<{ success?: boolean; property?: PropertyDetails; error?: string }>(`/api/properties/${propertyId}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  if (!res.success || !res.property) throw new Error(res.error || 'Failed to update property');
  return res.property;
}

/** Web POST /api/properties/upload-image. Returns the public URL to save as image_url. */
export async function uploadPropertyImage(uri: string, scope: { propertyId?: string; organizationId?: string }): Promise<string> {
  const formData = new FormData();
  const isPng = /\.png($|\?)/i.test(uri);
  const isWebp = /\.webp($|\?)/i.test(uri);
  formData.append('file', {
    uri,
    name: isPng ? 'property-image.png' : isWebp ? 'property-image.webp' : 'property-image.jpg',
    type: isPng ? 'image/png' : isWebp ? 'image/webp' : 'image/jpeg',
  } as any);
  if (scope.propertyId) formData.append('propertyId', scope.propertyId);
  if (scope.organizationId) formData.append('organizationId', scope.organizationId);

  const res = await apiFetch<{ success?: boolean; url?: string; error?: string }>('/api/properties/upload-image', {
    method: 'POST',
    body: formData as any,
  });
  if (!res.url) throw new Error(res.error || 'Upload failed');
  return res.url;
}

// ─── Property features (web PropertyFeaturesModal) ──────────────────────────

export interface PropertyFeature {
  id?: string;
  feature_key: string;
  is_enabled: boolean;
  settings?: any;
}

/** The toggles web PropertyFeaturesModal manages */
export const MANAGED_FEATURES = [
  { key: 'ticket_validation', label: 'Ticket Validation', description: 'Require tenant approval before closing tickets' },
];

export async function getPropertyFeatures(propertyId: string): Promise<PropertyFeature[]> {
  const res = await apiFetch<{ features?: PropertyFeature[] }>(`/api/properties/${propertyId}/features`);
  return res.features ?? [];
}

export async function setPropertyFeature(propertyId: string, featureKey: string, isEnabled: boolean): Promise<PropertyFeature> {
  const res = await apiFetch<{ feature?: PropertyFeature; error?: string }>(`/api/properties/${propertyId}/features`, {
    method: 'PATCH',
    body: JSON.stringify({ feature_key: featureKey, is_enabled: isEnabled }),
  });
  if (!res.feature) throw new Error(res.error || 'Update failed');
  return res.feature;
}

/** Web rule: a feature with no row counts as enabled */
export function isFeatureEnabled(features: PropertyFeature[], key: string): boolean {
  const f = features.find((x) => x.feature_key === key);
  return f ? f.is_enabled : true;
}

// ─── Ticket config (web /api/properties/[id]/ticket-config) ─────────────────

export interface SkillGroup {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  is_manual_assign?: boolean;
}

export interface IssueCategory {
  id: string;
  code: string;
  name: string;
  sla_hours?: number | null;
  priority?: string | null;
  icon?: string | null;
  skill_group_id?: string | null;
  skill_group?: { id: string; code: string; name: string; is_manual_assign?: boolean } | null;
}

export interface TicketConfig {
  skill_groups: SkillGroup[];
  issue_categories: IssueCategory[];
  can_manage: boolean;
}

export async function getTicketConfig(propertyId: string): Promise<TicketConfig> {
  const res = await apiFetch<Partial<TicketConfig>>(`/api/properties/${propertyId}/ticket-config`);
  return {
    skill_groups: res.skill_groups ?? [],
    issue_categories: res.issue_categories ?? [],
    can_manage: !!res.can_manage,
  };
}

/** Upserts the default skill groups + issue categories (web POST ticket-config) */
export async function seedTicketConfig(propertyId: string): Promise<void> {
  const res = await apiFetch<{ success?: boolean; error?: string }>(`/api/properties/${propertyId}/ticket-config`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  if (!res.success) throw new Error(res.error || 'Failed to load default categories');
}

// ─── Profile (web SettingsView + /api/users/profile) ────────────────────────

export interface MyProfile {
  id: string;
  full_name: string;
  email: string;
  phone?: string | null;
  user_photo_url?: string | null;
  employee_code?: string | null;
  designation?: string | null;
  department?: string | null;
  location?: string | null;
  reporting_manager_name?: string | null;
  vendor?: { id: string; shop_name: string } | null;
  property_memberships?: { property_id: string; role: string }[];
  organization_memberships?: { organization_id: string; role: string; organizations?: { name?: string } | null }[];
}

export interface ProfileUpdate {
  full_name: string;
  phone: string | null;
  employee_code?: string;
  designation?: string;
  shop_name?: string;
}

export async function updateMyProfile(userId: string, update: ProfileUpdate): Promise<void> {
  const res = await apiFetch<{ success?: boolean; error?: string }>(`/api/users/${userId}`, {
    method: 'PATCH',
    body: JSON.stringify(update),
  });
  if (!res.success) throw new Error(res.error || 'Failed to update profile');
}

const TENANT_ROLES = ['tenant', 'super_tenant', 'tenant_user', 'resident', 'client'];
const EMPLOYEE_ROLES = [
  'staff', 'mst', 'property_admin', 'soft_service_manager',
  'soft_service_supervisor', 'soft_service_staff', 'org_admin',
  'org_super_admin', 'ops_super_admin', 'master_admin', 'hr', 'hr_head',
];

/**
 * Web SettingsView isTenantAccount: tenant session/metadata role, or memberships with no
 * employee role. Tenants do not see employee code, designation or reporting manager.
 */
export function isTenantAccount(roles: string[], sessionRole?: string | null, metadataRole?: string | null): boolean {
  if (TENANT_ROLES.includes((sessionRole || '').toLowerCase())) return true;
  if (TENANT_ROLES.includes((metadataRole || '').toLowerCase())) return true;
  if (roles.length > 0) {
    return !roles.some((r) => EMPLOYEE_ROLES.includes((r || '').toLowerCase()));
  }
  return false;
}

/** Org roles for which web SettingsView shows the org notification/service tabs */
const ORG_SETTINGS_ROLES = ['org_super_admin', 'master_admin', 'org_admin', 'owner'];

export function findAdminOrganizationId(
  orgMemberships: { organization_id: string; role: string }[] | undefined,
  preferredOrgId?: string | null
): string | null {
  const eligible = (orgMemberships ?? []).filter((m) => m.organization_id && ORG_SETTINGS_ROLES.includes((m.role || '').toLowerCase()));
  if (!eligible.length) return null;
  return eligible.find((m) => m.organization_id === preferredOrgId)?.organization_id ?? eligible[0].organization_id;
}

// ─── Wallpaper (web WallpaperSettings, users.metadata) ──────────────────────

export interface WallpaperPref {
  url: string;
  opacity: number | null;
  accent: string;
}

export async function getWallpaper(): Promise<WallpaperPref> {
  return apiFetch<WallpaperPref>('/api/users/wallpaper');
}

/** Uploads to the same storage path web uses and saves it as the synced wallpaper */
export async function uploadWallpaper(uri: string): Promise<WallpaperPref> {
  const formData = new FormData();
  formData.append('file', { uri, name: 'crm-wallpaper.jpg', type: 'image/jpeg' } as any);
  const res = await apiFetch<WallpaperPref & { success?: boolean; error?: string }>('/api/users/wallpaper', {
    method: 'POST',
    body: formData as any,
  });
  if (!res.success) throw new Error(res.error || 'Failed to save wallpaper');
  return res;
}

/** Web "Revert to standard background": url '' with the default opacity */
export async function resetWallpaper(): Promise<void> {
  await apiFetch('/api/users/wallpaper', {
    method: 'POST',
    body: JSON.stringify({ url: '', opacity: 0.25, accent: '' }),
  });
}

// ─── Org notification / service settings (web admin/organizations/[orgId]) ──

export interface ChannelConfig {
  email: boolean;
  whatsapp: boolean;
  push: boolean;
  voice?: boolean;
}

export interface EventNotificationRule {
  enabled?: boolean;
  channels: ChannelConfig;
  roles?: string[];
  user_ids?: string[];
  notify_assignee?: boolean;
  notify_requester?: boolean;
  notify_approver?: boolean;
  reminder_minutes?: number | null;
  [key: string]: any;
}

export type NotificationMatrix = Record<string, Record<string, EventNotificationRule> | undefined>;

export interface WhatsAppTemplate {
  campaign_name: string;
  params: string[];
  is_media?: boolean;
  confirmed_live?: boolean;
}

export interface EmailPreferences {
  from_name?: string;
  from_email?: string;
  reply_to?: string;
  enabled?: boolean;
  updated_at?: string;
}

export interface OrgSettings {
  organization_id: string;
  email_preferences?: EmailPreferences | null;
  whatsapp_templates?: Record<string, WhatsAppTemplate> | null;
  notification_matrix?: NotificationMatrix | null;
  whatsapp_service_config?: Record<string, any> | null;
  email_service_config?: Record<string, any> | null;
  [key: string]: any;
}

export async function getOrgSettings(orgId: string): Promise<OrgSettings> {
  return apiFetch<OrgSettings>(`/api/organizations/${orgId}/settings`);
}

export async function updateOrgSettings(orgId: string, patch: Partial<OrgSettings>): Promise<OrgSettings> {
  return apiFetch<OrgSettings>(`/api/organizations/${orgId}/settings`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

/**
 * Same derivation as web OmnichannelNotificationSettings.handleSave: the legacy
 * whatsapp_service_config / email_service_config maps are rebuilt from the matrix on every
 * save, and the HR v2 events are mirrored onto their legacy keys.
 */
export function buildMatrixSavePayload(matrix: NotificationMatrix) {
  const syncWhatsAppConfig: Record<string, any> = {};
  const syncEmailConfig: Record<string, any> = {};

  Object.entries(matrix).forEach(([modKey, modEvents]) => {
    if (!modEvents) return;
    Object.entries(modEvents).forEach(([evKey, rule]) => {
      const waEnabled = rule.channels?.whatsapp === true && (modKey !== 'petty_cash' || rule.enabled === true);
      const emEnabled = rule.channels?.email === true && (modKey !== 'petty_cash' || rule.enabled === true);
      const baseConfig = {
        roles: rule.roles || [],
        user_ids: rule.user_ids || [],
        notify_assignee: modKey === 'petty_cash' ? rule.notify_assignee === true : rule.notify_assignee !== false,
        notify_requester: modKey === 'petty_cash' ? rule.notify_requester === true : rule.notify_requester !== false,
        notify_approver: modKey === 'petty_cash' ? rule.notify_approver === true : rule.notify_approver !== false,
        reminder_minutes: rule.reminder_minutes ?? null,
      };
      syncWhatsAppConfig[evKey] = { ...baseConfig, enabled: waEnabled };
      syncEmailConfig[evKey] = { ...baseConfig, enabled: emEnabled };
      if (!syncWhatsAppConfig[modKey]) syncWhatsAppConfig[modKey] = { ...baseConfig, enabled: waEnabled };
      if (!syncEmailConfig[modKey]) syncEmailConfig[modKey] = { ...baseConfig, enabled: emEnabled };
    });
  });

  const finalMatrix: NotificationMatrix = { ...matrix };
  if (finalMatrix.hr_tickets) {
    const hr = { ...finalMatrix.hr_tickets };
    if (hr.hr_ticket_assigned_handler_v2) hr.hr_ticket_assigned = { ...hr.hr_ticket_assigned_handler_v2 };
    if (hr.hr_ticket_created_submitter_v2) hr.hr_ticket_created = { ...hr.hr_ticket_created_submitter_v2 };
    finalMatrix.hr_tickets = hr;
  }
  if (syncWhatsAppConfig['hr_ticket_assigned_handler_v2']) syncWhatsAppConfig['hr_ticket_assigned'] = { ...syncWhatsAppConfig['hr_ticket_assigned_handler_v2'] };
  if (syncEmailConfig['hr_ticket_assigned_handler_v2']) syncEmailConfig['hr_ticket_assigned'] = { ...syncEmailConfig['hr_ticket_assigned_handler_v2'] };
  if (syncWhatsAppConfig['hr_ticket_created_submitter_v2']) syncWhatsAppConfig['hr_ticket_created'] = { ...syncWhatsAppConfig['hr_ticket_created_submitter_v2'] };
  if (syncEmailConfig['hr_ticket_created_submitter_v2']) syncEmailConfig['hr_ticket_created'] = { ...syncEmailConfig['hr_ticket_created_submitter_v2'] };

  return {
    notification_matrix: finalMatrix,
    whatsapp_service_config: syncWhatsAppConfig,
    email_service_config: syncEmailConfig,
  };
}
