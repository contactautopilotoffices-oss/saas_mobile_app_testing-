/**
 * /hr/directory — Employee Directory (web HREmployeeDirectory, tab H-T4). HR + org super admin only; the server
 * scopes everything to the caller's org and excludes tenants/vendors.
 * List + search + filters (department, designation, manager, app-link status), quick profile, add, edit
 * (manager change re-assigns open L1 grievances), remove (typed confirmation; hard delete as web).
 */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, FlatList, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { EmptyState, ErrorState, LoadingState, NoSearchResults } from '@/components/ui/StateViews';
import ThemedRefreshControl from '@/components/ui/ThemedRefreshControl';
import PressableScale from '@/components/ui/PressableScale';
import IconButton from '@/components/ui/IconButton';
import AppSheet from '@/components/ui/AppSheet';
import { FadeInView } from '@/components/ui/FadeInView';
import { Initials, Pill } from '@/components/hr/hrUi';
import { hrErrorMessage } from '@/services/hrService';
import { findManager, hrDirectoryService, type HRDirEmployee } from '@/services/hrDirectoryService';
import { DirChip, DirHeader, DirSearch, HeaderButton, StatTile } from '@/components/hr/admin-tabs/dirUi';
import PersonPicker from '@/components/hr/admin-tabs/PersonPicker';
import EmployeeProfileSheet from '@/components/hr/admin-tabs/EmployeeProfileSheet';
import EmployeeFormSheet from '@/components/hr/admin-tabs/EmployeeFormSheet';
import DeleteEmployeeSheet from '@/components/hr/admin-tabs/DeleteEmployeeSheet';

const HR_DIRECTORY_KEY = ['hr', 'admin', 'directory'] as const;

type LinkFilter = 'all' | 'linked' | 'unlinked';
type NextSheet = { kind: 'edit' | 'delete'; employee: HRDirEmployee } | null;

const EMPTY: HRDirEmployee[] = [];

export default function HRDirectoryScreen() {
  const { colors } = useTheme();
  const router = useRouter();

  const { data, isLoading, isError, error, refetch, isFetching } = useServerQuery(HR_DIRECTORY_KEY, () => hrDirectoryService.getDirectory(), {
    staleTime: 60 * 1000,
  });
  const pull = usePullToRefresh(refetch);
  const employees = data?.employees ?? EMPTY;

  const [search, setSearch] = useState('');
  const [linkFilter, setLinkFilter] = useState<LinkFilter>('all');
  const [dept, setDept] = useState<string | null>(null);
  const [desig, setDesig] = useState<string | null>(null);
  const [managerId, setManagerId] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [selected, setSelected] = useState<HRDirEmployee | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<HRDirEmployee | null>(null);
  const [deleting, setDeleting] = useState<HRDirEmployee | null>(null);
  const nextSheet = useRef<NextSheet>(null);

  const departments = useMemo(
    () => [...new Set<string>(employees.map((e) => (e.department || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [employees]
  );
  const designations = useMemo(
    () => [...new Set<string>(employees.map((e) => (e.designation || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [employees]
  );
  const managerOptions = useMemo(() => {
    const mgrKeys = new Set<string>();
    employees.forEach((e) => {
      const m = findManager(e, employees);
      if (m) mgrKeys.add(m.id);
    });
    return employees
      .filter((e) => mgrKeys.has(e.id))
      .map((e) => ({ id: e.id, title: e.full_name, subtitle: [e.employee_code, e.designation].filter(Boolean).join(' · ') }));
  }, [employees]);

  const managerOf = useMemo(() => {
    const map = new Map<string, HRDirEmployee | null>();
    employees.forEach((e) => map.set(e.id, findManager(e, employees)));
    return map;
  }, [employees]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    return employees.filter((e) => {
      if (linkFilter === 'linked' && !e.is_app_linked) return false;
      if (linkFilter === 'unlinked' && e.is_app_linked) return false;
      if (dept && (e.department || '').trim() !== dept) return false;
      if (desig && (e.designation || '').trim() !== desig) return false;
      if (managerId && managerOf.get(e.id)?.id !== managerId) return false;
      if (!q) return true;
      return [e.full_name, e.employee_code, e.email, e.app_email, e.department, e.designation, e.phone].some((v) =>
        String(v || '').toLowerCase().includes(q)
      );
    });
  }, [employees, search, linkFilter, dept, desig, managerId, managerOf]);

  const linked = employees.filter((e) => e.is_app_linked).length;
  const extraFilters = (dept ? 1 : 0) + (desig ? 1 : 0) + (managerId ? 1 : 0);

  const clearFilters = () => {
    setDept(null);
    setDesig(null);
    setManagerId(null);
    setLinkFilter('all');
  };

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

  // Profile → Edit / Remove: close the profile first, open the next sheet after its exit animation.
  const afterProfileClosed = () => {
    const next = nextSheet.current;
    nextSheet.current = null;
    if (!next) return;
    if (next.kind === 'edit') {
      setEditing(next.employee);
      setFormOpen(true);
    } else {
      setDeleting(next.employee);
    }
  };

  const renderItem = useCallback(
    ({ item, index }: { item: HRDirEmployee; index: number }) => {
      const mgr = managerOf.get(item.id);
      const mgrName = mgr?.full_name || item.reporting_manager_name || null;
      return (
        <FadeInView index={index}>
          <PressableScale
            onPress={() => {
              setSelected(item);
            }}
            accessibilityRole="button"
            accessibilityLabel={`${item.full_name}, ${item.designation || 'Staff'}, ${item.is_app_linked ? 'app linked' : 'not linked'}`}
            style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}
          >
            <Initials name={item.full_name} size={42} />
            <View style={{ flex: 1, gap: 2 }}>
              <View style={styles.cardTop}>
                <Text style={[styles.name, { color: colors.textPrimary }]} numberOfLines={1}>
                  {item.full_name}
                </Text>
                <Text style={[styles.code, { color: colors.primary }]} numberOfLines={1}>
                  {item.employee_code}
                </Text>
              </View>
              <Text style={[styles.meta, { color: colors.textSecondary }]} numberOfLines={1}>
                {item.designation || 'Staff'} • {item.department || 'Operations'}
              </Text>
              <View style={styles.cardBottom}>
                <Text style={[styles.mgr, { color: colors.textTertiary }]} numberOfLines={1}>
                  {mgrName ? `Reports to ${mgrName}` : 'No manager'}
                </Text>
                {item.is_app_linked ? <Pill label="Linked" tone="green" icon="link-outline" /> : <Pill label="Not linked" tone="amber" />}
              </View>
            </View>
          </PressableScale>
        </FadeInView>
      );
    },
    [colors, managerOf]
  );

  const header = (
    <View style={{ gap: 10, marginBottom: 6 }}>
      <View style={styles.stats}>
        <StatTile label="Total" value={employees.length} tone="slate" />
        <StatTile label="App linked" value={linked} tone="green" />
        <StatTile label="Not linked" value={employees.length - linked} tone="amber" />
      </View>
      <Text style={[styles.count, { color: colors.textTertiary }]}>
        Showing {filtered.length} of {employees.length}
      </Text>
    </View>
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
      <DirHeader
        title="Employee Directory"
        subtitle="HR employee records"
        right={
          <View style={styles.headRight}>
            <IconButton icon="git-network-outline" accessibilityLabel="Org reporting tree" onPress={() => router.push('/hr/org-tree' as never)} color={colors.textPrimary} />
            {data ? <HeaderButton icon="add" label="Add" onPress={openCreate} /> : null}
          </View>
        }
      />

      <DirSearch value={search} onChangeText={setSearch} placeholder="Search name, code, email, department…" />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={styles.chips}>
        <DirChip
          label={extraFilters ? `Filters (${extraFilters})` : 'Filters'}
          icon="options-outline"
          active={extraFilters > 0}
          onPress={() => setFiltersOpen(true)}
        />
        <DirChip label="All" active={linkFilter === 'all'} onPress={() => setLinkFilter('all')} />
        <DirChip label="App linked" active={linkFilter === 'linked'} onPress={() => setLinkFilter('linked')} />
        <DirChip label="Not linked" active={linkFilter === 'unlinked'} onPress={() => setLinkFilter('unlinked')} />
      </ScrollView>

      {isLoading && !data ? (
        <View style={{ paddingHorizontal: 16, marginTop: 8 }}>
          <LoadingState variant="cards" count={5} />
        </View>
      ) : isError && !data ? (
        <ErrorState
          error={error}
          message={hrErrorMessage(error, 'Could not load the employee directory.')}
          onRetry={() => refetch()}
          retrying={isFetching}
        />
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(e) => e.id}
          renderItem={renderItem}
          ListHeaderComponent={header}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          refreshControl={<ThemedRefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
          initialNumToRender={12}
          windowSize={9}
          ListEmptyComponent={
            search ? (
              <NoSearchResults query={search} onClear={() => setSearch('')} />
            ) : employees.length === 0 ? (
              <EmptyState icon="people-outline" title="No employee records yet" message="Add employees to build your HR directory." actionLabel="Add employee" onAction={openCreate} />
            ) : (
              <EmptyState icon="filter-outline" title="No matches" message="No employees match these filters." actionLabel="Clear filters" onAction={clearFilters} />
            )
          }
        />
      )}

      <AppSheet
        visible={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title="Filter employees"
        headerRight={
          extraFilters ? (
            <PressableScale onPress={clearFilters} accessibilityRole="button" accessibilityLabel="Clear filters" style={styles.clearBtn}>
              <Text style={{ fontFamily: 'Urbanist-Bold', color: colors.primary }}>Clear</Text>
            </PressableScale>
          ) : undefined
        }
      >
        <View style={{ gap: 16 }}>
          <FilterGroup title="Department" options={departments} value={dept} onChange={setDept} />
          <FilterGroup title="Designation" options={designations} value={desig} onChange={setDesig} />
          <PersonPicker label="Reporting manager" options={managerOptions} value={managerId} onChange={setManagerId} emptyLabel="Any manager" />
        </View>
      </AppSheet>

      <EmployeeProfileSheet
        employee={selected}
        employees={employees}
        onClose={() => setSelected(null)}
        onClosed={afterProfileClosed}
        onSelectEmployee={setSelected}
        onEdit={(e) => {
          nextSheet.current = { kind: 'edit', employee: e };
          setSelected(null);
        }}
        onDelete={(e) => {
          nextSheet.current = { kind: 'delete', employee: e };
          setSelected(null);
        }}
      />

      <EmployeeFormSheet visible={formOpen} employee={editing} directory={data} onClose={() => setFormOpen(false)} />

      <DeleteEmployeeSheet employee={deleting} onClose={() => setDeleting(null)} />
    </SafeAreaView>
  );
}

function FilterGroup({
  title,
  options,
  value,
  onChange,
}: {
  title: string;
  options: string[];
  value: string | null;
  onChange: (v: string | null) => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 8 }}>
      <View style={styles.groupHead}>
        <Ionicons name="pricetag-outline" size={14} color={colors.primary} />
        <Text style={[styles.groupTitle, { color: colors.textPrimary }]}>{title}</Text>
      </View>
      {options.length === 0 ? (
        <Text style={{ color: colors.textTertiary, fontFamily: 'Urbanist-Regular', fontSize: 13 }}>None recorded</Text>
      ) : (
        <View style={styles.wrap}>
          <DirChip label="All" active={!value} onPress={() => onChange(null)} />
          {options.map((o) => (
            <DirChip key={o} label={o} active={value === o} onPress={() => onChange(value === o ? null : o)} />
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  headRight: { flexDirection: 'row', alignItems: 'center' },
  chips: { paddingHorizontal: 16, paddingVertical: 10, gap: 8 },
  list: { paddingHorizontal: 16, paddingBottom: 32, gap: 10, flexGrow: 1 },
  stats: { flexDirection: 'row', gap: 8 },
  count: { fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
  card: { flexDirection: 'row', gap: 12, borderWidth: 1, borderRadius: 14, padding: 12, alignItems: 'center' },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { flex: 1, fontFamily: 'Urbanist-Bold', fontSize: 15 },
  code: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  meta: { fontFamily: 'Urbanist-Regular', fontSize: 13 },
  cardBottom: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
  mgr: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 12 },
  clearBtn: { paddingHorizontal: 10, paddingVertical: 8 },
  groupHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  groupTitle: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
