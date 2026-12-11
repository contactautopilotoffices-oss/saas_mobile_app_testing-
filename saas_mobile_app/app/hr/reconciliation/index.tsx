/**
 * Identity Reconciliation (/hr/reconciliation) — port of web HRReconciliationDashboard (H-T5).
 *
 * Links employee records (employee_profiles) to app users of the org. HR / org super admin only (server-enforced).
 * Unlike web, loading this screen never writes: auto-linking by exact email / 10+ digit phone runs only from the
 * explicit "Auto-link" button.
 */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, FlatList, TextInput, ScrollView, Alert, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { EmptyState, ErrorState, LoadingState, NoSearchResults } from '@/components/ui/StateViews';
import ThemedRefreshControl from '@/components/ui/ThemedRefreshControl';
import PressableScale from '@/components/ui/PressableScale';
import IconButton from '@/components/ui/IconButton';
import HRHeaderMenuButton, { hrBackOrHome } from '@/components/hr/HRHeaderMenuButton';
import AppSheet from '@/components/ui/AppSheet';
import { toast } from '@/lib/toast';
import { hrErrorMessage } from '@/services/hrService';
import {
  hrDirectoryService,
  type HRAppUser,
  type HRReconProfile,
  type HRReconcileAction,
  type HRReconciliationData,
} from '@/services/hrDirectoryService';
import { Initials, Pill } from '@/components/hr/hrUi';
import ReconLinkPicker, { type ReconPickerItem } from '@/components/hr/admin-tabs/ReconLinkPicker';

type Tab = 'unmapped' | 'unlinked' | 'linked' | 'pending';

type Row = { kind: 'user'; user: HRAppUser } | { kind: 'profile'; profile: HRReconProfile };

type PickerState =
  | { mode: 'profile_for_user'; user: HRAppUser }
  | { mode: 'user_for_profile'; profile: HRReconProfile; action: 'manual_link' | 'relink_profile' | 'approve_onboarding' }
  | null;

const QUERY_KEY = ['hr', 'admin', 'reconcile'] as const;

const nameOf = (p: Pick<HRReconProfile, 'full_name' | 'first_name' | 'last_name'>) =>
  p.full_name || `${p.first_name || ''} ${p.last_name || ''}`.trim() || 'Employee';

export default function HRReconciliationScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();

  const { data, isLoading, isError, error, refetch, isFetching } = useServerQuery<HRReconciliationData>(
    [...QUERY_KEY],
    () => hrDirectoryService.getReconciliation(),
    { staleTime: 30_000 }
  );
  const pull = usePullToRefresh(refetch);

  const [tab, setTab] = useState<Tab>('unmapped');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const busyRef = useRef(false);
  const [picker, setPicker] = useState<PickerState>(null);
  const [createFor, setCreateFor] = useState<HRAppUser | null>(null);
  const [form, setForm] = useState({ employee_code: '', department: '', designation: '', location: '' });

  const summary = data?.summary;
  const lists = data?.data;
  const pendingCount = lists?.pending_approval.length ?? 0;
  const activeTab: Tab = tab === 'pending' && pendingCount === 0 ? 'unmapped' : tab;

  // ── Actions ────────────────────────────────────────────────────────────────
  const run = useCallback(
    async (rowId: string, action: HRReconcileAction, fallbackMsg: string): Promise<boolean> => {
      if (busyRef.current) return false;
      busyRef.current = true;
      setBusyId(rowId);
      try {
        const res = await hrDirectoryService.reconcile(action);
        toast.success(res?.message || fallbackMsg);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['hr', 'admin'] }),
          queryClient.invalidateQueries({ queryKey: ['hr', 'tickets'] }),
        ]);
        return true;
      } catch (err) {
        toast.error(hrErrorMessage(err, 'Could not update the link.'));
        return false;
      } finally {
        busyRef.current = false;
        setBusyId(null);
      }
    },
    [queryClient]
  );

  const confirmAutoLink = () => {
    const n = summary?.auto_link_candidates ?? 0;
    Alert.alert(
      'Auto-link matches?',
      `${n} employee record${n === 1 ? '' : 's'} will be linked to app users with exactly the same email, or the same 10+ digit phone number. Records you unlinked by hand are skipped.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Auto-link',
          onPress: async () => {
            if (busyRef.current) return;
            busyRef.current = true;
            setBusyId('__auto__');
            try {
              const res = await hrDirectoryService.reconcile({ action: 'auto_link' });
              const linked = res?.linked_count ?? 0;
              toast.success(res?.message || `Linked ${linked} record${linked === 1 ? '' : 's'}`);
              await Promise.all([
                queryClient.invalidateQueries({ queryKey: ['hr', 'admin'] }),
                queryClient.invalidateQueries({ queryKey: ['hr', 'tickets'] }),
              ]);
            } catch (err) {
              toast.error(hrErrorMessage(err, 'Could not auto-link.'));
            } finally {
              busyRef.current = false;
              setBusyId(null);
            }
          },
        },
      ]
    );
  };

  const confirmUnlink = (p: HRReconProfile) => {
    const name = nameOf(p);
    Alert.alert('Unlink app account?', `Are you sure you want to unlink ${name} from their app account?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Unlink',
        style: 'destructive',
        onPress: () => void run(p.id, { action: 'unlink_profile', employee_profile_id: p.id }, `Unlinked ${name}`),
      },
    ]);
  };

  const onPick = async (id: string) => {
    const p = picker;
    if (!p) return;
    setPicker(null);
    if (p.mode === 'profile_for_user') {
      await run(
        p.user.id,
        { action: 'approve_onboarding', employee_profile_id: id, user_id: p.user.id },
        'Employee onboarding approved and linked to HR profile'
      );
    } else {
      const name = nameOf(p.profile);
      await run(
        p.profile.id,
        { action: p.action, employee_profile_id: p.profile.id, user_id: id },
        `Linked ${name} successfully`
      );
    }
  };

  const openCreate = (u: HRAppUser) => {
    setForm({ employee_code: '', department: '', designation: '', location: '' });
    setCreateFor(u);
  };

  const submitCreate = async () => {
    const u = createFor;
    if (!u) return;
    const ok = await run(
      u.id,
      {
        action: 'create_and_link_profile',
        user_id: u.id,
        employee_code: form.employee_code.trim() || undefined,
        department: form.department.trim() || undefined,
        designation: form.designation.trim() || undefined,
        location: form.location.trim() || undefined,
      },
      `Added ${u.email || u.full_name || 'user'} to the HR employee directory`
    );
    if (ok) setCreateFor(null);
  };

  // ── Picker items ───────────────────────────────────────────────────────────
  const pickerItems: ReconPickerItem[] = useMemo(() => {
    if (!picker || !lists) return [];
    if (picker.mode === 'profile_for_user') {
      const sorted = [...lists.all_profiles].sort((a, b) => Number(a.is_app_linked) - Number(b.is_app_linked));
      return sorted.map((p) => ({
        id: p.id,
        title: nameOf(p),
        subtitle: [p.email, p.department].filter(Boolean).join(' · ') || null,
        badge: p.employee_code,
        hint: p.is_app_linked ? `Already linked${p.app_email ? ` to ${p.app_email}` : ''}` : null,
      }));
    }
    return lists.unmapped_app_users.map((u) => ({
      id: u.id,
      title: u.full_name || u.email || 'App user',
      subtitle: [u.email, u.phone].filter(Boolean).join(' · ') || null,
      badge: null,
    }));
  }, [picker, lists]);

  // ── Rows ───────────────────────────────────────────────────────────────────
  const rows: Row[] = useMemo(() => {
    if (!lists) return [];
    const q = search.toLowerCase().trim();
    const matchP = (p: HRReconProfile) =>
      !q ||
      [nameOf(p), p.employee_code, p.email, p.phone, p.department, p.app_email].some((v) => String(v || '').toLowerCase().includes(q));
    if (activeTab === 'unmapped') {
      return lists.unmapped_app_users
        .filter((u) => !q || [u.full_name, u.email, u.phone].some((v) => String(v || '').toLowerCase().includes(q)))
        .map((user) => ({ kind: 'user' as const, user }));
    }
    const src = activeTab === 'unlinked' ? lists.unlinked : activeTab === 'linked' ? lists.linked : lists.pending_approval;
    return src.filter(matchP).map((profile) => ({ kind: 'profile' as const, profile }));
  }, [lists, activeTab, search]);

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: 'unmapped', label: 'Unmapped app users', count: lists?.unmapped_app_users.length ?? 0 },
    { id: 'unlinked', label: 'Not linked', count: lists?.unlinked.length ?? 0 },
    { id: 'linked', label: 'Linked', count: lists?.linked.length ?? 0 },
  ];
  if (pendingCount > 0) tabs.push({ id: 'pending', label: 'Pending approval', count: pendingCount });

  // ── Render pieces ──────────────────────────────────────────────────────────
  const smallBtn = (label: string, icon: keyof typeof Ionicons.glyphMap, onPress: () => void, opts: { primary?: boolean; danger?: boolean; disabled?: boolean } = {}) => (
    <PressableScale
      onPress={onPress}
      disabled={opts.disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[
        styles.btn,
        opts.primary
          ? { backgroundColor: colors.primaryFill, borderColor: colors.primaryFill }
          : { backgroundColor: 'transparent', borderColor: opts.danger ? colors.error : colors.border },
      ]}
    >
      <Ionicons name={icon} size={14} color={opts.primary ? '#FFFFFF' : opts.danger ? colors.error : colors.textPrimary} />
      <Text style={[styles.btnText, { color: opts.primary ? '#FFFFFF' : opts.danger ? colors.error : colors.textPrimary }]}>{label}</Text>
    </PressableScale>
  );

  const renderItem = ({ item }: { item: Row }) => {
    if (item.kind === 'user') {
      const u = item.user;
      const busy = busyId === u.id;
      return (
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={styles.cardTop}>
            <Initials name={u.full_name || u.email} size={38} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.name, { color: colors.textPrimary }]} numberOfLines={1}>
                {u.full_name || 'App user'}
              </Text>
              {u.email ? (
                <Text style={[styles.meta, { color: colors.textSecondary }]} numberOfLines={1}>
                  {u.email}
                </Text>
              ) : null}
              {u.phone ? (
                <Text style={[styles.meta, { color: colors.textSecondary }]} numberOfLines={1}>
                  {u.phone}
                </Text>
              ) : null}
            </View>
            {busy ? <ActivityIndicator color={colors.primary} /> : null}
          </View>
          <View style={styles.actions}>
            {smallBtn('Link to record', 'link-outline', () => setPicker({ mode: 'profile_for_user', user: u }), { primary: true, disabled: !!busyId })}
            {smallBtn('Add as employee', 'person-add-outline', () => openCreate(u), { disabled: !!busyId })}
          </View>
        </View>
      );
    }

    const p = item.profile;
    const busy = busyId === p.id;
    const name = nameOf(p);
    const linked = activeTab === 'linked';
    const sugg = !linked ? p.suggested_user : null;
    return (
      <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={styles.cardTop}>
          <Initials name={name} size={38} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.name, { color: colors.textPrimary }]} numberOfLines={1}>
              {name}
            </Text>
            <Text style={[styles.meta, { color: colors.textSecondary }]} numberOfLines={1}>
              {[p.employee_code, p.department].filter(Boolean).join(' · ')}
            </Text>
            {p.email || p.phone ? (
              <Text style={[styles.meta, { color: colors.textTertiary }]} numberOfLines={1}>
                {[p.email, p.phone].filter(Boolean).join(' · ')}
              </Text>
            ) : null}
          </View>
          {busy ? (
            <ActivityIndicator color={colors.primary} />
          ) : (
            <Pill
              label={linked ? 'Linked' : p.reconciliation_status === 'pending_approval' ? 'Pending' : 'Not linked'}
              tone={linked ? 'green' : p.reconciliation_status === 'pending_approval' ? 'amber' : 'slate'}
            />
          )}
        </View>

        {linked ? (
          <View style={[styles.linkBox, { backgroundColor: colors.surfaceElevated, borderColor: colors.border }]}>
            <Ionicons name="phone-portrait-outline" size={14} color={colors.primary} />
            <Text style={[styles.meta, { color: colors.textPrimary, flex: 1 }]} numberOfLines={1}>
              {p.app_email || p.email || 'App account'}
            </Text>
            {p.app_role ? <Text style={[styles.meta, { color: colors.textTertiary }]}>{p.app_role.replace(/_/g, ' ')}</Text> : null}
          </View>
        ) : null}

        {sugg ? (
          <View style={[styles.linkBox, { backgroundColor: colors.surfaceElevated, borderColor: colors.border }]}>
            <Ionicons name="sparkles-outline" size={14} color={colors.warning} />
            <Text style={[styles.meta, { color: colors.textPrimary, flex: 1 }]} numberOfLines={2}>
              Suggested: {sugg.full_name || sugg.email || 'App user'} ({sugg.match} match)
            </Text>
            <PressableScale
              onPress={() =>
                void run(p.id, { action: 'manual_link', employee_profile_id: p.id, user_id: sugg.id }, `Linked ${name} successfully`)
              }
              disabled={!!busyId}
              accessibilityRole="button"
              accessibilityLabel={`Link ${name} to ${sugg.full_name || sugg.email || 'suggested user'}`}
              style={[styles.miniBtn, { backgroundColor: colors.primaryFill }]}
            >
              <Text style={styles.miniBtnText}>Link</Text>
            </PressableScale>
          </View>
        ) : null}

        <View style={styles.actions}>
          {linked ? (
            <>
              {smallBtn('Relink', 'swap-horizontal-outline', () => setPicker({ mode: 'user_for_profile', profile: p, action: 'relink_profile' }), {
                disabled: !!busyId,
              })}
              {smallBtn('Unlink', 'unlink-outline', () => confirmUnlink(p), { danger: true, disabled: !!busyId })}
            </>
          ) : (
            smallBtn(
              'Link app user',
              'link-outline',
              () =>
                setPicker({
                  mode: 'user_for_profile',
                  profile: p,
                  action: p.reconciliation_status === 'pending_approval' ? 'approve_onboarding' : 'manual_link',
                }),
              { primary: true, disabled: !!busyId }
            )
          )}
        </View>
      </View>
    );
  };

  const tile = (label: string, value: number | undefined, icon: keyof typeof Ionicons.glyphMap, tint: string) => (
    <View key={label} style={[styles.tile, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Ionicons name={icon} size={16} color={tint} />
      <Text style={[styles.tileValue, { color: colors.textPrimary }]}>{value ?? 0}</Text>
      <Text style={[styles.tileLabel, { color: colors.textSecondary }]} numberOfLines={2}>
        {label}
      </Text>
    </View>
  );

  const header = (
    <View style={{ gap: 12, marginBottom: 4 }}>
      <View style={styles.tiles}>
        {tile('Employee records', summary?.total_excel_records, 'document-text-outline', colors.primary)}
        {tile('App users', summary?.total_app_users, 'phone-portrait-outline', colors.info)}
        {tile('Linked', summary?.linked_count, 'checkmark-circle-outline', colors.success)}
        {tile('Not linked', summary?.unlinked_count, 'alert-circle-outline', colors.warning)}
        {tile('Pending approval', summary?.pending_approval_count, 'time-outline', colors.warning)}
        {tile('Unmapped app users', summary?.unmapped_app_users_count, 'person-outline', colors.error)}
      </View>

      {(summary?.auto_link_candidates ?? 0) > 0 ? (
        <PressableScale
          onPress={confirmAutoLink}
          disabled={!!busyId}
          accessibilityRole="button"
          accessibilityLabel={`Auto-link ${summary?.auto_link_candidates} matches`}
          style={[styles.autoBtn, { backgroundColor: colors.primaryFill }]}
        >
          {busyId === '__auto__' ? <ActivityIndicator color="#FFFFFF" /> : <Ionicons name="flash-outline" size={16} color="#FFFFFF" />}
          <Text style={styles.autoText}>
            Auto-link {summary?.auto_link_candidates} match{summary?.auto_link_candidates === 1 ? '' : 'es'}
          </Text>
        </PressableScale>
      ) : null}

      <View style={[styles.searchBox, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Ionicons name="search" size={18} color={colors.textTertiary} />
        <TextInput
          placeholder="Search name, email, phone or code…"
          placeholderTextColor={colors.textTertiary}
          value={search}
          onChangeText={setSearch}
          style={[styles.searchInput, { color: colors.textPrimary }]}
          accessibilityLabel="Search"
          autoCorrect={false}
          autoCapitalize="none"
        />
        {search ? (
          <IconButton icon="close-circle" size={18} color={colors.textTertiary} accessibilityLabel="Clear search" onPress={() => setSearch('')} />
        ) : null}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {tabs.map((t) => {
          const active = activeTab === t.id;
          return (
            <PressableScale
              key={t.id}
              haptic="select"
              onPress={() => setTab(t.id)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={[
                styles.chip,
                { borderColor: active ? colors.primaryFill : colors.border, backgroundColor: active ? colors.primaryFill : 'transparent' },
              ]}
            >
              <Text style={[styles.chipText, { color: active ? '#FFFFFF' : colors.textSecondary }]}>
                {t.label} ({t.count})
              </Text>
            </PressableScale>
          );
        })}
      </ScrollView>
    </View>
  );

  const emptyText: Record<Tab, string> = {
    unmapped: 'All registered app users are linked to an employee record.',
    unlinked: 'Every employee record is linked to an app user.',
    linked: 'No employee records are linked yet.',
    pending: 'Nothing is waiting for approval.',
  };

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <IconButton icon="arrow-back" accessibilityLabel="Back" onPress={() => hrBackOrHome(router)} color={colors.textPrimary} />
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Identity Reconciliation</Text>
        <HRHeaderMenuButton />
      </View>

      {isLoading && !data ? (
        <View style={{ padding: 16 }}>
          <LoadingState variant="cards" count={5} />
        </View>
      ) : isError && !data ? (
        <ErrorState
          message={hrErrorMessage(error, 'Could not load identity reconciliation.')}
          onRetry={() => refetch()}
          retrying={isFetching}
        />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(r) => (r.kind === 'user' ? `u:${r.user.id}` : `p:${r.profile.id}`)}
          renderItem={renderItem}
          ListHeaderComponent={header}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          refreshControl={<ThemedRefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
          ListEmptyComponent={
            search ? (
              <NoSearchResults query={search} onClear={() => setSearch('')} />
            ) : (
              <EmptyState icon="checkmark-done-outline" title="All clear" message={emptyText[activeTab]} compact />
            )
          }
        />
      )}

      <ReconLinkPicker
        visible={!!picker}
        title={picker?.mode === 'profile_for_user' ? 'Link to employee record' : 'Choose app user'}
        subtitle={
          picker?.mode === 'profile_for_user'
            ? picker.user.full_name || picker.user.email
            : picker
              ? nameOf(picker.profile)
              : undefined
        }
        items={pickerItems}
        emptyText={picker?.mode === 'profile_for_user' ? 'No employee records yet.' : 'No unmapped app users left.'}
        onSelect={(id) => void onPick(id)}
        onClose={() => setPicker(null)}
      />

      <AppSheet
        visible={!!createFor}
        onClose={() => setCreateFor(null)}
        title="Add as employee"
        subtitle={createFor ? `${createFor.full_name || ''} ${createFor.email ? `· ${createFor.email}` : ''}`.trim() : undefined}
        footer={
          <PressableScale
            onPress={() => void submitCreate()}
            disabled={!!busyId}
            accessibilityRole="button"
            accessibilityLabel="Create employee record and link"
            style={[styles.autoBtn, { backgroundColor: colors.primaryFill }]}
          >
            {busyId && createFor && busyId === createFor.id ? <ActivityIndicator color="#FFFFFF" /> : null}
            <Text style={styles.autoText}>Create record & link</Text>
          </PressableScale>
        }
      >
        <Text style={[styles.meta, { color: colors.textSecondary, marginBottom: 10 }]}>
          Creates an employee record from this app account. Leave fields empty to use the defaults (code generated
          automatically).
        </Text>
        {(
          [
            ['employee_code', 'Employee code', 'e.g. E123'],
            ['department', 'Department', 'Operations'],
            ['designation', 'Designation', 'Executive'],
            ['location', 'Location', 'Lower Parel'],
          ] as const
        ).map(([key, label, ph]) => (
          <View key={key} style={{ marginBottom: 10 }}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>{label}</Text>
            <TextInput
              value={form[key]}
              onChangeText={(v) => setForm((f) => ({ ...f, [key]: v }))}
              placeholder={ph}
              placeholderTextColor={colors.textTertiary}
              style={[styles.field, { color: colors.textPrimary, borderColor: colors.border, backgroundColor: colors.surfaceElevated }]}
              accessibilityLabel={label}
              autoCapitalize={key === 'employee_code' ? 'characters' : 'words'}
            />
          </View>
        ))}
      </AppSheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 18, flex: 1, marginLeft: 4 },
  list: { padding: 16, paddingBottom: 40, gap: 12, flexGrow: 1 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { width: '31.5%', borderWidth: 1, borderRadius: 12, padding: 10, gap: 2 },
  tileValue: { fontFamily: 'Poppins-SemiBold', fontSize: 20 },
  tileLabel: { fontFamily: 'Urbanist-SemiBold', fontSize: 11 },
  autoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 12,
    paddingVertical: 12,
  },
  autoText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 14 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    height: 44,
  },
  searchInput: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 14 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 18, borderWidth: 1 },
  chipText: { fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
  card: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 10 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  meta: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 1 },
  linkBox: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 10, padding: 8 },
  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  btn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  btnText: { fontFamily: 'Urbanist-SemiBold', fontSize: 13 },
  miniBtn: { borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 },
  miniBtnText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 12 },
  fieldLabel: { fontFamily: 'Urbanist-SemiBold', fontSize: 12, marginBottom: 4 },
  field: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, height: 44, fontFamily: 'Urbanist-Regular', fontSize: 14 },
});
