/**
 * Small task sheets used by the board and the task screen:
 *   EditTaskSheet  — name, start date, person, due (web TaskView EditTaskForm, TM11; giver or superuser)
 *   GiveToSheet    — give to one or more people with a note and optional due (TM13 / TaskView "Give to")
 *   PendingOnSheet — "Pending on…" a colleague (TM16)
 *   TextSheet      — one text box: add note, add remark (tells the giver), edit a note (TM15)
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import AppSheet from '@/components/ui/AppSheet';
import PressableScale from '@/components/ui/PressableScale';
import type { WAssignable, WTask } from '@/services/taskManagerService';
import { useTaskTheme } from './theme';
import { Avatar, Field, Notice, PersonChips, SectionLabel, TButton } from './ui';
import { DateField, DuePicker } from './pickers';
import { useTaskActions } from './useTaskManager';
import { dueBody, dueValueOf, firstName, todayIST, type DueValue } from './format';

// ---------------------------------------------------------------------------------------------------------------

/** Keeps the last non-null value so a sheet keeps its content while it animates out. */
function useLast<T>(value: T | null): T | null {
  const ref = useRef<T | null>(value);
  if (value) ref.current = value;
  return ref.current;
}

export function EditTaskSheet({ task: openTask, people, dueDates, onClose, onMovedAway }: {
  task: WTask | null;
  people: WAssignable[];
  dueDates: boolean;
  onClose: () => void;
  /** Called when the task was given to someone else (it leaves this list). */
  onMovedAway?: () => void;
}) {
  const t = useTaskTheme();
  const act = useTaskActions();
  const task = useLast(openTask);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [person, setPerson] = useState('');
  const [due, setDue] = useState<DueValue | null>(null);
  const [busy, setBusy] = useState(false);
  const guard = useRef(false);

  useEffect(() => {
    if (!task) return;
    setTitle(task.title);
    setDate(task.assignedDate);
    setPerson(task.ownerId);
    setDue(dueValueOf(task.due));
    setBusy(false);
    guard.current = false;
  }, [openTask]);

  if (!task) return null;

  // The holder may not be in the list (e.g. a superuser editing); keep them as the first choice.
  const options = people.some((p) => p.userId === task.ownerId) ? people : [{ userId: task.ownerId, name: task.ownerName, isMe: false }, ...people];
  const moving = person !== task.ownerId;
  const titleError = !title.trim() ? 'The task needs a name.' : null;
  const dueError = dueDates && due && due.date < date ? 'The due date cannot be before the start date.' : null;

  const save = async () => {
    if (titleError || dueError || guard.current) return;
    guard.current = true;
    setBusy(true);
    const before = dueValueOf(task.due);
    const dueChanged = dueDates && `${before?.date ?? ''}${before?.time ?? ''}` !== `${due?.date ?? ''}${due?.time ?? ''}`;
    const ok = await act.editTask(task.id, {
      title: title.trim() !== task.title ? title.trim() : undefined,
      date: date !== task.assignedDate ? date : undefined,
      targetUserId: moving ? person : undefined,
      ...(dueChanged ? dueBody(due, true) : {}),
    });
    guard.current = false;
    setBusy(false);
    if (ok) {
      onClose();
      if (moving) onMovedAway?.();
    }
  };

  return (
    <AppSheet
      visible={!!openTask}
      onClose={onClose}
      dismissible={!busy}
      title="Edit task"
      height="90%"
      footer={<TButton label="Save changes" busy={busy} disabled={!!titleError || !!dueError} onPress={save} />}
    >
      <View style={{ gap: 16 }}>
        <Field label="Task" value={title} onChangeText={setTitle} maxLength={200} multiline error={titleError} />
        <DateField label={dueDates ? 'Start date' : 'Date'} value={date || task.assignedDate} onChange={setDate} />
        <View style={{ gap: 8 }}>
          <SectionLabel>Assigned to</SectionLabel>
          {task.status === 'completed' ? (
            <Text style={{ color: t.colors.textSecondary, fontFamily: 'Urbanist-Regular', fontSize: 13 }}>A finished task stays with {task.ownerName}.</Text>
          ) : (
            <PersonChips people={options} selected={[person]} onToggle={(id) => setPerson(id)} meLabel="Me" />
          )}
        </View>
        {dueDates ? <DuePicker start={date || task.assignedDate} value={due} onChange={setDue} /> : null}
        {dueError ? <Text style={{ color: t.danger, fontFamily: 'Urbanist-SemiBold', fontSize: 12 }}>{dueError}</Text> : null}
        {moving ? (
          <Notice
            hue="zinc"
            text={`${firstName(options.find((p) => p.userId === person)?.name || '')} gets this task and is told about it; it leaves ${firstName(task.ownerName)}'s list.`}
          />
        ) : null}
      </View>
    </AppSheet>
  );
}

// ---------------------------------------------------------------------------------------------------------------

export function GiveToSheet({ task, people, dueDates, onClose, onGiven }: {
  task: WTask | null;
  people: WAssignable[];
  dueDates: boolean;
  onClose: () => void;
  onGiven?: () => void;
}) {
  const t = useTaskTheme();
  const act = useTaskActions();
  const [picked, setPicked] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [due, setDue] = useState<DueValue | null>(null);
  const [busy, setBusy] = useState(false);
  const guard = useRef(false);

  useEffect(() => {
    if (!task) return;
    setPicked([]);
    setNote('');
    setDue(null);
    setBusy(false);
    guard.current = false;
  }, [task]);

  const today = todayIST();
  const start = task && task.assignedDate > today ? task.assignedDate : today;
  const chosen = people.filter((p) => picked.includes(p.userId));
  const label = chosen.length === 0 ? 'Give' : chosen.length === 1 ? `Give to ${firstName(chosen[0].name)}` : `Give to ${chosen.length} people`;
  const hint = chosen.length === 0
    ? 'Choose who gets it first.'
    : chosen.length === 1
      ? `It moves to ${firstName(chosen[0].name)}'s list${note.trim() ? ', with your note' : ''}.`
      : `Each person gets their own copy${note.trim() ? ' with your note' : ''}, and it leaves your list.`;

  const give = async () => {
    if (!task || !chosen.length || guard.current) return;
    guard.current = true;
    setBusy(true);
    const ok = await act.giveMany(task, chosen, note.trim(), dueDates && due ? dueBody(due) : undefined);
    guard.current = false;
    setBusy(false);
    if (ok) {
      onClose();
      onGiven?.();
    }
  };

  return (
    <AppSheet
      visible={!!task}
      onClose={onClose}
      dismissible={!busy}
      title="Give to"
      subtitle={task?.title}
      height="85%"
      footer={<TButton label={label} icon="send" busy={busy} disabled={!chosen.length} onPress={give} />}
    >
      <View style={{ gap: 16 }}>
        <View style={{ gap: 8 }}>
          <SectionLabel>Pick one or more people</SectionLabel>
          <PersonChips people={people} selected={picked} onToggle={(id) => setPicked((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]))} />
        </View>
        <Field label="Note (optional)" value={note} onChangeText={setNote} maxLength={300} multiline />
        {dueDates ? <DuePicker start={start} value={due} onChange={setDue} /> : null}
        <Text style={{ color: t.colors.textSecondary, fontFamily: 'Urbanist-SemiBold', fontSize: 13 }}>{hint}</Text>
      </View>
    </AppSheet>
  );
}

// ---------------------------------------------------------------------------------------------------------------

export function PendingOnSheet({ task, people, onClose }: {
  task: WTask | null;
  people: Array<{ userId: string; name: string }>;
  onClose: () => void;
}) {
  const t = useTaskTheme();
  const act = useTaskActions();
  const [busy, setBusy] = useState<string | null>(null);
  const guard = useRef(false);

  const flag = async (p: { userId: string; name: string }) => {
    if (!task || guard.current) return;
    guard.current = true;
    setBusy(p.userId);
    const ok = await act.flagDependency(task.id, p.userId, firstName(p.name));
    guard.current = false;
    setBusy(null);
    if (ok) onClose();
  };

  return (
    <AppSheet visible={!!task} onClose={onClose} title="Pending on…" subtitle={task ? `"${task.title}" is waiting on someone` : undefined}>
      <View style={{ gap: 8 }}>
        <Text style={{ color: t.colors.textSecondary, fontFamily: 'Urbanist-Regular', fontSize: 13, marginBottom: 4 }}>
          They are told the task is waiting on them. It stays on your list. At most once an hour.
        </Text>
        {people.length === 0 ? (
          <Text style={{ color: t.colors.textTertiary, fontFamily: 'Urbanist-Regular', fontSize: 13 }}>Nobody in your team to tell.</Text>
        ) : (
          people.map((p) => (
            <PressableScale
              key={p.userId}
              onPress={() => flag(p)}
              disabled={!!busy}
              accessibilityLabel={`Tell ${p.name}`}
              style={[styles.personRow, { borderColor: t.colors.border, backgroundColor: t.colors.surface }]}
            >
              <Avatar name={p.name} size={28} />
              <Text style={[styles.personName, { color: t.colors.textPrimary }]}>{p.name}</Text>
              <Text style={{ color: t.accent, fontFamily: 'Urbanist-Bold', fontSize: 13 }}>{busy === p.userId ? 'Sending…' : 'Tell'}</Text>
            </PressableScale>
          ))
        )}
      </View>
    </AppSheet>
  );
}

// ---------------------------------------------------------------------------------------------------------------

export function TextSheet({ visible, title, subtitle, label, initial = '', maxLength = 300, saveLabel = 'Save', hint, onClose, onSave }: {
  visible: boolean;
  title: string;
  subtitle?: string;
  label: string;
  initial?: string;
  maxLength?: number;
  saveLabel?: string;
  hint?: string;
  onClose: () => void;
  onSave: (text: string) => Promise<boolean>;
}) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const guard = useRef(false);

  useEffect(() => {
    if (visible) {
      setText(initial);
      setBusy(false);
      guard.current = false;
    }
  }, [visible, initial]);

  const save = async () => {
    if (!text.trim() || guard.current) return;
    guard.current = true;
    setBusy(true);
    const ok = await onSave(text.trim());
    guard.current = false;
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <AppSheet
      visible={visible}
      onClose={onClose}
      dismissible={!busy}
      title={title}
      subtitle={subtitle}
      footer={<TButton label={saveLabel} busy={busy} disabled={!text.trim()} onPress={save} />}
    >
      <Field label={label} value={text} onChangeText={setText} maxLength={maxLength} multiline autoFocus hint={hint} />
    </AppSheet>
  );
}

const styles = StyleSheet.create({
  personRow: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, minHeight: 52 },
  personName: { flex: 1, fontFamily: 'Urbanist-Bold', fontSize: 15 },
});
