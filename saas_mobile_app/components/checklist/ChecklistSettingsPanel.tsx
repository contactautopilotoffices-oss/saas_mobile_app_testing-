import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, TextInput, Switch, ActivityIndicator, StyleSheet } from 'react-native';
import { Sparkles, CheckSquare, ShieldCheck, Bell, Save, Search, Check, MapPin, Camera } from 'lucide-react-native';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import { toast } from '@/lib/toast';
import { checklistService, ChecklistSettings } from '@/services/checklistService';

/**
 * Port of web SOPChecklistSettingsSection: operating mode (basic/advanced, which also switches
 * AI scoring and CAD like web), AI passing threshold, checker/approver sign-off, reminders.
 * The AI Vision Testing Lab (org super admins) opens from a card above this panel on the Settings tab.
 */

interface Member {
  id: string;
  full_name: string;
  role?: string;
}

interface Props {
  propertyId: string;
  members: Member[];
  onSaved?: (settings: ChecklistSettings) => void;
}

const THRESHOLDS = [50, 55, 60, 65, 70, 75, 80, 85, 90];
const LEAD_TIMES = [15, 30, 60];
const CHANNELS = [
  { id: 'push', label: 'In-App / Push' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'email', label: 'Email' },
];

export default function ChecklistSettingsPanel({ propertyId, members, onSaved }: Props) {
  const { theme } = useTheme();
  const colors = Colors[theme];

  const [loading, setLoading] = useState(true);
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [mode, setMode] = useState<'basic' | 'advanced'>('basic');
  const [aiThreshold, setAiThreshold] = useState(70);
  const [approverRequired, setApproverRequired] = useState(false);
  const [approverUserId, setApproverUserId] = useState<string | null>(null);
  const [approverSearch, setApproverSearch] = useState('');
  const [reminderEnabled, setReminderEnabled] = useState(true);
  const [reminderLeadTime, setReminderLeadTime] = useState(15);
  const [reminderChannels, setReminderChannels] = useState<string[]>(['push']);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const { settings: s } = await checklistService.getSettings(propertyId);
        if (cancelled || !s) return;
        setMode(s.checklist_mode || 'basic');
        setAiThreshold(s.ai_scoring_threshold ?? 70);
        setApproverRequired(!!s.approver_required);
        setApproverUserId(s.approver_user_id || null);
        setReminderEnabled(s.reminder_enabled !== false);
        setReminderLeadTime(s.reminder_lead_time_mins || 15);
        setReminderChannels(s.reminder_channels || ['push']);
      } catch (err: any) {
        if (!cancelled) toast.fromError(err, "Couldn't load checklist settings.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [propertyId]);

  const filteredMembers = useMemo(() => {
    const q = approverSearch.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) => (m.full_name || '').toLowerCase().includes(q) || (m.role || '').toLowerCase().includes(q),
    );
  }, [members, approverSearch]);

  const handleSave = async () => {
    if (approverRequired && !approverUserId) {
      toast.warning('Approver required', 'Select the user who signs off checklists, or turn sign-off off.');
      return;
    }
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      // Same payload as web handleSave: AI scoring and CAD follow the mode
      const { settings } = await checklistService.saveSettings(propertyId, {
        checklist_mode: mode,
        ai_scoring_enabled: mode === 'advanced',
        cad_enabled: mode === 'advanced',
        ai_scoring_threshold: aiThreshold,
        approver_required: approverRequired,
        approver_user_id: approverRequired ? approverUserId : null,
        reminder_enabled: reminderEnabled,
        reminder_lead_time_mins: reminderLeadTime,
        reminder_channels: reminderChannels,
      });
      onSaved?.(settings);
      toast.success('Checklist configuration saved');
    } catch (err: any) {
      toast.fromError(err, "Couldn't update the settings.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <View style={{ paddingVertical: 60, alignItems: 'center' }}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  const card = [styles.card, { backgroundColor: colors.card, borderColor: colors.border }];
  const chip = (active: boolean, activeColor = colors.primary) => [
    styles.chip,
    active
      ? { backgroundColor: activeColor + '18', borderColor: activeColor }
      : { backgroundColor: colors.surface, borderColor: colors.border },
  ];

  const ModeCard = ({ value, title, desc, icon, points }: { value: 'basic' | 'advanced'; title: string; desc: string; icon: React.ReactNode; points: { icon: React.ReactNode; text: string }[] }) => {
    const active = mode === value;
    return (
      <TouchableOpacity
        activeOpacity={0.85}
        onPress={() => setMode(value)}
        style={[
          styles.modeCard,
          { borderColor: active ? colors.primary : colors.border, backgroundColor: active ? colors.primary + '0D' : colors.surface },
        ]}
      >
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          {icon}
          {active && (
            <View style={[styles.activePill, { backgroundColor: colors.primaryFill }]}>
              <Text style={styles.activePillText}>ACTIVE</Text>
            </View>
          )}
        </View>
        <Text style={[styles.modeTitle, { color: colors.text }]}>{title}</Text>
        <Text style={[styles.modeDesc, { color: colors.textSecondary }]}>{desc}</Text>
        <View style={{ gap: 4, marginTop: 8 }}>
          {points.map((p) => (
            <View key={p.text} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              {p.icon}
              <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Medium', color: colors.textSecondary, flex: 1 }}>{p.text}</Text>
            </View>
          ))}
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <View style={{ gap: 12 }}>
      {/* Operating mode */}
      <View style={card}>
        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>Operating Mode</Text>
        <View style={{ gap: 10 }}>
          <ModeCard
            value="advanced"
            title="AI-Enabled & CAD Mode (Advanced)"
            desc="CAD floor plan mapping, clean reference benchmark photos and automated AI vision inspections."
            icon={<Sparkles size={20} color={colors.primary} />}
            points={[
              { icon: <MapPin size={12} color={colors.primary} />, text: 'CAD floor plan upload & area mapping (set up on web)' },
              { icon: <Camera size={12} color={colors.primary} />, text: 'Clean standard benchmark comparison' },
              { icon: <Sparkles size={12} color={colors.primary} />, text: 'Per-parameter AI cleanliness evaluation' },
            ]}
          />
          <ModeCard
            value="basic"
            title="Standard Operational Mode (Basic)"
            desc="Staff check off steps, fill step checkpoints and capture field photos with no AI step."
            icon={<CheckSquare size={20} color={colors.textSecondary} />}
            points={[
              { icon: <CheckSquare size={12} color={colors.success} />, text: 'Steps & checkpoints without CAD' },
              { icon: <Camera size={12} color={colors.success} />, text: 'Direct field photo proof upload' },
              { icon: <ShieldCheck size={12} color={colors.success} />, text: 'Optional checker / approver sign-off' },
            ]}
          />
        </View>

        <View style={[styles.row, { marginTop: 12 }]}>
          <Text style={[styles.rowLabel, { color: colors.text }]}>AI scoring</Text>
          <Text style={[styles.rowValue, { color: mode === 'advanced' ? colors.success : colors.textTertiary }]}>
            {mode === 'advanced' ? 'ON' : 'OFF'}
          </Text>
        </View>
        <View style={styles.row}>
          <Text style={[styles.rowLabel, { color: colors.text }]}>CAD floor plans</Text>
          <Text style={[styles.rowValue, { color: mode === 'advanced' ? colors.success : colors.textTertiary }]}>
            {mode === 'advanced' ? 'ON' : 'OFF'}
          </Text>
        </View>

        {mode === 'advanced' && (
          <View style={{ marginTop: 10 }}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>AI passing threshold: {aiThreshold}/100</Text>
            <Text style={[styles.hint, { color: colors.textTertiary }]}>Steps scoring below this are flagged as Needs Attention.</Text>
            <View style={styles.chipRow}>
              {THRESHOLDS.map((t) => (
                <TouchableOpacity key={t} style={chip(aiThreshold === t)} onPress={() => setAiThreshold(t)}>
                  <Text style={[styles.chipText, { color: aiThreshold === t ? colors.primary : colors.textSecondary }]}>{t}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}
      </View>

      {/* Approver */}
      <View style={card}>
        <View style={styles.row}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
            <ShieldCheck size={16} color={colors.primary} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.rowLabel, { color: colors.text }]}>Checker / approver sign-off</Text>
              <Text style={[styles.hint, { color: colors.textTertiary }]}>A designated user reviews and approves each step.</Text>
            </View>
          </View>
          <Switch value={approverRequired} onValueChange={setApproverRequired} trackColor={{ true: colors.primary, false: colors.border }} />
        </View>

        {approverRequired && (
          <View style={{ marginTop: 10 }}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>Approver</Text>
            <View style={[styles.search, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <Search size={14} color={colors.textTertiary} />
              <TextInput
                value={approverSearch}
                onChangeText={setApproverSearch}
                placeholder="Search by name or role..."
                placeholderTextColor={colors.textTertiary}
                style={{ flex: 1, color: colors.text, fontFamily: 'Urbanist-Medium', fontSize: 13, paddingVertical: 0 }}
              />
            </View>
            <View style={{ marginTop: 8, gap: 6 }}>
              {filteredMembers.slice(0, 30).map((m) => {
                const active = approverUserId === m.id;
                return (
                  <TouchableOpacity
                    key={m.id}
                    onPress={() => setApproverUserId(m.id)}
                    style={[
                      styles.memberRow,
                      { borderColor: active ? colors.primary : colors.border, backgroundColor: active ? colors.primary + '12' : 'transparent' },
                    ]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 13, fontFamily: 'Urbanist-Bold', color: colors.text }}>{m.full_name}</Text>
                      {!!m.role && (
                        <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Medium', color: colors.textTertiary, textTransform: 'uppercase' }}>
                          {m.role.replace(/_/g, ' ')}
                        </Text>
                      )}
                    </View>
                    {active && <Check size={16} color={colors.primary} />}
                  </TouchableOpacity>
                );
              })}
              {filteredMembers.length === 0 && (
                <Text style={[styles.hint, { color: colors.textTertiary }]}>No members match.</Text>
              )}
            </View>
          </View>
        )}
      </View>

      {/* Reminders */}
      <View style={card}>
        <View style={styles.row}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
            <Bell size={16} color={colors.primary} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.rowLabel, { color: colors.text }]}>Shift reminders</Text>
              <Text style={[styles.hint, { color: colors.textTertiary }]}>Remind assignees before a checklist window opens.</Text>
            </View>
          </View>
          <Switch value={reminderEnabled} onValueChange={setReminderEnabled} trackColor={{ true: colors.primary, false: colors.border }} />
        </View>

        {reminderEnabled && (
          <View style={{ marginTop: 10 }}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>Reminder lead time</Text>
            <View style={styles.chipRow}>
              {LEAD_TIMES.map((mins) => (
                <TouchableOpacity key={mins} style={chip(reminderLeadTime === mins)} onPress={() => setReminderLeadTime(mins)}>
                  <Text style={[styles.chipText, { color: reminderLeadTime === mins ? colors.primary : colors.textSecondary }]}>
                    {mins} min before
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={[styles.label, { color: colors.textSecondary, marginTop: 12 }]}>Alert channels</Text>
            <View style={styles.chipRow}>
              {CHANNELS.map((ch) => {
                const active = reminderChannels.includes(ch.id);
                return (
                  <TouchableOpacity
                    key={ch.id}
                    style={chip(active, colors.success)}
                    onPress={() =>
                      setReminderChannels((prev) => (prev.includes(ch.id) ? prev.filter((c) => c !== ch.id) : [...prev, ch.id]))
                    }
                  >
                    <Text style={[styles.chipText, { color: active ? colors.success : colors.textSecondary }]}>{ch.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            {reminderChannels.includes('whatsapp') && (
              <Text style={[styles.hint, { color: colors.warning, marginTop: 8 }]}>
                WhatsApp reminders need an approved Meta template (e.g. sop_shift_reminder).
              </Text>
            )}
          </View>
        )}
      </View>

      <TouchableOpacity
        style={[styles.saveBtn, { backgroundColor: colors.primaryFill, opacity: saving ? 0.6 : 1 }]}
        onPress={handleSave}
        disabled={saving}
      >
        {saving ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Save size={16} color="#FFFFFF" />}
        <Text style={styles.saveText}>{saving ? 'Saving...' : 'Save Configuration'}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 16, borderWidth: 1, padding: 16 },
  sectionTitle: { fontSize: 10, fontFamily: 'Urbanist-Bold', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 10 },
  modeCard: { borderRadius: 14, borderWidth: 2, padding: 14 },
  modeTitle: { fontSize: 14, fontFamily: 'Urbanist-Bold' },
  modeDesc: { fontSize: 12, fontFamily: 'Urbanist-Medium', marginTop: 4, lineHeight: 17 },
  activePill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10 },
  activePillText: { color: '#FFFFFF', fontSize: 10, fontFamily: 'Urbanist-Bold', letterSpacing: 0.5 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingVertical: 4 },
  rowLabel: { fontSize: 14, fontFamily: 'Urbanist-Bold' },
  rowValue: { fontSize: 11, fontFamily: 'Urbanist-Bold', letterSpacing: 0.5 },
  label: { fontSize: 10, fontFamily: 'Urbanist-Bold', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 4 },
  hint: { fontSize: 11, fontFamily: 'Urbanist-Medium' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, borderWidth: 1 },
  chipText: { fontSize: 11, fontFamily: 'Urbanist-Bold' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10 },
  memberRow: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10 },
  saveBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 12, paddingVertical: 14 },
  saveText: { color: '#FFFFFF', fontSize: 14, fontFamily: 'Poppins-SemiBold' },
});
