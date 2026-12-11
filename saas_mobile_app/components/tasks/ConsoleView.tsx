/**
 * Superuser "My tasks" (web task-manager/ConsoleTasks.tsx ConsoleTasksView), phone layout.
 *  - Assigned to me: the status-grouped board of my own tasks across all departments (move, quick add, lock, delete)
 *  - Assigned by me: tasks I gave, grouped by department (most open first), department picker with open counts,
 *    status pill, delete (off when locked). Only the holder moves them.
 * A 403 NOT_SUPERUSER is handled by the tasks home screen (it shows the department board instead).
 *
 *   <ConsoleView range={range} onRangeChange={setRange} />
 */
import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, SectionList, StyleSheet, RefreshControl } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import PressableScale from '@/components/ui/PressableScale';
import AppSheet from '@/components/ui/AppSheet';
import { ErrorState, LoadingState } from '@/components/ui/StateViews';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import type { ConsoleTask, TaskStatus, WTask } from '@/services/taskManagerService';
import { useTaskTheme } from './theme';
import { Badge, Segmented } from './ui';
import { RangeChip } from './pickers';
import StatTiles, { type Tile } from './StatTiles';
import TaskListBoard from './TaskListBoard';
import { consoleToTask, useConsoleQuery, useTaskActions } from './useTaskManager';
import { shortDate, todayIST, daysBetween, type DateRange } from './format';

type View_ = 'mine' | 'given';

const GIVEN_LABEL: Record<TaskStatus, string> = { pending: 'Not started', in_progress: 'In progress', completed: 'Done' };

const daysOld = (iso: string) => daysBetween(iso, todayIST());

/** Group by department, biggest backlog first (web DEPT_ORDER). */
function deptOrder(items: ConsoleTask[]): Array<[string, ConsoleTask[]]> {
  const map = new Map<string, ConsoleTask[]>();
  items.forEach((t) => map.set(t.department, [...(map.get(t.department) || []), t]));
  const open = (l: ConsoleTask[]) => l.filter((t) => t.status !== 'completed').length;
  return Array.from(map.entries()).sort((a, b) => open(b[1]) - open(a[1]) || a[0].localeCompare(b[0]));
}

export default function ConsoleView({ range, onRangeChange }: { range: DateRange; onRangeChange: (r: DateRange) => void }) {
  const t = useTaskTheme();
  const router = useRouter();
  const act = useTaskActions();
  const q = useConsoleQuery(range);
  const { refreshing, onRefresh } = usePullToRefresh(q.refetch);
  const [view, setView] = useState<View_>('mine');
  const [dept, setDept] = useState('All');
  const [deptOpen, setDeptOpen] = useState(false);

  const data = q.data;
  const meId = data?.actor.userId ?? '';

  const boardTasks: WTask[] = useMemo(() => (data ? data.mine.map((x) => consoleToTask(data, x)) : []), [data]);
  const given = useMemo(() => (data ? data.given.filter((x) => dept === 'All' || x.department === dept) : []), [data, dept]);

  const shown: Array<{ status: TaskStatus; assignedDate: string }> = view === 'mine' ? data?.mine ?? [] : given;
  const count = (s: TaskStatus) => shown.filter((x) => x.status === s).length;
  const stale = shown.filter((x) => x.status !== 'completed' && daysOld(x.assignedDate) >= 3).length;
  const tiles: Tile[] = [
    { label: view === 'mine' ? 'To do' : 'Not started', value: count('pending'), hue: 'zinc' },
    { label: 'In progress', value: count('in_progress'), hue: 'indigo' },
    { label: 'Done', value: count('completed'), hue: 'emerald' },
    { label: 'Open 3+ days', value: stale, hue: 'rose', highlight: stale > 0 },
  ];

  const openTask = useCallback(
    (task: WTask) => router.push(`/tasks/${task.id}?src=console&from=${range.from}&to=${range.to}` as never),
    [router, range.from, range.to],
  );

  if (!data) {
    if (q.isError) {
      return (
        <ErrorState error={q.error} fallback="Could not load your tasks." onRetry={() => q.refetch()} retrying={q.isFetching} />
      );
    }
    return <LoadingState variant="cards" count={4} style={{ paddingHorizontal: 16 }} />;
  }

  const header = (
    <View style={{ gap: 12 }}>
      <Segmented<View_>
        value={view}
        onChange={setView}
        options={[
          { id: 'mine', label: 'Assigned to me', count: data.mine.length },
          { id: 'given', label: 'Assigned by me', count: given.length },
        ]}
      />
      <View style={styles.row}>
        <RangeChip value={range} onChange={onRangeChange} />
        {view === 'given' ? (
          <PressableScale
            onPress={() => setDeptOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={`Department: ${dept === 'All' ? 'All active departments' : dept}. Change`}
            style={[styles.chip, { backgroundColor: t.colors.surface, borderColor: t.colors.border }]}
          >
            <Ionicons name="business-outline" size={15} color={t.colors.textSecondary} />
            <Text style={[styles.chipText, { color: t.colors.textPrimary }]} numberOfLines={1}>{dept === 'All' ? 'All departments' : dept}</Text>
            <Ionicons name="chevron-down" size={14} color={t.colors.textTertiary} />
          </PressableScale>
        ) : null}
      </View>
      <StatTiles tiles={tiles} />
    </View>
  );

  const deptSheet = (
    <AppSheet visible={deptOpen} onClose={() => setDeptOpen(false)} title="Department">
      <View style={{ gap: 6 }}>
        {[
          { value: 'All', label: 'All active departments', count: data.given.filter((x) => x.status !== 'completed').length },
          ...data.departments.map((d) => ({ value: d, label: d, count: data.given.filter((x) => x.department === d && x.status !== 'completed').length })),
        ].map((o) => {
          const on = o.value === dept;
          return (
            <PressableScale
              key={o.value}
              haptic="select"
              onPress={() => { setDept(o.value); setDeptOpen(false); }}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              style={[styles.option, { borderColor: on ? t.hue('indigo').border : t.colors.border, backgroundColor: on ? t.hue('indigo').bg : 'transparent' }]}
            >
              <Text style={[styles.optionText, { color: t.colors.textPrimary }]} numberOfLines={1}>{o.label}</Text>
              <Text style={[styles.optionCount, { color: t.colors.textTertiary }]}>{o.count} open</Text>
              {on ? <Ionicons name="checkmark-circle" size={20} color={t.accent} /> : null}
            </PressableScale>
          );
        })}
      </View>
    </AppSheet>
  );

  if (view === 'mine') {
    return (
      <>
        <TaskListBoard
          tasks={boardTasks}
          meId={meId}
          header={header}
          onQuickAdd={(title) => act.addTask({ targetUserId: meId, title })}
          onOpen={openTask}
          onMove={(task, s) => { void act.move(task, s); }}
          onLock={(task, locked) => { void act.setLocked(task.id, locked); }}
          onDelete={(task) => act.confirmDelete(task)}
          refreshing={refreshing}
          onRefresh={onRefresh}
        />
        {deptSheet}
      </>
    );
  }

  const groups = deptOrder(given);
  const sections = groups.map(([name, items]) => ({
    name,
    open: items.filter((x) => x.status !== 'completed').length,
    total: items.length,
    data: items,
  }));

  return (
    <>
      <SectionList
        sections={sections}
        keyExtractor={(item) => item.id}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={styles.content}
        ListHeaderComponent={<View style={{ marginBottom: 6 }}>{header}</View>}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.accent} />}
        ListEmptyComponent={
          <View style={[styles.empty, { borderColor: t.colors.border }]}>
            <Text style={[styles.emptyText, { color: t.colors.textTertiary }]}>
              You have not given any tasks{dept === 'All' ? '' : ` in ${dept}`}.
            </Text>
          </View>
        }
        ListFooterComponent={
          sections.length ? (
            <Text style={[styles.footer, { color: t.colors.textTertiary }]}>
              These tasks belong to the people you gave them to. You can see their progress and delete a task, but only the owner moves it.
            </Text>
          ) : null
        }
        renderSectionHeader={({ section }) => (
          <View style={[styles.groupHead, { backgroundColor: t.fill, borderColor: t.colors.border }]}>
            <Text style={[styles.groupTitle, { color: t.colors.textPrimary }]} numberOfLines={1}>{section.name}</Text>
            <Text style={[styles.groupCount, { color: t.colors.textTertiary }]}>{section.total} task{section.total === 1 ? '' : 's'}</Text>
            <View style={{ flex: 1 }} />
            <Badge hue="zinc" label={`${section.open} open`} />
            <Badge hue="emerald" label={`${section.total - section.open} done`} />
          </View>
        )}
        renderItem={({ item, index, section }) => {
          const tone = t.status(item.status);
          const last = index === section.data.length - 1;
          return (
            <View
              style={[
                styles.givenRow,
                { backgroundColor: t.colors.surface, borderColor: t.colors.border },
                last && styles.givenRowLast,
              ]}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.person, { color: t.colors.textSecondary }]} numberOfLines={1}>{item.personName}</Text>
                <Text style={[styles.givenTitle, { color: t.colors.textPrimary }]}>{item.title}</Text>
                <Text style={[styles.given, { color: t.colors.textTertiary }]}>Given {shortDate(item.assignedDate)}</Text>
              </View>
              <View style={[styles.statusPill, { backgroundColor: tone.bg }]}>
                <Text style={[styles.statusText, { color: tone.text }]}>{GIVEN_LABEL[item.status]}</Text>
              </View>
              <PressableScale
                haptic={false}
                onPress={() => act.confirmDelete(item)}
                disabled={item.locked}
                accessibilityLabel={item.locked ? 'Locked by its owner: they must unlock it first' : `Delete ${item.title}`}
                style={styles.iconBtn}
              >
                <Ionicons name="trash-outline" size={17} color={t.colors.textTertiary} />
              </PressableScale>
            </View>
          );
        }}
      />
      {deptSheet}
    </>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 120, paddingTop: 4 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, minHeight: 40, maxWidth: 220 },
  chipText: { fontFamily: 'Urbanist-Bold', fontSize: 13, flexShrink: 1 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, minHeight: 50 },
  optionText: { flex: 1, fontFamily: 'Urbanist-Bold', fontSize: 15 },
  optionCount: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  groupHead: {
    flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 14, paddingHorizontal: 12, paddingVertical: 10,
    borderTopLeftRadius: 16, borderTopRightRadius: 16, borderWidth: StyleSheet.hairlineWidth, borderBottomWidth: 0,
  },
  groupTitle: { fontFamily: 'Urbanist-Bold', fontSize: 15, flexShrink: 1 },
  groupCount: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  givenRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 12, paddingRight: 4, paddingVertical: 10,
    borderLeftWidth: StyleSheet.hairlineWidth, borderRightWidth: StyleSheet.hairlineWidth, borderTopWidth: StyleSheet.hairlineWidth,
  },
  givenRowLast: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomLeftRadius: 16, borderBottomRightRadius: 16 },
  person: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  givenTitle: { fontFamily: 'Urbanist-SemiBold', fontSize: 14 },
  given: { fontFamily: 'Urbanist-SemiBold', fontSize: 11 },
  statusPill: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  statusText: { fontFamily: 'Urbanist-Bold', fontSize: 11 },
  iconBtn: { width: 40, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  empty: { borderWidth: 1, borderStyle: 'dashed', borderRadius: 16, padding: 20, marginTop: 14 },
  emptyText: { fontFamily: 'Urbanist-SemiBold', fontSize: 13, textAlign: 'center' },
  footer: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 14, lineHeight: 16 },
});
