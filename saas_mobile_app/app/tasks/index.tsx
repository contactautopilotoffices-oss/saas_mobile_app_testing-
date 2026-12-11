/**
 * Tasks home (Task Manager). Org-wide: the same tasks whichever property is open, and reachable without one.
 *
 *  - GET /me decides: no access → lock screen with the server's reason (TM2).
 *  - Superusers (task_role) get My tasks | Assign & monitor | Alerts (TM1, TM3-6, TM23, TM26);
 *    a 403 NOT_SUPERUSER from the console falls back to the department view, like web.
 *  - Everyone else: Board | Team | Assigned by me (switch) | Notifications | Send (when there is someone to send to).
 *  - `?tab=send` (support-request pushes) opens Send; `?tab=board|team|assigned|notifications` open those.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ErrorState } from '@/components/ui/StateViews';
import Skeleton from '@/components/ui/Skeleton';
import PressableScale from '@/components/ui/PressableScale';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import type { TaskStatus, WTask, WorkspaceOk } from '@/services/taskManagerService';
import { useTaskTheme } from '@/components/tasks/theme';
import TasksHeader from '@/components/tasks/TasksHeader';
import AccessGate from '@/components/tasks/AccessGate';
import { Segmented, TButton, type SegOption } from '@/components/tasks/ui';
import { RangeChip } from '@/components/tasks/pickers';
import StatTiles from '@/components/tasks/StatTiles';
import TaskListBoard from '@/components/tasks/TaskListBoard';
import TeamView from '@/components/tasks/TeamView';
import AssignedView from '@/components/tasks/AssignedView';
import TaskFormSheet from '@/components/tasks/TaskFormSheet';
import { PendingOnSheet, TextSheet } from '@/components/tasks/TaskSheets';
import SendView, { IncomingList } from '@/components/tasks/SendView';
import RulesView from '@/components/tasks/RulesView';
import ConsoleView from '@/components/tasks/ConsoleView';
import MonitorView from '@/components/tasks/MonitorView';
import {
  isNotSuperuser,
  useCollabQuery,
  useConsoleQuery,
  useTaskAccess,
  useTaskActions,
  useWorkspaceQuery,
} from '@/components/tasks/useTaskManager';
import { last7Range, localDay, todayRange, type DateRange } from '@/components/tasks/format';

type DeptTab = 'board' | 'team' | 'assigned' | 'notifications' | 'send';
type SuperTab = 'my' | 'assign' | 'alerts';

export default function TasksHome() {
  const params = useLocalSearchParams<{ tab?: string; department?: string }>();
  const access = useTaskAccess();
  const me = access.data;

  if (access.isLoading && !me) {
    return (
      <Screen title="Tasks">
        <HomeSkeleton />
      </Screen>
    );
  }
  if (access.isError && !me) {
    return (
      <Screen title="Tasks">
        <ErrorState error={access.error} fallback="Could not open the Task Manager." onRetry={() => access.refetch()} retrying={access.isFetching} />
      </Screen>
    );
  }
  if (!me || !me.allowed) {
    return (
      <Screen title="Tasks">
        <AccessGate reason={me?.reason} message={me?.message} />
      </Screen>
    );
  }
  // `?department=Procurement` = the web Procurement module's Tasks tab (ProcurementTasksTab departmentName):
  // the department board for that department, for superusers too (web shows the board there, not the console).
  if (params.department) return <DepartmentHome initialTab={params.tab} department={String(params.department)} />;
  if (me.taskRole === 'superuser') return <SuperuserHome initialTab={params.tab} />;
  return <DepartmentHome initialTab={params.tab} />;
}

// ---------------------------------------------------------------------------------------------------------------

function Screen({ title, subtitle, right, children }: { title: string; subtitle?: string | null; right?: React.ReactNode; children: React.ReactNode }) {
  const t = useTaskTheme();
  return (
    <View style={{ flex: 1, backgroundColor: t.colors.background }}>
      <TasksHeader title={title} subtitle={subtitle} right={right} />
      {children}
    </View>
  );
}

function HomeSkeleton() {
  return (
    <View style={{ padding: 16, gap: 12 }} accessibilityLabel="Loading tasks">
      <Skeleton height={40} width="70%" borderRadius={12} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Skeleton height={80} borderRadius={16} style={{ flex: 1 }} />
        <Skeleton height={80} borderRadius={16} style={{ flex: 1 }} />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Skeleton height={80} borderRadius={16} style={{ flex: 1 }} />
        <Skeleton height={80} borderRadius={16} style={{ flex: 1 }} />
      </View>
      {[0, 1, 2, 3].map((i) => <Skeleton key={i} height={96} borderRadius={16} />)}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Superuser
// ---------------------------------------------------------------------------------------------------------------

function SuperuserHome({ initialTab }: { initialTab?: string }) {
  const [range, setRange] = useState<DateRange>(last7Range);
  const [tab, setTab] = useState<SuperTab>(initialTab === 'alerts' ? 'alerts' : initialTab === 'assign' ? 'assign' : 'my');
  const probe = useConsoleQuery(range);

  // Not a superuser after all (403 NOT_SUPERUSER): the same department view everyone else has.
  if (probe.isError && !probe.data && isNotSuperuser(probe.error)) return <DepartmentHome initialTab={initialTab} />;

  const name = probe.data?.actor.name;
  return (
    <Screen title="Tasks" subtitle={name ? `${name} · all departments` : 'All departments'}>
      <View style={styles.tabs}>
        <Segmented<SuperTab>
          value={tab}
          onChange={setTab}
          options={[
            { id: 'my', label: 'My tasks', icon: 'checkbox-outline' },
            { id: 'assign', label: 'Assign & monitor', icon: 'people-outline' },
            { id: 'alerts', label: 'Alerts', icon: 'notifications-outline' },
          ]}
        />
      </View>
      <View style={{ flex: 1 }}>
        {tab === 'my' ? (
          probe.isLoading && !probe.data ? <HomeSkeleton /> : <ConsoleView range={range} onRangeChange={setRange} />
        ) : tab === 'assign' ? (
          <MonitorView />
        ) : (
          <RulesView scope="personal" />
        )}
      </View>
    </Screen>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Department view (everyone else)
// ---------------------------------------------------------------------------------------------------------------

function DepartmentHome({ initialTab, department = '' }: { initialTab?: string; department?: string }) {
  const t = useTaskTheme();
  const [range, setRange] = useState<DateRange>(todayRange);
  const q = useWorkspaceQuery(range, department);
  const collab = useCollabQuery();
  const ws = q.data;
  const { refreshing, onRefresh } = usePullToRefresh(q.refetch);

  if (q.isLoading && !ws) {
    return (
      <Screen title="Tasks">
        <HomeSkeleton />
      </Screen>
    );
  }
  if (q.isError && !ws) {
    return (
      <Screen title="Tasks">
        <ErrorState error={q.error} fallback="Could not load tasks." onRetry={() => q.refetch()} retrying={q.isFetching} />
      </Screen>
    );
  }
  if (!ws || ws.state !== 'ok') {
    return (
      <Screen title="Tasks">
        <AccessGate reason={ws && ws.state === 'locked' ? ws.reason : 'no_profile'} message={ws && ws.state !== 'ok' ? ws.message : null} />
      </Screen>
    );
  }
  return (
    <DepartmentBody
      ws={ws}
      range={range}
      setRange={setRange}
      initialTab={initialTab}
      refreshing={refreshing}
      onRefresh={onRefresh}
      reload={() => { q.refetch(); collab.refetch(); }}
      crossDeptOn={collab.data ? collab.data.enabled !== false : true}
      incomingCount={collab.data?.incoming.length ?? 0}
      accent={t.accent}
    />
  );
}

function DepartmentBody({ ws, range, setRange, initialTab, refreshing, onRefresh, reload, crossDeptOn, incomingCount }: {
  ws: WorkspaceOk;
  range: DateRange;
  setRange: (r: DateRange) => void;
  initialTab?: string;
  refreshing: boolean;
  onRefresh: () => void;
  reload: () => void;
  crossDeptOn: boolean;
  incomingCount: number;
  accent: string;
}) {
  const router = useRouter();
  const act = useTaskActions();
  const meId = ws.actor.userId;
  const superCollab = !!(ws.superuserCollab?.enabled && ws.superuserCollab.superusers.length);
  const sendVisible = superCollab || crossDeptOn;
  const assignedOn = ws.features?.assignedTab === true;

  const pickInitial = (): DeptTab => {
    if (initialTab === 'send' && sendVisible) return 'send';
    if (initialTab === 'team' || initialTab === 'notifications') return initialTab;
    if (initialTab === 'assigned' && assignedOn) return 'assigned';
    return 'board';
  };
  const [tab, setTab] = useState<DeptTab>(pickInitial);
  // A tab that went away (switch turned off) falls back to the board
  useEffect(() => {
    if ((tab === 'send' && !sendVisible) || (tab === 'assigned' && !assignedOn)) setTab('board');
  }, [tab, sendVisible, assignedOn]);

  const [form, setForm] = useState<{ open: boolean; target: string | null; followUp?: { id: string; title: string } | null }>({ open: false, target: null });
  const [remarkFor, setRemarkFor] = useState<WTask | null>(null);
  const [pendingFor, setPendingFor] = useState<WTask | null>(null);
  const [offer, setOffer] = useState<WTask | null>(null);
  const offerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (offerTimer.current) clearTimeout(offerTimer.current); }, []);

  // New tasks go on the day shown, or today when several days are shown (web).
  const date = range.from === range.to ? range.from : localDay();
  const mine = useMemo(() => ws.tasks.filter((x) => x.ownerId === meId), [ws.tasks, meId]);
  const counts = useMemo(
    () => ({
      todo: mine.filter((x) => x.status === 'pending').length,
      doing: mine.filter((x) => x.status === 'in_progress').length,
      done: mine.filter((x) => x.status === 'completed').length,
      carried: mine.filter((x) => x.isCarriedForward).length,
    }),
    [mine],
  );

  const open = useCallback(
    (task: WTask) => router.push(`/tasks/${task.id}?from=${range.from}&to=${range.to}` as never),
    [router, range.from, range.to],
  );

  const move = useCallback(
    async (task: WTask, status: TaskStatus) => {
      const ok = await act.move(task, status);
      // An optional remark after finishing my own task (web shows it on the toast)
      if (ok && status === 'completed' && task.ownerId === meId) {
        setOffer(task);
        if (offerTimer.current) clearTimeout(offerTimer.current);
        offerTimer.current = setTimeout(() => setOffer(null), 8000);
      }
    },
    [act, meId],
  );

  const pendingOnEnabled = ws.features?.pendingOn === true && (ws.dependencyPeople?.length ?? 0) > 0;

  const tabs: SegOption<DeptTab>[] = [
    { id: 'board', label: 'Board', icon: 'grid-outline' },
    { id: 'team', label: 'Team', icon: 'people-outline' },
    ...(assignedOn ? [{ id: 'assigned' as DeptTab, label: 'Assigned by me', icon: 'person-add-outline' as const }] : []),
    { id: 'notifications', label: 'Notifications', icon: 'notifications-outline' },
    ...(sendVisible ? [{ id: 'send' as DeptTab, label: 'Send', icon: 'send-outline' as const, ...(incomingCount ? { count: incomingCount } : {}) }] : []),
  ];

  const rangeRow = <RangeChip value={range} onChange={setRange} />;

  return (
    <Screen
      title={ws.teamSharing ? 'Tasks · Team sharing' : 'Tasks'}
      subtitle={`${ws.actor.name}${ws.actor.departmentName ? ` · ${ws.actor.departmentName}` : ''}`}
      right={<TButton small icon="add" label="New task" onPress={() => setForm({ open: true, target: null })} />}
    >
      <View style={styles.tabs}>
        <Segmented<DeptTab> value={tab} onChange={setTab} options={tabs} />
      </View>
      <View style={{ flex: 1 }}>
        {tab === 'board' ? (
          <TaskListBoard
            tasks={mine}
            meId={meId}
            header={
              <View style={{ gap: 10 }}>
                {rangeRow}
                <StatTiles
                  progress={{ done: counts.done, total: counts.todo + counts.doing + counts.done }}
                  tiles={[
                    { label: 'To do', value: counts.todo, hue: 'zinc' },
                    { label: 'In progress', value: counts.doing, hue: 'indigo' },
                    { label: 'Done', value: counts.done, hue: 'emerald' },
                    { label: 'Carried forward', value: counts.carried, hue: 'amber', highlight: counts.carried > 0 },
                  ]}
                />
              </View>
            }
            topOfTodo={<IncomingList compact />}
            onQuickAdd={(title) => act.addTask({ targetUserId: meId, title, date })}
            onOpen={open}
            onMove={move}
            onLock={(task, locked) => act.setLocked(task.id, locked)}
            onDelete={(task) => act.confirmDelete(task)}
            onRemark={setRemarkFor}
            onPendingOn={pendingOnEnabled ? setPendingFor : undefined}
            refreshing={refreshing}
            onRefresh={onRefresh}
          />
        ) : tab === 'team' ? (
          <TeamView
            ws={ws}
            header={rangeRow}
            onAssign={(userId) => setForm({ open: true, target: userId })}
            onOpen={open}
            refreshing={refreshing}
            onRefresh={onRefresh}
          />
        ) : tab === 'assigned' ? (
          <AssignedView range={range} header={rangeRow} />
        ) : tab === 'notifications' ? (
          <RulesView scope="department" department={ws.actor.departmentName ?? ''} />
        ) : (
          <SendView ws={ws} onChanged={reload} />
        )}
      </View>

      {offer ? <RemarkOffer task={offer} onAdd={() => { setRemarkFor(offer); setOffer(null); }} onDismiss={() => setOffer(null)} /> : null}

      <TaskFormSheet
        visible={form.open}
        assignable={ws.assignable}
        defaultTarget={form.target}
        followUp={form.followUp}
        date={date}
        dueDates={ws.features?.dueDates === true}
        onClose={() => setForm({ open: false, target: null })}
      />
      <TextSheet
        visible={!!remarkFor}
        title="Add a remark"
        subtitle={remarkFor?.title}
        label="Remark"
        saveLabel="Add remark"
        hint="Optional. The person who gave you this task is told."
        onClose={() => setRemarkFor(null)}
        onSave={(text) => (remarkFor ? act.addNote(remarkFor.id, text, true) : Promise.resolve(false))}
      />
      <PendingOnSheet task={pendingFor} people={ws.dependencyPeople || []} onClose={() => setPendingFor(null)} />
    </Screen>
  );
}

/** "Done · Add remark" snackbar after finishing my own task (web's toast action). */
function RemarkOffer({ task, onAdd, onDismiss }: { task: WTask; onAdd: () => void; onDismiss: () => void }) {
  const t = useTaskTheme();
  const insets = useSafeAreaInsets();
  return (
    <Animated.View
      entering={FadeInDown.duration(200)}
      exiting={FadeOutDown.duration(150)}
      style={[styles.snack, { bottom: insets.bottom + 16, backgroundColor: t.colors.surface, borderColor: t.hue('emerald').border }]}
    >
      <Text style={[styles.snackText, { color: t.colors.textPrimary }]} numberOfLines={2}>Done: {task.title}</Text>
      <PressableScale onPress={onAdd} accessibilityLabel="Add a remark" style={[styles.snackBtn, { backgroundColor: t.success }]}>
        <Text style={styles.snackBtnText}>Add remark</Text>
      </PressableScale>
      <PressableScale onPress={onDismiss} accessibilityLabel="Dismiss" style={{ padding: 6 }}>
        <Text style={{ fontFamily: 'Urbanist-Bold', color: t.colors.textTertiary }}>✕</Text>
      </PressableScale>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  tabs: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6 },
  snack: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 16, paddingLeft: 14, paddingRight: 6, paddingVertical: 8, elevation: 6, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
  snackText: { flex: 1, fontFamily: 'Urbanist-Bold', fontSize: 13 },
  snackBtn: { borderRadius: 10, paddingHorizontal: 12, minHeight: 36, justifyContent: 'center' },
  snackBtnText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 13 },
});
