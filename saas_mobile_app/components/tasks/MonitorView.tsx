/**
 * Superuser "Assign & monitor" (web task-manager/assign/SuperuserAssignMonitor.tsx), phone layout, Port-simplified:
 *  - three progress rings (Company-wide / Department(s) / Staff), computed here from the task list like web
 *  - Department + Staff pickers (only departments with the Task Manager ON, "Show all N" for the rest),
 *    status chips All / Open / Done / Carried forward, search by title or person, date range
 *  - everyone's tasks grouped by person (most open first, 5 then "Show N more"), VIEW ONLY
 *  - "+ Assign" per person and an Assign sheet (department → person → task → day) → POST /tasks assign_task
 * No realtime (spec §5 TM26): refreshes on focus and on pull.
 *
 *   <MonitorView />
 */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { View, Text, TextInput, ScrollView, StyleSheet, RefreshControl } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import Svg, { Circle } from 'react-native-svg';
import PressableScale from '@/components/ui/PressableScale';
import AppSheet from '@/components/ui/AppSheet';
import { ErrorState, LoadingState } from '@/components/ui/StateViews';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { toast } from '@/lib/toast';
import {
  taskManagerService as api,
  taskErrorMessage,
  type MonitorData,
  type MonitorDepartment,
  type MonitorPerson,
  type MonitorTaskRow,
  type TaskStatus,
} from '@/services/taskManagerService';
import { useTaskTheme, type TaskTheme } from './theme';
import { Avatar, Field, Notice, Pill, Segmented, TButton } from './ui';
import { DateField, RangeChip } from './pickers';
import { tmKeys, useInvalidateTasks, useTmUserId } from './useTaskManager';
import { firstName, localDay, shiftDay, shortDate, todayRange, type DateRange } from './format';

type StatusFilter = 'all' | 'open' | 'done' | 'carried';

const STATUS_LABEL: Record<TaskStatus, string> = { pending: 'Not started', in_progress: 'In progress', completed: 'Done' };
const SHOW_PER_PERSON = 5;

const isOpen = (t: MonitorTaskRow) => t.status !== 'completed';
const pct = (done: number, total: number) => (total > 0 ? Math.round((done / total) * 100) : 0);
const donePct = (list: MonitorTaskRow[]) => pct(list.filter((t) => !isOpen(t)).length, list.length);
const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);

interface Ring { name: string; detail: string; pct: number }
interface Option { value: string; label: string; sub?: string; count?: number; muted?: boolean }

// ---------------------------------------------------------------------------------------------------------------

export default function MonitorView() {
  const t = useTaskTheme();
  const uid = useTmUserId();
  const invalidate = useInvalidateTasks();
  const [range, setRange] = useState<DateRange>(todayRange());

  const q = useServerQuery<MonitorData>(
    tmKeys.monitor(uid, range.from, range.to),
    () => api.monitor({ from: range.from, to: range.to }),
    { enabled: !!uid, staleTime: 30_000, retry: 0 },
  );
  const { refreshing, onRefresh } = usePullToRefresh(q.refetch);

  // Refresh when the tab comes back into view (web used realtime; mobile refreshes on focus).
  const firstFocus = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (firstFocus.current) {
        firstFocus.current = false;
        return;
      }
      void q.refetch();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
  );

  // List filters
  const [showAll, setShowAll] = useState(false);
  const [dept, setDept] = useState('all');
  const [staff, setStaff] = useState('all');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [picker, setPicker] = useState<null | 'dept' | 'staff' | 'qDept' | 'qPerson'>(null);

  // Assign
  const [sheetOpen, setSheetOpen] = useState(false);
  const [qDept, setQDept] = useState('all');
  const [qPerson, setQPerson] = useState('');
  const [qTitle, setQTitle] = useState('');
  const [qDetails, setQDetails] = useState('');
  const [qDate, setQDate] = useState(localDay());
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const data: MonitorData | undefined = q.data;
  const departments: MonitorDepartment[] = useMemo(() => data?.departments ?? [], [data]);
  const people: MonitorPerson[] = useMemo(() => (data ? (data.assignableEmployees.length ? data.assignableEmployees : data.employees) : []), [data]);
  const tasks: MonitorTaskRow[] = useMemo(() => data?.tasks ?? [], [data]);
  const activeIds = useMemo(
    () => new Set<string>(data?.activeDepartmentIds ?? departments.filter((d) => d.is_active !== false).map((d) => d.id)),
    [data, departments],
  );

  const personById = useMemo(() => new Map<string, MonitorPerson>(people.map((p) => [p.id, p])), [people]);
  const deptName = useMemo(() => new Map<string, string>(departments.map((d) => [d.id, d.name])), [departments]);
  const deptOfTask = useCallback((x: MonitorTaskRow) => personById.get(x.employee_id)?.department_id ?? null, [personById]);
  const nameOf = useCallback(
    (id: string, x?: MonitorTaskRow) => personById.get(id)?.name || x?.employee?.full_name || 'Staff member',
    [personById],
  );

  const activeDepts = useMemo(() => departments.filter((d) => activeIds.has(d.id)), [departments, activeIds]);
  const shownDepts = showAll ? departments : activeDepts;
  const shownDeptIds = useMemo(() => new Set(shownDepts.map((d) => d.id)), [shownDepts]);
  const inShownScope = useCallback((x: MonitorTaskRow) => showAll || shownDeptIds.has(deptOfTask(x) ?? ''), [showAll, shownDeptIds, deptOfTask]);

  const scopeTasks = useMemo(() => tasks.filter(inShownScope), [tasks, inShownScope]);
  const deptTasks = useMemo(() => (dept === 'all' ? scopeTasks : scopeTasks.filter((x) => deptOfTask(x) === dept)), [scopeTasks, dept, deptOfTask]);
  const staffTasks = useMemo(() => (staff === 'all' ? deptTasks : deptTasks.filter((x) => x.employee_id === staff)), [deptTasks, staff]);

  const counts: Record<StatusFilter, number> = {
    all: staffTasks.length,
    open: staffTasks.filter(isOpen).length,
    done: staffTasks.filter((x) => !isOpen(x)).length,
    carried: staffTasks.filter((x) => x.is_carried_forward && isOpen(x)).length,
  };

  const visible = useMemo(() => {
    const s = search.trim().toLowerCase();
    return staffTasks.filter((x) => {
      if (status === 'open' && !isOpen(x)) return false;
      if (status === 'done' && isOpen(x)) return false;
      if (status === 'carried' && !(x.is_carried_forward && isOpen(x))) return false;
      return !s || x.title.toLowerCase().includes(s) || nameOf(x.employee_id, x).toLowerCase().includes(s);
    });
  }, [staffTasks, status, search, nameOf]);

  const groups = useMemo(() => {
    const map = new Map<string, MonitorTaskRow[]>();
    visible.forEach((x) => map.set(x.employee_id, [...(map.get(x.employee_id) || []), x]));
    return [...map.entries()]
      .map(([id, list]) => {
        const all = deptTasks.filter((x) => x.employee_id === id);
        const open = all.filter(isOpen).length;
        const sorted = [...list].sort(
          (a, b) => Number(!!b.is_carried_forward) - Number(!!a.is_carried_forward) || b.assigned_date.localeCompare(a.assigned_date),
        );
        return { id, name: nameOf(id, list[0]), deptId: personById.get(id)?.department_id ?? null, open, done: all.length - open, tasks: sorted };
      })
      .sort((a, b) => b.open - a.open || a.name.localeCompare(b.name));
  }, [visible, deptTasks, nameOf, personById]);

  const rings = useMemo((): [Ring, Ring, Ring] => {
    const orgDone = scopeTasks.filter((x) => !isOpen(x)).length;
    const deptPcts = (dept === 'all' ? shownDepts.map((d) => d.id) : [dept])
      .map((id) => scopeTasks.filter((x) => deptOfTask(x) === id))
      .filter((l) => l.length)
      .map(donePct);
    const staffIds = [...new Set(deptTasks.map((x) => x.employee_id))];
    const staffPcts = staffIds.map((id) => donePct(deptTasks.filter((x) => x.employee_id === id)));
    const deptDone = deptTasks.filter((x) => !isOpen(x)).length;
    return [
      { name: 'Company-wide', detail: `${orgDone} of ${scopeTasks.length} done`, pct: pct(orgDone, scopeTasks.length) },
      dept === 'all'
        ? { name: 'Departments', detail: `Average of ${deptPcts.length}`, pct: avg(deptPcts) }
        : { name: deptName.get(dept) || 'Department', detail: `${deptDone} of ${deptTasks.length} done`, pct: pct(deptDone, deptTasks.length) },
      { name: 'Staff', detail: `Average of ${staffIds.length} ${staffIds.length === 1 ? 'person' : 'people'}`, pct: avg(staffPcts) },
    ];
  }, [scopeTasks, deptTasks, dept, shownDepts, deptOfTask, deptName]);

  const openIn = (match: (x: MonitorTaskRow) => boolean) => scopeTasks.filter((x) => match(x) && isOpen(x)).length;
  const deptOptions: Option[] = [
    { value: 'all', label: showAll ? 'All departments' : 'All active departments', count: scopeTasks.filter(isOpen).length },
    ...shownDepts.map((d) => ({
      value: d.id,
      label: d.name,
      sub: activeIds.has(d.id) ? undefined : 'Task Manager is off',
      muted: !activeIds.has(d.id),
      count: openIn((x) => deptOfTask(x) === d.id),
    })),
  ];
  const staffPool = people.filter((p) => (dept === 'all' ? showAll || shownDeptIds.has(p.department_id ?? '') : p.department_id === dept));
  const staffOptions: Option[] = [
    { value: 'all', label: dept === 'all' ? 'All staff' : `All staff in ${deptName.get(dept) || 'this department'}`, count: deptTasks.filter(isOpen).length },
    ...staffPool.map((p) => ({
      value: p.id,
      label: p.name,
      count: openIn((x) => x.employee_id === p.id),
      sub: dept === 'all' && p.department_id ? deptName.get(p.department_id) : undefined,
    })),
  ];

  // Assign: only people whose department has the Task Manager ON can receive tasks
  const assignPool = people.filter((p) => activeIds.has(p.department_id ?? '') && (qDept === 'all' || p.department_id === qDept));
  const chosen = personById.get(qPerson);
  const canAssign = !!chosen && !!qTitle.trim() && !submitting;

  const openAssign = (person?: { id: string; deptId: string | null }) => {
    if (person) {
      setQDept(person.deptId && activeIds.has(person.deptId) ? person.deptId : 'all');
      setQPerson(person.id);
    }
    setSheetOpen(true);
  };

  const assign = async () => {
    if (!chosen || !qTitle.trim() || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await api.assignFromMonitor({
        targetEmployeeId: chosen.id,
        title: qTitle.trim(),
        description: qDetails.trim() || undefined,
        assignedDate: qDate,
      });
      const today = localDay();
      const when = qDate === today ? 'today' : qDate === shiftDay(today, 1) ? 'tomorrow' : `for ${shortDate(qDate)}`;
      toast.success(`Task assigned to ${chosen.name} ${when}.`);
      setQTitle('');
      setQDetails('');
      setSheetOpen(false);
      void invalidate();
      void q.refetch();
    } catch (err) {
      toast.error(taskErrorMessage(err, 'Could not assign the task.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (!data) {
    if (q.isError) return <ErrorState error={q.error} fallback="Could not load tasks." onRetry={() => q.refetch()} retrying={q.isFetching} />;
    return <LoadingState variant="cards" count={4} style={{ paddingHorizontal: 16 }} />;
  }

  const pickerOptions: Option[] =
    picker === 'dept' ? deptOptions
      : picker === 'staff' ? staffOptions
        : picker === 'qDept' ? [{ value: 'all', label: 'All active departments' }, ...activeDepts.map((d) => ({ value: d.id, label: d.name }))]
          : picker === 'qPerson' ? assignPool.map((p) => ({ value: p.id, label: p.name, sub: qDept === 'all' && p.department_id ? deptName.get(p.department_id) : undefined }))
            : [];
  const pickerValue = picker === 'dept' ? dept : picker === 'staff' ? staff : picker === 'qDept' ? qDept : qPerson;
  const pickerTitle = picker === 'dept' || picker === 'qDept' ? 'Department' : picker === 'staff' ? 'Staff' : 'Assign to';
  const onPick = (v: string) => {
    if (picker === 'dept') { setDept(v); setStaff('all'); }
    else if (picker === 'staff') setStaff(v);
    else if (picker === 'qDept') { setQDept(v); setQPerson(''); }
    else if (picker === 'qPerson') setQPerson(v);
    setPicker(null);
  };
  const labelOf = (opts: Option[], v: string, fallback: string) => opts.find((o) => o.value === v)?.label ?? fallback;
  const qDeptLabel = qDept === 'all' ? 'All active departments' : deptName.get(qDept) || 'Department';

  return (
    <>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.accent} />}
      >
        <ProgressRings rings={rings} t={t} caption={dept === 'all' ? 'Across all tasks in view. Pick a department to focus the rings.' : `Focused on ${deptName.get(dept) || 'this department'}.`} />

        {/* Assign box */}
        <View style={[styles.assignBox, { backgroundColor: t.hue('indigo').bg, borderColor: t.hue('indigo').border }]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.assignTitle, { color: t.colors.textPrimary }]}>Assign tasks</Text>
            <Text style={[styles.assignSub, { color: t.colors.textSecondary }]}>Department → person → task → day</Text>
          </View>
          <TButton label="Assign" icon="add" small onPress={() => openAssign()} />
        </View>

        {/* Filters */}
        <View style={styles.row}>
          <SelectChip icon="business-outline" label={labelOf(deptOptions, dept, 'All departments')} onPress={() => setPicker('dept')} t={t} />
          <SelectChip icon="person-outline" label={labelOf(staffOptions, staff, 'All staff')} onPress={() => setPicker('staff')} t={t} />
        </View>
        <View style={styles.row}>
          <RangeChip value={range} onChange={(r) => { setRange(r); setExpanded(new Set()); }} />
          <PressableScale
            onPress={() => { setShowAll((s) => !s); setDept('all'); setStaff('all'); }}
            accessibilityRole="button"
            style={styles.linkBtn}
          >
            <Text style={[styles.link, { color: t.accent }]}>{showAll ? 'Show active only' : `Show all ${departments.length}`}</Text>
          </PressableScale>
        </View>
        <Segmented<StatusFilter>
          size="sm"
          value={status}
          onChange={setStatus}
          options={[
            { id: 'all', label: 'All', count: counts.all },
            { id: 'open', label: 'Open', count: counts.open },
            { id: 'done', label: 'Done', count: counts.done },
            { id: 'carried', label: 'Carried forward', count: counts.carried },
          ]}
        />
        <View style={[styles.search, { backgroundColor: t.inputBg, borderColor: t.colors.border }]}>
          <Ionicons name="search" size={16} color={t.colors.textTertiary} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search tasks or staff"
            placeholderTextColor={t.colors.textTertiary}
            style={[styles.searchInput, { color: t.colors.textPrimary }]}
            accessibilityLabel="Search tasks or staff"
          />
          {search ? (
            <PressableScale onPress={() => setSearch('')} accessibilityLabel="Clear search" style={{ padding: 4 }}>
              <Ionicons name="close-circle" size={18} color={t.colors.textTertiary} />
            </PressableScale>
          ) : null}
        </View>

        {data.truncated ? <Notice hue="amber" icon="alert-circle-outline" text="Showing the newest 500 tasks. Pick fewer days to see the rest." /> : null}

        {/* Grouped by person, view only */}
        {groups.length === 0 ? (
          <View style={[styles.empty, { borderColor: t.colors.border }]}>
            <Text style={[styles.emptyText, { color: t.colors.textTertiary }]}>
              {dept === 'all' && staff === 'all' && !search ? 'No tasks for these dates.' : 'No tasks match these filters.'}
            </Text>
          </View>
        ) : null}
        {groups.map((g) => {
          const showEvery = expanded.has(g.id);
          const list = showEvery ? g.tasks : g.tasks.slice(0, SHOW_PER_PERSON);
          const canAssignHere = !!g.deptId && activeIds.has(g.deptId);
          return (
            <View key={g.id} style={[styles.group, { backgroundColor: t.colors.surface, borderColor: t.colors.border }]}>
              <View style={[styles.groupHead, { backgroundColor: t.fill }]}>
                <Avatar name={g.name} size={34} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.groupName, { color: t.colors.textPrimary }]} numberOfLines={1}>{g.name}</Text>
                  <Text style={[styles.groupSub, { color: t.colors.textTertiary }]} numberOfLines={1}>
                    {g.deptId ? deptName.get(g.deptId) || '' : 'No department'} · {g.open} open · {g.done} done
                  </Text>
                </View>
                {canAssignHere ? (
                  <PressableScale
                    onPress={() => openAssign(g)}
                    accessibilityLabel={`Assign a task to ${g.name}`}
                    style={[styles.assignBtn, { borderColor: t.hue('indigo').border, backgroundColor: t.colors.surface }]}
                  >
                    <Text style={[styles.assignBtnText, { color: t.hue('indigo').text }]}>+ Assign</Text>
                  </PressableScale>
                ) : null}
              </View>
              {list.map((x) => {
                const tone = t.status(x.status);
                return (
                  <View key={x.id} style={[styles.taskRow, { borderTopColor: t.colors.border }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.taskTitle, { color: t.colors.textPrimary }]}>{x.title}</Text>
                      {x.description ? <Text style={[styles.taskDesc, { color: t.colors.textTertiary }]} numberOfLines={1}>{x.description}</Text> : null}
                      {x.is_carried_forward ? (
                        <Text style={[styles.taskDate, { color: t.hue('amber').text }]}>From {shortDate(x.assigned_date)}</Text>
                      ) : range.from !== range.to ? (
                        <Text style={[styles.taskDate, { color: t.colors.textTertiary }]}>{shortDate(x.assigned_date)}</Text>
                      ) : null}
                    </View>
                    <View style={[styles.statusPill, { backgroundColor: tone.bg }]}>
                      <Text style={[styles.statusText, { color: tone.text }]}>{STATUS_LABEL[x.status]}</Text>
                    </View>
                  </View>
                );
              })}
              {g.tasks.length > SHOW_PER_PERSON ? (
                <PressableScale
                  haptic="select"
                  onPress={() => setExpanded((s) => { const n = new Set(s); if (n.has(g.id)) n.delete(g.id); else n.add(g.id); return n; })}
                  style={[styles.moreBtn, { borderTopColor: t.colors.border }]}
                >
                  <Text style={[styles.link, { color: t.accent }]}>{showEvery ? 'Show less' : `Show ${g.tasks.length - SHOW_PER_PERSON} more`}</Text>
                </PressableScale>
              ) : null}
            </View>
          );
        })}
        <Text style={[styles.footer, { color: t.colors.textTertiary }]}>View only. Only the person holding a task can move it or mark it done.</Text>
      </ScrollView>

      {/* Assign sheet */}
      <AppSheet
        visible={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Assign a task"
        footer={
          <TButton
            label={chosen ? `Assign to ${firstName(chosen.name)}` : 'Assign'}
            onPress={assign}
            busy={submitting}
            disabled={!canAssign}
          />
        }
      >
        <View style={{ gap: 14 }}>
          <View style={{ gap: 6 }}>
            <Text style={[styles.label, { color: t.colors.textSecondary }]}>Department</Text>
            <SelectChip icon="business-outline" label={qDeptLabel} onPress={() => setPicker('qDept')} t={t} wide />
          </View>
          <View style={{ gap: 6 }}>
            <Text style={[styles.label, { color: t.colors.textSecondary }]}>Assign to</Text>
            <SelectChip icon="person-outline" label={chosen ? chosen.name : 'Choose a person'} muted={!chosen} onPress={() => setPicker('qPerson')} t={t} wide />
          </View>
          <Field label="Task" value={qTitle} onChangeText={setQTitle} maxLength={200} multiline placeholder="What needs doing?" />
          <Field label="Details (optional)" value={qDetails} onChangeText={setQDetails} maxLength={1000} multiline />
          <View style={{ gap: 6 }}>
            <Text style={[styles.label, { color: t.colors.textSecondary }]}>For</Text>
            <View style={styles.row}>
              <Pill label="Today" on={qDate === localDay()} onPress={() => setQDate(localDay())} />
              <Pill label="Tomorrow" on={qDate === shiftDay(localDay(), 1)} onPress={() => setQDate(shiftDay(localDay(), 1))} />
            </View>
            <DateField value={qDate} min={localDay()} onChange={setQDate} />
          </View>
        </View>

        {/* Pickers used inside the sheet */}
        <OptionSheet
          visible={picker === 'qDept' || picker === 'qPerson'}
          title={pickerTitle}
          options={pickerOptions}
          value={pickerValue}
          emptyText="No one in this department yet"
          onPick={onPick}
          onClose={() => setPicker(null)}
        />
      </AppSheet>

      <OptionSheet
        visible={picker === 'dept' || picker === 'staff'}
        title={pickerTitle}
        options={pickerOptions}
        value={pickerValue}
        onPick={onPick}
        onClose={() => setPicker(null)}
      />
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function ProgressRings({ rings, caption, t }: { rings: [Ring, Ring, Ring]; caption: string; t: TaskTheme }) {
  const colors = [t.hue('indigo').bar, t.hue('emerald').bar, t.hue('amber').bar];
  const size = 76;
  const stroke = 8;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  return (
    <View style={[styles.rings, { backgroundColor: t.colors.surface, borderColor: t.colors.border }]}>
      <View style={styles.ringRow} accessible accessibilityLabel={rings.map((x) => `${x.name} ${x.pct}%`).join(', ')}>
        {rings.map((ring, i) => (
          <View key={ring.name + i} style={styles.ringCell}>
            <View style={{ width: size, height: size }}>
              <Svg width={size} height={size}>
                <Circle cx={size / 2} cy={size / 2} r={r} stroke={t.fillStrong} strokeWidth={stroke} fill="none" />
                <Circle
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  stroke={colors[i]}
                  strokeWidth={stroke}
                  fill="none"
                  strokeLinecap="round"
                  strokeDasharray={`${Math.max(0.001, (circ * ring.pct) / 100)} ${circ}`}
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                />
              </Svg>
              <View style={StyleSheet.absoluteFill}>
                <View style={styles.ringCenter}>
                  <Text style={[styles.ringPct, { color: t.colors.textPrimary }]}>{ring.pct}%</Text>
                </View>
              </View>
            </View>
            <Text style={[styles.ringName, { color: t.colors.textPrimary }]} numberOfLines={1}>{ring.name}</Text>
            <Text style={[styles.ringDetail, { color: t.colors.textTertiary }]} numberOfLines={2}>{ring.detail}</Text>
          </View>
        ))}
      </View>
      <Text style={[styles.caption, { color: t.colors.textTertiary }]}>{caption}</Text>
    </View>
  );
}

function SelectChip({ icon, label, onPress, t, wide, muted }: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  t: TaskTheme;
  wide?: boolean;
  muted?: boolean;
}) {
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}. Change`}
      style={[styles.selectChip, wide ? { alignSelf: 'stretch' } : { flex: 1 }, { backgroundColor: t.inputBg, borderColor: t.colors.border }]}
    >
      <Ionicons name={icon} size={15} color={t.colors.textSecondary} />
      <Text style={[styles.selectText, { color: muted ? t.colors.textTertiary : t.colors.textPrimary }]} numberOfLines={1}>{label}</Text>
      <Ionicons name="chevron-down" size={14} color={t.colors.textTertiary} />
    </PressableScale>
  );
}

function OptionSheet({ visible, title, options, value, onPick, onClose, emptyText }: {
  visible: boolean;
  title: string;
  options: Option[];
  value: string;
  onPick: (v: string) => void;
  onClose: () => void;
  emptyText?: string;
}) {
  const t = useTaskTheme();
  return (
    <AppSheet visible={visible} onClose={onClose} title={title} maxHeight="80%">
      <View style={{ gap: 6 }}>
        {options.length === 0 ? (
          <Text style={[styles.emptyText, { color: t.colors.textTertiary, paddingVertical: 16 }]}>{emptyText || 'Nothing to choose.'}</Text>
        ) : null}
        {options.map((o) => {
          const on = o.value === value;
          return (
            <PressableScale
              key={o.value}
              haptic="select"
              onPress={() => onPick(o.value)}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              style={[styles.option, { borderColor: on ? t.hue('indigo').border : t.colors.border, backgroundColor: on ? t.hue('indigo').bg : 'transparent' }]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[styles.optionText, { color: o.muted ? t.colors.textTertiary : t.colors.textPrimary }]} numberOfLines={1}>{o.label}</Text>
                {o.sub ? <Text style={[styles.optionSub, { color: t.colors.textTertiary }]} numberOfLines={1}>{o.sub}</Text> : null}
              </View>
              {typeof o.count === 'number' ? <Text style={[styles.optionSub, { color: t.colors.textTertiary }]}>{o.count} open</Text> : null}
              {on ? <Ionicons name="checkmark-circle" size={20} color={t.accent} /> : null}
            </PressableScale>
          );
        })}
      </View>
    </AppSheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 120, paddingTop: 4, gap: 12 },
  rings: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, padding: 14, gap: 10 },
  ringRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 6 },
  ringCell: { flex: 1, alignItems: 'center', gap: 4 },
  ringCenter: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  ringPct: { fontFamily: 'Urbanist-Bold', fontSize: 16 },
  ringName: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  ringDetail: { fontFamily: 'Urbanist-SemiBold', fontSize: 11, textAlign: 'center' },
  caption: { fontFamily: 'Urbanist-SemiBold', fontSize: 12, textAlign: 'center' },
  assignBox: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 16, borderWidth: 1, padding: 14 },
  assignTitle: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  assignSub: { fontFamily: 'Urbanist-SemiBold', fontSize: 12, marginTop: 2 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  selectChip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, minHeight: 44, minWidth: 140 },
  selectText: { flex: 1, fontFamily: 'Urbanist-Bold', fontSize: 14 },
  linkBtn: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 6 },
  link: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, minHeight: 42 },
  searchInput: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 15, paddingVertical: 8 },
  empty: { borderWidth: 1, borderStyle: 'dashed', borderRadius: 16, padding: 20 },
  emptyText: { fontFamily: 'Urbanist-SemiBold', fontSize: 13, textAlign: 'center' },
  group: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  groupHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10 },
  groupName: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  groupSub: { fontFamily: 'Urbanist-SemiBold', fontSize: 12, marginTop: 1 },
  assignBtn: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, minHeight: 36, justifyContent: 'center' },
  assignBtnText: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  taskRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth },
  taskTitle: { fontFamily: 'Urbanist-SemiBold', fontSize: 14 },
  taskDesc: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 2 },
  taskDate: { fontFamily: 'Urbanist-Bold', fontSize: 12, marginTop: 3 },
  statusPill: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  statusText: { fontFamily: 'Urbanist-Bold', fontSize: 11 },
  moreBtn: { paddingHorizontal: 12, minHeight: 42, justifyContent: 'center', borderTopWidth: StyleSheet.hairlineWidth },
  footer: { fontFamily: 'Urbanist-Regular', fontSize: 12, lineHeight: 16 },
  label: { fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 1, textTransform: 'uppercase' },
  option: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, minHeight: 50 },
  optionText: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  optionSub: { fontFamily: 'Urbanist-SemiBold', fontSize: 12, marginTop: 1 },
});
