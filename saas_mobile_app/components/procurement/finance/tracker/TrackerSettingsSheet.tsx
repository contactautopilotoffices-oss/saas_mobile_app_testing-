/**
 * Payment Tracker configuration — port of web components/accounts/PaymentTrackerSettingsModal.tsx.
 * Designated payment approvers (searchable multi-select of eligible users), parallel
 * pre-alignment to Accounts, and approver notification channels (WhatsApp / email).
 * GET /api/accounts/settings, POST to save; closes 1.2 s after a successful save (as web).
 *
 *   <TrackerSettingsSheet visible={showSettings} orgId={orgId} onClose={...} />
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, ActivityIndicator, Switch } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Sheet, Btn, toneText } from '@/components/procurement/CatalogUi';
import PressableScale from '@/components/ui/PressableScale';
import { getAccountsSettings, saveAccountsSettings } from '@/services/accountsService';
import { useTrackerTheme, CheckRow, EMERALD } from './TrackerUi';

export default function TrackerSettingsSheet({ visible, orgId, onClose }: { visible: boolean; orgId?: string; onClose: () => void }) {
  const t = useTrackerTheme();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [eligibleUsers, setEligibleUsers] = useState<any[]>([]);
  const [selectedApproverIds, setSelectedApproverIds] = useState<string[]>([]);
  const [autoPreAlign, setAutoPreAlign] = useState(true);
  const [notifyWhatsapp, setNotifyWhatsapp] = useState(true);
  const [notifyEmail, setNotifyEmail] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!visible || !orgId) return;
    let alive = true;
    setLoading(true);
    setMsg(null);
    getAccountsSettings(orgId)
      .then((data) => {
        if (!alive) return;
        if (data.eligible_approvers) setEligibleUsers(data.eligible_approvers);
        if (data.settings) {
          setSelectedApproverIds(data.settings.approver_user_ids || []);
          setAutoPreAlign(data.settings.auto_pre_align !== false);
          setNotifyWhatsapp(data.settings.notify_via_whatsapp !== false);
          setNotifyEmail(data.settings.notify_via_email !== false);
        }
      })
      .catch(() => { if (alive) setMsg({ text: 'Failed to load settings', error: true }); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [visible, orgId]);

  useEffect(() => () => { if (closeTimer.current) clearTimeout(closeTimer.current); }, []);

  const toggle = (userId: string) =>
    setSelectedApproverIds((prev) => (prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]));

  const handleSave = async () => {
    if (!orgId || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setMsg(null);
    try {
      await saveAccountsSettings({
        org_id: orgId,
        approver_user_ids: selectedApproverIds,
        auto_pre_align: autoPreAlign,
        notify_via_whatsapp: notifyWhatsapp,
        notify_via_email: notifyEmail,
      });
      setMsg({ text: 'Payment tracker settings saved successfully!' });
      closeTimer.current = setTimeout(() => onClose(), 1200);
    } catch (e) {
      // Web shows the server's { error } when there is one, else "Error saving settings".
      setMsg({ text: e?.status ? e.message || 'Failed to save settings' : 'Error saving settings', error: true });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const q = searchTerm.toLowerCase();
  const filteredUsers = eligibleUsers.filter((u) =>
    (u.full_name || '').toLowerCase().includes(q) || (u.email || '').toLowerCase().includes(q) || (u.role || '').toLowerCase().includes(q),
  );
  const accent = t.primary; // web #587e85 family
  const accentText = toneText(accent, t.isDark);

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Payment Tracker Configuration"
      subtitle="Configure approvers and parallel alignment preferences"
      footer={(
        <>
          <Btn label="Cancel" outline color={t.subtext} onPress={onClose} disabled={saving} style={{ flex: 1 }} />
          <Btn label="Save Preferences" color={t.primaryFill} onPress={handleSave} disabled={loading} loading={saving} style={{ flex: 2 }} />
        </>
      )}
    >
      {loading ? (
        <View style={{ paddingVertical: 48, alignItems: 'center' }}>
          <ActivityIndicator color={accent} />
          <Text style={{ color: t.muted, fontFamily: 'Urbanist-Regular', fontSize: 13, marginTop: 8 }}>Loading organization settings...</Text>
        </View>
      ) : (
        <View>
          {/* Designated approvers */}
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginBottom: 10 }}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Ionicons name="people-outline" size={16} color={accentText} style={{ marginRight: 6 }} />
                <Text style={{ color: t.text, fontFamily: 'Urbanist-Bold', fontSize: 14 }}>Designated Payment Approvers</Text>
              </View>
              <Text style={{ color: t.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 2 }}>Select who receives payment sheets for approval (Director, Finance Head, etc.)</Text>
            </View>
            <View style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: accent + '1A', marginLeft: 8 }}>
              <Text style={{ color: accentText, fontFamily: 'Urbanist-Bold', fontSize: 11 }}>{selectedApproverIds.length} Selected</Text>
            </View>
          </View>

          <TextInput
            value={searchTerm}
            onChangeText={setSearchTerm}
            placeholder="Search users by name, email or role..."
            placeholderTextColor={t.muted}
            style={{ borderWidth: 1, borderColor: t.border, backgroundColor: t.input, color: t.text, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontFamily: 'Urbanist-Regular', fontSize: 13, marginBottom: 10 }}
          />

          <View style={{ borderWidth: 1, borderColor: t.border, borderRadius: 12, overflow: 'hidden', marginBottom: 16 }}>
            {filteredUsers.length === 0 ? (
              <Text style={{ color: t.muted, fontFamily: 'Urbanist-Regular', fontSize: 12, textAlign: 'center', padding: 16 }}>No users found</Text>
            ) : (
              filteredUsers.map((user, i) => {
                const isSelected = selectedApproverIds.includes(user.id);
                return (
                  <PressableScale
                    key={user.id}
                    haptic="select"
                    onPress={() => toggle(user.id)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: isSelected }}
                    style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderTopColor: t.border, backgroundColor: isSelected ? accent + '14' : 'transparent' }}
                  >
                    <View style={{ width: 18, height: 18, borderRadius: 5, borderWidth: 1.5, borderColor: isSelected ? t.primaryFill : t.border, backgroundColor: isSelected ? t.primaryFill : 'transparent', alignItems: 'center', justifyContent: 'center', marginRight: 10 }}>
                      {isSelected ? <Ionicons name="checkmark" size={12} color="#FFF" /> : null}
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: t.text, fontFamily: 'Urbanist-SemiBold', fontSize: 13 }}>{user.full_name}</Text>
                      <Text style={{ color: t.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11 }} numberOfLines={1}>
                        {user.email || 'No email'} · {(user.role || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                      </Text>
                    </View>
                  </PressableScale>
                );
              })
            )}
          </View>

          {/* Parallel pre-alignment */}
          <View style={{ padding: 14, borderRadius: 12, borderWidth: 1, borderColor: EMERALD + '33', backgroundColor: EMERALD + (t.isDark ? '14' : '0D'), marginBottom: 16 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                <Ionicons name="shield-checkmark-outline" size={18} color={toneText(EMERALD, t.isDark)} style={{ marginRight: 6 }} />
                <Text style={{ color: t.text, fontFamily: 'Urbanist-Bold', fontSize: 13, flex: 1 }}>Parallel Pre-Alignment to Accounts</Text>
              </View>
              <Switch value={autoPreAlign} onValueChange={setAutoPreAlign} trackColor={{ true: '#059669', false: t.border }} thumbColor="#FFFFFF" accessibilityLabel="Parallel Pre-Alignment to Accounts" />
            </View>
            <Text style={{ color: t.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, lineHeight: 17, marginTop: 6 }}>
              When enabled, submitted payment sheets immediately appear in the Accounts queue as <Text style={{ fontFamily: 'Urbanist-Bold' }}>Pre-Aligned</Text>. Accounts can prepare bank batches in parallel. If an approver rejects a line item, it is auto-cancelled in the Accounts queue.
            </Text>
          </View>

          {/* Notification channels */}
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
            <Ionicons name="notifications-outline" size={16} color={accentText} style={{ marginRight: 6 }} />
            <Text style={{ color: t.text, fontFamily: 'Urbanist-Bold', fontSize: 14 }}>Approver Notification Channels</Text>
          </View>
          <CheckRow checked={notifyWhatsapp} onToggle={() => setNotifyWhatsapp((v) => !v)} title="WhatsApp Alerts" subtitle="Direct link to approval workspace" style={{ marginBottom: 8 }} />
          <CheckRow checked={notifyEmail} onToggle={() => setNotifyEmail((v) => !v)} title="Email Summary" subtitle="Detailed batch breakdown email" style={{ marginBottom: 12 }} />
        </View>
      )}

      {msg ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', padding: 12, borderRadius: 12, borderWidth: 1, borderColor: (msg.error ? '#EF4444' : EMERALD) + '55', backgroundColor: (msg.error ? '#EF4444' : EMERALD) + '14' }}>
          <Ionicons name="information-circle-outline" size={16} color={toneText(msg.error ? '#EF4444' : EMERALD, t.isDark)} style={{ marginRight: 8 }} />
          <Text style={{ color: toneText(msg.error ? '#EF4444' : EMERALD, t.isDark), fontFamily: 'Urbanist-Regular', fontSize: 12, flex: 1 }}>{msg.text}</Text>
        </View>
      ) : null}
    </Sheet>
  );
}
