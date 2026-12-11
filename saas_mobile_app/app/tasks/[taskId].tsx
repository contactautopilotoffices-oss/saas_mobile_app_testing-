/**
 * Task screen (TM10/11/13/14/15/16/17/19, web TaskView). Reached from a card (`?from=&to=` = the list's days, so it
 * shares the list's cache and optimistic updates), from a superuser console card (`?src=console`), or from a push /
 * bell link `/tasks/<id>` (no range → looks the task up across all time).
 *
 * Shows every field web shows; moves (haptic, snap back on refusal), lock = comes back every working day, notes
 * (add; long-press to edit/delete on my personal task), Give to, Pending on, Edit (giver/superuser), files, follow-up,
 * remark after done, delete (asks first).
 */
import React, { useMemo, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, Switch, Alert, RefreshControl } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import PressableScale from '@/components/ui/PressableScale';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import type { ConsoleData, ConsoleTask, TaskStatus, WTask, WorkspaceOk } from '@/services/taskManagerService';
import { useTaskTheme } from '@/components/tasks/theme';
import TasksHeader from '@/components/tasks/TasksHeader';
import AccessGate from '@/components/tasks/AccessGate';
import { Avatar, Badge, Card, DetailRow, Notice, SectionLabel, TButton } from '@/components/tasks/ui';
import { DueChips, useNow } from '@/components/tasks/DueChips';
import FilesSection from '@/components/tasks/FilesSection';
import TaskFormSheet from '@/components/tasks/TaskFormSheet';
import { EditTaskSheet, GiveToSheet, PendingOnSheet, TextSheet } from '@/components/tasks/TaskSheets';
import { consoleToTask, useConsoleQuery, useTaskAccess, useTaskActions, useWorkspaceQuery } from '@/components/tasks/useTaskManager';
import {
  ALL_TIME_FROM,
  STATUSES,
  STATUS_LABEL,
  cardToneOf,
  dueLabel,
  dueToneOf,
  firstName,
  localDay,
  notesOf,
  shortDate,
  shortDateTime,
  type DateRange,
} from '@/components/tasks/format';

const asString = (v: unknown) => (typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : '');

export default function TaskScreen() {
  const params = useLocalSearchParams<{ taskId: string; from?: string; to?: string; src?: string }>();
  const taskId = asString(params.taskId);
  const fromConsole = asString(params.src) === 'console';
  const hasRange = !!asString(params.from) && !!asString(params.to);
  const range: DateRange = hasRange ? { from: asString(params.from), to: asString(params.to) } : { from: ALL_TIME_FROM, to: localDay() };

  const access = useTaskAccess();
  const isSuper = access.data?.taskRole === 'superuser';

  const wsQ = useWorkspaceQuery(range, '', !fromConsole && access.data?.allowed !== false);
  const ws = wsQ.data && wsQ.data.state === 'ok' ? wsQ.data : null;
  const wsTask = ws?.tasks.find((x) => x.id === taskId) ?? null;

  // Superusers' own tasks across departments live in the console (also the fallback for a push link).
  const consoleRange: DateRange = fromConsole && hasRange ? range : { from: ALL_TIME_FROM, to: localDay() };
  const needConsole = fromConsole || (isSuper && !wsQ.isLoading && !wsTask);
  const cQ = useConsoleQuery(consoleRange, needConsole);
  const consoleHit = useMemo(() => findInConsole(cQ.data, taskId), [cQ.data, taskId]);

  const task: WTask | null = (fromConsole ? consoleHit : wsTask ?? consoleHit) ?? null;
  const usingWs = !!wsTask && !fromConsole;

  const loading = (!fromConsole && wsQ.isLoading && !wsQ.data) || (needConsole && cQ.isLoading && !cQ.data) || (access.isLoading && !access.data);
  const refetch = async () => {
    await Promise.all([!fromConsole ? wsQ.refetch() : null, needConsole ? cQ.refetch() : null]);
  };
  const { refreshing, onRefresh } = usePullToRefresh(refetch);

  if (access.data && !access.data.allowed) {
    return <Shell><AccessGate reason={access.data.reason} message={access.data.message} /></Shell>;
  }
  if (wsQ.data && wsQ.data.state !== 'ok') {
    return <Shell><AccessGate reason={wsQ.data.state === 'locked' ? wsQ.data.reason : 'no_profile'} message={wsQ.data.message} /></Shell>;
  }
  if (!task && loading) {
    return <Shell><LoadingState variant="detail" /></Shell>;
  }
  const error = fromConsole ? cQ.error : wsQ.error;
  if (!task && error && !(fromConsole ? cQ.data : wsQ.data)) {
    return (
      <Shell>
        <ErrorState error={error} fallback="Could not load this task." onRetry={() => { void refetch(); }} retrying={wsQ.isFetching || cQ.isFetching} />
      </Shell>
    );
  }
  if (!task) {
    return (
      <Shell>
        <EmptyState
          icon="checkmark-done-outline"
          title="This task is not on your list"
          message="It may have been finished, deleted or given to someone else."
        />
        <GoToTasks />
      </Shell>
    );
  }

  return <TaskBody task={task} ws={usingWs ? ws : null} meId={ws?.actor.userId ?? cQ.data?.actor.userId ?? ''} refreshing={refreshing} onRefresh={onRefresh} />;
}

function findInConsole(c: ConsoleData | undefined, id: string): WTask | null {
  if (!c) return null;
  const mine = c.mine.find((x) => x.id === id);
  if (mine) return consoleToTask(c, mine);
  const given = c.given.find((x) => x.id === id);
  return given ? givenToTask(given) : null;
}

/** A task I gave (console "Assigned by me"): view only; only the holder moves it. */
function givenToTask(t: ConsoleTask): WTask {
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    ownerId: t.personId ?? '',
    ownerName: t.personName,
    status: t.status,
    assignedDate: t.assignedDate,
    isCarriedForward: !!t.isCarriedForward,
    canChange: false,
    canDelete: !t.locked,
    locked: t.locked,
    canLock: false,
    meta: { from: t.personName, department: t.department },
  };
}

function Shell({ children }: { children: React.ReactNode }) {
  const t = useTaskTheme();
  return (
    <View style={{ flex: 1, backgroundColor: t.colors.background }}>
      <TasksHeader title="Task" />
      {children}
    </View>
  );
}

function GoToTasks() {
  const router = useRouter();
  return (
    <View style={{ paddingHorizontal: 20 }}>
      <TButton label="Open Tasks" icon="list" onPress={() => router.replace('/tasks' as never)} />
    </View>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function TaskBody({ task, ws, meId, refreshing, onRefresh }: { task: WTask; ws: WorkspaceOk | null; meId: string; refreshing: boolean; onRefresh: () => void }) {
  const t = useTaskTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const act = useTaskActions();
  const now = useNow();

  const [editing, setEditing] = useState(false);
  const [giving, setGiving] = useState(false);
  const [pending, setPending] = useState(false);
  const [noteSheet, setNoteSheet] = useState<{ mode: 'add' | 'remark' | 'edit'; index?: number; text?: string } | null>(null);
  const [followUp, setFollowUp] = useState(false);

  const mine = task.ownerId === meId;
  const done = task.status === 'completed';
  const notes = notesOf(task.description);
  const tone = t.card(cardToneOf(task, dueToneOf(task, now)));
  const statusHue = t.status(task.status);
  const people = ws ? ws.assignable.filter((a) => !a.isMe) : [];
  const dueDates = ws?.features?.dueDates === true;
  const canGive = !!ws && !!task.canHandOver && !done && people.length > 0;
  const canEdit = !!ws && !!task.canEdit;
  const canAddNote = !!ws;
  const canPendingOn = !!ws && ws.features?.pendingOn === true && mine && !done && (ws.dependencyPeople?.length ?? 0) > 0;
  const canDelete = task.canDelete !== false;
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/tasks' as never));

  const move = (status: TaskStatus) => {
    if (status === task.status || !task.canChange) return;
    void act.move(task, status).then((ok) => {
      if (ok && status === 'completed' && mine && ws) {
        Alert.alert('Done', 'Add a remark for the person who gave you this task? (optional)', [
          { text: 'Not now', style: 'cancel' },
          { text: 'Add remark', onPress: () => setNoteSheet({ mode: 'remark' }) },
        ]);
      }
    });
  };

  const noteOptions = (index: number, text: string) => {
    if (!task.canEditNotes) return;
    Alert.alert('Note', text.length > 120 ? `${text.slice(0, 120)}…` : text, [
      { text: 'Edit', onPress: () => setNoteSheet({ mode: 'edit', index, text }) },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () =>
          Alert.alert('Delete this note?', undefined, [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Delete', style: 'destructive', onPress: () => void act.editNote(task.id, index, text, null) },
          ]),
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.colors.background }}>
      <TasksHeader
        title="Task"
        subtitle={task.meta ? `${task.meta.department} · from ${task.meta.from}` : mine ? 'Yours' : task.ownerName}
        right={canEdit ? <TButton small kind="secondary" icon="create-outline" label="Edit" onPress={() => setEditing(true)} /> : null}
      />
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 40, gap: 16 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.accent} />}
      >
        {/* Title block, coloured like the card */}
        <View style={[styles.hero, { backgroundColor: tone.bg, borderColor: tone.border }]}>
          {tone.bar ? <View style={[styles.bar, { backgroundColor: tone.bar }]} /> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <View style={[styles.statusPill, { backgroundColor: statusHue.bg }]}>
              <Text style={[styles.statusText, { color: statusHue.text }]}>{STATUS_LABEL[task.status]}</Text>
            </View>
            {task.locked ? <Badge hue="indigo" icon="repeat" label="Daily" /> : null}
            {task.isCarriedForward ? <Badge hue="amber" icon="time-outline" label={`Carried from ${shortDate(task.assignedDate)}`} /> : null}
            <DueChips task={task} now={now} />
            {task.supportRequest ? <Badge hue="orange" label="Support request" /> : null}
          </View>
          <Text style={[styles.title, { color: t.colors.textPrimary }]} selectable>{task.title}</Text>
        </View>

        {task.followUpOf ? <Notice hue="sky" icon="return-down-forward" text={`Follow-up of "${task.followUpOf.title}"`} /> : null}
        {task.alsoWith && task.alsoWith.length ? (
          <Notice hue="teal" icon="people-outline" text={`Also given to ${task.alsoWith.map((p) => `${firstName(p.name)} (${STATUS_LABEL[p.status]})`).join(', ')}`} />
        ) : null}

        {/* Status */}
        {task.canChange ? (
          <View style={{ gap: 8 }}>
            <SectionLabel>Status</SectionLabel>
            <View style={styles.statusRow}>
              {STATUSES.map((s) => {
                const on = task.status === s;
                const h = t.status(s);
                return (
                  <PressableScale
                    key={s}
                    haptic={false}
                    onPress={() => move(s)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={`Mark as ${STATUS_LABEL[s]}`}
                    style={[styles.statusBtn, { borderColor: on ? h.border : t.colors.border, backgroundColor: on ? h.bg : t.colors.surface }]}
                  >
                    <Ionicons name={s === 'completed' ? 'checkmark-circle' : s === 'in_progress' ? 'play-circle' : 'ellipse-outline'} size={18} color={on ? h.text : t.colors.textTertiary} />
                    <Text style={[styles.statusBtnText, { color: on ? h.text : t.colors.textSecondary }]}>{STATUS_LABEL[s]}</Text>
                  </PressableScale>
                );
              })}
            </View>
          </View>
        ) : (
          <Notice hue="zinc" icon="eye-outline" text={mine ? 'You cannot move this task.' : `Only ${firstName(task.ownerName)} (or someone above them) moves this task.`} />
        )}

        {/* Notes */}
        <View style={{ gap: 8 }}>
          <SectionLabel
            right={canAddNote ? (
              <PressableScale onPress={() => setNoteSheet({ mode: 'add' })} accessibilityLabel="Add a note" style={styles.linkBtn}>
                <Ionicons name="add" size={16} color={t.accent} />
                <Text style={[styles.linkText, { color: t.accent }]}>Add note</Text>
              </PressableScale>
            ) : null}
          >
            Notes
          </SectionLabel>
          {notes.length === 0 ? (
            <Text style={{ color: t.colors.textTertiary, fontFamily: 'Urbanist-Regular', fontSize: 13 }}>No notes.</Text>
          ) : (
            notes.map((n, i) => (
              <PressableScale
                key={`${i}-${n}`}
                haptic={task.canEditNotes ? 'tap' : false}
                disabled={!task.canEditNotes}
                onLongPress={() => noteOptions(i, n)}
                delayLongPress={350}
                scaleTo={0.99}
                accessibilityHint={task.canEditNotes ? 'Long-press to edit or delete' : undefined}
                style={[styles.note, { backgroundColor: t.fill }]}
              >
                <Text style={[styles.noteText, { color: t.colors.textPrimary }]} selectable={!task.canEditNotes}>{n}</Text>
                {task.canEditNotes ? <Ionicons name="ellipsis-horizontal" size={16} color={t.colors.textTertiary} /> : null}
              </PressableScale>
            ))
          )}
          {task.canEditNotes && notes.length ? <Text style={{ color: t.colors.textTertiary, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>Long-press a note to edit or delete it.</Text> : null}
        </View>

        {/* Details */}
        <Card>
          <DetailRow label="Holder">
            <Avatar name={task.ownerName} size={20} />
            <Text style={[styles.detailText, { color: t.colors.textPrimary }]}>{mine ? `${task.ownerName} (you)` : task.ownerName}</Text>
          </DetailRow>
          {task.handedOverByName || task.assignedByName ? (
            <DetailRow label={task.handedOverByName ? 'Handed over by' : 'Given by'}>{task.handedOverByName || task.assignedByName || ''}</DetailRow>
          ) : null}
          {task.meta ? <DetailRow label="Department">{task.meta.department}</DetailRow> : null}
          {task.createdAt ? <DetailRow label="Assigned">{shortDateTime(task.createdAt)}</DetailRow> : null}
          <DetailRow label={task.due ? 'Start date' : 'Task date'}>{`${shortDate(task.assignedDate)}${task.isCarriedForward ? ' (carried forward)' : ''}`}</DetailRow>
          {task.due ? <DetailRow label="Due">{dueLabel(task.due)}</DetailRow> : null}
          {done && task.completedAt ? <DetailRow label="Done">{shortDateTime(task.completedAt)}</DetailRow> : null}
        </Card>

        {/* Repeat = lock (personal fixed task, Mon–Sat) */}
        {task.canLock ? (
          <Card style={styles.lockRow}>
            <Ionicons name="repeat" size={20} color={t.colors.textSecondary} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.detailText, { color: t.colors.textPrimary }]}>Repeat every working day</Text>
              <Text style={{ color: t.colors.textTertiary, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>Comes back Monday to Saturday. Unlock it to delete it.</Text>
            </View>
            <Switch
              value={!!task.locked}
              onValueChange={(v) => void act.setLocked(task.id, v)}
              trackColor={{ true: t.accent, false: t.fillStrong }}
              accessibilityLabel="Repeat every working day"
            />
          </Card>
        ) : null}

        {/* Files */}
        <FilesSection taskId={task.id} />

        {/* Actions */}
        <View style={{ gap: 8 }}>
          {canGive ? <TButton icon="send-outline" label="Give to…" onPress={() => setGiving(true)} /> : null}
          {canPendingOn ? <TButton kind="secondary" icon="hourglass-outline" label="Pending on…" onPress={() => setPending(true)} /> : null}
          {mine && done && ws ? <TButton kind="secondary" icon="chatbox-ellipses-outline" label="Add remark" onPress={() => setNoteSheet({ mode: 'remark' })} /> : null}
          {ws ? <TButton kind="secondary" icon="return-down-forward" label="Create follow-up" onPress={() => setFollowUp(true)} /> : null}
          {canDelete ? (
            <TButton kind="ghost" icon="trash-outline" label={task.locked ? 'Unlock to delete' : 'Delete task'} disabled={!!task.locked} onPress={() => act.confirmDelete(task, leave)} />
          ) : null}
        </View>
      </ScrollView>

      {ws ? (
        <>
          <EditTaskSheet task={editing ? task : null} people={ws.assignable} dueDates={dueDates} onClose={() => setEditing(false)} onMovedAway={leave} />
          <GiveToSheet task={giving ? task : null} people={people} dueDates={dueDates} onClose={() => setGiving(false)} onGiven={leave} />
          <PendingOnSheet task={pending ? task : null} people={ws.dependencyPeople || []} onClose={() => setPending(false)} />
          <TaskFormSheet
            visible={followUp}
            assignable={ws.assignable}
            defaultTarget={task.ownerId}
            followUp={{ id: task.id, title: task.title }}
            date={localDay()}
            dueDates={dueDates}
            onClose={() => setFollowUp(false)}
          />
        </>
      ) : null}
      <TextSheet
        visible={!!noteSheet}
        title={noteSheet?.mode === 'remark' ? 'Add a remark' : noteSheet?.mode === 'edit' ? 'Edit note' : 'Add a note'}
        label={noteSheet?.mode === 'remark' ? 'Remark' : 'Note'}
        initial={noteSheet?.text ?? ''}
        saveLabel={noteSheet?.mode === 'remark' ? 'Add remark' : 'Save note'}
        hint={noteSheet?.mode === 'remark' ? 'The person who gave you this task is told.' : undefined}
        onClose={() => setNoteSheet(null)}
        onSave={async (text) => {
          if (!noteSheet) return false;
          if (noteSheet.mode === 'edit' && typeof noteSheet.index === 'number') return act.editNote(task.id, noteSheet.index, noteSheet.text ?? '', text);
          return act.addNote(task.id, text, noteSheet.mode === 'remark');
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { borderRadius: 18, borderWidth: 1, padding: 16, gap: 10, overflow: 'hidden' },
  bar: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4 },
  statusPill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  statusText: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  title: { fontFamily: 'Poppins-SemiBold', fontSize: 20, lineHeight: 26 },
  statusRow: { flexDirection: 'row', gap: 8 },
  statusBtn: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, borderWidth: 1, borderRadius: 14, paddingVertical: 10, minHeight: 60 },
  statusBtnText: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  linkBtn: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingVertical: 4, paddingHorizontal: 6 },
  linkText: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  noteText: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 14, lineHeight: 20 },
  detailText: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  lockRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
