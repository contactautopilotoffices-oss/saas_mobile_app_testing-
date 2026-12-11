/**
 * HR categories list for Admin Config (web HRAdminConfigPanel "Resolution TAT Table"): filter by type, search,
 * per-level TAT, add / edit / deactivate / reactivate. Deactivate is optimistic with rollback.
 *
 *   <CategoriesPanel config={cfg} />   // cfg may be undefined while it loads (default level counts are used)
 */
import React, { useMemo, useState } from 'react';
import { View, Text, TextInput, StyleSheet, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import PressableScale from '@/components/ui/PressableScale';
import Skeleton from '@/components/ui/Skeleton';
import { EmptyState, ErrorState } from '@/components/ui/StateViews';
import { toast } from '@/lib/toast';
import { HRTypeBadge, Pill } from '@/components/hr/hrUi';
import { hrErrorMessage, type HRTicketType } from '@/services/hrService';
import {
  CATEGORY_OWNER_META,
  HR_ADMIN_KEYS,
  HR_FLOW_META,
  HR_FLOW_TYPES,
  HR_MAX_LEVELS,
  formatSlaDays,
  hrAdminService,
  type HRAdminCategory,
  type HRAdminConfig,
} from '@/services/hrAdminService';
import { AdminButton, Segmented } from './adminUi';
import CategoryEditSheet from './CategoryEditSheet';

const DEFAULT_COUNTS: Record<string, number> = { grievance: 4, hr_query: 4, confidential_feedback: 2, anonymous_feedback: 2 };
const EMPTY: HRAdminCategory[] = [];

type Filter = 'all' | HRTicketType;

function matches(c: HRAdminCategory, q: string) {
  if (!q) return true;
  return [c.category_name, c.sub_category_name, c.ticket_type.replace(/_/g, ' ')].some((v) => String(v || '').toLowerCase().includes(q));
}

export default function CategoriesPanel({ config }: { config?: HRAdminConfig }) {
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [editing, setEditing] = useState<HRAdminCategory | null>(null);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const { data: rows = EMPTY, isLoading, isError, error, refetch, isFetching } = useServerQuery(HR_ADMIN_KEYS.categories, () =>
    hrAdminService.getCategories()
  );

  const max = config?.limits?.max_levels || HR_MAX_LEVELS;
  const levelCounts = useMemo(() => {
    const out: Record<string, number> = {};
    HR_FLOW_TYPES.forEach((t) => {
      const n = config?.flow_levels?.[t]?.length || DEFAULT_COUNTS[t];
      out[t] = Math.min(n, max);
    });
    return out;
  }, [config, max]);

  const q = query.trim().toLowerCase();
  const inactiveCount = rows.filter((r) => !r.is_active).length;
  const visible = rows.filter((r) => (filter === 'all' || r.ticket_type === filter) && (showInactive || r.is_active) && matches(r, q));
  const countOf = (t: Filter) => rows.filter((r) => r.is_active && (t === 'all' || r.ticket_type === t)).length;

  const setRows = (fn: (list: HRAdminCategory[]) => HRAdminCategory[]) =>
    queryClient.setQueryData(HR_ADMIN_KEYS.categories as unknown as string[], (old: HRAdminCategory[] | undefined) => fn(old || []));
  const afterChange = () => {
    queryClient.invalidateQueries({ queryKey: ['hr', 'categories'] });
  };

  const onSaved = (row: HRAdminCategory, replacedId?: string | null) => {
    setRows((list) => {
      const without = list.filter((r) => r.id !== row.id && r.id !== replacedId);
      return [...without, row].sort((a, b) => a.ticket_type.localeCompare(b.ticket_type) || a.category_name.localeCompare(b.category_name));
    });
    setEditing(null);
    setCreating(false);
    afterChange();
  };

  const deactivate = (row: HRAdminCategory) => {
    Alert.alert(
      `Deactivate "${row.category_name}"?`,
      "Employees won't be able to pick it for new tickets. Existing tickets keep it. You can reactivate it later.",
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Deactivate',
          style: 'destructive',
          onPress: async () => {
            setEditing(null);
            setBusyId(row.id);
            setRows((list) => list.map((r) => (r.id === row.id ? { ...r, is_active: false } : r)));
            try {
              const r = await hrAdminService.deactivateCategory(row.id);
              setRows((list) => list.map((x) => (x.id === row.id ? r.data : x)));
              toast.success('Category deactivated', row.category_name);
              afterChange();
            } catch (err) {
              setRows((list) => list.map((x) => (x.id === row.id ? row : x)));
              toast.error(hrErrorMessage(err, 'Could not deactivate the category.'));
            } finally {
              setBusyId(null);
            }
          },
        },
      ]
    );
  };

  const reactivate = async (row: HRAdminCategory) => {
    setBusyId(row.id);
    try {
      const r = await hrAdminService.updateCategory(row.id, { is_active: true });
      setRows((list) => list.map((x) => (x.id === row.id ? r.data : x)));
      toast.success('Category reactivated', row.category_name);
      afterChange();
    } catch (err) {
      toast.error(hrErrorMessage(err, 'Could not reactivate the category.'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <View style={{ gap: 12 }}>
      <View style={styles.headRow}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>Categories & Resolution TAT</Text>
          <Text style={[styles.sub, { color: colors.textSecondary }]}>Options employees pick when raising a ticket.</Text>
        </View>
        <AdminButton compact icon="add" label="Add" onPress={() => setCreating(true)} accessibilityLabel="Add category option" />
      </View>

      <Segmented<Filter>
        scroll
        value={filter}
        onChange={setFilter}
        options={[
          { key: 'all', label: 'All', badge: String(countOf('all')) },
          ...HR_FLOW_TYPES.map((t) => ({
            key: t as Filter,
            label: HR_FLOW_META[t].title.replace('Employee ', '').replace('-Related Queries', ' Query'),
            badge: String(countOf(t)),
          })),
        ]}
      />

      <View style={[styles.search, { borderColor: colors.border, backgroundColor: colors.surface }]}>
        <Ionicons name="search" size={16} color={colors.textTertiary} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search category or sub-category (e.g. salary, leave)…"
          placeholderTextColor={colors.textTertiary}
          style={[styles.searchInput, { color: colors.textPrimary }]}
          autoCorrect={false}
          autoCapitalize="none"
          accessibilityLabel="Search categories"
        />
        {query ? (
          <PressableScale onPress={() => setQuery('')} accessibilityLabel="Clear search" hitSlop={10}>
            <Ionicons name="close-circle" size={16} color={colors.textTertiary} />
          </PressableScale>
        ) : null}
      </View>

      {inactiveCount ? (
        <PressableScale
          haptic="select"
          onPress={() => setShowInactive((v) => !v)}
          accessibilityRole="switch"
          accessibilityState={{ checked: showInactive }}
          style={styles.inactiveToggle}
        >
          <Ionicons name={showInactive ? 'checkbox' : 'square-outline'} size={18} color={colors.primary} />
          <Text style={[styles.inactiveText, { color: colors.textSecondary }]}>Show inactive ({inactiveCount})</Text>
        </PressableScale>
      ) : null}

      {isLoading && !rows.length ? (
        <View style={{ gap: 10 }}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} width="100%" height={92} borderRadius={14} />
          ))}
        </View>
      ) : isError && !rows.length ? (
        <ErrorState error={error} message={hrErrorMessage(error, 'Could not load the categories.')} onRetry={() => refetch()} retrying={isFetching} compact />
      ) : visible.length === 0 ? (
        <EmptyState
          compact
          icon="pricetags-outline"
          title={rows.length ? 'No matching categories' : 'No categories yet'}
          message={rows.length ? 'Try another word or type.' : 'Add the options employees pick when they raise a ticket.'}
          actionLabel={rows.length ? undefined : 'Add category'}
          onAction={rows.length ? undefined : () => setCreating(true)}
        />
      ) : (
        <View style={{ gap: 10 }}>
          {visible.map((c) => (
            <CategoryRow
              key={c.id}
              c={c}
              levels={levelCounts[c.ticket_type] || 4}
              busy={busyId === c.id}
              onPress={() => setEditing(c)}
              onReactivate={() => reactivate(c)}
            />
          ))}
        </View>
      )}

      <CategoryEditSheet
        visible={creating || editing !== null}
        category={editing}
        levelCounts={levelCounts}
        flowLevels={config?.flow_levels || {}}
        employees={config?.employees || []}
        onClose={() => {
          setEditing(null);
          setCreating(false);
        }}
        onSaved={onSaved}
        onDeactivate={deactivate}
      />
    </View>
  );
}

function CategoryRow({
  c,
  levels,
  busy,
  onPress,
  onReactivate,
}: {
  c: HRAdminCategory;
  levels: number;
  busy: boolean;
  onPress: () => void;
  onReactivate: () => void;
}) {
  const { colors } = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      scaleTo={0.99}
      accessibilityRole="button"
      accessibilityLabel={`Edit ${c.category_name}`}
      style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border, opacity: c.is_active ? 1 : 0.7 }]}
    >
      <View style={styles.rowHead}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.name, { color: colors.textPrimary }]} numberOfLines={2}>
            {c.category_name}
          </Text>
          {c.sub_category_name ? (
            <Text style={[styles.subName, { color: colors.textSecondary }]} numberOfLines={1}>
              {c.sub_category_name}
            </Text>
          ) : null}
        </View>
        <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
      </View>
      <View style={styles.pills}>
        <HRTypeBadge type={c.ticket_type} />
        {c.scope === 'global' ? <Pill label="Shared default" tone="slate" icon="globe-outline" /> : <Pill label="Your org" tone="teal" icon="business-outline" />}
        {!c.is_active ? <Pill label="Inactive" tone="red" icon="eye-off-outline" /> : null}
      </View>
      <Text style={[styles.owner, { color: colors.textSecondary }]} numberOfLines={1}>
        L1 owner: {CATEGORY_OWNER_META[c.first_level_owner_type] || c.first_level_owner_type}
        {c.default_hr_owner ? ` · Default HR: ${c.default_hr_owner.full_name}` : ''}
      </Text>
      <View style={styles.tats}>
        {Array.from({ length: levels }, (_, i) => (
          <View key={i} style={[styles.tat, { backgroundColor: colors.background, borderColor: colors.border }]}>
            <Text style={[styles.tatLabel, { color: colors.textTertiary }]}>L{i + 1}</Text>
            <Text style={[styles.tatVal, { color: colors.textPrimary }]}>{formatSlaDays(c[`l${i + 1}_sla_days`])}</Text>
          </View>
        ))}
      </View>
      {!c.is_active && c.scope === 'org' ? (
        <AdminButton compact variant="secondary" icon="eye-outline" label="Reactivate" onPress={onReactivate} loading={busy} />
      ) : null}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  sub: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 2 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, minHeight: 44 },
  searchInput: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 14, paddingVertical: 8 },
  inactiveToggle: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingVertical: 4 },
  inactiveText: { fontFamily: 'Urbanist-SemiBold', fontSize: 13 },
  row: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 8 },
  rowHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  name: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  subName: { fontFamily: 'Urbanist-Regular', fontSize: 13, marginTop: 2 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  owner: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  tats: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tat: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  tatLabel: { fontFamily: 'Urbanist-Bold', fontSize: 11 },
  tatVal: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
});
