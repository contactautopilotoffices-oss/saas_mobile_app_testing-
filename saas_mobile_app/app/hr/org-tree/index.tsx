/**
 * /hr/org-tree — Org Reporting Tree (web HRTicketsContent tree tab, H-T3), phone layout: a collapsible list by
 * manager with per-person workload (own pending / resolved, branch pending) from the caller's visible tickets.
 * Tap a person → quick profile. HR + org super admin only (server-enforced).
 */
import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, FlatList } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { EmptyState, ErrorState, LoadingState, NoSearchResults } from '@/components/ui/StateViews';
import ThemedRefreshControl from '@/components/ui/ThemedRefreshControl';
import PressableScale from '@/components/ui/PressableScale';
import IconButton from '@/components/ui/IconButton';
import { haptics } from '@/lib/haptics';
import { Initials, Pill } from '@/components/hr/hrUi';
import { hrErrorMessage, type HRTicket } from '@/services/hrService';
import { findManager, hrDirectoryService, type HRDirEmployee } from '@/services/hrDirectoryService';
import { DirHeader, DirSearch } from '@/components/hr/admin-tabs/dirUi';
import EmployeeProfileSheet, { HR_ADMIN_TICKETS_KEY } from '@/components/hr/admin-tabs/EmployeeProfileSheet';

const DIRECTORY_KEY = ['hr', 'admin', 'directory'] as const;
const MAX_INDENT = 5;
const INDENT = 16;

interface Row {
  key: string;
  emp: HRDirEmployee;
  depth: number;
  childCount: number;
  expanded: boolean;
}

interface Load {
  pending: number;
  resolved: number;
}

const EMPTY_EMPS: HRDirEmployee[] = [];
const EMPTY_TICKETS: HRTicket[] = [];

function isTopRole(e: HRDirEmployee): boolean {
  const d = (e.designation || '').toLowerCase();
  return Boolean(e.is_director_authority || d.includes('director') || /\bmd\b/.test(d) || d.includes('ceo') || d.includes('president'));
}

export default function HROrgTreeScreen() {
  const { colors } = useTheme();

  const dirQ = useServerQuery(DIRECTORY_KEY, () => hrDirectoryService.getDirectory(), { staleTime: 60 * 1000 });
  const ticketsQ = useServerQuery(HR_ADMIN_TICKETS_KEY, () => hrDirectoryService.getVisibleTickets(), { staleTime: 60 * 1000 });
  const refreshAll = useCallback(() => Promise.all([dirQ.refetch(), ticketsQ.refetch()]), [dirQ, ticketsQ]);
  const pull = usePullToRefresh(refreshAll);

  const employees = dirQ.data?.employees ?? EMPTY_EMPS;
  const tickets = ticketsQ.data?.tickets ?? EMPTY_TICKETS;

  const [search, setSearch] = useState('');
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<HRDirEmployee | null>(null);

  // Manager → direct reportees (one findManager pass, O(n²) worst case).
  const children = useMemo(() => {
    const map = new Map<string, HRDirEmployee[]>();
    for (const e of employees) {
      const m = findManager(e, employees);
      if (!m) continue;
      const list = map.get(m.id) || [];
      list.push(e);
      map.set(m.id, list);
    }
    map.forEach((list) => list.sort((a, b) => a.full_name.localeCompare(b.full_name)));
    return map;
  }, [employees]);

  const roots = useMemo(() => {
    const hasManager = new Set<string>();
    children.forEach((list) => list.forEach((e) => hasManager.add(e.id)));
    let list = employees.filter((e) => isTopRole(e) || !hasManager.has(e.id));
    if (list.length === 0) list = employees.slice(0, 15);
    // People only reachable through a reporting cycle would never show: add them as extra roots.
    const reached = new Set<string>();
    const walk = (e: HRDirEmployee) => {
      if (reached.has(e.id)) return;
      reached.add(e.id);
      (children.get(e.id) || []).forEach(walk);
    };
    list.forEach(walk);
    const extra: HRDirEmployee[] = [];
    for (const e of employees) {
      if (reached.has(e.id)) continue;
      extra.push(e);
      walk(e);
    }
    return [...list, ...extra].sort((a, b) => {
      const t = Number(isTopRole(b)) - Number(isTopRole(a));
      return t !== 0 ? t : a.full_name.localeCompare(b.full_name);
    });
  }, [employees, children]);

  // Own workload by user id (web: tickets currently assigned; resolved/closed vs the rest).
  const loadByUser = useMemo(() => {
    const map = new Map<string, Load>();
    for (const t of tickets) {
      if (!t.assigned_to_user_id) continue;
      const l = map.get(t.assigned_to_user_id) || { pending: 0, resolved: 0 };
      if (t.status === 'resolved' || t.status === 'closed') l.resolved += 1;
      else l.pending += 1;
      map.set(t.assigned_to_user_id, l);
    }
    return map;
  }, [tickets]);

  const ownLoad = useCallback((e: HRDirEmployee): Load => (e.user_id && loadByUser.get(e.user_id)) || { pending: 0, resolved: 0 }, [loadByUser]);

  // Branch pending = self + every reportee below (cycle-safe, memoised per employee).
  const branchPending = useMemo(() => {
    const memo = new Map<string, number>();
    const calc = (e: HRDirEmployee, stack: Set<string>): number => {
      const hit = memo.get(e.id);
      if (hit !== undefined) return hit;
      if (stack.has(e.id)) return 0;
      stack.add(e.id);
      let sum = ownLoad(e).pending;
      for (const c of children.get(e.id) || []) sum += calc(c, stack);
      stack.delete(e.id);
      memo.set(e.id, sum);
      return sum;
    };
    return (e: HRDirEmployee) => calc(e, new Set());
  }, [children, ownLoad]);

  const rows = useMemo<Row[]>(() => {
    const q = search.toLowerCase().trim();
    if (q) {
      return employees
        .filter((e) => [e.full_name, e.employee_code, e.department, e.designation].some((v) => String(v || '').toLowerCase().includes(q)))
        .map((e) => ({ key: `s-${e.id}`, emp: e, depth: 0, childCount: (children.get(e.id) || []).length, expanded: false }));
    }
    const out: Row[] = [];
    const visit = (e: HRDirEmployee, depth: number, path: string, ancestors: Set<string>) => {
      if (ancestors.has(e.id) || out.length > 3000) return;
      const key = `${path}/${e.id}`;
      const kids = children.get(e.id) || [];
      const expanded = toggled[key] ?? depth < 2;
      out.push({ key, emp: e, depth, childCount: kids.length, expanded });
      if (!expanded) return;
      const next = new Set(ancestors).add(e.id);
      kids.forEach((k) => visit(k, depth + 1, key, next));
    };
    roots.forEach((r) => visit(r, 0, '', new Set()));
    return out;
  }, [search, employees, children, roots, toggled]);

  const toggle = useCallback((row: Row) => {
    haptics.select();
    setToggled((prev) => ({ ...prev, [row.key]: !row.expanded }));
  }, []);

  const renderRow = useCallback(
    ({ item }: { item: Row }) => {
      const e = item.emp;
      const own = ownLoad(e);
      const branch = item.childCount > 0 ? branchPending(e) : own.pending;
      const indent = Math.min(item.depth, MAX_INDENT) * INDENT;
      return (
        <View style={[styles.rowWrap, { paddingLeft: indent }]}>
          {item.depth > 0 ? <View style={[styles.guide, { left: indent - 8, backgroundColor: colors.border }]} /> : null}
          <PressableScale
            onPress={() => {
              setSelected(e);
            }}
            accessibilityRole="button"
            accessibilityLabel={`${e.full_name}, ${e.designation || 'Staff'}, ${item.childCount} direct reportees, ${own.pending} pending`}
            style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}
          >
            {item.childCount > 0 && !search ? (
              <IconButton
                icon={item.expanded ? 'chevron-down' : 'chevron-forward'}
                size={18}
                color={colors.textSecondary}
                accessibilityLabel={item.expanded ? `Collapse ${e.full_name}` : `Expand ${e.full_name}`}
                onPress={() => toggle(item)}
                haptic={false}
              />
            ) : (
              <View style={styles.chevronSpace} />
            )}
            <Initials name={e.full_name} size={34} />
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={[styles.name, { color: colors.textPrimary }]} numberOfLines={1}>
                {e.full_name}
              </Text>
              <Text style={[styles.meta, { color: colors.textSecondary }]} numberOfLines={1}>
                {e.designation || 'Staff'} • {e.department || 'Operations'}
              </Text>
              <View style={styles.pills}>
                {item.childCount > 0 ? <Pill label={`${item.childCount} direct`} tone="blue" icon="people-outline" /> : null}
                {own.pending > 0 ? <Pill label={`${own.pending} pending`} tone="amber" /> : null}
                {own.resolved > 0 ? <Pill label={`${own.resolved} resolved`} tone="green" /> : null}
                {item.childCount > 0 && branch > 0 ? <Pill label={`Branch ${branch} pending`} tone="purple" /> : null}
              </View>
            </View>
          </PressableScale>
        </View>
      );
    },
    [colors, ownLoad, branchPending, search, toggle]
  );

  const loading = dirQ.isLoading && !dirQ.data;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
      <DirHeader title="Org Reporting Tree" subtitle="Reporting lines & ticket workload" />
      <DirSearch value={search} onChangeText={setSearch} placeholder="Search name, code, department…" />

      {ticketsQ.isError && !ticketsQ.data && dirQ.data ? (
        <PressableScale onPress={() => ticketsQ.refetch()} accessibilityRole="button" style={[styles.banner, { borderColor: colors.border, backgroundColor: colors.surface }]}>
          <Ionicons name="alert-circle-outline" size={16} color={colors.warning} />
          <Text style={[styles.bannerText, { color: colors.textSecondary }]}>
            {hrErrorMessage(ticketsQ.error, 'Workload counts could not load.')} Tap to retry.
          </Text>
        </PressableScale>
      ) : null}

      {loading ? (
        <View style={{ paddingHorizontal: 16, marginTop: 10 }}>
          <LoadingState variant="list" count={8} />
        </View>
      ) : dirQ.isError && !dirQ.data ? (
        <ErrorState
          error={dirQ.error}
          message={hrErrorMessage(dirQ.error, 'Could not load the reporting tree.')}
          onRetry={() => dirQ.refetch()}
          retrying={dirQ.isFetching}
        />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(r) => r.key}
          renderItem={renderRow}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          refreshControl={<ThemedRefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
          initialNumToRender={16}
          windowSize={11}
          ListHeaderComponent={
            <Text style={[styles.hint, { color: colors.textTertiary }]}>
              {search ? `${rows.length} match${rows.length === 1 ? '' : 'es'}` : `${employees.length} people · tap a person for their profile and tickets`}
            </Text>
          }
          ListEmptyComponent={
            search ? (
              <NoSearchResults query={search} onClear={() => setSearch('')} />
            ) : (
              <EmptyState icon="git-network-outline" title="No employee records" message="Add employees in the Employee Directory to see the reporting tree." />
            )
          }
        />
      )}

      <EmployeeProfileSheet employee={selected} employees={employees} onClose={() => setSelected(null)} onSelectEmployee={setSelected} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  list: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 32, gap: 8, flexGrow: 1 },
  hint: { fontFamily: 'Urbanist-SemiBold', fontSize: 12, marginBottom: 4, marginLeft: 4 },
  rowWrap: { position: 'relative' },
  guide: { position: 'absolute', top: 0, bottom: 0, width: StyleSheet.hairlineWidth * 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingVertical: 8, paddingRight: 10 },
  chevronSpace: { width: 44 },
  name: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  meta: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 8,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  bannerText: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 12 },
});
