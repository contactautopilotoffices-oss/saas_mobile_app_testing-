/**
 * WhatsApp notification rules (web NotificationsView, Port-simplified).
 *  - scope 'department': the team's schedule + carry-forward days (department → Notifications tab)
 *  - scope 'personal'  : a superuser's own messages (superuser → Alerts tab)
 * Rule cards: name, on/off, time (IST), weekdays, Preview (sample + who would get it), Send now (confirm), Delete
 * (confirm), Save. Read-only when the server says canEdit=false. The server checks every rule again.
 *
 *   <RulesView scope="department" department={ws.actor.departmentName ?? ''} />
 *   <RulesView scope="personal" />
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, RefreshControl, Alert, Switch } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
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
  type NotificationRule,
  type RulePreview,
  type RuleType,
  type RulesData,
  type SendNowResult,
} from '@/services/taskManagerService';
import { useTaskTheme } from './theme';
import { Badge, Card, Field, Notice, Pill, SectionLabel, TButton } from './ui';
import { TimeField } from './pickers';
import { tmKeys, useTmUserId } from './useTaskManager';

const MAX_CARRY_DAYS = 30;

const TYPES: Array<{ id: RuleType; label: string; time: string; blurb: string; icon: keyof typeof Ionicons.glyphMap }> = [
  { id: 'morning_digest', label: 'Morning list', time: '09:00', blurb: 'Everyone gets their tasks for the day.', icon: 'sunny-outline' },
  { id: 'pending_reminder', label: 'Midday reminder', time: '14:30', blurb: 'Only people with unfinished tasks. Managers also get team progress if anything is pending.', icon: 'time-outline' },
  { id: 'eod_summary', label: 'Evening summary', time: '18:30', blurb: 'What got done and what carries over. Managers also get a team summary.', icon: 'moon-outline' },
  { id: 'overdue_alert', label: 'Overdue alert', time: '10:00', blurb: 'Only people with tasks overdue from earlier days.', icon: 'warning-outline' },
];
const typeOf = (x: RuleType) => TYPES.find((y) => y.id === x) ?? TYPES[0];

const DAYS: Array<{ n: number; short: string; long: string }> = [
  { n: 1, short: 'Mon', long: 'Monday' }, { n: 2, short: 'Tue', long: 'Tuesday' }, { n: 3, short: 'Wed', long: 'Wednesday' },
  { n: 4, short: 'Thu', long: 'Thursday' }, { n: 5, short: 'Fri', long: 'Friday' }, { n: 6, short: 'Sat', long: 'Saturday' }, { n: 0, short: 'Sun', long: 'Sunday' },
];

interface Draft {
  key: string;
  id?: string;
  name: string;
  ruleType: RuleType;
  targetTimeIST: string;
  daysOfWeek: number[];
  enabled: boolean;
  lastRunSummary?: string | null;
}

const fromServer = (r: NotificationRule): Draft => ({
  key: r.id,
  id: r.id,
  name: r.name,
  ruleType: r.ruleType,
  targetTimeIST: r.targetTimeIST,
  daysOfWeek: r.daysOfWeek || [],
  enabled: r.enabled !== false,
  lastRunSummary: typeof r.lastRunSummary === 'string' ? r.lastRunSummary : null,
});

/** Same as web: custom wording was retired, so saving always sends the standard wording. */
const toPayload = (d: Draft) => ({
  id: d.id,
  name: d.name,
  ruleType: d.ruleType,
  targetTimeIST: d.targetTimeIST,
  daysOfWeek: d.daysOfWeek,
  enabled: d.enabled,
  customTemplate: { headerGreeting: '', customMessage: '', footerInstruction: '', includeQuickReplies: true },
});
const signature = (d: Draft) => JSON.stringify(toPayload(d));

type RulesVars = { action: 'save' | 'delete' | 'send_now' | 'save_carry_forward' | 'preview'; body: Record<string, unknown> };

export default function RulesView({ scope, department = '' }: { scope: 'department' | 'personal'; department?: string }) {
  const t = useTaskTheme();
  const uid = useTmUserId();
  const personal = scope === 'personal';
  const q = useServerQuery<RulesData>(
    tmKeys.rules(uid, scope, personal ? '' : department),
    () => (personal ? api.personalRules() : api.departmentRules(department || undefined)),
    { enabled: !!uid, staleTime: 60_000, retry: 0 },
  );
  const mutation = useServerMutation<Record<string, unknown>, RulesVars>((v) =>
    api.rulesAction(scope, v.action, personal ? v.body : { department: department || undefined, ...v.body }),
  );
  const { refreshing, onRefresh } = usePullToRefresh(q.refetch);

  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [baselines, setBaselines] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const busyRef = useRef(false);
  const newCounter = useRef(0);
  const [previewFor, setPreviewFor] = useState<Draft | null>(null);

  // Load server rules into editable drafts; keep unsaved new ones.
  useEffect(() => {
    if (!q.data) return;
    const list = q.data.rules.map(fromServer);
    setDrafts((prev) => [...list, ...prev.filter((d) => !d.id)]);
    setBaselines(Object.fromEntries(list.map((d) => [d.key, signature(d)])));
  }, [q.data]);

  const data = q.data;
  const canEdit = !!data?.canEdit;

  const guard = async (key: string, fn: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyKey(key);
    try {
      await fn();
    } finally {
      busyRef.current = false;
      setBusyKey(null);
    }
  };

  const save = (d: Draft) =>
    guard(d.key, async () => {
      if (!d.daysOfWeek.length) {
        toast.warning('Choose at least one day.');
        return;
      }
      if (!d.name.trim()) {
        toast.warning('Give the notification a name.');
        return;
      }
      try {
        const r = (await mutation.mutateAsync({ action: 'save', body: { rule: toPayload({ ...d, name: d.name.trim() }) } })) as { rule?: NotificationRule };
        if (r.rule) {
          const saved = fromServer(r.rule);
          setDrafts((prev) => prev.map((x) => (x.key === d.key ? saved : x)));
          setBaselines((b) => ({ ...b, [saved.key]: signature(saved) }));
        }
        toast.success('Saved');
        q.refetch();
      } catch (err) {
        toast.error(taskErrorMessage(err, 'Could not save.'));
      }
    });

  const remove = (d: Draft) => {
    if (!d.id) {
      setDrafts((prev) => prev.filter((x) => x.key !== d.key));
      return;
    }
    haptics.warning();
    Alert.alert('Delete this notification?', `"${d.name}" will stop going out.`, [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () =>
          void guard(d.key, async () => {
            try {
              await mutation.mutateAsync({ action: 'delete', body: { ruleId: d.id } });
              setDrafts((prev) => prev.filter((x) => x.key !== d.key));
              toast.success('Notification deleted');
              q.refetch();
            } catch (err) {
              toast.error(taskErrorMessage(err, 'Could not delete.'));
            }
          }),
      },
    ]);
  };

  const reportSend = (r: SendNowResult) => {
    if (r.blockedReason) toast.error(`Not sent: ${r.blockedReason}`);
    else if (r.pretend) toast.info(`Pretend Mode is on, so nothing was delivered.`, `It would have gone to ${r.sent} ${r.sent === 1 ? 'person' : 'people'}.`);
    else if (r.sent === 0) toast.info((r.skippedNoTasks ?? 0) > 0 ? 'Nothing to send: there are no tasks for this message.' : 'Nothing to send: nobody to message right now.');
    else toast.success(`Sent to ${r.sent} ${r.sent === 1 ? 'person' : 'people'}.`);
  };

  const sendNow = (d: Draft) =>
    guard(`send-${d.key}`, async () => {
      if (!d.id) return;
      let reach: number | null = null;
      if (!personal) {
        try {
          const p = (await mutation.mutateAsync({ action: 'preview', body: { rule: toPayload(d) } })) as unknown as RulePreview;
          reach = (p.audience || []).filter((a) => a.status === 'would_receive').length;
        } catch (err) {
          toast.error(taskErrorMessage(err, 'Could not check who would receive this.'));
          return;
        }
        if (reach === 0) {
          toast.info('Nobody would get this right now.');
          return;
        }
      }
      haptics.warning();
      Alert.alert(
        'Send now?',
        personal ? `"${d.name}" goes to you now.` : `"${d.name}" goes to ${reach} ${reach === 1 ? 'person' : 'people'} now.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Send now',
            onPress: () =>
              void guard(`send-${d.key}`, async () => {
                try {
                  const r = (await mutation.mutateAsync({ action: 'send_now', body: personal ? { ruleId: d.id } : { ruleId: d.id, confirm: true } })) as { result?: SendNowResult };
                  if (r.result) reportSend(r.result);
                  else toast.success('Sent');
                  q.refetch();
                } catch (err) {
                  toast.error(taskErrorMessage(err, 'Could not send.'));
                }
              }),
          },
        ],
      );
    });

  const addNew = (type: RuleType) => {
    const x = typeOf(type);
    newCounter.current += 1;
    setDrafts((prev) => [
      ...prev,
      { key: `new-${newCounter.current}`, name: x.label, ruleType: type, targetTimeIST: x.time, daysOfWeek: [1, 2, 3, 4, 5, 6], enabled: true },
    ]);
    setAdding(false);
  };

  if (q.isLoading && !data) return <LoadingState variant="cards" count={2} />;
  if (q.error && !data) {
    return <ErrorState message={taskErrorMessage(q.error, 'Could not load notifications.')} onRetry={() => q.refetch()} retrying={q.isFetching} />;
  }
  if (!data) return null;

  return (
    <ScrollView
      contentContainerStyle={styles.scroll}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.accent} />}
    >
      <Card style={styles.intro}>
        <View style={[styles.introIcon, { backgroundColor: t.hue('indigo').bg }]}>
          <Ionicons name="notifications-outline" size={20} color={t.hue('indigo').text} />
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={[styles.h, { color: t.colors.textPrimary }]}>
            {personal ? 'Your own WhatsApp notifications' : `WhatsApp notifications for ${data.departmentName || department || 'your team'}`}
          </Text>
          <Text style={[styles.muted, { color: t.colors.textSecondary }]}>
            {personal
              ? 'Choose when you get your own task messages. They go only to you, with the tasks assigned to you.'
              : 'Choose when your team gets its task messages.'}{' '}
            A message goes out within about 15 minutes of the time you pick.
          </Text>
        </View>
      </Card>

      {data.pretendMode ? <Notice hue="indigo" icon="checkmark-circle-outline" text="Messages are being simulated right now. Nothing is delivered to anyone yet." /> : null}
      {data.sandboxOn ? <Notice hue="amber" icon="flask-outline" text="The sandbox is on, so only the test number would really receive messages." /> : null}
      {!canEdit ? <Notice hue="amber" icon="lock-closed-outline" text="Your administrator manages these settings. You can see the schedule but not change it." /> : null}

      {!personal && data.carryForward ? (
        <CarryForwardCard
          value={data.carryForward}
          canEdit={canEdit}
          busy={busyKey === 'carry'}
          onSave={(v) =>
            guard('carry', async () => {
              try {
                await mutation.mutateAsync({ action: 'save_carry_forward', body: { carryForward: v } });
                toast.success('Saved');
                q.refetch();
              } catch (err) {
                toast.error(taskErrorMessage(err, 'Could not save.'));
              }
            })
          }
        />
      ) : null}

      {drafts.map((d) => (
        <RuleCard
          key={d.key}
          draft={d}
          dirty={!d.id || baselines[d.key] !== signature(d)}
          canEdit={canEdit}
          busyKey={busyKey}
          onChange={(next) => setDrafts((prev) => prev.map((x) => (x.key === d.key ? next : x)))}
          onSave={() => void save(d)}
          onDelete={() => remove(d)}
          onSendNow={() => void sendNow(d)}
          onPreview={() => setPreviewFor(d)}
        />
      ))}

      {drafts.length === 0 ? (
        <EmptyState
          compact
          icon="notifications-off-outline"
          title="No notifications set up yet"
          message={canEdit ? (personal ? 'Add one to get your tasks on a schedule.' : 'Add one to send your team their tasks on a schedule.') : 'Your administrator has not set any up yet.'}
        />
      ) : null}

      {canEdit ? (
        adding ? (
          <Card style={{ gap: 8 }}>
            <SectionLabel right={<PressableScale onPress={() => setAdding(false)} accessibilityLabel="Cancel"><Text style={[styles.link, { color: t.colors.textSecondary }]}>Cancel</Text></PressableScale>}>
              Add a notification
            </SectionLabel>
            {TYPES.map((x) => (
              <PressableScale
                key={x.id}
                onPress={() => addNew(x.id)}
                accessibilityRole="button"
                style={[styles.typeRow, { borderColor: t.colors.border }]}
              >
                <Ionicons name={x.icon} size={18} color={t.accent} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowTitle, { color: t.colors.textPrimary }]}>{x.label} · {x.time}</Text>
                  <Text style={[styles.muted, { color: t.colors.textTertiary }]}>{x.blurb}</Text>
                </View>
              </PressableScale>
            ))}
          </Card>
        ) : (
          <TButton label="Add a notification" kind="secondary" icon="add" onPress={() => setAdding(true)} />
        )
      ) : null}

      <PreviewSheet
        draft={previewFor}
        onClose={() => setPreviewFor(null)}
        load={async (d) => (await mutation.mutateAsync({ action: 'preview', body: { rule: toPayload(d) } })) as unknown as RulePreview}
      />
    </ScrollView>
  );
}

function RuleCard({ draft, dirty, canEdit, busyKey, onChange, onSave, onDelete, onSendNow, onPreview }: {
  draft: Draft;
  dirty: boolean;
  canEdit: boolean;
  busyKey: string | null;
  onChange: (d: Draft) => void;
  onSave: () => void;
  onDelete: () => void;
  onSendNow: () => void;
  onPreview: () => void;
}) {
  const t = useTaskTheme();
  const type = typeOf(draft.ruleType);
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const toggleDay = (n: number) =>
    set({ daysOfWeek: draft.daysOfWeek.includes(n) ? draft.daysOfWeek.filter((x) => x !== n) : [...draft.daysOfWeek, n] });
  const saving = busyKey === draft.key;
  const sending = busyKey === `send-${draft.key}`;

  return (
    <Card style={[{ gap: 12 }, !draft.enabled && { borderStyle: 'dashed' }]}>
      <View style={styles.cardHead}>
        <View style={[styles.introIcon, { backgroundColor: t.hue('indigo').bg }]}>
          <Ionicons name={type.icon} size={18} color={t.hue('indigo').text} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.rowTitle, { color: t.colors.textPrimary }]} numberOfLines={1}>{draft.name || type.label}</Text>
          <Text style={[styles.muted, { color: t.colors.textTertiary }]}>{type.label}</Text>
        </View>
        <Switch
          value={draft.enabled}
          disabled={!canEdit}
          onValueChange={(v) => { haptics.select(); set({ enabled: v }); }}
          trackColor={{ true: t.success, false: t.fillStrong }}
          accessibilityLabel={`${draft.name} on or off`}
        />
      </View>

      {canEdit ? <Field label="Name" value={draft.name} onChangeText={(v) => set({ name: v })} maxLength={80} /> : null}

      <View style={{ gap: 6 }}>
        <SectionLabel>Send at (IST)</SectionLabel>
        {canEdit ? (
          <>
            <TimeField value={draft.targetTimeIST} onChange={(v) => v && set({ targetTimeIST: v })} placeholder="Pick a time" />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
              {TYPES.map((x) => (
                <Pill key={x.id} label={`${x.label} ${x.time}`} on={draft.targetTimeIST === x.time} onPress={() => set({ targetTimeIST: x.time })} />
              ))}
            </ScrollView>
          </>
        ) : (
          <Text style={[styles.rowTitle, { color: t.colors.textPrimary }]}>{draft.targetTimeIST}</Text>
        )}
      </View>

      <View style={{ gap: 6 }}>
        <SectionLabel>On these days</SectionLabel>
        <View style={styles.wrap}>
          {DAYS.map((d) => (
            <Pill key={d.n} label={d.short} on={draft.daysOfWeek.includes(d.n)} disabled={!canEdit} onPress={() => toggleDay(d.n)} />
          ))}
        </View>
      </View>

      <PressableScale haptic="select" onPress={onPreview} accessibilityRole="button" style={styles.previewToggle}>
        <Ionicons name="eye-outline" size={16} color={t.colors.textSecondary} />
        <Text style={[styles.link, { color: t.colors.textSecondary }]}>Preview this message</Text>
      </PressableScale>

      <Text style={[styles.muted, { color: t.colors.textTertiary }]} numberOfLines={2}>
        {draft.lastRunSummary ? `Last run: ${draft.lastRunSummary}` : 'Has not run yet'}
      </Text>

      {canEdit ? (
        <View style={[styles.actions, { borderTopColor: t.colors.border }]}>
          <TButton
            label="Send now"
            kind="secondary"
            icon="paper-plane-outline"
            small
            onPress={onSendNow}
            busy={sending}
            disabled={!draft.id || dirty || !!busyKey}
            accessibilityLabel={!draft.id || dirty ? 'Save your changes first, then send' : 'Send now'}
          />
          <PressableScale haptic={false} onPress={onDelete} disabled={!!busyKey} accessibilityLabel="Delete notification" style={styles.iconBtn}>
            <Ionicons name="trash-outline" size={18} color={t.colors.textTertiary} />
          </PressableScale>
          <View style={{ flex: 1 }} />
          <TButton
            label={dirty ? 'Save changes' : 'Saved'}
            small
            onPress={onSave}
            busy={saving}
            disabled={!dirty || !!busyKey || draft.daysOfWeek.length === 0}
          />
        </View>
      ) : null}
    </Card>
  );
}

function PreviewSheet({ draft, onClose, load }: { draft: Draft | null; onClose: () => void; load: (d: Draft) => Promise<RulePreview> }) {
  const t = useTaskTheme();
  const [preview, setPreview] = useState<RulePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const sig = draft ? signature(draft) : '';

  useEffect(() => {
    if (!draft) return;
    let alive = true;
    setLoading(true);
    setError(null);
    setPreview(null);
    load(draft)
      .then((p) => { if (alive) setPreview(p); })
      .catch((err) => { if (alive) setError(taskErrorMessage(err, 'Preview failed.')); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  const audience = useMemo(() => preview?.audience ?? [], [preview]);

  return (
    <AppSheet visible={!!draft} onClose={onClose} title="Preview" subtitle={draft ? draft.name : undefined} maxHeight="85%">
      <View style={{ gap: 14 }}>
        <View style={{ gap: 6 }}>
          <SectionLabel>Example message</SectionLabel>
          <View style={[styles.bubble, { backgroundColor: t.hue('emerald').bg, borderColor: t.hue('emerald').border }]}>
            <Text style={[styles.bubbleText, { color: error ? t.danger : t.colors.textPrimary }]}>
              {error || preview?.sample || (loading ? 'Loading…' : '')}
            </Text>
          </View>
        </View>
        <View style={{ gap: 6 }}>
          <SectionLabel>Who this would go to today</SectionLabel>
          {preview && audience.length === 0 ? <Text style={[styles.muted, { color: t.colors.textTertiary }]}>Nobody right now.</Text> : null}
          {audience.map((a, i) => (
            <View key={`${a.name}-${i}`} style={styles.audienceRow}>
              <Text style={[styles.rowTitle, { flex: 1, color: t.colors.textPrimary }]} numberOfLines={1}>{a.name}</Text>
              <Badge
                hue={a.status === 'would_receive' ? 'emerald' : 'zinc'}
                label={a.status === 'would_receive' ? `${a.taskCount} task${a.taskCount === 1 ? '' : 's'}` : a.status === 'not_unlocked' ? 'not unlocked' : 'no tasks'}
              />
            </View>
          ))}
          {preview?.sandboxOn ? <Text style={[styles.muted, { color: t.hue('amber').text }]}>The sandbox is on, so only the test number would really receive messages.</Text> : null}
        </View>
      </View>
    </AppSheet>
  );
}

function CarryForwardCard({ value, canEdit, busy, onSave }: {
  value: { enabled: boolean; days: number };
  canEdit: boolean;
  busy: boolean;
  onSave: (v: { enabled: boolean; days: number }) => void;
}) {
  const t = useTaskTheme();
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  const dirty = draft.enabled !== value.enabled || draft.days !== value.days;
  const step = (delta: number) => {
    haptics.select();
    setDraft((d) => ({ ...d, days: Math.min(MAX_CARRY_DAYS, Math.max(1, (d.days || 1) + delta)) }));
  };

  return (
    <Card style={{ gap: 12 }}>
      <View style={styles.cardHead}>
        <View style={[styles.introIcon, { backgroundColor: t.hue('amber').bg }]}>
          <Ionicons name="return-up-back-outline" size={18} color={t.hue('amber').text} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.rowTitle, { color: t.colors.textPrimary }]}>Carry forward unfinished tasks</Text>
          <Text style={[styles.muted, { color: t.colors.textTertiary }]}>Open tasks from earlier days show first, for this many days.</Text>
        </View>
        <Switch
          value={draft.enabled}
          disabled={!canEdit}
          onValueChange={(v) => { haptics.select(); setDraft((d) => ({ ...d, enabled: v, days: d.days || 3 })); }}
          trackColor={{ true: t.success, false: t.fillStrong }}
          accessibilityLabel="Carry forward on or off"
        />
      </View>
      {draft.enabled ? (
        <View style={styles.stepper}>
          <PressableScale onPress={() => step(-1)} disabled={!canEdit || draft.days <= 1} accessibilityLabel="One day fewer" style={[styles.stepBtn, { backgroundColor: t.fill }]}>
            <Ionicons name="remove" size={20} color={t.colors.textPrimary} />
          </PressableScale>
          <Text style={[styles.stepValue, { color: t.colors.textPrimary }]}>{draft.days} day{draft.days === 1 ? '' : 's'}</Text>
          <PressableScale onPress={() => step(1)} disabled={!canEdit || draft.days >= MAX_CARRY_DAYS} accessibilityLabel="One day more" style={[styles.stepBtn, { backgroundColor: t.fill }]}>
            <Ionicons name="add" size={20} color={t.colors.textPrimary} />
          </PressableScale>
        </View>
      ) : (
        <Text style={[styles.muted, { color: t.colors.textTertiary }]}>Off: only today&apos;s tasks are listed.</Text>
      )}
      {canEdit ? (
        <TButton label={dirty ? 'Save' : 'Saved'} small onPress={() => onSave(draft)} busy={busy} disabled={!dirty || busy} style={{ alignSelf: 'flex-end' }} />
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: 16, paddingBottom: 120, paddingTop: 4, gap: 14 },
  intro: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  introIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  h: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  muted: { fontFamily: 'Urbanist-SemiBold', fontSize: 12, lineHeight: 17 },
  link: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  rowTitle: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  previewToggle: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', minHeight: 36 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
  iconBtn: { width: 40, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  typeRow: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, padding: 12 },
  bubble: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 12 },
  bubbleText: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 19 },
  audienceRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 30 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 16, alignSelf: 'center' },
  stepBtn: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  stepValue: { fontFamily: 'Poppins-SemiBold', fontSize: 18, minWidth: 80, textAlign: 'center' },
});
