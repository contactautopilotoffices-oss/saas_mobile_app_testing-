/**
 * "Assigned by me" (TM21, web AssignedView): tasks I gave (edit name, delete with confirm, remind) plus, view only,
 * tasks given by people below me. "Remind all overdue" sends one reminder per person (each task once an hour).
 */
import React, { useMemo, useRef, useState } from 'react';
import { View, Text, FlatList, StyleSheet, RefreshControl } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import PressableScale from '@/components/ui/PressableScale';
import { FadeInView } from '@/components/ui/FadeInView';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import type { AssignedTask } from '@/services/taskManagerService';
import { useTaskTheme } from './theme';
import { Avatar, Badge, Segmented, TButton } from './ui';
import { TextSheet } from './TaskSheets';
import { useAssignedQuery, useTaskActions } from './useTaskManager';
import { STATUS_LABEL, shortDate, shortDateTime, todayIST, type DateRange } from './format';
import { STATUS_HUE } from './theme';

type Who = 'me' | 'team';

export default function AssignedView({ range, header }: { range: DateRange; header?: React.ReactElement | null }) {
  const t = useTaskTheme();
  const act = useTaskActions();
  const q = useAssignedQuery(range);
  const { refreshing, onRefresh } = usePullToRefresh(q.refetch);
  const [who, setWho] = useState<Who>('me');
  const [editing, setEditing] = useState<AssignedTask | null>(null);
  const [reminding, setReminding] = useState<string | null>(null);
  const guard = useRef(false);

  const all: AssignedTask[] = (q.data as AssignedTask[] | undefined) ?? [];
  const mineList = useMemo(() => all.filter((x) => x.mine), [all]);
  const teamList = useMemo(() => all.filter((x) => !x.mine), [all]);
  const shown = who === 'me' || teamList.length === 0 ? mineList : teamList;
  const today = todayIST();
  const overdue = useMemo(() => mineList.filter((x) => x.status !== 'completed' && x.assignedDate < today), [mineList, today]);

  const remind = async (key: string, ids: string[]) => {
    if (guard.current || !ids.length) return;
    guard.current = true;
    setReminding(key);
    await act.remind(ids);
    guard.current = false;
    setReminding(null);
  };

  const head = (
    <View style={{ gap: 12, marginBottom: 12 }}>
      {header}
      {teamList.length > 0 ? (
        <Segmented<Who>
          size="sm"
          value={who}
          onChange={setWho}
          options={[
            { id: 'me', label: 'Given by me', count: mineList.length },
            { id: 'team', label: 'Given by my team', count: teamList.length },
          ]}
        />
      ) : (
        <Text style={{ color: t.colors.textSecondary, fontFamily: 'Urbanist-SemiBold', fontSize: 13 }}>Tasks you gave to other people, and how they are going.</Text>
      )}
      {who === 'me' && overdue.length > 0 ? (
        <TButton
          small
          kind="secondary"
          icon="notifications-outline"
          label={`Remind all overdue (${overdue.length})`}
          busy={reminding === 'all'}
          onPress={() => remind('all', overdue.slice(0, 50).map((x) => x.id))}
        />
      ) : null}
    </View>
  );

  if (q.isLoading && !q.data) {
    return <View style={styles.content}>{head}<LoadingState variant="list" count={5} style={{ paddingHorizontal: 0 }} /></View>;
  }
  if (q.isError && !q.data) {
    return (
      <View style={styles.content}>
        {head}
        <ErrorState error={q.error} fallback="Could not load the tasks you assigned." onRetry={() => q.refetch()} retrying={q.isFetching} />
      </View>
    );
  }

  return (
    <>
      <FlatList
        data={shown}
        keyExtractor={(x) => x.id}
        contentContainerStyle={styles.content}
        ListHeaderComponent={head}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.accent} />}
        ListEmptyComponent={<EmptyState icon="person-add-outline" title="Nothing assigned" message="Tasks you give to other people on these days show up here." />}
        renderItem={({ item, index }) => {
          const done = item.status === 'completed';
          const sHue = t.hue(STATUS_HUE[item.status]);
          const carried = item.isCarriedForward && !done;
          return (
            <FadeInView index={index} style={{ marginBottom: 10 }}>
              <View style={[styles.card, { backgroundColor: carried ? t.hue('amber').bg : t.colors.surface, borderColor: carried ? t.hue('amber').border : t.colors.border }]}>
                <View style={styles.titleRow}>
                  <Text style={[styles.title, { color: done ? t.colors.textTertiary : t.colors.textPrimary }, done && { textDecorationLine: 'line-through' }]}>{item.title}</Text>
                  <View style={[styles.statusPill, { backgroundColor: sHue.bg }]}>
                    <Text style={[styles.statusText, { color: sHue.text }]}>{STATUS_LABEL[item.status]}</Text>
                  </View>
                </View>
                {item.description ? <Text style={[styles.desc, { color: t.colors.textSecondary }]} numberOfLines={2}>{item.description}</Text> : null}
                <View style={styles.meta}>
                  <Avatar name={item.holderName} size={20} />
                  <Text style={[styles.metaText, { color: t.colors.textSecondary }]}>To {item.holderName}</Text>
                  {!item.mine ? <Text style={[styles.metaText, { color: t.colors.textTertiary }]}>given by {item.assignerName}</Text> : null}
                  {carried ? <Badge hue="amber" icon="time-outline" label={`Carried from ${shortDate(item.assignedDate)}`} /> : null}
                </View>
                <Text style={[styles.times, { color: t.colors.textTertiary }]}>
                  Assigned {shortDateTime(item.createdAt)}{done && item.completedAt ? ` · Done ${shortDateTime(item.completedAt)}` : ''}
                </Text>
                <View style={[styles.actions, { borderTopColor: t.colors.border }]}>
                  {item.mine ? (
                    <>
                      {!done ? (
                        <TButton small kind="secondary" icon="notifications-outline" label="Remind" busy={reminding === item.id} onPress={() => remind(item.id, [item.id])} accessibilityLabel={`Remind ${item.holderName} about ${item.title}`} />
                      ) : null}
                      <View style={{ flex: 1 }} />
                      <PressableScale onPress={() => setEditing(item)} accessibilityLabel={`Edit ${item.title}`} style={styles.iconBtn}>
                        <Ionicons name="create-outline" size={17} color={t.colors.textSecondary} />
                      </PressableScale>
                      <PressableScale haptic={false} onPress={() => act.confirmDelete({ id: item.id, title: item.title }, () => q.refetch())} accessibilityLabel={`Delete ${item.title}`} style={styles.iconBtn}>
                        <Ionicons name="trash-outline" size={17} color={t.colors.textSecondary} />
                      </PressableScale>
                    </>
                  ) : (
                    <Badge hue="zinc" icon="eye-outline" label="View only" />
                  )}
                </View>
              </View>
            </FadeInView>
          );
        }}
      />
      <TextSheet
        visible={!!editing}
        title="Edit task"
        label="Task"
        initial={editing?.title ?? ''}
        maxLength={200}
        saveLabel="Save"
        hint="Notes are kept as they are."
        onClose={() => setEditing(null)}
        onSave={async (title) => {
          if (!editing) return false;
          const ok = await act.editTask(editing.id, { title });
          if (ok) q.refetch();
          return ok;
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 120, paddingTop: 4 },
  card: { borderRadius: 16, borderWidth: 1, padding: 13 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  title: { flex: 1, fontFamily: 'Urbanist-Bold', fontSize: 15, lineHeight: 20 },
  statusPill: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  statusText: { fontFamily: 'Urbanist-Bold', fontSize: 11 },
  desc: { fontFamily: 'Urbanist-Regular', fontSize: 13, marginTop: 5, lineHeight: 18 },
  meta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 10 },
  metaText: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  times: { fontFamily: 'Urbanist-SemiBold', fontSize: 11, marginTop: 8 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, paddingTop: 9, borderTopWidth: StyleSheet.hairlineWidth },
  iconBtn: { width: 40, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
});
