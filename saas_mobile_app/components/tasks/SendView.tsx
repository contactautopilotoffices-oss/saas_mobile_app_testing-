/**
 * Department "Send" tab (web ProcurementTasksTab "Send"): two sides.
 *  - Your manager (web SuperuserPanel + useSuperuserPings): the superuser's tasks from this team, remind now or at a
 *    later quarter-hour with a WhatsApp preview, scheduled / sent list with Cancel, add / delete a task for them.
 *    409 RECENT → "Send anyway?" → resend with force:true. The team's regular reminder is shown read-only (phase 2).
 *  - Other departments (web CrossDeptPanel + useCollaboration): give a task / ask for support / work together, with
 *    a duplicate check, files and a WhatsApp preview; "Waiting on other teams" with Remind; "Asked of you".
 *
 *   <SendView ws={ok} onChanged={refetchBoard} />
 *   <IncomingList compact />   // support requests waiting for me, for the top of To do
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, RefreshControl, Alert, Switch } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import PressableScale from '@/components/ui/PressableScale';
import AppSheet from '@/components/ui/AppSheet';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import { useServerQuery } from '@/hooks/useServerQuery';
import { useServerMutation } from '@/hooks/useServerMutation';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { toast } from '@/lib/toast';
import * as haptics from '@/lib/haptics';
import {
  taskManagerService as api,
  taskErrorMessage,
  TaskApiError,
  type CollabIncoming,
  type CollabSent,
  type PickedTaskFile,
  type PingPanel,
  type WorkspaceOk,
} from '@/services/taskManagerService';
import { useTaskTheme } from './theme';
import { Avatar, Badge, Card, Field, Notice, Pill, Segmented, SectionLabel, TButton } from './ui';
import { DateField, TimeField } from './pickers';
import { chooseAndPickTaskFile } from './pickFiles';
import { tmKeys, useCollabQuery, useInvalidateTasks, useTaskActions, useTmUserId } from './useTaskManager';
import { WEEKDAYS_SHORT, fileSizeLabel, firstName, localDay, shiftDay, shortDate, timeLabel, todayIST } from './format';

type SendTo = 'manager' | 'departments';

export default function SendView({ ws, onChanged }: { ws: WorkspaceOk; onChanged: () => void }) {
  const t = useTaskTheme();
  const collab = useCollabQuery();
  const qc = useQueryClient();
  const uid = useTmUserId();
  const superCollab = ws.superuserCollab?.enabled && ws.superuserCollab.superusers.length ? ws.superuserCollab : null;
  const crossDeptOn = collab.data?.enabled !== false;
  const [sendTo, setSendTo] = useState<SendTo | null>(null);
  const side: SendTo = !crossDeptOn ? 'manager' : sendTo ?? (superCollab ? 'manager' : 'departments');

  const { refreshing, onRefresh } = usePullToRefresh(async () => {
    await Promise.all([
      collab.refetch(),
      qc.invalidateQueries({ queryKey: [...tmKeys.root(uid), 'pings'] }),
    ]);
  });

  return (
    <ScrollView
      contentContainerStyle={styles.scroll}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.accent} />}
    >
      {superCollab && crossDeptOn ? (
        <Segmented<SendTo>
          size="sm"
          value={side}
          onChange={setSendTo}
          options={[
            { id: 'manager', label: 'Your manager' },
            { id: 'departments', label: 'Other departments', ...(collab.data?.incoming.length ? { count: collab.data.incoming.length } : {}) },
          ]}
        />
      ) : null}
      {side === 'manager' && superCollab ? (
        <ManagerPanel onChanged={onChanged} />
      ) : !crossDeptOn ? (
        <EmptyState icon="paper-plane-outline" title="Nothing to send here" message="Working with other departments is switched off for your team." />
      ) : (
        <CrossDeptPanel me={{ name: ws.actor.name, department: ws.actor.departmentName }} dueDates={ws.features?.dueDates === true} onChanged={onChanged} />
      )}
    </ScrollView>
  );
}

// ===============================================================================================================
// Your manager
// ===============================================================================================================

/** Port of web task-manager/pingMessage.ts buildPingTemplatePreview (the approved template, filled in). */
const MAX_LISTED_TASKS = 8;
const oneLine = (s: string, max = 300) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
function pingPreview(fromLabel: string, department: string, tasks: string[], recipientName: string): string {
  const lines = tasks.slice(0, MAX_LISTED_TASKS).map((x) => oneLine(x, 120));
  const more = Math.max(0, tasks.length - MAX_LISTED_TASKS);
  const list = oneLine([...lines.map((x, n) => `${n + 1}. ${x}`), ...(more ? [`and ${more} more`] : [])].join(' | '), 600);
  const who = oneLine(recipientName, 60).split(' ')[0] || 'there';
  const from = oneLine(`${fromLabel} (${department})`, 100);
  return `Hi ${who},\n\n${from} tagged you regarding the following pending task in Autopilot Task Manager:\n\n${list}\n\nReply to update the task status.`;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** Round 'HH:MM' up to the next quarter-hour (the scheduler runs every 15 minutes). */
function toQuarter(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  let total = (h || 0) * 60 + Math.ceil((m || 0) / 15) * 15;
  if (total >= 24 * 60) total = 23 * 60 + 45;
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}
function quarterHourFromNow(minutes: number): Date {
  const d = new Date(Date.now() + minutes * 60000);
  d.setSeconds(0, 0);
  d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15);
  return d;
}
const whenLabel = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${shortDate(localDay(d))}, ${timeLabel(`${pad(d.getHours())}:${pad(d.getMinutes())}`)}`;
};

const PING_HUE = { scheduled: 'amber', sending: 'amber', sent: 'emerald', failed: 'rose', cancelled: 'zinc' } as const;

type PingVars = { action: 'send' | 'cancel' | 'save_reminder'; body: Record<string, unknown> };

function ManagerPanel({ onChanged }: { onChanged: () => void }) {
  const t = useTaskTheme();
  const uid = useTmUserId();
  const act = useTaskActions();
  const invalidate = useInvalidateTasks();
  const [recipientId, setRecipientId] = useState('');
  const q = useServerQuery<PingPanel>(tmKeys.pings(uid, recipientId), () => api.pings(recipientId || null), {
    enabled: !!uid,
    staleTime: 30_000,
    retry: 0,
  });
  const ping = useServerMutation<Record<string, unknown>, PingVars>((v) => api.pingAction(v.action, v.body));
  const panel = q.data;

  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [from, setFrom] = useState('');
  const [whenDate, setWhenDate] = useState('');
  const [whenTime, setWhenTime] = useState('09:00');
  const [newTask, setNewTask] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const busyRef = useRef(false);

  // Pick everything by default, and keep the picks valid when the list changes (web).
  useEffect(() => {
    if (!panel) return;
    setPicked((prev) => {
      const ids = new Set<string>(panel.tasks.map((x) => x.id));
      const kept = new Set<string>(Array.from(prev).filter((id) => ids.has(id)));
      return prev.size === 0 && kept.size === 0 ? ids : kept;
    });
    setFrom((f) => f || panel.me.name);
  }, [panel]);

  const chosen = useMemo(() => (panel?.tasks || []).filter((x) => picked.has(x.id)), [panel, picked]);

  if (q.isLoading && !panel) return <LoadingState variant="cards" count={2} style={{ paddingHorizontal: 0 }} />;
  if (q.error && !panel) {
    return <ErrorState message={taskErrorMessage(q.error, 'Could not load this view.')} onRetry={() => q.refetch()} retrying={q.isFetching} />;
  }
  if (!panel) return null;

  const who = panel.recipient;
  const department = panel.department || '';
  const preview = who ? pingPreview(from || panel.me.name, department, chosen.map((x) => x.title), who.name) : '';

  const guard = async (key: string, fn: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(key);
    try {
      await fn();
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const doSend = (sendAt: string | null, force = false): Promise<void> =>
    guard('send', async () => {
      if (!chosen.length) {
        toast.warning('Choose at least one task first.');
        return;
      }
      try {
        const r = (await ping.mutateAsync({
          action: 'send',
          body: { taskIds: chosen.map((x) => x.id), recipientId: who?.id, fromLabel: from, note: '', sendAt: sendAt || undefined, ...(force ? { force: true } : {}) },
        })) as { status?: 'sent' | 'scheduled' };
        toast.success(r.status === 'scheduled' && sendAt ? `Scheduled for ${whenLabel(sendAt)}.` : `Sent to ${firstName(who?.name || 'your manager')}.`);
        setWhenDate('');
        await q.refetch();
        invalidate();
      } catch (err) {
        if (err instanceof TaskApiError && err.code === 'RECENT') {
          haptics.warning();
          Alert.alert('Send anyway?', err.message, [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Send anyway', onPress: () => { void doSend(sendAt, true); } },
          ]);
          return;
        }
        toast.error(taskErrorMessage(err, 'Could not send.'));
      }
    });

  const schedule = () => {
    const day = whenDate || localDay();
    const at = new Date(`${day}T${whenTime}:00`);
    if (Number.isNaN(at.getTime()) || at.getTime() <= Date.now()) {
      toast.warning('That time has already passed.', 'Pick a later time, or use "Send now".');
      return;
    }
    void doSend(at.toISOString());
  };

  const cancel = (pingId: string) =>
    guard(`cancel-${pingId}`, async () => {
      try {
        await ping.mutateAsync({ action: 'cancel', body: { pingId } });
        toast.success('Reminder cancelled');
        await q.refetch();
      } catch (err) {
        toast.error(taskErrorMessage(err, 'Could not cancel.'));
      }
    });

  const addTask = () =>
    guard('add', async () => {
      const title = newTask.trim();
      if (!title || !who) return;
      const ok = await act.addTask({ targetUserId: who.id, title, date: localDay() });
      if (ok) {
        setNewTask('');
        await q.refetch();
        onChanged();
      }
    });

  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set<string>(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <View style={{ gap: 14 }}>
      {panel.superusers.length > 1 ? (
        <View style={{ gap: 8 }}>
          <SectionLabel>Who</SectionLabel>
          <View style={styles.wrap}>
            {panel.superusers.map((s) => (
              <Pill key={s.id} label={s.name} on={(who?.id ?? '') === s.id} onPress={() => setRecipientId(s.id)} />
            ))}
          </View>
        </View>
      ) : null}

      {!who ? (
        <Card>
          <Text style={[styles.body, { color: t.colors.textSecondary }]}>
            {panel.superusers.length
              ? 'Choose who to work with.'
              : 'There is no superuser set up to work with yet. Ask an admin to make sure they are switched on for the Task Manager.'}
          </Text>
        </Card>
      ) : (
        <>
          {/* 1. What the manager has from the team */}
          <Card style={{ gap: 10 }}>
            <View style={styles.rowBetween}>
              <Text style={[styles.h, { color: t.colors.textPrimary }]}>Waiting on {firstName(who.name)} · {panel.tasks.length}</Text>
              {panel.tasks.length > 0 ? (
                <PressableScale
                  haptic="select"
                  onPress={() => setPicked(picked.size === panel.tasks.length ? new Set<string>() : new Set<string>(panel.tasks.map((x) => x.id)))}
                  accessibilityRole="button"
                >
                  <Text style={[styles.link, { color: t.accent }]}>{picked.size === panel.tasks.length ? 'Clear' : 'Select all'}</Text>
                </PressableScale>
              ) : null}
            </View>
            {panel.tasks.length === 0 ? (
              <Text style={[styles.muted, { color: t.colors.textTertiary }]}>Nothing yet. Add a task for {firstName(who.name)} below.</Text>
            ) : null}
            {panel.tasks.map((task) => {
              const on = picked.has(task.id);
              return (
                <PressableScale
                  key={task.id}
                  haptic="select"
                  onPress={() => toggle(task.id)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  style={[styles.checkRow, { borderColor: on ? t.hue('indigo').border : t.colors.border, backgroundColor: on ? t.hue('indigo').bg : 'transparent' }]}
                >
                  <Ionicons name={on ? 'checkbox' : 'square-outline'} size={20} color={on ? t.accent : t.colors.textTertiary} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.rowTitle, { color: t.colors.textPrimary }]}>{task.title}</Text>
                    <Text style={[styles.rowSub, { color: t.colors.textTertiary }]}>
                      from {task.assignerName}{task.status === 'in_progress' ? ' · in progress' : ''}
                    </Text>
                  </View>
                  {task.assignerId === panel.me.id ? (
                    <PressableScale
                      haptic={false}
                      onPress={() => act.confirmDelete({ id: task.id, title: task.title, locked: false }, () => { void q.refetch(); onChanged(); })}
                      accessibilityLabel={`Delete ${task.title}`}
                      style={styles.iconBtn}
                    >
                      <Ionicons name="trash-outline" size={17} color={t.colors.textTertiary} />
                    </PressableScale>
                  ) : null}
                </PressableScale>
              );
            })}
            <View style={styles.addRow}>
              <Field
                style={{ flex: 1 }}
                value={newTask}
                onChangeText={setNewTask}
                maxLength={200}
                placeholder={`Add a task for ${firstName(who.name)}`}
                onSubmitEditing={() => void addTask()}
                returnKeyType="done"
              />
              <TButton label="Add" icon="add" small onPress={() => void addTask()} busy={busy === 'add'} disabled={!newTask.trim() || !!busy} />
            </View>
          </Card>

          {/* 2. The message */}
          <Card style={{ gap: 12 }}>
            <Text style={[styles.h, { color: t.colors.textPrimary }]}>Remind {firstName(who.name)}</Text>
            <Field label="From (you can change the name)" value={from} onChangeText={setFrom} maxLength={60} />
            <Field label="Department" value={department} editable={false} />
            <View style={{ gap: 6 }}>
              <SectionLabel>What {firstName(who.name)} will see</SectionLabel>
              <View style={[styles.bubble, { backgroundColor: t.hue('emerald').bg, borderColor: t.hue('emerald').border }]}>
                <Text style={[styles.bubbleText, { color: chosen.length ? t.colors.textPrimary : t.colors.textTertiary }]}>
                  {chosen.length ? preview : 'Choose at least one task to see the message.'}
                </Text>
              </View>
            </View>
            <TButton label="Send now" icon="paper-plane" onPress={() => void doSend(null)} busy={busy === 'send'} disabled={!chosen.length || !!busy} />
            <SectionLabel>Or later</SectionLabel>
            <View style={styles.wrap}>
              <Pill
                label="In 1 hour"
                on={false}
                onPress={() => {
                  const d = quarterHourFromNow(60);
                  setWhenDate(localDay(d));
                  setWhenTime(`${pad(d.getHours())}:${pad(d.getMinutes())}`);
                }}
              />
              <Pill
                label="Tomorrow 9 am"
                on={false}
                onPress={() => {
                  setWhenDate(shiftDay(localDay(), 1));
                  setWhenTime('09:00');
                }}
              />
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <DateField value={whenDate || localDay()} min={localDay()} max={shiftDay(localDay(), 30)} onChange={setWhenDate} />
              <TimeField value={whenTime} onChange={(v) => setWhenTime(v ? toQuarter(v) : '09:00')} placeholder="Pick a time" />
            </View>
            <TButton
              label={`Schedule for ${whenLabel(new Date(`${whenDate || localDay()}T${whenTime}:00`).toISOString())}`}
              kind="secondary"
              icon="time-outline"
              onPress={schedule}
              disabled={!chosen.length || !!busy}
            />
            <Text style={[styles.muted, { color: t.colors.textTertiary }]}>Scheduled reminders go out within 15 minutes of the time you pick.</Text>
          </Card>

          {/* 3. Scheduled and sent */}
          <Card style={{ gap: 8 }}>
            <Text style={[styles.h, { color: t.colors.textPrimary }]}>Scheduled and sent</Text>
            {panel.pings.length === 0 ? <Text style={[styles.muted, { color: t.colors.textTertiary }]}>Nothing yet.</Text> : null}
            {panel.pings.map((p) => (
              <View key={p.id} style={[styles.listRow, { borderColor: t.colors.border }]}>
                <Badge hue={PING_HUE[p.status] ?? 'zinc'} label={p.status} />
                <Text style={[styles.rowSub, { flex: 1, color: t.colors.textSecondary }]} numberOfLines={2}>
                  {p.count} task{p.count === 1 ? '' : 's'} · from {p.fromLabel || panel.me.name} · {whenLabel(p.sentAt || p.sendAt)}
                </Text>
                {p.status === 'scheduled' ? (
                  <TButton label="Cancel" kind="secondary" small onPress={() => void cancel(p.id)} busy={busy === `cancel-${p.id}`} disabled={!!busy} />
                ) : null}
              </View>
            ))}
          </Card>

          {/* 4. The team's regular reminder: read-only on the phone (editing is phase 2) */}
          {panel.reminder ? (
            <Card style={{ gap: 8 }}>
              <Text style={[styles.h, { color: t.colors.textPrimary }]}>Regular reminders (whole team)</Text>
              <Text style={[styles.muted, { color: t.colors.textTertiary }]}>
                One reminder for everyone: {firstName(who.name)}&apos;s pending tasks from your team, grouped by who gave them.
              </Text>
              <View style={styles.rowBetween}>
                <Text style={[styles.body, { color: t.colors.textPrimary }]}>
                  {panel.reminder.enabled
                    ? `On · ${timeLabel(panel.reminder.time)} · ${[...panel.reminder.days].sort().map((d) => WEEKDAYS_SHORT[d]).join(', ') || 'no days'}`
                    : 'Off'}
                </Text>
                <Switch value={panel.reminder.enabled} disabled />
              </View>
              <Text style={[styles.muted, { color: t.colors.textTertiary }]}>Change this on the web Task Manager.</Text>
            </Card>
          ) : null}
        </>
      )}
    </View>
  );
}

// ===============================================================================================================
// Other departments
// ===============================================================================================================

type CollabKind = 'task' | 'support' | 'together';
const KINDS: ReadonlyArray<{ id: CollabKind; label: string; hint: (first: string) => string }> = [
  { id: 'task', label: 'Give a task', hint: (f) => `It goes on ${f}'s list. You see it under "Waiting on other teams".` },
  { id: 'support', label: 'Ask for support', hint: (f) => `${f} accepts it first (or says they can't, with a reason).` },
  { id: 'together', label: 'Work together', hint: () => 'You both get a copy, linked. Each of you finishes your own part.' },
];

const SENT_STATUS: Record<CollabSent['status'], { label: string; hue: 'amber' | 'rose' | 'zinc' | 'indigo' | 'emerald' }> = {
  awaiting: { label: 'Waiting to accept', hue: 'amber' },
  declined: { label: "Can't take it", hue: 'rose' },
  pending: { label: 'To do', hue: 'zinc' },
  in_progress: { label: 'In progress', hue: 'indigo' },
  completed: { label: 'Done', hue: 'emerald' },
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const longDay = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : iso;
};

type CollabVars = { action: 'send' | 'respond' | 'remind' | 'check_duplicate'; body: Record<string, unknown> };

function useCollabMutation() {
  return useServerMutation<Record<string, unknown>, CollabVars>((v) => api.collabAction(v.action, v.body));
}

function CrossDeptPanel({ me, dueDates, onChanged }: { me: { name: string; department: string | null }; dueDates: boolean; onChanged: () => void }) {
  const t = useTaskTheme();
  const collab = useCollabQuery();
  const mutation = useCollabMutation();
  const invalidate = useInvalidateTasks();
  const data = collab.data;

  const [dept, setDept] = useState('');
  const [query, setQuery] = useState('');
  const [to, setTo] = useState<string | null>(null);
  const [kind, setKind] = useState<CollabKind>('task');
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [neededBy, setNeededBy] = useState('');
  const [dueTime, setDueTime] = useState('');
  const [files, setFiles] = useState<PickedTaskFile[]>([]);
  const [showPreview, setShowPreview] = useState(false);
  const [duplicate, setDuplicate] = useState<{ assignedDate: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const people = useMemo(() => data?.people ?? [], [data]);
  const departments = useMemo(() => Array.from(new Set<string>(people.map((p) => p.department))), [people]);
  const groups = useMemo(() => {
    const ql = query.trim().toLowerCase();
    const shown = people.filter((p) => (!dept || p.department === dept) && (!ql || p.name.toLowerCase().includes(ql) || p.department.toLowerCase().includes(ql)));
    const out = new Map<string, typeof shown>();
    for (const p of shown) out.set(p.department, [...(out.get(p.department) ?? []), p]);
    return Array.from(out.entries());
  }, [people, dept, query]);
  const person = people.find((p) => p.userId === to) || null;
  const supportOff = data ? !data.requestsReady : false;

  if (collab.isLoading && !data) return <LoadingState variant="cards" count={2} style={{ paddingHorizontal: 0 }} />;
  if (collab.error && !data) {
    return <ErrorState message={taskErrorMessage(collab.error, 'Could not load this view.')} onRetry={() => collab.refetch()} retrying={collab.isFetching} />;
  }
  if (!data) return null;

  const clear = () => {
    setTitle('');
    setDetails('');
    setNeededBy('');
    setDueTime('');
    setFiles([]);
    setDuplicate(null);
    setShowPreview(false);
  };
  const fromText = me.department ? `${me.name} (${me.department})` : me.name;
  const asDeadline = dueDates && kind !== 'support' && !!neededBy;
  const preview = person
    ? kind === 'support'
      ? `🤝 Request from another team\n\nHello ${firstName(person.name)},\n${fromText} needs your help with a task.\nTask: ${title.trim() || '…'}\nNeeded by: ${neededBy ? longDay(neededBy) : 'No date given'}\n\nTap Accept, or Can't do it.`
      : `🔔 A new task has been assigned to you.\n\nTask: ${title.trim() || '…'}\nAssigned by: ${fromText}\nDate: ${longDay(asDeadline ? todayIST() : neededBy || todayIST())}\n\nReply "tasks" to see your list and mark it done.`
    : '';

  const addFile = async () => {
    if (files.length >= 5) {
      toast.info('At most 5 files.');
      return;
    }
    try {
      const f = await chooseAndPickTaskFile();
      if (f) setFiles((l) => [...l, f].slice(0, 5));
    } catch (err) {
      toast.error(taskErrorMessage(err, 'Could not add that file.'));
    }
  };

  const doSend = async (skipCheck = false) => {
    if (!person || !title.trim() || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      if (!skipCheck) {
        try {
          const r = (await mutation.mutateAsync({ action: 'check_duplicate', body: { targetUserId: person.userId, title: title.trim() } })) as { match?: { assignedDate: string } | null };
          if (r.match) {
            haptics.warning();
            setDuplicate(r.match);
            return;
          }
        } catch {
          // a failed check never blocks sending
        }
      }
      let r: { taskIds?: string[]; requestId?: string | null };
      try {
        r = (await mutation.mutateAsync({
          action: 'send',
          body: {
            targetUserId: person.userId,
            kind,
            title: title.trim(),
            description: details.trim() || undefined,
            neededBy: neededBy || undefined,
            ...(asDeadline && dueTime ? { dueTime } : {}),
          },
        })) as { taskIds?: string[]; requestId?: string | null };
      } catch (err) {
        toast.error(taskErrorMessage(err, 'Could not send that.'));
        return;
      }
      let failed = 0;
      for (const f of files) {
        try {
          if (r.requestId) await api.uploadAttachment(f, { requestId: r.requestId });
          else if (r.taskIds?.length) await api.uploadAttachment(f, { taskIds: r.taskIds });
        } catch {
          failed++;
        }
      }
      toast.success(
        `${kind === 'support' ? 'Support request sent to' : kind === 'together' ? 'Shared with' : 'Task given to'} ${firstName(person.name)}.`,
        failed ? `${failed} file${failed === 1 ? ' was' : 's were'} not attached.` : undefined,
      );
      clear();
      invalidate();
      if (kind === 'together') onChanged();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: 14 }}>
      {/* 1. Who */}
      <Card style={{ gap: 10 }}>
        <Text style={[styles.h, { color: t.colors.textPrimary }]}>Who</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          <Pill label="All departments" on={!dept} onPress={() => setDept('')} />
          {departments.map((d) => (
            <Pill key={d} label={d} on={dept === d} onPress={() => setDept(d)} />
          ))}
        </ScrollView>
        <Field value={query} onChangeText={setQuery} placeholder="Search a name or department" returnKeyType="search" />
        {groups.length === 0 ? (
          <Text style={[styles.muted, { color: t.colors.textTertiary }]}>
            {people.length ? 'Nobody matches.' : 'Nobody in other departments uses the Task Manager yet.'}
          </Text>
        ) : null}
        {groups.map(([d, list]) => (
          <View key={d} style={{ gap: 4 }}>
            <SectionLabel style={{ marginTop: 4 }}>{d}</SectionLabel>
            {list.map((p) => {
              const on = p.userId === to;
              return (
                <PressableScale
                  key={p.userId}
                  haptic="select"
                  onPress={() => {
                    setTo(p.userId);
                    setDuplicate(null);
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  style={[styles.personRow, on && { backgroundColor: t.hue('indigo').bg }]}
                >
                  <Avatar name={p.name} size={26} />
                  <Text style={[styles.rowTitle, { flex: 1, color: on ? t.hue('indigo').text : t.colors.textPrimary }]} numberOfLines={1}>{p.name}</Text>
                  {on ? <Ionicons name="checkmark" size={18} color={t.accent} /> : null}
                </PressableScale>
              );
            })}
          </View>
        ))}
        <Text style={[styles.muted, { color: t.colors.textTertiary }]}>Only people who use the Task Manager are listed. Superusers are under "Your manager".</Text>
      </Card>

      {/* 2. What */}
      <Card style={{ gap: 12 }}>
        <View style={[styles.wrap, { alignItems: 'center' }]}>
          <Text style={[styles.h, { color: t.colors.textPrimary }]}>{person ? `What · to ${person.name}` : 'What'}</Text>
          {person ? <Badge hue="violet" label={person.department} /> : null}
        </View>
        {!person ? (
          <Text style={[styles.muted, { color: t.colors.textTertiary }]}>Choose a person first.</Text>
        ) : (
          <>
            <View style={{ gap: 6 }}>
              {KINDS.map((k) => {
                const on = kind === k.id;
                const off = k.id === 'support' && supportOff;
                return (
                  <PressableScale
                    key={k.id}
                    haptic="select"
                    disabled={off}
                    onPress={() => setKind(k.id)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on, disabled: off }}
                    style={[styles.kind, { borderColor: on ? t.hue('indigo').border : t.colors.border, backgroundColor: on ? t.hue('indigo').bg : 'transparent' }]}
                  >
                    <Text style={[styles.rowTitle, { color: t.colors.textPrimary }]}>{k.label}</Text>
                    <Text style={[styles.rowSub, { color: t.colors.textTertiary }]}>
                      {off ? 'Available after the latest database update.' : k.hint(firstName(person.name))}
                    </Text>
                  </PressableScale>
                );
              })}
            </View>
            <Field
              label="Task"
              value={title}
              onChangeText={(v) => {
                setTitle(v);
                setDuplicate(null);
              }}
              maxLength={200}
              multiline
            />
            <Field label="Note (optional)" value={details} onChangeText={setDetails} maxLength={1000} multiline />
            <View style={{ gap: 8 }}>
              <SectionLabel>{dueDates && kind !== 'support' ? 'Due by (optional)' : 'Needed by (optional)'}</SectionLabel>
              <View style={styles.wrap}>
                <Pill label="No date" on={!neededBy} onPress={() => { setNeededBy(''); setDueTime(''); }} />
                <Pill label="Pick a date" on={!!neededBy} onPress={() => setNeededBy(neededBy || todayIST())} />
              </View>
              {neededBy ? (
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <DateField value={neededBy} min={todayIST()} max={shiftDay(todayIST(), 365)} onChange={setNeededBy} />
                  {dueDates && kind !== 'support' ? <TimeField value={dueTime} allowClear onChange={setDueTime} /> : null}
                </View>
              ) : null}
            </View>
            <View style={{ gap: 8 }}>
              <SectionLabel
                right={
                  <PressableScale onPress={() => void addFile()} accessibilityRole="button" accessibilityLabel="Attach a document or photo">
                    <Text style={[styles.link, { color: t.accent }]}>+ Attach</Text>
                  </PressableScale>
                }
              >
                Files (optional)
              </SectionLabel>
              {files.map((f, i) => (
                <View key={`${f.name}-${i}`} style={[styles.listRow, { borderColor: t.colors.border }]}>
                  <Ionicons name="document-text-outline" size={16} color={t.accent} />
                  <Text style={[styles.rowSub, { flex: 1, color: t.colors.textPrimary }]} numberOfLines={1}>{f.name}</Text>
                  <Text style={[styles.rowSub, { color: t.colors.textTertiary }]}>{fileSizeLabel(f.size)}</Text>
                  <PressableScale onPress={() => setFiles((l) => l.filter((_, j) => j !== i))} accessibilityLabel={`Remove ${f.name}`} style={styles.iconBtn}>
                    <Ionicons name="close" size={16} color={t.colors.textTertiary} />
                  </PressableScale>
                </View>
              ))}
            </View>
            {duplicate ? (
              <View style={{ gap: 8 }}>
                <Notice
                  hue="amber"
                  icon="warning-outline"
                  text={`${firstName(person.name)} already has a similar open task (since ${shortDate(duplicate.assignedDate)}). Nothing is sent yet.`}
                />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TButton label="Send anyway" style={{ flex: 1 }} onPress={() => void doSend(true)} busy={busy} disabled={busy} />
                  <TButton label="Go back" kind="secondary" style={{ flex: 1 }} onPress={() => setDuplicate(null)} />
                </View>
              </View>
            ) : null}
            <PressableScale haptic="select" onPress={() => setShowPreview((v) => !v)} accessibilityRole="button" style={styles.previewToggle}>
              <Ionicons name="eye-outline" size={16} color={t.colors.textSecondary} />
              <Text style={[styles.link, { color: t.colors.textSecondary }]}>{showPreview ? 'Hide the WhatsApp message' : 'Preview the WhatsApp message'}</Text>
            </PressableScale>
            {showPreview ? (
              <View style={[styles.bubble, { backgroundColor: t.hue('emerald').bg, borderColor: t.hue('emerald').border }]}>
                <Text style={[styles.bubbleText, { color: t.colors.textPrimary }]}>{preview}</Text>
              </View>
            ) : null}
            {!duplicate ? (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TButton label={`Send to ${firstName(person.name)}`} icon="paper-plane" style={{ flex: 1 }} onPress={() => void doSend()} busy={busy} disabled={busy || !title.trim()} />
                <TButton label="Clear" kind="secondary" onPress={clear} disabled={busy} />
              </View>
            ) : null}
          </>
        )}
      </Card>

      {/* 3 + 4. Tracking */}
      <SentList sent={data.sent} />
      <IncomingList />
    </View>
  );
}

function SentList({ sent }: { sent: CollabSent[] }) {
  const t = useTaskTheme();
  const mutation = useCollabMutation();
  const invalidate = useInvalidateTasks();
  const [busy, setBusy] = useState<string | null>(null);
  const open = sent.filter((s) => s.canRemind);

  const doRemind = async (ids: string[], key: string) => {
    if (busy) return;
    setBusy(key);
    try {
      const r = (await mutation.mutateAsync({ action: 'remind', body: { taskIds: ids } })) as {
        reminded?: Array<{ name: string; count: number }>;
        skipped?: Array<{ title: string; why: string }>;
      };
      const names = (r.reminded || []).map((x) => x.name).join(', ');
      if (names) toast.success(`Reminder sent to ${names}.`);
      else toast.warning(`No reminder was sent${r.skipped?.[0] ? ` (${r.skipped[0].why})` : ''}.`);
      invalidate();
    } catch (err) {
      toast.error(taskErrorMessage(err, 'Could not send the reminder.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card style={{ gap: 8 }}>
      <Text style={[styles.h, { color: t.colors.textPrimary }]}>Waiting on other teams · {sent.length}</Text>
      {sent.length === 0 ? <Text style={[styles.muted, { color: t.colors.textTertiary }]}>Nothing sent to other teams yet.</Text> : null}
      {sent.map((s) => (
        <View key={`${s.kind}-${s.id}`} style={[styles.listRow, { borderColor: t.colors.border }]}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.rowTitle, { color: t.colors.textPrimary }]} numberOfLines={2}>{s.title}</Text>
            <Text style={[styles.rowSub, { color: t.colors.textTertiary }]} numberOfLines={1}>
              {firstName(s.toName)} · {s.department}{s.supportRequest ? ' · support request' : ''} · {shortDate(String(s.since).slice(0, 10))}
            </Text>
            {s.reason ? <Text style={[styles.rowSub, { color: t.danger }]}>"{s.reason}"</Text> : null}
          </View>
          <Badge hue={SENT_STATUS[s.status]?.hue ?? 'zinc'} label={SENT_STATUS[s.status]?.label ?? s.status} />
          {s.canRemind ? (
            <PressableScale
              onPress={() => void doRemind([s.id], s.id)}
              disabled={!!busy}
              accessibilityLabel={`Remind ${s.toName} about ${s.title}`}
              style={[styles.iconBtn, { backgroundColor: t.hue('indigo').bg }]}
            >
              <Ionicons name={busy === s.id ? 'hourglass-outline' : 'notifications-outline'} size={16} color={t.hue('indigo').text} />
            </PressableScale>
          ) : null}
        </View>
      ))}
      {open.length > 1 ? (
        <TButton label="Remind about open ones" kind="secondary" icon="notifications-outline" small onPress={() => void doRemind(open.map((s) => s.id), 'all')} busy={busy === 'all'} disabled={!!busy} />
      ) : null}
    </Card>
  );
}

// ===============================================================================================================
// Asked of you (incoming support requests)
// ===============================================================================================================

/** Support requests other teams sent me: Accept, or "Can't" with an optional reason. `compact` = no card, nothing when empty. */
export function IncomingList({ compact = false }: { compact?: boolean }) {
  const t = useTaskTheme();
  const collab = useCollabQuery();
  const mutation = useCollabMutation();
  const invalidate = useInvalidateTasks();
  const [declining, setDeclining] = useState<CollabIncoming | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const busyRef = useRef(false);
  const incoming = collab.data?.incoming ?? [];

  if (compact && incoming.length === 0) return null;

  const answer = async (r: CollabIncoming, accept: boolean) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(r.id);
    try {
      await mutation.mutateAsync({ action: 'respond', body: { requestId: r.id, accept, ...(accept ? {} : { reason: reason.trim() || undefined }) } });
      toast.success(accept ? 'Accepted. It is on your list now.' : 'Sent your reason back.');
      setDeclining(null);
      setReason('');
      invalidate();
    } catch (err) {
      toast.error(taskErrorMessage(err, 'Could not send your answer.'));
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const orange = t.hue('orange');
  const list = (
    <View style={{ gap: 8 }}>
      {incoming.map((r) => (
        <View key={r.id} style={[styles.incoming, { backgroundColor: orange.bg, borderColor: orange.border }]}>
          <View style={[styles.incomingBar, { backgroundColor: orange.bar }]} />
          <Text style={[styles.rowTitle, { color: t.colors.textPrimary }]}>{r.title}</Text>
          {r.description ? <Text style={[styles.rowSub, { color: t.colors.textSecondary }]} numberOfLines={3}>{r.description}</Text> : null}
          <View style={[styles.wrap, { marginTop: 6 }]}>
            <Badge hue="orange" label={`Support request · from ${firstName(r.fromName)} (${r.fromDepartment})`} />
            {r.neededBy ? <Badge hue="zinc" label={`Needed by ${shortDate(r.neededBy)}`} /> : null}
          </View>
          <View style={[styles.incomingActions, { borderTopColor: orange.border }]}>
            <TButton label="Accept" kind="success" icon="checkmark" small onPress={() => void answer(r, true)} busy={busy === r.id && !declining} disabled={!!busy} />
            <TButton label="Can't" kind="secondary" small onPress={() => { setReason(''); setDeclining(r); }} disabled={!!busy} />
          </View>
        </View>
      ))}
    </View>
  );

  return (
    <>
      {compact ? (
        list
      ) : (
        <Card style={{ gap: 8 }}>
          <Text style={[styles.h, { color: t.colors.textPrimary }]}>Asked of you · {incoming.length}</Text>
          {incoming.length === 0 ? <Text style={[styles.muted, { color: t.colors.textTertiary }]}>No requests from other teams.</Text> : list}
        </Card>
      )}
      <AppSheet
        visible={!!declining}
        onClose={() => setDeclining(null)}
        title="Can't take it"
        subtitle={declining ? declining.title : undefined}
        footer={
          <TButton
            label="Send"
            kind="danger"
            onPress={() => { if (declining) void answer(declining, false); }}
            busy={!!declining && busy === declining.id}
            disabled={!!busy}
          />
        }
      >
        <Field
          label={`Reason (optional, sent to ${declining ? firstName(declining.fromName) : 'them'})`}
          value={reason}
          onChangeText={setReason}
          maxLength={300}
          multiline
        />
      </AppSheet>
    </>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: 16, paddingBottom: 120, paddingTop: 4, gap: 14 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  h: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  body: { fontFamily: 'Urbanist-SemiBold', fontSize: 14, flexShrink: 1 },
  muted: { fontFamily: 'Urbanist-SemiBold', fontSize: 12, lineHeight: 17 },
  link: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 12, padding: 10, minHeight: 48 },
  rowTitle: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  rowSub: { fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
  iconBtn: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  bubble: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 12 },
  bubbleText: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 19 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, padding: 10 },
  personRow: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 12, paddingHorizontal: 8, minHeight: 44 },
  kind: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 2 },
  previewToggle: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', minHeight: 36 },
  incoming: { borderRadius: 14, borderWidth: 1, padding: 12, paddingLeft: 16, overflow: 'hidden' },
  incomingBar: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4 },
  incomingActions: { flexDirection: 'row', gap: 8, marginTop: 10, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
});
