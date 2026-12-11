/**
 * Read-only employee directory for HR / org super admin (web H-T4, HR22). The server returns 403 to anyone else.
 *
 *   <HRDirectory searchQuery={q} onClearSearch={() => setQ('')} />
 */
import React, { useMemo, useState, useCallback } from 'react';
import { View, Text, StyleSheet, FlatList, ScrollView, Linking } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { EmptyState, ErrorState, LoadingState, NoSearchResults } from '@/components/ui/StateViews';
import ThemedRefreshControl from '@/components/ui/ThemedRefreshControl';
import PressableScale from '@/components/ui/PressableScale';
import AppSheet from '@/components/ui/AppSheet';
import { haptics } from '@/lib/haptics';
import { hrService, type HREmployee } from '@/services/hrService';
import { Initials } from './hrUi';

const EMPTY: HREmployee[] = [];

export default function HRDirectory({ searchQuery, onClearSearch }: { searchQuery: string; onClearSearch: () => void }) {
  const { colors } = useTheme();
  const [dept, setDept] = useState('all');
  const [selected, setSelected] = useState<HREmployee | null>(null);

  const { data = EMPTY, isLoading, isError, error, refetch, isFetching } = useServerQuery(
    ['hr', 'employees'],
    () => hrService.getEmployees()
  );
  const { refreshing, onRefresh } = usePullToRefresh(refetch);

  const departments = useMemo(() => {
    const set = new Set<string>();
    data.forEach((e) => e.department && set.add(e.department));
    return ['all', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [data]);

  const filtered = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return data.filter((e) => {
      if (dept !== 'all' && (e.department || '').toLowerCase() !== dept.toLowerCase()) return false;
      if (!q) return true;
      return (
        e.full_name?.toLowerCase().includes(q) ||
        e.department?.toLowerCase().includes(q) ||
        e.designation?.toLowerCase().includes(q) ||
        e.employee_code?.toLowerCase().includes(q) ||
        e.email?.toLowerCase().includes(q)
      );
    });
  }, [data, dept, searchQuery]);

  const renderItem = useCallback(
    ({ item }: { item: HREmployee }) => (
      <PressableScale
        onPress={() => setSelected(item)}
        accessibilityRole="button"
        accessibilityLabel={`${item.full_name}, ${item.designation}`}
        style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }]}
      >
        <Initials name={item.full_name} size={42} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.name, { color: colors.textPrimary }]} numberOfLines={1}>
            {item.full_name}
          </Text>
          <Text style={[styles.sub, { color: colors.textSecondary }]} numberOfLines={1}>
            {item.designation} • {item.department}
          </Text>
          {item.reporting_manager_name ? (
            <Text style={[styles.sub, { color: colors.textTertiary }]} numberOfLines={1}>
              Reports to {item.reporting_manager_name}
            </Text>
          ) : null}
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.textTertiary} />
      </PressableScale>
    ),
    [colors]
  );

  if (isLoading && !data.length) {
    return (
      <View style={{ paddingHorizontal: 16, marginTop: 12 }}>
        <LoadingState variant="list" count={6} />
      </View>
    );
  }
  if (isError && !data.length) {
    return (
      <ErrorState error={error} fallback="Could not load the employee directory." onRetry={() => refetch()} retrying={isFetching} />
    );
  }

  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} style={styles.chipsWrap}>
        {departments.map((d) => {
          const active = dept === d;
          return (
            <PressableScale
              key={d}
              onPress={() => {
                haptics.select();
                setDept(d);
              }}
              style={[
                styles.chip,
                { borderColor: active ? colors.primaryFill : colors.border, backgroundColor: active ? colors.primaryFill : 'transparent' },
              ]}
            >
              <Text style={[styles.chipText, { color: active ? '#FFFFFF' : colors.textSecondary }]}>
                {d === 'all' ? 'All departments' : d}
              </Text>
            </PressableScale>
          );
        })}
      </ScrollView>

      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        contentContainerStyle={styles.list}
        refreshControl={<ThemedRefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          searchQuery || dept !== 'all' ? (
            <NoSearchResults
              query={searchQuery || dept}
              onClear={() => {
                onClearSearch();
                setDept('all');
              }}
            />
          ) : (
            <EmptyState icon="people-outline" title="No employees found" message="The employee directory is currently empty." />
          )
        }
      />

      <AppSheet visible={!!selected} onClose={() => setSelected(null)} title={selected?.full_name} subtitle={selected?.designation}>
        {selected ? (
          <View style={{ gap: 10 }}>
            {(
              [
                ['Employee code', selected.employee_code, 'id-card-outline'],
                ['Department', selected.department, 'business-outline'],
                ['Location', selected.location, 'location-outline'],
                ['Reports to', selected.reporting_manager_name || '—', 'git-network-outline'],
                ['Email', selected.email || '—', 'mail-outline'],
                ['Phone', selected.phone || '—', 'call-outline'],
              ] as const
            ).map(([label, value, icon]) => (
              <View key={label} style={styles.detailRow}>
                <Ionicons name={icon} size={16} color={colors.textTertiary} />
                <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>{label}</Text>
                <Text style={[styles.detailValue, { color: colors.textPrimary }]} numberOfLines={2}>
                  {value}
                </Text>
              </View>
            ))}
            <View style={styles.actions}>
              {selected.phone ? (
                <PressableScale
                  onPress={() => Linking.openURL(`tel:${selected.phone}`)}
                  style={[styles.actionBtn, { backgroundColor: colors.primaryFill }]}
                  accessibilityLabel={`Call ${selected.full_name}`}
                >
                  <Ionicons name="call" size={16} color="#FFFFFF" />
                  <Text style={styles.actionText}>Call</Text>
                </PressableScale>
              ) : null}
              {selected.email ? (
                <PressableScale
                  onPress={() => Linking.openURL(`mailto:${selected.email}`)}
                  style={[styles.actionBtn, { backgroundColor: colors.primaryFill }]}
                  accessibilityLabel={`Email ${selected.full_name}`}
                >
                  <Ionicons name="mail" size={16} color="#FFFFFF" />
                  <Text style={styles.actionText}>Email</Text>
                </PressableScale>
              ) : null}
            </View>
          </View>
        ) : null}
      </AppSheet>
    </>
  );
}

const styles = StyleSheet.create({
  chipsWrap: { flexGrow: 0 },
  chips: { paddingHorizontal: 16, paddingVertical: 8, gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 20, borderWidth: 1 },
  chipText: { fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
  list: { paddingHorizontal: 16, paddingBottom: 24, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 12, borderWidth: 1 },
  name: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  sub: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 2 },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  detailLabel: { fontFamily: 'Urbanist-Regular', fontSize: 13, width: 110 },
  detailValue: { fontFamily: 'Urbanist-SemiBold', fontSize: 13, flex: 1 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 8 },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 12,
  },
  actionText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 14 },
});
