import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useServerQuery } from '@/hooks/useServerQuery';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Platform,
} from 'react-native';
import IconButton from '@/components/ui/IconButton';
import AppToast from '@/components/ui/AppToast';
import { ErrorState, LoadingState } from '@/components/ui/StateViews';
import { toast } from '@/lib/toast';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronDown, ChevronUp } from 'lucide-react-native';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import {
  getOrgSettings,
  updateOrgSettings,
  buildMatrixSavePayload,
  type NotificationMatrix,
  type WhatsAppTemplate,
  type OrgSettings,
} from '@/services/settingsService';

/**
 * Org-admin settings from web SettingsView (tabs "Omnichannel Notifications", "Email Service",
 * "WhatsApp Service"), all stored in organization_settings:
 *  - Notifications: per event on/off per channel (notification_matrix), saved with web's
 *    derived whatsapp_service_config / email_service_config.
 *  - Email: email_preferences (from name, from email, reply-to, enabled).
 *  - WhatsApp: whatsapp_templates campaign names.
 * Recipient roles/users, reminders, voice, per-property overrides, broadcast and petty cash
 * rules stay on web; existing values for them are kept untouched on save.
 */

type Tab = 'notifications' | 'email' | 'whatsapp';

const MODULE_NAMES: Record<string, string> = {
  hr_tickets: 'HR Helpdesk & Workplace Grievances',
  tickets: 'Tickets & Service Requests',
  checklists: 'SOP Checklists & Compliance',
  scheduled_reports: 'AI Multi-Property Daily Report',
  procurement: 'Procurement & Material Management',
  meeting_rooms: 'Meeting Room Reservations',
  ppm: 'Preventive Maintenance (PPM)',
  crm_leads: 'CRM Sales Leads',
  cafeteria_revenue: 'Cafeteria & Food Vendor Revenue',
  user_management: 'User Onboarding & Approvals',
  facility_requests: 'Facility QR Requests',
  visitor_management: 'Visitor Management & Host Approvals',
};

// Web keeps these two as mirrors of the v2 HR events; they are rebuilt on save
const HIDDEN_EVENTS = new Set(['hr_ticket_assigned', 'hr_ticket_created']);
// Petty cash rules have their own defaults and enable logic on web; not edited here
const WEB_ONLY_MODULES = new Set(['petty_cash']);

// Web WhatsAppServiceSettings defaults + labels (petty cash campaigns excluded)
const WA_DEFAULTS: Record<string, WhatsAppTemplate> = {
  monthly_requisition_uploaded: { campaign_name: 'requisition_submitted_v1', params: ['user_name', 'property', 'month', 'year', 'items_count', 'total_amount', 'requested_by'] },
  requisition_approval_requested: { campaign_name: 'requisition_approval_requested_v1', params: ['approver_name', 'property', 'month', 'year', 'vendor_name', 'total_amount', 'notes'] },
  requisition_status_updated: { campaign_name: 'requisition_status_updated_v1', params: ['user_name', 'property', 'month', 'year', 'status', 'approver_name', 'total_amount', 'remarks'] },
  requisition_po_issued: { campaign_name: 'requisition_po_issued_v1', params: ['user_name', 'month', 'year', 'property', 'vendor_name', 'po_number', 'total_amount'] },
  material_request_created: { campaign_name: 'material_request_created_v3', params: ['user_name', 'ticket_number', 'property', 'requested_by', 'requester_phone', 'items_summary', 'ticket_id'] },
  comparative_approval_requested: { campaign_name: 'comparative_approval_requested_v1', params: ['user_name', 'total_cost', 'uploaded_by', 'ticket_number', 'title', 'property', 'notes', 'ticket_id'] },
  comparative_uploaded_info: { campaign_name: 'comparative_uploaded_info_v1', params: ['user_name', 'total_cost', 'uploaded_by', 'ticket_number', 'title', 'property', 'approver_name', 'notes', 'ticket_id'] },
  comparative_approved: { campaign_name: 'comparative_approved_v1', params: ['user_name', 'total_cost', 'ticket_number', 'title', 'property', 'approved_by', 'approver_comment', 'ticket_id'] },
  comparative_rejected: { campaign_name: 'comparative_rejected_v1', params: ['user_name', 'total_cost', 'ticket_number', 'title', 'property', 'action_by', 'rejection_reason', 'ticket_id'] },
  material_delivered: { campaign_name: 'material_delivered_v1', params: ['user_name', 'ticket_number', 'title', 'property', 'delivered_items', 'verified_by', 'ticket_id'] },
  ticket_created: { campaign_name: 'ticket_created_v3', params: ['user_name', 'ticket_number', 'title', 'property', 'priority', 'raised_by', 'raised_by_phone', 'assigned_to', 'assigned_to_phone', 'ticket_id'] },
  ticket_created_media: { campaign_name: 'ticket_created_v3_media', params: ['user_name', 'ticket_number', 'title', 'property', 'priority', 'raised_by', 'raised_by_phone', 'assigned_to', 'assigned_to_phone', 'ticket_id'], is_media: true },
  ticket_assigned: { campaign_name: 'ticket_assigned_v2', params: ['user_name', 'ticket_number', 'title', 'property', 'priority', 'raised_by', 'raised_by_phone'] },
  ticket_completed: { campaign_name: 'ticket_completed_v1', params: ['user_name', 'ticket_number', 'title', 'property', 'resolved_by'] },
  ticket_completed_media: { campaign_name: 'ticket_completed_v1_media', params: ['user_name', 'ticket_number', 'title', 'property', 'resolved_by'], is_media: true },
  ticket_updated: { campaign_name: 'ticket_updated', params: ['ticket_number', 'title', 'status'] },
  reminder_ticket_sla: { campaign_name: 'reminder_ticket_sla', params: ['ticket_number', 'title', 'sla_deadline'] },
  meeting_room_booked: { campaign_name: 'meeting_room_booked_v3', params: ['user_name', 'room_name', 'property', 'date', 'start_time', 'end_time', 'booker', 'booker_phone'] },
  meeting_room_booked_v4: { campaign_name: 'meeting_room_booked_v4', params: ['user_name', 'room_name', 'property', 'date', 'start_time', 'end_time', 'booker', 'booker_phone'] },
  meeting_room_cancelled: { campaign_name: 'meeting_room_cancelled_v2', params: ['user_name', 'room_name', 'property', 'date', 'start_time', 'end_time', 'booker'] },
  meeting_room_start_reminder: { campaign_name: 'meeting_room_start_reminder_v1', params: ['user_name', 'room_name', 'property', 'remaining_minutes', 'start_time', 'booker'] },
  meeting_room_end_reminder: { campaign_name: 'meeting_room_end_reminder_v1', params: ['user_name', 'room_name', 'property', 'remaining_minutes', 'end_time', 'booker'] },
  reminder_meeting_room: { campaign_name: 'meeting_room_start_reminder_v1', params: ['user_name', 'room_name', 'property', 'remaining_minutes', 'start_time', 'booker'] },
  reminder_ppm: { campaign_name: 'reminder_ppm', params: ['schedule_name', 'property', 'due_date'] },
  lead_created: { campaign_name: 'crm_lead_created_v1', params: ['user_name', 'company_name', 'contact_person', 'phone', 'source', 'property_interest'] },
  lead_assigned: { campaign_name: 'crm_lead_assigned_v1', params: ['user_name', 'company_name', 'contact_person', 'phone', 'property_interest', 'next_followup'] },
  reminder_lead_followup: { campaign_name: 'reminder_lead_followup', params: ['company_name', 'contact_person', 'followup_date'] },
  user_pending_approval: { campaign_name: 'user_pending_approval_v1', params: ['user_name', 'applicant_name', 'email', 'property', 'role'] },
  user_approved: { campaign_name: 'user_approved_v1', params: ['user_name', 'property', 'approver_name'] },
  facility_request_created: { campaign_name: 'facility_request_created_v1', params: ['user_name', 'ticket_number', 'process_name', 'location', 'property', 'description', 'reported_by'] },
  facility_request_created_media: { campaign_name: 'facility_request_created_v1_media', params: ['user_name', 'ticket_number', 'process_name', 'location', 'property', 'description', 'reported_by'], is_media: true },
  facility_request_resolved: { campaign_name: 'facility_request_resolved_v1', params: ['user_name', 'ticket_number', 'zone_name', 'property', 'resolved_by'] },
};

const WA_CATEGORIES: { title: string; events: { key: string; label: string }[] }[] = [
  {
    title: 'User Onboarding & Approvals',
    events: [
      { key: 'user_pending_approval', label: 'New User Registration Pending Approval (To Admins)' },
      { key: 'user_approved', label: 'User Approval Confirmation (To Applicant)' },
    ],
  },
  {
    title: 'Monthly Requisitions & Procurement',
    events: [
      { key: 'monthly_requisition_uploaded', label: 'Requisition Submitted by Site' },
      { key: 'requisition_approval_requested', label: 'Approval Requested from Director' },
      { key: 'requisition_status_updated', label: 'Requisition Approved / Rejected' },
      { key: 'requisition_po_issued', label: 'Purchase Order (PO) Issued to Vendor' },
      { key: 'material_request_created', label: 'Material Request Ticket Created' },
    ],
  },
  {
    title: 'Tickets & SLA Reminders',
    events: [
      { key: 'ticket_created', label: 'Ticket Created (Text Only)' },
      { key: 'ticket_created_media', label: 'Ticket Created (With Photo Media)' },
      { key: 'ticket_assigned', label: 'Ticket Assigned to Technician' },
      { key: 'ticket_updated', label: 'Ticket Status Updated' },
      { key: 'reminder_ticket_sla', label: 'Ticket SLA Deadline Reminder' },
    ],
  },
  { title: 'PPM / Preventive Maintenance', events: [{ key: 'reminder_ppm', label: 'PPM Schedule Due Reminder' }] },
  {
    title: 'Meeting Rooms & CRM',
    events: [
      { key: 'meeting_room_booked', label: 'Meeting Room Reservation (Staff & Admins - v3)' },
      { key: 'meeting_room_booked_v4', label: 'Meeting Room Reservation (Booker & Guests - v4)' },
      { key: 'meeting_room_cancelled', label: 'Meeting Room Cancellation' },
      { key: 'meeting_room_start_reminder', label: 'Meeting Room Starting Reminder' },
      { key: 'meeting_room_end_reminder', label: 'Meeting Room Ending Soon Reminder' },
      { key: 'lead_created', label: 'New CRM Lead' },
      { key: 'lead_assigned', label: 'Lead Assigned to Agent' },
      { key: 'reminder_lead_followup', label: 'Lead Follow-up Reminder' },
    ],
  },
  {
    title: 'Facility QR Requests',
    events: [
      { key: 'facility_request_created', label: 'Facility Request Created (Text Only)' },
      { key: 'facility_request_created_media', label: 'Facility Request Created (With Photo Media)' },
      { key: 'facility_request_resolved', label: 'Facility Request Resolved' },
    ],
  },
];

// Web EmailServiceSettings defaults
const EMAIL_DEFAULTS = {
  from_name: 'Autopilot Facility Management',
  from_email: 'notifications@autopilotoffices.com',
  reply_to: 'contact.autopilotoffices@gmail.com',
};

const humanize = (key: string) => key.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase());

interface Props {
  visible: boolean;
  organizationId: string;
  organizationName?: string;
  onClose: () => void;
}

export default function OrgServiceSettingsModal({ visible, organizationId, organizationName, onClose }: Props) {
  const { theme } = useTheme();
  const colors = Colors[theme];
  const isDark = theme === 'dark';
  const insets = useSafeAreaInsets();

  const [tab, setTab] = useState<Tab>('notifications');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const [matrix, setMatrix] = useState<NotificationMatrix | null>(null);
  const [expandedModule, setExpandedModule] = useState<string | null>(null);

  const [fromName, setFromName] = useState(EMAIL_DEFAULTS.from_name);
  const [fromEmail, setFromEmail] = useState(EMAIL_DEFAULTS.from_email);
  const [replyTo, setReplyTo] = useState(EMAIL_DEFAULTS.reply_to);
  const [emailEnabled, setEmailEnabled] = useState(true);

  const [templates, setTemplates] = useState<Record<string, WhatsAppTemplate>>(WA_DEFAULTS);

  const queryClient = useQueryClient();
  const settingsKey = ['org-settings', organizationId] as const;
  const settingsQuery = useServerQuery<OrgSettings>(settingsKey, () => getOrgSettings(organizationId), {
    // Only while the modal is open, as before.
    enabled: visible && !!organizationId,
    // A reconnect refetch would re-seed the form below and wipe unsaved edits.
    refetchOnReconnect: false,
  });
  const settings: OrgSettings | null = settingsQuery.data ?? null;
  const loading = settingsQuery.isLoading;
  const loadError =
    settingsQuery.error && !settingsQuery.data
      ? String(settingsQuery.error.message || '').includes('403')
        ? 'You do not have access to these settings.'
        : 'Could not load organization settings.'
      : '';

  // Seed the editable form from the cached/fetched settings each time the modal
  // opens or a fresh copy arrives. Cached settings paint immediately on reopen.
  const { dataUpdatedAt } = settingsQuery;
  // Set right before our own post-save cache write so it doesn't re-seed the form.
  const skipNextSeed = useRef(false);
  useEffect(() => {
    if (!visible || !settings) return;
    if (skipNextSeed.current) {
      skipNextSeed.current = false;
      return;
    }
    const m = settings.notification_matrix;
    setMatrix(m && typeof m === 'object' && Object.keys(m).length ? m : null);
    const prefs = settings.email_preferences || null;
    setFromName(prefs?.from_name || EMAIL_DEFAULTS.from_name);
    setFromEmail(prefs?.from_email || EMAIL_DEFAULTS.from_email);
    setReplyTo(prefs?.reply_to || EMAIL_DEFAULTS.reply_to);
    setEmailEnabled(prefs?.enabled !== false);
    setTemplates({ ...WA_DEFAULTS, ...(settings.whatsapp_templates || {}) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, dataUpdatedAt]);

  // Saved templates outside the web categories (e.g. petty cash) are listed too
  const extraTemplateKeys = useMemo(() => {
    const known = new Set(WA_CATEGORIES.flatMap((c) => c.events.map((e) => e.key)));
    return Object.keys(templates).filter((k) => !known.has(k) && !(k in WA_DEFAULTS)).sort();
  }, [templates]);

  const toggleChannel = (moduleKey: string, eventKey: string, channel: 'email' | 'whatsapp' | 'push' | 'voice') => {
    setMatrix((prev) => {
      if (!prev) return prev;
      const mod = prev[moduleKey] || {};
      const rule = mod[eventKey] || { channels: { email: true, whatsapp: true, push: true }, roles: [], user_ids: [] };
      const channels = { ...(rule.channels || { email: true, whatsapp: true, push: true }) } as any;
      channels[channel] = !channels[channel];
      return { ...prev, [moduleKey]: { ...mod, [eventKey]: { ...rule, channels } } };
    });
  };

  const save = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      let patch: Partial<OrgSettings>;
      if (tab === 'notifications') {
        if (!matrix) return;
        patch = buildMatrixSavePayload(matrix) as Partial<OrgSettings>;
        await updateOrgSettings(organizationId, patch);
        toast.success('Notification settings saved');
      } else if (tab === 'email') {
        patch = {
          email_preferences: {
            from_name: fromName.trim(),
            from_email: fromEmail.trim(),
            reply_to: replyTo.trim(),
            enabled: emailEnabled,
            updated_at: new Date().toISOString(),
          },
        } as Partial<OrgSettings>;
        await updateOrgSettings(organizationId, patch);
        toast.success('Email settings saved');
      } else {
        patch = { whatsapp_templates: templates } as Partial<OrgSettings>;
        await updateOrgSettings(organizationId, patch);
        toast.success('WhatsApp templates saved');
      }
      // Fold the saved fields into the cache and mark it stale without refetching
      // now: an immediate refetch would re-seed the form and drop unsaved edits on
      // the other tabs. The next open shows the saved values, then revalidates.
      if (queryClient.getQueryData(settingsKey)) skipNextSeed.current = true;
      queryClient.setQueryData(settingsKey, (prev: OrgSettings | undefined) => (prev ? ({ ...prev, ...patch } as OrgSettings) : prev));
      queryClient.invalidateQueries({ queryKey: settingsKey, refetchType: 'none' });
    } catch (e) {
      console.error('[OrgServiceSettingsModal] save error:', e);
      toast.fromError(e, "Couldn't save the settings.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const inputStyle = [
    styles.input,
    {
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)',
      borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)',
      color: colors.text,
    },
  ];
  const divider = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)';

  const Toggle = ({ on }: { on: boolean }) => (
    <View style={[styles.track, { backgroundColor: on ? '#708F96' : isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)' }]}>
      <View style={[styles.knob, { transform: [{ translateX: on ? 18 : 0 }] }]} />
    </View>
  );

  const renderNotifications = () => {
    if (!matrix) {
      return (
        <Text style={[styles.note, { color: colors.textSecondary }]}>
          No notification matrix has been saved for this organization yet. Set it up once from the web app (Settings, Omnichannel
          Notifications); it can then be adjusted here.
        </Text>
      );
    }
    const modules = Object.keys(matrix).filter((k) => matrix[k] && typeof matrix[k] === 'object' && !WEB_ONLY_MODULES.has(k));
    return (
      <>
        <Text style={[styles.note, { color: colors.textSecondary }]}>
          Turn each channel on or off per event. Recipients, reminders, voice calls, property overrides and petty cash rules are managed on
          the web app and are kept as they are.
        </Text>
        {modules.map((modKey) => {
          const events = Object.keys(matrix[modKey] || {}).filter((e) => !HIDDEN_EVENTS.has(e));
          const open = expandedModule === modKey;
          return (
            <View key={modKey} style={[styles.block, { borderTopColor: divider }]}>
              <TouchableOpacity style={styles.blockHeader} onPress={() => setExpandedModule(open ? null : modKey)} activeOpacity={0.7}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.blockTitle, { color: colors.text }]}>{MODULE_NAMES[modKey] || humanize(modKey)}</Text>
                  <Text style={[styles.blockMeta, { color: colors.textSecondary }]}>{events.length} events</Text>
                </View>
                {open ? <ChevronUp size={18} color={colors.textTertiary} /> : <ChevronDown size={18} color={colors.textTertiary} />}
              </TouchableOpacity>
              {open &&
                events.map((evKey) => {
                  const rule = (matrix[modKey] || {})[evKey];
                  const ch: any = rule?.channels || {};
                  const channelKeys: ('email' | 'whatsapp' | 'push' | 'voice')[] = ['email', 'whatsapp', 'push'];
                  if (ch.voice !== undefined) channelKeys.push('voice');
                  return (
                    <View key={evKey} style={styles.eventRow}>
                      <Text style={[styles.eventName, { color: colors.text }]}>{humanize(evKey)}</Text>
                      <View style={styles.chipRow}>
                        {channelKeys.map((c) => {
                          const on = ch[c] === true;
                          return (
                            <TouchableOpacity
                              key={c}
                              style={[styles.chip, { borderColor: on ? '#708F96' : divider, backgroundColor: on ? 'rgba(112,143,150,0.18)' : 'transparent' }]}
                              onPress={() => toggleChannel(modKey, evKey, c)}
                              activeOpacity={0.7}
                            >
                              <Text style={[styles.chipText, { color: on ? '#708F96' : colors.textSecondary }]}>
                                {c === 'whatsapp' ? 'WhatsApp' : humanize(c)}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </View>
                  );
                })}
            </View>
          );
        })}
      </>
    );
  };

  const renderEmail = () => (
    <>
      <TouchableOpacity style={styles.toggleRow} onPress={() => setEmailEnabled((v) => !v)} activeOpacity={0.7}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.blockTitle, { color: colors.text }]}>Email notifications</Text>
          <Text style={[styles.blockMeta, { color: colors.textSecondary }]}>{emailEnabled ? 'Enabled' : 'Disabled'}</Text>
        </View>
        <Toggle on={emailEnabled} />
      </TouchableOpacity>
      <Text style={[styles.label, { color: colors.textSecondary }]}>FROM NAME</Text>
      <TextInput style={inputStyle} value={fromName} onChangeText={setFromName} placeholderTextColor={colors.textTertiary} />
      <Text style={[styles.label, { color: colors.textSecondary }]}>FROM EMAIL</Text>
      <TextInput style={inputStyle} value={fromEmail} onChangeText={setFromEmail} autoCapitalize="none" keyboardType="email-address" placeholderTextColor={colors.textTertiary} />
      <Text style={[styles.label, { color: colors.textSecondary }]}>REPLY-TO</Text>
      <TextInput style={inputStyle} value={replyTo} onChangeText={setReplyTo} autoCapitalize="none" keyboardType="email-address" placeholderTextColor={colors.textTertiary} />
    </>
  );

  const templateInput = (key: string, label: string) => (
    <View key={key} style={{ marginBottom: 10 }}>
      <Text style={[styles.eventName, { color: colors.text }]}>{label}</Text>
      <TextInput
        style={inputStyle}
        value={templates[key]?.campaign_name ?? ''}
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={(v) =>
          setTemplates((prev) => ({
            ...prev,
            [key]: {
              ...prev[key],
              ...(key.startsWith('petty_cash_') ? { confirmed_live: true } : {}),
              campaign_name: v.trim(),
              params: prev[key]?.params || WA_DEFAULTS[key]?.params || [],
            },
          }))
        }
        placeholder="AiSensy campaign name"
        placeholderTextColor={colors.textTertiary}
      />
    </View>
  );

  const renderWhatsApp = () => (
    <>
      <Text style={[styles.note, { color: colors.textSecondary }]}>AiSensy campaign name used for each WhatsApp notification.</Text>
      {WA_CATEGORIES.map((cat) => (
        <View key={cat.title} style={[styles.block, { borderTopColor: divider, paddingTop: 12 }]}>
          <Text style={[styles.blockTitle, { color: colors.text, marginBottom: 8 }]}>{cat.title}</Text>
          {cat.events.map((e) => templateInput(e.key, e.label))}
        </View>
      ))}
      {extraTemplateKeys.length > 0 && (
        <View style={[styles.block, { borderTopColor: divider, paddingTop: 12 }]}>
          <Text style={[styles.blockTitle, { color: colors.text, marginBottom: 8 }]}>Other</Text>
          {extraTemplateKeys.map((k) => templateInput(k, humanize(k)))}
        </View>
      )}
    </>
  );

  const canSave = !loading && !loadError && (tab !== 'notifications' || !!matrix);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top }]}>
        <View style={[styles.header, { borderBottomColor: divider }]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.headerTitle, { color: colors.text }]}>Organization Settings</Text>
            {!!organizationName && <Text style={[styles.blockMeta, { color: colors.textSecondary }]}>{organizationName}</Text>}
          </View>
          <IconButton accessibilityLabel="Close" onPress={onClose} size={24} color={colors.textSecondary} />
        </View>

        <View style={styles.tabs}>
          {(['notifications', 'email', 'whatsapp'] as Tab[]).map((t) => (
            <TouchableOpacity
              key={t}
              onPress={() => setTab(t)}
              style={[styles.tab, tab === t && { backgroundColor: '#4F6E75' }]}
              activeOpacity={0.8}
            >
              <Text style={[styles.tabText, { color: tab === t ? '#fff' : colors.textSecondary }]}>
                {t === 'notifications' ? 'Notifications' : t === 'email' ? 'Email Service' : 'WhatsApp Service'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {loading && !settings ? (
          <LoadingState variant="cards" count={4} />
        ) : loadError ? (
          <ErrorState message={loadError} onRetry={() => settingsQuery.refetch()} retrying={settingsQuery.isFetching} />
        ) : (
          <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 100 }} keyboardShouldPersistTaps="handled">
            {tab === 'notifications' ? renderNotifications() : tab === 'email' ? renderEmail() : renderWhatsApp()}
          </ScrollView>
        )}

        {canSave && (
          <View style={[styles.footer, { paddingBottom: insets.bottom + 12, backgroundColor: colors.background, borderTopColor: divider }]}>
            <TouchableOpacity style={[styles.saveBtn, saving && { opacity: 0.6 }]} onPress={save} disabled={saving} activeOpacity={0.8}>
              {saving ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.saveText}>Save Changes</Text>}
            </TouchableOpacity>
          </View>
        )}
      </View>
      {Platform.OS === 'android' && <AppToast />}
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1 },
  headerTitle: { fontSize: 18, fontFamily: 'Poppins-SemiBold' },
  tabs: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingTop: 12 },
  tab: { flex: 1, paddingVertical: 9, borderRadius: 12, alignItems: 'center', backgroundColor: 'rgba(112,143,150,0.1)' },
  tabText: { fontSize: 12, fontFamily: 'Urbanist-Bold' },
  note: { fontSize: 13, fontFamily: 'Urbanist-Regular', lineHeight: 19, marginBottom: 12 },
  block: { borderTopWidth: 1 },
  blockHeader: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  blockTitle: { fontSize: 15, fontFamily: 'Poppins-SemiBold' },
  blockMeta: { fontSize: 12, fontFamily: 'Urbanist-Regular', marginTop: 1 },
  eventRow: { paddingVertical: 8, paddingLeft: 4 },
  eventName: { fontSize: 13, fontFamily: 'Urbanist-SemiBold', marginBottom: 6 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, borderWidth: 1 },
  chipText: { fontSize: 12, fontFamily: 'Urbanist-Bold' },
  toggleRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, marginBottom: 8 },
  track: { width: 50, height: 28, borderRadius: 14, padding: 3, justifyContent: 'center' },
  knob: { width: 22, height: 22, borderRadius: 11, backgroundColor: '#fff' },
  label: { fontSize: 10, letterSpacing: 1, marginBottom: 6, marginTop: 12, fontFamily: 'Urbanist-Bold' },
  input: { height: 46, borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, fontFamily: 'Urbanist-Regular', fontSize: 14 },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 12, borderTopWidth: 1 },
  saveBtn: { paddingVertical: 14, borderRadius: 14, backgroundColor: '#4F6E75', alignItems: 'center', justifyContent: 'center' },
  saveText: { fontFamily: 'Urbanist-Bold', fontSize: 14, color: '#fff' },
});
