/**
 * "New task" / "Follow-up task" sheet (web TaskDialog, TM9). People as faces (me first, multi-select: each gets their
 * own copy), title 1-200, details ≤1000, start date, optional due date + time (team switch), up to 5 files, and the
 * duplicate alert before anything is saved.
 *
 *   <TaskFormSheet visible={open} assignable={ok.assignable} defaultTarget={id} date={today}
 *     followUp={{ id, title }} dueDates={ok.features?.dueDates === true} onClose={close} />
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AppSheet from '@/components/ui/AppSheet';
import PressableScale from '@/components/ui/PressableScale';
import { toast } from '@/lib/toast';
import type { PickedTaskFile, WAssignable, WDuplicate } from '@/services/taskManagerService';
import { useTaskTheme } from './theme';
import { Field, Notice, PersonChips, SectionLabel, TButton } from './ui';
import { DateField, DuePicker } from './pickers';
import { chooseAndPickTaskFile } from './pickFiles';
import { useTaskActions } from './useTaskManager';
import { dueBody, fileSizeLabel, firstName, shortDate, type DueValue } from './format';

const MAX_FILES = 5;

export default function TaskFormSheet({ visible, assignable, defaultTarget, date, followUp, dueDates, onClose }: {
  visible: boolean;
  assignable: WAssignable[];
  defaultTarget?: string | null;
  date: string;
  followUp?: { id: string; title: string } | null;
  dueDates?: boolean;
  onClose: () => void;
}) {
  const t = useTaskTheme();
  const act = useTaskActions();
  const [targets, setTargets] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [when, setWhen] = useState(date);
  const [due, setDue] = useState<DueValue | null>(null);
  const [files, setFiles] = useState<PickedTaskFile[]>([]);
  const [busy, setBusy] = useState(false);
  const [duplicates, setDuplicates] = useState<WDuplicate[] | null>(null);
  const [triedSubmit, setTriedSubmit] = useState(false);
  const guard = useRef(false);

  // Reset each time it opens
  useEffect(() => {
    if (!visible) return;
    const preset = defaultTarget && assignable.some((a) => a.userId === defaultTarget) ? defaultTarget : null;
    const first = preset || assignable.find((a) => a.isMe)?.userId || assignable[0]?.userId;
    setTargets(first ? [first] : []);
    setTitle('');
    setDescription('');
    setWhen(date);
    setDue(null);
    setFiles([]);
    setBusy(false);
    setDuplicates(null);
    setTriedSubmit(false);
    guard.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const nameOf = (id: string) => {
    const a = assignable.find((x) => x.userId === id);
    return a ? (a.isMe ? 'you' : firstName(a.name)) : 'someone';
  };
  const toggle = (id: string) => setTargets((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));

  const save = async (forUserIds: string[]) => {
    if (!forUserIds.length || guard.current) return;
    guard.current = true;
    setBusy(true);
    const ok = await act.addTasks({
      targetUserIds: forUserIds,
      title: title.trim(),
      description: description.trim() || undefined,
      date: when,
      followUpOf: followUp?.id ?? null,
      files,
      ...(dueDates ? dueBody(due) : {}),
    });
    guard.current = false;
    setBusy(false);
    if (ok) onClose();
  };

  const titleError = !title.trim() ? 'Write what needs to be done.' : null;
  const dueError = dueDates && due && due.date < when ? 'The due date cannot be before the start date.' : null;

  const submit = async () => {
    setTriedSubmit(true);
    if (titleError || dueError || targets.length === 0 || guard.current) return;
    guard.current = true;
    setBusy(true);
    const found = await act.checkDuplicates(targets, title.trim());
    guard.current = false;
    setBusy(false);
    if (found.length) {
      setDuplicates(found);
      return;
    }
    await save(targets);
  };

  const addFile = async () => {
    if (files.length >= MAX_FILES) {
      toast.info(`At most ${MAX_FILES} files`);
      return;
    }
    try {
      const f = await chooseAndPickTaskFile();
      if (f) setFiles((list) => [...list, f].slice(0, MAX_FILES));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not attach the file.');
    }
  };

  const clashIds = new Set<string>((duplicates || []).map((d) => d.userId));
  const clear = targets.filter((id) => !clashIds.has(id));
  const giveLabel = targets.length > 1 ? `Give to ${targets.length} people` : targets[0] && !assignable.find((a) => a.userId === targets[0])?.isMe ? `Give to ${nameOf(targets[0])}` : 'Add task';

  return (
    <AppSheet
      visible={visible}
      onClose={onClose}
      dismissible={!busy}
      title={followUp ? 'Follow-up task' : 'New task'}
      height="92%"
      footer={
        duplicates ? (
          <View style={{ gap: 8 }}>
            {clear.length > 0 ? <TButton label={`Add for ${clear.map(nameOf).join(', ')} only`} busy={busy} onPress={() => save(clear)} /> : null}
            <TButton kind="secondary" label={targets.length === 1 ? 'Add anyway' : 'Add for everyone anyway'} busy={busy && clear.length === 0} disabled={busy} onPress={() => save(targets)} />
            <TButton kind="ghost" label="Go back" disabled={busy} onPress={() => setDuplicates(null)} />
          </View>
        ) : (
          <TButton label={giveLabel} icon="checkmark" busy={busy} disabled={targets.length === 0} onPress={submit} />
        )
      }
    >
      {duplicates ? (
        <View style={{ gap: 12 }}>
          <Notice
            hue="amber"
            icon="warning-outline"
            text={`${duplicates.length === 1 ? `${firstName(duplicates[0].name)} already has a similar open task` : 'Some people already have a similar open task'}. Nothing is saved yet.`}
          />
          {duplicates.map((d) => (
            <View key={d.userId} style={[styles.dupe, { borderColor: t.colors.border, backgroundColor: t.colors.surface }]}>
              <Text style={[styles.dupeName, { color: t.colors.textSecondary }]}>{d.name}</Text>
              <Text style={[styles.dupeTitle, { color: t.colors.textPrimary }]}>{d.title ?? 'A similar task is already open.'}</Text>
              <Text style={[styles.dupeSub, { color: t.colors.textTertiary }]}>Open since {shortDate(d.assignedDate)}</Text>
            </View>
          ))}
        </View>
      ) : (
        <View style={{ gap: 16 }}>
          {followUp ? <Notice hue="sky" icon="return-down-forward" text={`Follow-up of "${followUp.title}"`} /> : null}
          {assignable.length > 1 ? (
            <View style={{ gap: 8 }}>
              <SectionLabel>{targets.length > 1 ? `For · ${targets.length} people, each gets their own copy` : 'For'}</SectionLabel>
              <PersonChips people={assignable} selected={targets} onToggle={toggle} />
              {triedSubmit && targets.length === 0 ? <Text style={{ color: t.danger, fontFamily: 'Urbanist-SemiBold', fontSize: 12 }}>Choose who this task is for.</Text> : null}
            </View>
          ) : null}
          <Field
            label="Task"
            value={title}
            onChangeText={setTitle}
            maxLength={200}
            multiline
            placeholder="What needs to be done?"
            error={triedSubmit ? titleError : null}
            autoFocus
          />
          <Field label="Details (optional)" value={description} onChangeText={setDescription} maxLength={1000} multiline placeholder="Anything that helps" />
          <DateField label={dueDates ? 'Start date' : 'Date'} value={when} onChange={(d) => { setWhen(d); if (due && due.date < d) setDue({ ...due, date: d }); }} />
          {dueDates ? <DuePicker start={when} value={due} onChange={setDue} /> : null}
          {dueError ? <Text style={{ color: t.danger, fontFamily: 'Urbanist-SemiBold', fontSize: 12 }}>{dueError}</Text> : null}

          <View style={{ gap: 8 }}>
            <SectionLabel
              right={
                <PressableScale onPress={addFile} accessibilityLabel="Attach a file" style={styles.attach}>
                  <Ionicons name="attach" size={16} color={t.accent} />
                  <Text style={[styles.attachText, { color: t.accent }]}>Attach</Text>
                </PressableScale>
              }
            >
              Files (optional)
            </SectionLabel>
            {files.length === 0 ? (
              <Text style={[styles.muted, { color: t.colors.textTertiary }]}>PDF, photo, Word or Excel, up to 10 MB each, at most {MAX_FILES}. Every copy gets them.</Text>
            ) : (
              files.map((f, i) => (
                <View key={`${f.uri}-${i}`} style={[styles.fileRow, { borderColor: t.colors.border }]}>
                  <Ionicons name="document-text-outline" size={16} color={t.accent} />
                  <Text style={[styles.fileName, { color: t.colors.textPrimary }]} numberOfLines={1}>{f.name}</Text>
                  {f.size ? <Text style={[styles.muted, { color: t.colors.textTertiary }]}>{fileSizeLabel(f.size)}</Text> : null}
                  <PressableScale onPress={() => setFiles((list) => list.filter((_, j) => j !== i))} accessibilityLabel={`Remove ${f.name}`} style={{ padding: 6 }}>
                    <Ionicons name="close" size={16} color={t.colors.textTertiary} />
                  </PressableScale>
                </View>
              ))
            )}
          </View>
        </View>
      )}
    </AppSheet>
  );
}

const styles = StyleSheet.create({
  dupe: { borderWidth: 1, borderRadius: 14, padding: 12 },
  dupeName: { fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 1, textTransform: 'uppercase' },
  dupeTitle: { fontFamily: 'Urbanist-Bold', fontSize: 14, marginTop: 4 },
  dupeSub: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 2 },
  attach: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4, paddingHorizontal: 6 },
  attachText: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  muted: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingLeft: 10, minHeight: 42 },
  fileName: { flex: 1, fontFamily: 'Urbanist-Bold', fontSize: 13 },
});
