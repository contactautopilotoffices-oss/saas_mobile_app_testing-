// @ts-nocheck
import { LightThemeScope } from '@/context/ThemeContext';
import React, { useState, useCallback, useMemo } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput,
  Alert, ActivityIndicator, RefreshControl, ScrollView, Switch,
} from 'react-native';
import { useGlobalSearchParams, useRouter } from 'expo-router';
import { useModuleBack } from '@/lib/useModuleBack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import { useAuth } from '@/hooks/useAuth';
import { LinearGradient } from 'expo-linear-gradient';
import SafeBlurView from '@/components/ui/SafeBlurView';
import {
  ArrowUpCircle, Plus, ChevronRight, X, ArrowUp, Clock, Users,
  Save, Trash2, ChevronLeft, Shield, Zap, Timer, User, Bell, Mail, Star, Building2, Globe, Network, Search,
} from 'lucide-react-native';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { queryKeys } from '@/utils/queryKeys';
import AppSheet from '@/components/ui/AppSheet';
import IconButton from '@/components/ui/IconButton';
import { LoadingState } from '@/components/ui/StateViews';
import { toast } from '@/lib/toast';
import * as haptics from '@/lib/haptics';
import {
  fetchEscalationHierarchies, createEscalationHierarchy,
  updateEscalationHierarchy, deleteEscalationHierarchy,
  fetchOrgEscalationHierarchies, setEscalationHierarchyActive,
  EscalationHierarchy, EscalationLevel,
  NOTIFICATION_CHANNELS, DEFAULT_NOTIFICATION_CHANNELS,
} from '@/services/escalationService';

// ─── Types ────────────────────────────────────────────────────────────────────

interface UserOption { id: string; full_name: string; email: string; role?: string; membership_role?: string | null; department?: string | null }

// _key is UI-only (stable React key so removing a level doesn't shift the other rows' state); never sent.
interface FormLevel { _key: string; employee_id: string; escalation_time_minutes: number; notification_channels: string[] }

let levelKeySeq = 0;
const nextLevelKey = () => `lvl-${Date.now().toString(36)}-${++levelKeySeq}`;
const newLevel = (): FormLevel => ({ _key: nextLevelKey(), employee_id: '', escalation_time_minutes: 30, notification_channels: [...DEFAULT_NOTIFICATION_CHANNELS] });

// Mirrors the server's canManageProperty role sets (used only until the server's answer arrives)
const MANAGE_PROPERTY_ROLES = ['mst', 'master_admin', 'super_admin', 'property_admin', 'admin', 'manager', 'property_manager', 'facility_manager', 'spoc', 'administrator'];
const MANAGE_ORG_ROLES = ['org_super_admin', 'org_admin', 'admin', 'owner', 'mst', 'master_admin', 'super_admin'];

// ─── Utility ───────────────────────────────────────────────────────────────────

function formatResponseTime(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

// ─── Role Options ─────────────────────────────────────────────────────────────

const ROLE_OPTIONS = [
  { label: 'Staff', value: 'staff' },
  { label: 'Manager', value: 'property_manager' },
  { label: 'Admin', value: 'property_admin' },
  { label: 'Org Admin', value: 'org_admin' },
  { label: 'Super Admin', value: 'master_admin' },
  { label: 'Vendor', value: 'vendor' },
];

// Quick picks; any whole number of minutes 1-10080 can be typed (web builder: number input, min 1, max 10080).
const TIME_OPTIONS = [15, 30, 60, 120, 240, 480];
const MIN_LEVEL_MINUTES = 1;
const MAX_LEVEL_MINUTES = 10080;
const clampLevelMinutes = (n: number) => Math.min(MAX_LEVEL_MINUTES, Math.max(MIN_LEVEL_MINUTES, Math.round(n) || MIN_LEVEL_MINUTES));

/** Web employee pool search: name, email or department, case-insensitive. */
function matchesEmployeeSearch(u: UserOption, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (u.full_name || '').toLowerCase().includes(q)
    || (u.email || '').toLowerCase().includes(q)
    || (u.department || '').toLowerCase().includes(q);
}

// ─── Level Row ─────────────────────────────────────────────────────────────────

function LevelRow({
  level, users, onUpdate, onRemove, isOnly,
}: {
  level: { employee_id: string; escalation_time_minutes: number };
  users: UserOption[];
  onUpdate: (updates: Partial<typeof level>) => void;
  onRemove: () => void;
  isOnly: boolean;
}) {
  const isDark = useTheme().theme === 'dark';
  const styles = useMemo(() => makeStyles(isDark), [isDark]);
  const selectedUser = users.find((u) => u.id === level.employee_id);

  return (
    <View style={styles.levelRow}>
      <View style={styles.levelLeft}>
        <View style={styles.levelNum}>
          <Text style={styles.levelNumText}>{'L'}</Text>
        </View>
        <View style={styles.levelContent}>
          <TouchableOpacity style={styles.userPicker} onPress={() => {}}>
            <User size={14} color="#708F96" />
            <Text style={styles.userPickerText}>
              {selectedUser?.full_name || 'Select employee...'}
            </Text>
            <ChevronRight size={14} color="#708F96" />
          </TouchableOpacity>
          <View style={styles.timeRow}>
            <Clock size={12} color="#708F96" />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1, marginLeft: 6 }}>
              {TIME_OPTIONS.map((t) => (
                <TouchableOpacity
                  key={t}
                  style={[styles.timeChip, level.escalation_time_minutes === t && styles.timeChipActive]}
                  onPress={() => onUpdate({ escalation_time_minutes: t })}
                >
                  <Text style={[styles.timeChipText, level.escalation_time_minutes === t && styles.timeChipTextActive]}>
                    {formatResponseTime(t)}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>
      </View>
      {!isOnly && (
        <TouchableOpacity style={styles.removeBtn} onPress={onRemove}>
          <X size={16} color="#EF4444" />
        </TouchableOpacity>
      )}
    </View>
  );
}

// ─── Main Screen ──────────────────────────────────────────────────────────────

// Owner 2026-11-20: old screens render in the light Ops look like the rest of the app.
export default function EscalationScreenRoute() {
  return (
    <LightThemeScope>
      <EscalationScreen />
    </LightThemeScope>
  );
}

function EscalationScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const moduleBack = useModuleBack();
  const { theme } = useTheme();
  const { membership } = useAuth();
  const colors = Colors[theme];
  const insets = useSafeAreaInsets();
  const isDark = theme === 'dark';
  const styles = useMemo(() => makeStyles(isDark), [isDark]);
  // Accent text on chips/badges: dark keeps the pastels, light uses deeper shades readable on white.
  const ACC = isDark
    ? { muted: '#94A3B8', indigo: '#A5B4FC', green: '#34D399', teal: '#A5C3C9', amber: '#F59E0B', timer: '#F59E0B' }
    : { muted: '#4B5563', indigo: '#4338CA', green: '#047857', teal: '#5A737A', amber: '#B45309', timer: '#B45309' };

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [selectedHierarchy, setSelectedHierarchy] = useState<EscalationHierarchy | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formLevels, setFormLevels] = useState<FormLevel[]>([newLevel()]);
  // Web builder: "Escalate if MST idle for N minutes" (1-1440) and "Set as default for this property"
  const [formTrigger, setFormTrigger] = useState('30');
  const [formIsDefault, setFormIsDefault] = useState(false);
  // Web OrgAdminDashboard: "All properties" shows every org hierarchy incl. org-wide (property_id NULL)
  const [scope, setScope] = useState<'property' | 'org'>('property');
  const [togglingId, setTogglingId] = useState<string | null>(null);
  // Per level (keyed by _key): employee search text, and the custom-minutes text while it is typed.
  const [levelSearch, setLevelSearch] = useState<Record<string, string>>({});
  const [levelTimeText, setLevelTimeText] = useState<Record<string, string>>({});
  // Blocks a second submit landing before the disabled state renders.
  const savingRef = React.useRef(false);

  const fetchAll = useCallback(async () => {
    if (!propertyId) return { hierarchies: [] as EscalationHierarchy[], users: [] as UserOption[], canManage: false, canManageOrg: false, organizationId: null as string | null };
    // One scoped server call: hierarchies (levels + employee joined), the web employee pool and the manage gate
    const hRes = await fetchEscalationHierarchies(propertyId, membership?.org_id ?? undefined);
    if (hRes.error) throw new Error(hRes.error);
    return {
      hierarchies: (hRes.hierarchies || []) as EscalationHierarchy[],
      users: (hRes.users || []) as UserOption[],
      canManage: !!hRes.canManage,
      canManageOrg: !!hRes.canManageOrg,
      organizationId: hRes.organizationId ?? null,
    };
  }, [propertyId, membership?.org_id]);

  const { data, isLoading, isFetching, refetch } = useServerQuery(
    queryKeys.property.escalation(propertyId),
    fetchAll,
    { staleTime: 1000 * 60 * 5, refetchOnMount: true },
  );

  // Pull-to-refresh spinner is driven by the gesture, not by isFetching:
  // bound to isFetching, every background revalidation looked like a full reload.
  const canManageOrg = !!data?.canManageOrg;
  const isOrgScope = scope === 'org' && canManageOrg;

  const fetchOrg = useCallback(async () => {
    const res = await fetchOrgEscalationHierarchies(propertyId);
    if (res.error) throw new Error(res.error);
    return { hierarchies: res.hierarchies ?? [], users: (res.users ?? []) as UserOption[], organizationId: res.organizationId ?? null };
  }, [propertyId]);

  const { data: orgData, isLoading: orgLoading, refetch: refetchOrg } = useServerQuery(
    [...queryKeys.property.escalation(propertyId), 'org'],
    fetchOrg,
    { staleTime: 1000 * 60 * 5, enabled: !!propertyId && isOrgScope },
  );

  // After a write both views can be stale (an org-wide edit shows up in neither cache otherwise).
  const refetchAll = useCallback(async () => {
    await Promise.all([refetch(), canManageOrg ? refetchOrg() : Promise.resolve()]);
  }, [refetch, refetchOrg, canManageOrg]);

  const { refreshing: pullRefreshing, onRefresh: onPullRefresh } = usePullToRefresh(isOrgScope ? refetchOrg : refetch);

  const hierarchies = (isOrgScope ? orgData?.hierarchies : data?.hierarchies) ?? [];
  const users = (isOrgScope ? orgData?.users : data?.users) ?? [];
  const organizationId = (isOrgScope ? orgData?.organizationId : data?.organizationId) || data?.organizationId || membership?.org_id || '';

  // Same gate as the write routes (server canManageProperty) — includes MST, like web
  const roleFallback = useMemo(() => {
    if (!membership || !propertyId) return false;
    const prop = membership.properties.find((p: any) => p.id === propertyId);
    const pr = prop?.role?.toLowerCase();
    const or = membership.org_role?.toLowerCase();
    return (!!pr && MANAGE_PROPERTY_ROLES.includes(pr)) || (!!or && MANAGE_ORG_ROLES.includes(or));
  }, [membership, propertyId]);
  // Org view is served only to org admins (server canManageOrganization), so they can manage everything in it.
  const isAdmin = isOrgScope ? true : data ? !!data.canManage : roleFallback;

  const parsedTrigger = () => Math.min(1440, Math.max(1, parseInt(formTrigger, 10) || 1));

  const resetForm = () => {
    setFormName(''); setFormDescription('');
    setFormTrigger('30'); setFormIsDefault(false);
    setFormLevels([newLevel()]);
    setLevelSearch({}); setLevelTimeText({});
  };

  const setLevelMinutes = (key: string, minutes: number) => {
    setFormLevels((p) => p.map((l) => (l._key === key ? { ...l, escalation_time_minutes: clampLevelMinutes(minutes) } : l)));
  };
  const clearLevelTimeText = (key: string) => {
    setLevelTimeText((p) => { const n = { ...p }; delete n[key]; return n; });
  };

  const toggleChannel = (levelIndex: number, channel: string) => {
    setFormLevels((p) => p.map((l, j) => {
      if (j !== levelIndex) return l;
      const has = l.notification_channels.includes(channel);
      return { ...l, notification_channels: has ? l.notification_channels.filter((c) => c !== channel) : [...l.notification_channels, channel] };
    }));
  };

  const renderSettings = () => (
    <View style={styles.settingsBox}>
      <View style={styles.settingsRow}>
        <Timer size={16} color={ACC.timer} />
        <Text style={styles.settingsLabel}>Escalate if MST idle for</Text>
        <TextInput
          style={styles.triggerInput}
          keyboardType="number-pad"
          value={formTrigger}
          onChangeText={(t) => setFormTrigger(t.replace(/[^0-9]/g, ''))}
          onBlur={() => setFormTrigger(String(parsedTrigger()))}
          maxLength={4}
        />
        <Text style={styles.settingsUnit}>min</Text>
      </View>
      <TouchableOpacity
        style={[styles.defaultToggle, formIsDefault && styles.defaultToggleActive]}
        onPress={() => setFormIsDefault((v) => !v)}
        activeOpacity={0.8}
      >
        <Star size={14} color={formIsDefault ? '#FFFFFF' : ACC.muted} />
        <Text style={[styles.defaultToggleText, formIsDefault && { color: '#FFFFFF' }]}>
          {isOrgScope && !(selectedHierarchy?.property_id) ? 'Set as default for the organization' : 'Set as default for this property'}
        </Text>
      </TouchableOpacity>
      {formIsDefault && <Text style={styles.defaultHint}>New tickets will auto-attach this hierarchy.</Text>}
    </View>
  );

  const renderChannels = (lvl: FormLevel, i: number) => (
    <View style={[styles.timeRow, { marginTop: 8 }]}>
      <Bell size={14} color="#708F96" />
      <View style={{ flexDirection: 'row', marginLeft: 8 }}>
        {NOTIFICATION_CHANNELS.map((ch) => {
          const on = lvl.notification_channels.includes(ch);
          const Icon = ch === 'email' ? Mail : Bell;
          return (
            <TouchableOpacity key={ch} style={[styles.timeChip, styles.channelChip, on && styles.channelChipActive]} onPress={() => toggleChannel(i, ch)}>
              <Icon size={12} color={on ? '#FFFFFF' : ACC.muted} />
              <Text style={[styles.timeChipText, on && styles.timeChipTextActive]}>{ch === 'push' ? 'Push' : 'Email'}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );

  // Shared create/edit form (AppSheet's body scrolls with keyboardShouldPersistTaps="handled").
  const renderFormBody = (namePlaceholder: string, descPlaceholder: string) => (
    <>
      <Text style={styles.inputLabel}>NAME *</Text>
      <TextInput style={styles.input} placeholder={namePlaceholder} placeholderTextColor={isDark ? '#64748B' : '#9CA3AF'} value={formName} onChangeText={setFormName} />
      <Text style={styles.inputLabel}>DESCRIPTION</Text>
      <TextInput style={[styles.input, { height: 60 }]} placeholder={descPlaceholder} placeholderTextColor={isDark ? '#64748B' : '#9CA3AF'} value={formDescription} onChangeText={setFormDescription} multiline />
      {renderSettings()}
      <Text style={[styles.inputLabel, { marginTop: 12 }]}>LEVELS</Text>
      {formLevels.map((lvl, i) => (
        <View key={lvl._key} style={styles.formLevel}>
          <View style={styles.formLevelHeader}>
            <Text style={styles.formLevelNum}>Level {i + 1}</Text>
            {formLevels.length > 1 && (
              <IconButton
                accessibilityLabel={`Remove level ${i + 1}`}
                size={16}
                color="#EF4444"
                style={styles.levelRemoveBtn}
                onPress={() => setFormLevels((p) => p.filter((l) => l._key !== lvl._key))}
              />
            )}
          </View>
          <View style={styles.searchBox}>
            <Search size={14} color="#708F96" />
            <TextInput
              style={styles.searchInput}
              placeholder="Search name, email or department"
              placeholderTextColor={isDark ? '#64748B' : '#9CA3AF'}
              value={levelSearch[lvl._key] || ''}
              onChangeText={(t) => setLevelSearch((p) => ({ ...p, [lvl._key]: t }))}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              accessibilityLabel={`Search employees for level ${i + 1}`}
            />
            {!!levelSearch[lvl._key] && (
              <IconButton
                accessibilityLabel="Clear search"
                size={14}
                color={ACC.muted}
                style={styles.searchClear}
                onPress={() => setLevelSearch((p) => ({ ...p, [lvl._key]: '' }))}
              />
            )}
          </View>
          <View style={styles.userPickerRow}>
            <Users size={14} color="#708F96" />
            {(() => {
              const matches = users.filter((u) => matchesEmployeeSearch(u, levelSearch[lvl._key] || ''));
              // Keep the chosen employee visible even when the search hides them.
              const selected = lvl.employee_id && !matches.some((u) => u.id === lvl.employee_id)
                ? users.find((u) => u.id === lvl.employee_id)
                : null;
              const list = selected ? [selected, ...matches] : matches;
              if (list.length === 0) {
                return <Text style={styles.noMatchText}>{users.length === 0 ? 'No employees found' : 'No matches'}</Text>;
              }
              return (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flex: 1 }}>
                  {list.map((u) => (
                    <TouchableOpacity key={u.id} style={[styles.userChip, lvl.employee_id === u.id && styles.userChipActive]} onPress={() => setFormLevels((p) => p.map((l, j) => j === i ? { ...l, employee_id: u.id } : l))}>
                      <Text style={[styles.userChipText, lvl.employee_id === u.id && styles.userChipTextActive]}>{u.full_name}</Text>
                      {!!u.department && (
                        <Text style={[styles.userChipSub, lvl.employee_id === u.id && styles.userChipTextActive]} numberOfLines={1}>{u.department}</Text>
                      )}
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              );
            })()}
          </View>
          <View style={styles.timeRow}>
            <Clock size={14} color="#708F96" />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flex: 1, marginLeft: 8 }}>
              {TIME_OPTIONS.map((t) => (
                <TouchableOpacity
                  key={t}
                  style={[styles.timeChip, lvl.escalation_time_minutes === t && styles.timeChipActive]}
                  onPress={() => { clearLevelTimeText(lvl._key); setLevelMinutes(lvl._key, t); }}
                >
                  <Text style={[styles.timeChipText, lvl.escalation_time_minutes === t && styles.timeChipTextActive]}>{formatResponseTime(t)}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
          <View style={[styles.timeRow, { marginTop: 8 }]}>
            <Timer size={14} color="#708F96" />
            <Text style={styles.settingsLabel}>Escalate after (any number)</Text>
            <TextInput
              style={[styles.triggerInput, !TIME_OPTIONS.includes(lvl.escalation_time_minutes) && styles.customTimeActive]}
              keyboardType="number-pad"
              value={levelTimeText[lvl._key] ?? String(lvl.escalation_time_minutes)}
              onChangeText={(t) => {
                const digits = t.replace(/[^0-9]/g, '');
                setLevelTimeText((p) => ({ ...p, [lvl._key]: digits }));
                const n = parseInt(digits, 10);
                if (n >= MIN_LEVEL_MINUTES) setLevelMinutes(lvl._key, n);
              }}
              onBlur={() => clearLevelTimeText(lvl._key)}
              maxLength={5}
              accessibilityLabel={`Level ${i + 1} escalation time in minutes`}
            />
            <Text style={styles.settingsUnit}>min</Text>
          </View>
          {renderChannels(lvl, i)}
        </View>
      ))}
      <TouchableOpacity style={styles.addLevelBtn} onPress={() => setFormLevels((p) => (p.length >= 10 ? p : [...p, newLevel()]))}>
        <Plus size={16} color="#708F96" /><Text style={styles.addLevelText}>Add Level</Text>
      </TouchableOpacity>
    </>
  );

  // ── Stats ────────────────────────────────────────────────────────────────
  const stats = useMemo(() => ({
    total: hierarchies.length,
    active: hierarchies.filter((h) => h.is_active !== false).length,
    levels: hierarchies.reduce((sum, h) => sum + (h.levels?.length ?? 0), 0),
  }), [hierarchies]);

  // ── Create ──────────────────────────────────────────────────────────────
  const handleCreate = async () => {
    if (!formName.trim() || !propertyId) { toast.warning('Hierarchy name is required'); return; }
    if (!formLevels.some((l) => l.employee_id)) { toast.warning('Add at least one escalation level'); return; }
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    try {
      const res = await createEscalationHierarchy({
        // Org view creates an org-wide hierarchy (property_id NULL), like web without a property selected
        propertyId: isOrgScope ? null : propertyId,
        organizationId,
        name: formName.trim(),
        description: formDescription.trim() || null,
        trigger_after_minutes: parsedTrigger(),
        is_default: formIsDefault,
        levels: formLevels.map((l) => ({
          employee_id: l.employee_id || null,
          escalation_time_minutes: l.escalation_time_minutes,
          notification_channels: l.notification_channels,
        })),
      });
      if (res.error) throw new Error(res.error);
      setShowCreateModal(false);
      resetForm();
      await refetchAll();
      toast.success('Escalation hierarchy created');
    } catch (err: any) { toast.fromError(err, "Couldn't create the hierarchy."); }
    finally { savingRef.current = false; setIsSaving(false); }
  };

  // ── Update ──────────────────────────────────────────────────────────────
  const handleUpdate = async () => {
    if (!selectedHierarchy || !formName.trim()) { toast.warning('Name is required'); return; }
    if (!formLevels.some((l) => l.employee_id)) { toast.warning('Assign at least one employee to an escalation level'); return; }
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    try {
      const res = await updateEscalationHierarchy({
        hierarchyId: selectedHierarchy.id,
        propertyId,
        name: formName.trim(),
        description: formDescription.trim() || null,
        trigger_after_minutes: parsedTrigger(),
        is_default: formIsDefault,
        // Per-level channels are sent back as stored/edited (never reset to push+email)
        levels: formLevels.map((l) => ({
          employee_id: l.employee_id || null,
          escalation_time_minutes: l.escalation_time_minutes,
          notification_channels: l.notification_channels,
        })),
      });
      if (res.error) throw new Error(res.error);
      setShowEditModal(false); setSelectedHierarchy(null);
      resetForm();
      await refetchAll();
      toast.success('Escalation hierarchy updated');
    } catch (err: any) { toast.fromError(err, "Couldn't update the hierarchy."); }
    finally { savingRef.current = false; setIsSaving(false); }
  };

  // ── Delete ──────────────────────────────────────────────────────────────
  const handleDelete = (h: EscalationHierarchy) => {
    Alert.alert('Delete', `Delete "${h.name}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          const res = await deleteEscalationHierarchy(h.id, propertyId);
          if (res.error) { toast.fromError(res.error, "Couldn't delete the hierarchy."); return; }
          await refetchAll();
          toast.success('Hierarchy deleted');
        },
      },
    ]);
  };

  // ── Enable / disable (web toggleActive) ─────────────────────────────────
  const handleToggleActive = async (h: EscalationHierarchy) => {
    const next = h.is_active === false;
    haptics.select();
    setTogglingId(h.id);
    try {
      const res = await setEscalationHierarchyActive(h.id, next);
      if (res.error) { toast.fromError(res.error, "Couldn't change the hierarchy."); return; }
      await refetchAll();
    } finally { setTogglingId(null); }
  };

  const openEdit = (h: EscalationHierarchy) => {
    setSelectedHierarchy(h);
    setFormName(h.name);
    setFormDescription(h.description || '');
    setFormTrigger(String(h.trigger_after_minutes ?? 30));
    setFormIsDefault(!!h.is_default);
    setFormLevels(h.levels && h.levels.length > 0
      ? h.levels.map((l) => ({
          _key: l.id || nextLevelKey(),
          employee_id: l.employee?.id || l.employee_id || '',
          escalation_time_minutes: l.escalation_time_minutes,
          notification_channels: Array.isArray(l.notification_channels) ? [...l.notification_channels] : [...DEFAULT_NOTIFICATION_CHANNELS],
        }))
      : [newLevel()]);
    setLevelSearch({}); setLevelTimeText({});
    setShowEditModal(true);
  };

  // ─── Render ───────────────────────────────────────────────────────────────

  if ((isLoading || (isOrgScope && orgLoading)) && hierarchies.length === 0) {
    return (
      <View style={[styles.container, { paddingTop: insets.top }]}>
        <LinearGradient colors={isDark ? ['#0f172a', '#1e1b4b'] : ['#eef2f6', '#f8fafc']} style={StyleSheet.absoluteFill} />
        <View style={{ flex: 1, paddingHorizontal: 16, paddingTop: 16 }}>
          <LoadingState variant="cards" count={4} />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <LinearGradient colors={isDark ? ['#0f172a', '#1e1b4b', '#0f172a'] : ['#eef2f6', '#f8fafc', '#ffffff']} style={StyleSheet.absoluteFill} />

      {/* Header */}
      <SafeBlurView intensity={80} tint={isDark ? 'dark' : 'light'} style={[styles.header, { paddingTop: insets.top + 10, borderBottomColor: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.08)' }]}>
        <View style={styles.headerTop}>
          <IconButton accessibilityLabel="Go back" onPress={moduleBack} style={styles.backBtn}>
            <ChevronLeft size={22} color={colors.textPrimary} />
          </IconButton>
          <View style={{ flex: 1, alignItems: 'center' }}>
            <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Escalation</Text>
            <Text style={[styles.headerSub, { color: colors.textSecondary }]}>{stats.total} hierarchy, {stats.active} active</Text>
          </View>
          {canManageOrg ? (
            <IconButton
              style={styles.backBtn}
              onPress={() => router.push({ pathname: '/property/[propertyId]/escalation/spoc', params: { propertyId, organizationId } } as any)}
              accessibilityLabel="SPOC matrix"
            >
              <Network size={18} color={colors.textPrimary} />
            </IconButton>
          ) : (
            <View style={{ width: 40 }} />
          )}
        </View>
        {canManageOrg && (
          <View style={styles.scopeRow}>
            {[
              { key: 'property', label: 'This Property', icon: Building2 },
              { key: 'org', label: 'Organization', icon: Globe },
            ].map((opt) => {
              const on = scope === opt.key;
              return (
                <TouchableOpacity key={opt.key} style={[styles.scopeChip, on && styles.scopeChipActive]} onPress={() => { if (!on) haptics.select(); setScope(opt.key as any); }}>
                  <opt.icon size={13} color={on ? '#FFFFFF' : ACC.muted} />
                  <Text style={[styles.scopeChipText, on && { color: '#FFFFFF' }]}>{opt.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </SafeBlurView>

      {/* Stats Row */}
      <View style={styles.statsRow}>
        {[
          { label: 'Total', value: stats.total, icon: Shield, color: '#708F96' },
          { label: 'Active', value: stats.active, icon: Zap, color: '#10B981' },
          { label: 'Levels', value: stats.levels, icon: ArrowUp, color: '#F59E0B' },
        ].map((s) => (
          <View key={s.label} style={[styles.statCard, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)', borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }]}>
            <View style={[styles.statIcon, { backgroundColor: s.color + '20' }]}>
              <s.icon size={16} color={s.color} />
            </View>
            <Text style={styles.statValue}>{s.value}</Text>
            <Text style={styles.statLabel}>{s.label}</Text>
          </View>
        ))}
      </View>

      {/* List */}
      <FlatList
        data={hierarchies}
        keyExtractor={(item) => item.id}
        refreshControl={<RefreshControl refreshing={pullRefreshing} onRefresh={onPullRefresh} tintColor={colors.primary} />}
        contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + 100 }]}
        ListEmptyComponent={
          <View style={styles.emptyState}>
            <ArrowUpCircle size={48} color={colors.textTertiary} />
            <Text style={styles.emptyTitle}>No Escalation Hierarchies</Text>
            <Text style={styles.emptySub}>Define who gets alerted at each level</Text>
          </View>
        }
        renderItem={({ item }) => (
          <TouchableOpacity activeOpacity={0.75} onPress={() => isAdmin && openEdit(item)}>
            <SafeBlurView intensity={40} tint={isDark ? 'dark' : 'light'} style={styles.hCard}>
              <LinearGradient colors={isDark ? ['rgba(255,255,255,0.06)', 'rgba(0,0,0,0.15)'] : ['#FFFFFF', '#F8FAFC']} style={StyleSheet.absoluteFill} />
              <View style={styles.hCardTop}>
                <View style={styles.hCardLeft}>
                  <View style={[styles.hCardIcon, { backgroundColor: item.is_active !== false ? '#10B98120' : '#EF444420' }]}>
                    <ArrowUpCircle size={20} color={item.is_active !== false ? '#10B981' : '#EF4444'} />
                  </View>
                  <View>
                    <Text style={styles.hCardName}>{item.name}</Text>
                    {item.description && <Text style={styles.hCardDesc}>{item.description}</Text>}
                    <View style={styles.badgeRow}>
                      {isOrgScope && (
                        <View style={[styles.badge, { backgroundColor: item.property_id ? '#6366F122' : '#10B98122' }]}>
                          {item.property_id ? <Building2 size={10} color={ACC.indigo} /> : <Globe size={10} color={ACC.green} />}
                          <Text style={[styles.badgeText, { color: item.property_id ? ACC.indigo : ACC.green }]} numberOfLines={1}>
                            {item.property_id ? item.property?.name || 'Property' : 'Org-wide'}
                          </Text>
                        </View>
                      )}
                      {item.is_active === false && (
                        <View style={[styles.badge, { backgroundColor: '#64748B33' }]}>
                          <Text style={[styles.badgeText, { color: ACC.muted }]}>Disabled</Text>
                        </View>
                      )}
                      {item.is_default && (
                        <View style={[styles.badge, { backgroundColor: '#708F9633' }]}>
                          <Star size={10} color={ACC.teal} />
                          <Text style={[styles.badgeText, { color: ACC.teal }]}>Default</Text>
                        </View>
                      )}
                      <View style={[styles.badge, { backgroundColor: '#F59E0B22' }]}>
                        <Clock size={10} color={ACC.amber} />
                        <Text style={[styles.badgeText, { color: ACC.amber }]}>{item.trigger_after_minutes ?? 30}m trigger</Text>
                      </View>
                    </View>
                  </View>
                </View>
                {isAdmin && (
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    {togglingId === item.id ? (
                      <ActivityIndicator size="small" color="#10B981" style={{ marginHorizontal: 10 }} />
                    ) : (
                      <Switch
                        value={item.is_active !== false}
                        onValueChange={() => handleToggleActive(item)}
                        trackColor={{ false: isDark ? '#334155' : '#CBD5E1', true: '#10B98199' }}
                        thumbColor={item.is_active !== false ? '#10B981' : '#94A3B8'}
                        accessibilityLabel={item.is_active !== false ? 'Disable hierarchy' : 'Enable hierarchy'}
                      />
                    )}
                    <IconButton accessibilityLabel={`Delete ${item.name}`} haptic="warning" onPress={() => handleDelete(item)}>
                      <Trash2 size={18} color="#EF4444" />
                    </IconButton>
                  </View>
                )}
              </View>
              {/* Levels preview */}
              {item.levels && item.levels.length > 0 && (
                <View style={styles.levelsPreview}>
                  {item.levels.slice(0, 4).map((lvl, i) => (
                    <View key={lvl.id || i} style={styles.levelPreview}>
                      <View style={[styles.levelDot, { backgroundColor: ['#3B82F6', '#F59E0B', '#EF4444', '#8B5CF6'][i % 4] }]} />
                      <Text style={styles.levelPreviewText}>
                        {lvl.employee?.full_name || users.find((u) => u.id === lvl.employee_id)?.full_name || 'Unassigned'} · {formatResponseTime(lvl.escalation_time_minutes)}
                      </Text>
                    </View>
                  ))}
                  {item.levels.length > 4 && (
                    <Text style={styles.levelMoreText}>+{item.levels.length - 4} more</Text>
                  )}
                </View>
              )}
            </SafeBlurView>
          </TouchableOpacity>
        )}
      />

      {/* FAB */}
      {isAdmin && (
        <TouchableOpacity style={styles.fab} onPress={() => { resetForm(); setSelectedHierarchy(null); setShowCreateModal(true); }}>
          <Plus size={24} color="#FFFFFF" />
        </TouchableOpacity>
      )}

      {/* Create Sheet */}
      <AppSheet
        visible={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        title={isOrgScope ? 'New Org-wide Hierarchy' : 'New Escalation Hierarchy'}
        footer={
          <TouchableOpacity style={[styles.submitBtn, { marginTop: 0, opacity: isSaving ? 0.6 : 1 }]} onPress={handleCreate} disabled={isSaving}>
            {isSaving ? <ActivityIndicator color="#FFF" size="small" /> : <><Save size={18} color="#FFF" /><Text style={styles.submitText}>Create Hierarchy</Text></>}
          </TouchableOpacity>
        }
      >
        {renderFormBody('e.g. Critical Ticket Escalation', 'Optional description')}
      </AppSheet>

      {/* Edit Sheet */}
      <AppSheet
        visible={showEditModal}
        onClose={() => setShowEditModal(false)}
        title="Edit Hierarchy"
        footer={
          <TouchableOpacity style={[styles.submitBtn, { marginTop: 0, opacity: isSaving ? 0.6 : 1 }]} onPress={handleUpdate} disabled={isSaving}>
            {isSaving ? <ActivityIndicator color="#FFF" size="small" /> : <><Save size={18} color="#FFF" /><Text style={styles.submitText}>Update Hierarchy</Text></>}
          </TouchableOpacity>
        }
      >
        {renderFormBody('Hierarchy name', 'Optional')}
      </AppSheet>
    </View>
  );
}

// ─── Styles ────────────────────────────────────────────────────────────────────

const makeStyles = (isDark: boolean) => StyleSheet.create({
  container: { flex: 1 },
  loadingState: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  loadingText: { color: isDark ? '#94A3B8' : '#4B5563', marginTop: 12, fontFamily: 'Urbanist-Medium' },
  header: { paddingHorizontal: 16, paddingBottom: 16, borderBottomWidth: 1.5, borderBottomColor: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.12)', zIndex: 10 },
  headerTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  backBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)', alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 20, fontFamily: 'Poppins-SemiBold', color: isDark ? '#FFFFFF' : '#1D1D1F' },
  headerSub: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: isDark ? '#94A3B8' : '#4B5563', marginTop: 2 },
  statsRow: { flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 12, gap: 10 },
  statCard: { flex: 1, padding: 12, borderRadius: 14, borderWidth: 1, alignItems: 'center' },
  statIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  statValue: { fontSize: 20, fontFamily: 'Poppins-SemiBold', color: isDark ? '#FFFFFF' : '#1D1D1F' },
  statLabel: { fontSize: 11, fontFamily: 'Urbanist-Medium', color: isDark ? '#94A3B8' : '#4B5563', marginTop: 2 },
  listContent: { padding: 16 },
  emptyState: { alignItems: 'center', paddingTop: 60 },
  emptyTitle: { fontSize: 18, fontFamily: 'Poppins-SemiBold', color: isDark ? '#FFFFFF' : '#1D1D1F', marginTop: 16 },
  emptySub: { fontSize: 14, fontFamily: 'Urbanist-Medium', color: isDark ? '#94A3B8' : '#4B5563', marginTop: 4 },
  hCard: { borderRadius: 16, overflow: 'hidden', borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.12)', marginBottom: 12 },
  hCardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 14 },
  hCardLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 },
  hCardIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  hCardName: { fontSize: 16, fontFamily: 'Poppins-SemiBold', color: isDark ? '#FFFFFF' : '#1D1D1F' },
  hCardDesc: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: isDark ? '#94A3B8' : '#4B5563', marginTop: 2 },
  levelsPreview: { paddingHorizontal: 14, paddingBottom: 12, flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  levelPreview: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  levelDot: { width: 6, height: 6, borderRadius: 3 },
  levelPreviewText: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: isDark ? '#94A3B8' : '#4B5563' },
  levelMoreText: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: '#64748B' },
  fab: { position: 'absolute', bottom: 30, right: 20, width: 56, height: 56, borderRadius: 28, backgroundColor: '#4F6E75', alignItems: 'center', justifyContent: 'center', elevation: 4, shadowColor: '#000', shadowOpacity: 0.3 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)' },
  modalSheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '90%' },
  modalHandle: { width: 40, height: 4, borderRadius: 2, backgroundColor: isDark ? '#475569' : '#CBD5E1', alignSelf: 'center', marginTop: 12 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, borderBottomWidth: 1, borderBottomColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.12)' },
  modalTitle: { fontSize: 18, fontFamily: 'Poppins-SemiBold', color: isDark ? '#FFFFFF' : '#1D1D1F' },
  inputLabel: { fontSize: 12, fontFamily: 'Urbanist-SemiBold', color: isDark ? '#94A3B8' : '#4B5563', marginBottom: 8, marginTop: 12 },
  input: { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.04)', borderRadius: 12, borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.12)', paddingHorizontal: 14, paddingVertical: 12, color: isDark ? '#FFFFFF' : '#1D1D1F', fontFamily: 'Urbanist-Medium' },
  formLevel: { backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.04)', borderRadius: 12, padding: 12, marginBottom: 10 },
  formLevelHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  formLevelNum: { fontSize: 14, fontFamily: 'Poppins-SemiBold', color: isDark ? '#FFFFFF' : '#1D1D1F' },
  userPickerRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  userChip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 20, backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)', marginRight: 6 },
  userChipActive: { backgroundColor: '#4F6E75' },
  userChipText: { fontSize: 12, fontFamily: 'Urbanist-SemiBold', color: isDark ? '#94A3B8' : '#4B5563' },
  userChipTextActive: { color: '#FFFFFF' },
  userChipSub: { fontSize: 10, fontFamily: 'Urbanist-Medium', color: '#64748B', marginTop: 1 },
  noMatchText: { flex: 1, fontSize: 12, fontFamily: 'Urbanist-SemiBold', color: '#64748B' },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.04)', borderRadius: 10, borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.12)', paddingHorizontal: 10, marginBottom: 8 },
  searchInput: { flex: 1, paddingVertical: 8, color: isDark ? '#FFFFFF' : '#1D1D1F', fontSize: 13, fontFamily: 'Urbanist-Medium' },
  searchClear: { minWidth: 28, minHeight: 28, width: 28, height: 28 },
  customTimeActive: { borderColor: '#F59E0B' },
  timeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  timeChip: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.04)', marginRight: 6 },
  timeChipActive: { backgroundColor: '#F59E0B' },
  timeChipText: { fontSize: 12, fontFamily: 'Urbanist-SemiBold', color: isDark ? '#94A3B8' : '#4B5563' },
  timeChipTextActive: { color: '#FFFFFF' },
  addLevelBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 12, borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.12)', borderRadius: 12, borderStyle: 'dashed', marginTop: 8 },
  addLevelText: { fontSize: 14, fontFamily: 'Urbanist-SemiBold', color: isDark ? '#708F96' : '#5A737A' },
  submitBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#4F6E75', borderRadius: 12, paddingVertical: 16, marginTop: 16 },
  submitText: { fontSize: 16, fontFamily: 'Poppins-SemiBold', color: '#FFFFFF' },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8 },
  badgeText: { fontSize: 10, fontFamily: 'Urbanist-Bold' },
  settingsBox: { marginTop: 12, padding: 12, borderRadius: 12, backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.04)', gap: 10 },
  settingsRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  settingsLabel: { flex: 1, fontSize: 12, fontFamily: 'Urbanist-SemiBold', color: isDark ? '#94A3B8' : '#4B5563' },
  settingsUnit: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: isDark ? '#94A3B8' : '#4B5563' },
  triggerInput: { width: 64, textAlign: 'center', backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.04)', borderRadius: 8, borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.12)', paddingVertical: 6, color: isDark ? '#FFFFFF' : '#1D1D1F', fontFamily: 'Poppins-SemiBold' },
  defaultToggle: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 10, borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.12)', backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.04)' },
  defaultToggleActive: { backgroundColor: '#4F6E75', borderColor: '#4F6E75' },
  defaultToggleText: { fontSize: 12, fontFamily: 'Urbanist-Bold', color: isDark ? '#94A3B8' : '#4B5563' },
  defaultHint: { fontSize: 11, fontFamily: 'Urbanist-Medium', color: isDark ? '#A5C3C9' : '#5A737A' },
  channelChip: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  levelRemoveBtn: { minWidth: 32, minHeight: 32, width: 32, height: 32 },
  scopeRow: { flexDirection: 'row', gap: 8, marginTop: 12, justifyContent: 'center' },
  scopeChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20, backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)' },
  scopeChipActive: { backgroundColor: '#4F6E75' },
  scopeChipText: { fontSize: 12, fontFamily: 'Urbanist-Bold', color: isDark ? '#94A3B8' : '#4B5563' },
  channelChipActive: { backgroundColor: '#3B82F6' },
  // unused
  levelRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 },
  levelLeft: { flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  levelNum: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#3B82F6', alignItems: 'center', justifyContent: 'center' },
  levelNumText: { fontSize: 12, fontFamily: 'Poppins-SemiBold', color: isDark ? '#FFFFFF' : '#1D1D1F' },
  levelContent: { flex: 1 },
  userPicker: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.04)', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 8 },
  userPickerText: { flex: 1, fontSize: 13, fontFamily: 'Urbanist-Medium', color: isDark ? '#94A3B8' : '#4B5563' },
  removeBtn: { width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(239,68,68,0.1)', alignItems: 'center', justifyContent: 'center' },
});
