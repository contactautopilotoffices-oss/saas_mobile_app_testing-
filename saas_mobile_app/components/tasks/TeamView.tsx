/**
 * Team tab (TM20, web TeamView): member rows, me first — open / done counts, progress bar, on-time % of finished tasks
 * with a deadline and the average lateness; tap to see their tasks, "Assign" opens New task for them.
 */
import React, { useMemo, useState } from 'react';
import { View, Text, FlatList, StyleSheet, RefreshControl } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import PressableScale from '@/components/ui/PressableScale';
import { FadeInView } from '@/components/ui/FadeInView';
import { EmptyState } from '@/components/ui/StateViews';
import type { WTask, WorkspaceOk } from '@/services/taskManagerService';
import { useTaskTheme } from './theme';
import { Avatar, Badge, TButton } from './ui';
import TaskCard from './TaskCard';
import { doneDueStatus, spanLabel } from './format';

interface OnTime { total: number; onTime: number; lateMs: number[] }

export default function TeamView({ ws, header, onAssign, onOpen, refreshing, onRefresh }: {
  ws: WorkspaceOk;
  header?: React.ReactElement | null;
  onAssign: (userId: string) => void;
  onOpen: (task: WTask) => void;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const t = useTaskTheme();
  const [openId, setOpenId] = useState<string | null>(null);
  const assignable = useMemo(() => new Set<string>(ws.assignable.map((a) => a.userId)), [ws.assignable]);

  const stats = useMemo(() => {
    const byPerson = new Map<string, { open: number; done: number; onTime: OnTime; tasks: WTask[] }>();
    for (const m of ws.members) byPerson.set(m.userId, { open: 0, done: 0, onTime: { total: 0, onTime: 0, lateMs: [] }, tasks: [] });
    for (const task of ws.tasks) {
      const s = byPerson.get(task.ownerId);
      if (!s) continue;
      s.tasks.push(task);
      if (task.status === 'completed') {
        s.done++;
        if (task.due && task.completedAt) {
          const d = doneDueStatus(task.due, task.completedAt);
          s.onTime.total++;
          if (d.onTime) s.onTime.onTime++;
          else s.onTime.lateMs.push(d.lateMs);
        }
      } else s.open++;
    }
    return byPerson;
  }, [ws.members, ws.tasks]);

  const members = useMemo(() => [...ws.members].sort((a, b) => Number(b.isMe) - Number(a.isMe) || a.name.localeCompare(b.name)), [ws.members]);

  return (
    <FlatList
      data={members}
      keyExtractor={(m) => m.userId}
      contentContainerStyle={styles.content}
      ListHeaderComponent={header ? <View style={{ marginBottom: 12 }}>{header}</View> : null}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.accent} />}
      ListEmptyComponent={<EmptyState icon="people-outline" title="No team members" message="People you can see show up here." />}
      renderItem={({ item: m, index }) => {
        const s = stats.get(m.userId);
        const open = s ? s.open : m.openCount;
        const done = s ? s.done : m.completedCount;
        const total = open + done;
        const pct = total ? Math.round((done / total) * 100) : 0;
        const ot = s && s.onTime.total > 0 ? s.onTime : null;
        const otPct = ot ? Math.round((ot.onTime / ot.total) * 100) : 0;
        const avgLate = ot && ot.lateMs.length ? ot.lateMs.reduce((a, b) => a + b, 0) / ot.lateMs.length : 0;
        const expanded = openId === m.userId;
        return (
          <FadeInView index={index} style={{ marginBottom: 10 }}>
            <View style={[styles.card, { backgroundColor: t.colors.surface, borderColor: t.colors.border }]}>
              <PressableScale
                onPress={() => setOpenId(expanded ? null : m.userId)}
                scaleTo={0.99}
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                accessibilityLabel={`${m.name}: ${open} open, ${done} done. ${expanded ? 'Hide' : 'Show'} tasks`}
                style={styles.row}
              >
                <Avatar name={m.name} size={40} />
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text style={[styles.name, { color: t.colors.textPrimary }]} numberOfLines={1}>{m.name}</Text>
                    {m.isMe ? <Badge hue="indigo" label="You" /> : null}
                  </View>
                  <Text style={[styles.sub, { color: t.colors.textSecondary }]}>{open} open · {done} done</Text>
                  <View style={[styles.track, { backgroundColor: t.fillStrong }]}>
                    <View style={[styles.fill, { width: `${pct}%`, backgroundColor: t.success }]} />
                  </View>
                </View>
                <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={t.colors.textTertiary} />
              </PressableScale>
              {ot ? (
                <View style={[styles.onTime, { backgroundColor: t.fill }]}>
                  <Text style={[styles.sub, { color: t.colors.textSecondary }]}>On time</Text>
                  <Text style={[styles.otValue, { color: t.hue(otPct >= 80 ? 'emerald' : otPct >= 50 ? 'amber' : 'rose').text }]}>
                    {otPct}% · {ot.onTime}/{ot.total}
                  </Text>
                </View>
              ) : null}
              {ot && ot.lateMs.length ? (
                <Text style={[styles.late, { color: t.colors.textTertiary }]}>When late: by {spanLabel(avgLate)} on average</Text>
              ) : null}
              {assignable.has(m.userId) ? (
                <TButton small kind="secondary" icon="add" label={m.isMe ? 'Add a task for me' : `Assign to ${m.name.split(' ')[0]}`} onPress={() => onAssign(m.userId)} style={{ marginTop: 10 }} />
              ) : null}
              {expanded ? (
                <View style={{ marginTop: 12, gap: 8 }}>
                  {s && s.tasks.length ? (
                    s.tasks.map((task) => <TaskCard key={task.id} task={task} meId={ws.actor.userId} onOpen={onOpen} />)
                  ) : (
                    <Text style={{ color: t.colors.textTertiary, fontFamily: 'Urbanist-Regular', fontSize: 13 }}>No tasks on these days.</Text>
                  )}
                </View>
              ) : null}
            </View>
          </FadeInView>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 120, paddingTop: 4 },
  card: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, padding: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { fontFamily: 'Urbanist-Bold', fontSize: 15, flexShrink: 1 },
  sub: { fontFamily: 'Urbanist-SemiBold', fontSize: 13 },
  track: { height: 5, borderRadius: 3, overflow: 'hidden', marginTop: 2 },
  fill: { height: 5, borderRadius: 3 },
  onTime: { flexDirection: 'row', justifyContent: 'space-between', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7, marginTop: 10 },
  otValue: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  late: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 4 },
});
