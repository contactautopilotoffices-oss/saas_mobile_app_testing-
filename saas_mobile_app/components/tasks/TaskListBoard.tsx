/**
 * The phone version of web's drag board: a status-grouped list (To do / In progress / Done) with section headers and
 * counts, search, the All / Today / Carried forward filter, a quick-add row under To do, pull-to-refresh.
 * Cards move with their own buttons instead of drag-and-drop (spec TM7 Port-simplified).
 *
 *   <TaskListBoard tasks={mine} meId={me} header={<Tiles/>} onQuickAdd={add} onOpen={open} onMove={act.move} ... />
 */
import React, { useMemo, useState } from 'react';
import { View, Text, TextInput, SectionList, StyleSheet, RefreshControl } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { FadeInView } from '@/components/ui/FadeInView';
import PressableScale from '@/components/ui/PressableScale';
import type { TaskStatus, WTask } from '@/services/taskManagerService';
import { useTaskTheme } from './theme';
import { Segmented } from './ui';
import TaskCard, { type TaskCardProps } from './TaskCard';
import { STATUSES, STATUS_EMPTY, STATUS_LABEL } from './format';

export type BoardFilter = 'all' | 'today' | 'carried';

type Row = { kind: 'task'; task: WTask; index: number } | { kind: 'empty'; status: TaskStatus };
interface Section { status: TaskStatus; count: number; data: Row[] }

export interface TaskListBoardProps extends Omit<TaskCardProps, 'task'> {
  tasks: WTask[];
  /** Rendered above the search box (tiles, tabs …). */
  header?: React.ReactElement | null;
  /** Shown at the top of To do (e.g. incoming support requests). */
  topOfTodo?: React.ReactNode;
  onQuickAdd?: (title: string) => Promise<boolean>;
  /** Show the All / Today / Carried forward filter (department board). */
  showFilter?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  footer?: React.ReactElement | null;
}

export default function TaskListBoard({
  tasks,
  header,
  topOfTodo,
  onQuickAdd,
  showFilter = true,
  refreshing = false,
  onRefresh,
  footer,
  ...card
}: TaskListBoardProps) {
  const t = useTaskTheme();
  const [filter, setFilter] = useState<BoardFilter>('all');
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Record<TaskStatus, boolean>>({ pending: false, in_progress: false, completed: false });

  const filterCounts = useMemo(
    () => ({
      all: tasks.length,
      today: tasks.filter((x) => !x.isCarriedForward).length,
      carried: tasks.filter((x) => x.isCarriedForward).length,
    }),
    [tasks],
  );

  const sections: Section[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    const shown = tasks.filter((x) => {
      if (filter === 'today' && x.isCarriedForward) return false;
      if (filter === 'carried' && !x.isCarriedForward) return false;
      if (q && !`${x.title} ${x.description ?? ''} ${x.ownerName} ${x.meta?.from ?? ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
    return STATUSES.map((status) => {
      const list = shown.filter((x) => x.status === status);
      // Carried-forward work first, like web
      list.sort((a, b) => Number(b.isCarriedForward) - Number(a.isCarriedForward));
      const rows: Row[] = collapsed[status]
        ? []
        : list.length
          ? list.map((task, index) => ({ kind: 'task' as const, task, index }))
          : [{ kind: 'empty' as const, status }];
      return { status, count: list.length, data: rows };
    });
  }, [tasks, filter, query, collapsed]);

  const listHeader = (
    <View style={{ gap: 12, paddingBottom: 4 }}>
      {header}
      <View style={[styles.search, { backgroundColor: t.inputBg, borderColor: t.colors.border }]}>
        <Ionicons name="search" size={16} color={t.colors.textTertiary} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search tasks"
          placeholderTextColor={t.colors.textTertiary}
          style={[styles.searchInput, { color: t.colors.textPrimary }]}
          returnKeyType="search"
          accessibilityLabel="Search tasks"
        />
        {query ? (
          <PressableScale onPress={() => setQuery('')} accessibilityLabel="Clear search" style={{ padding: 4 }}>
            <Ionicons name="close-circle" size={18} color={t.colors.textTertiary} />
          </PressableScale>
        ) : null}
      </View>
      {showFilter ? (
        <Segmented<BoardFilter>
          size="sm"
          value={filter}
          onChange={setFilter}
          options={[
            { id: 'all', label: 'All', count: filterCounts.all },
            { id: 'today', label: 'Today', count: filterCounts.today },
            { id: 'carried', label: 'Carried forward', count: filterCounts.carried },
          ]}
        />
      ) : null}
    </View>
  );

  return (
    <SectionList
      sections={sections}
      keyExtractor={(row) => (row.kind === 'task' ? row.task.id : `empty-${row.status}`)}
      stickySectionHeadersEnabled={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.content}
      ListHeaderComponent={listHeader}
      ListFooterComponent={footer}
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.accent} /> : undefined}
      renderSectionHeader={({ section }) => {
        const s = section as Section;
        const tone = t.status(s.status);
        return (
          <View style={{ gap: 8, marginTop: 14, marginBottom: 8 }}>
            <PressableScale
              haptic="select"
              onPress={() => setCollapsed((c) => ({ ...c, [s.status]: !c[s.status] }))}
              accessibilityRole="button"
              accessibilityState={{ expanded: !collapsed[s.status] }}
              accessibilityLabel={`${STATUS_LABEL[s.status]}, ${s.count} tasks`}
              style={styles.sectionHead}
            >
              <View style={[styles.dot, { backgroundColor: tone.bar }]} />
              <Text style={[styles.sectionTitle, { color: t.colors.textPrimary }]}>{STATUS_LABEL[s.status]}</Text>
              <View style={[styles.countPill, { backgroundColor: tone.bg }]}>
                <Text style={[styles.countText, { color: tone.text }]}>{s.count}</Text>
              </View>
              <View style={{ flex: 1 }} />
              <Ionicons name={collapsed[s.status] ? 'chevron-forward' : 'chevron-down'} size={16} color={t.colors.textTertiary} />
            </PressableScale>
            {s.status === 'pending' && !collapsed.pending ? (
              <>
                {topOfTodo}
                {onQuickAdd ? <QuickAdd onAdd={onQuickAdd} /> : null}
              </>
            ) : null}
          </View>
        );
      }}
      renderItem={({ item }) =>
        item.kind === 'empty' ? (
          <View style={[styles.empty, { borderColor: t.colors.border }]}>
            <Text style={[styles.emptyText, { color: t.colors.textTertiary }]}>
              {query || filter !== 'all' ? 'No tasks match.' : STATUS_EMPTY[item.status]}
            </Text>
          </View>
        ) : (
          <FadeInView index={item.index} style={{ marginBottom: 10 }}>
            <TaskCard task={item.task} {...card} />
          </FadeInView>
        )
      }
    />
  );
}

/** "+ Add a task" under the To do heading (adds to me). */
function QuickAdd({ onAdd }: { onAdd: (title: string) => Promise<boolean> }) {
  const t = useTaskTheme();
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const title = value.trim();
    if (!title || busy) return;
    setBusy(true);
    const ok = await onAdd(title);
    setBusy(false);
    if (ok) setValue('');
  };
  return (
    <View style={[styles.quick, { backgroundColor: t.inputBg, borderColor: t.colors.border }]}>
      <Ionicons name="add" size={18} color={t.colors.textTertiary} />
      <TextInput
        value={value}
        onChangeText={setValue}
        placeholder="Add a task"
        placeholderTextColor={t.colors.textTertiary}
        maxLength={200}
        onSubmitEditing={submit}
        returnKeyType="done"
        editable={!busy}
        style={[styles.quickInput, { color: t.colors.textPrimary }]}
        accessibilityLabel="Add a task for yourself"
      />
      {value.trim() ? (
        <PressableScale onPress={submit} disabled={busy} accessibilityLabel="Add the task" style={[styles.quickBtn, { backgroundColor: t.accent }]}>
          <Ionicons name={busy ? 'hourglass-outline' : 'arrow-up'} size={16} color="#FFFFFF" />
        </PressableScale>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 120, paddingTop: 4 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, minHeight: 42 },
  searchInput: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 15, paddingVertical: 8 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  sectionTitle: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  countPill: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 1 },
  countText: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  empty: { borderWidth: 1, borderStyle: 'dashed', borderRadius: 14, padding: 16, marginBottom: 10 },
  emptyText: { fontFamily: 'Urbanist-SemiBold', fontSize: 13, textAlign: 'center' },
  quick: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 14, paddingLeft: 12, paddingRight: 6, minHeight: 46 },
  quickInput: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 15, paddingVertical: 10 },
  quickBtn: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
});
