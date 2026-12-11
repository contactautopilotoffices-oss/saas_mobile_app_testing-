/**
 * Snag Intake step 3: the imported tickets by department (web SnagIntakeDashboard).
 *
 * Web: a table with one column per department; drag a ticket to another column to
 * override its skill group (PATCH /api/tickets/:id/override), "Assign All" runs the
 * assignment engine (POST /api/tickets/bulk-assign), plus a department summary.
 *
 * Phone:
 *  - the departments are a segmented lane picker with counts (the summary) and the
 *    lane's tickets below
 *  - tap a ticket → "Move to" sheet (instead of drag); a move resets the assignment
 *    like web
 *  - long-press (or "Select") → multi-select; Assign opens a sheet with smart
 *    auto-assign or manual assignment to one active MST / staff member at the property
 */
import React, { useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, FlatList, ScrollView, ActivityIndicator, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useTheme } from '@/context';
import { toast } from '@/lib/toast';
import * as haptics from '@/lib/haptics';
import PressableScale from '@/components/ui/PressableScale';
import AppSheet from '@/components/ui/AppSheet';
import { EmptyState, ErrorState } from '@/components/ui/StateViews';
import {
  IntakeTicket, SKILL_COLUMNS, SkillGroupCode, SnagAssignee, assignToMember, bulkAutoAssign,
  getAssignmentCandidates, overrideSkillGroup, skillColor, skillTitle,
} from './snagIntakeApi';

interface Props {
  propertyId: string;
  tickets: IntakeTicket[];
  onTicketsChange: (updater: (prev: IntakeTicket[]) => IntakeTicket[]) => void;
  bottomInset: number;
  header?: React.ReactElement | null;
  onImportMore: () => void;
}

const PRIORITY_COLOR: Record<string, string> = {
  critical: '#EF4444',
  urgent: '#EF4444',
  high: '#EF4444',
  medium: '#F59E0B',
  low: '#10B981',
};

function laneOf(t: IntakeTicket): SkillGroupCode {
  const code = t.skill_group_code as SkillGroupCode;
  return SKILL_COLUMNS.some((c) => c.key === code) ? code : 'technical';
}

export default function SnagIntakeDashboard({ propertyId, tickets, onTicketsChange, bottomInset, header, onImportMore }: Props) {
  const { colors, isDark } = useTheme();
  // Light mode: tertiary / brand teal are below 4.5:1 on white, so text uses darker tokens.
  const mutedText = isDark ? colors.textTertiary : colors.textSecondary;
  const linkText = isDark ? colors.primary : '#56707A';
  const [lane, setLane] = useState<SkillGroupCode>(() => {
    const first = SKILL_COLUMNS.find((c) => tickets.some((t) => laneOf(t) === c.key));
    return first?.key ?? 'technical';
  });
  const [moveTicket, setMoveTicket] = useState<IntakeTicket | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [assignOpen, setAssignOpen] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const assigningRef = useRef(false);

  const counts = useMemo(() => {
    const out: Record<string, number> = {};
    SKILL_COLUMNS.forEach((c) => { out[c.key] = 0; });
    tickets.forEach((t) => { out[laneOf(t)] += 1; });
    return out;
  }, [tickets]);
  const laneTickets = useMemo(() => tickets.filter((t) => laneOf(t) === lane), [tickets, lane]);

  // Ticket ids the Assign sheet acts on: the selection, else every imported ticket (web "Assign All")
  const targetIds = selecting && selected.size > 0 ? Array.from(selected) : tickets.map((t) => t.id);

  const toggle = (id: string) => {
    haptics.select();
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const exitSelect = () => {
    setSelecting(false);
    setSelected(new Set());
  };

  const onPressTicket = (t: IntakeTicket) => {
    if (selecting) toggle(t.id);
    else setMoveTicket(t);
  };

  const onLongPressTicket = (t: IntakeTicket) => {
    if (!selecting) setSelecting(true);
    toggle(t.id);
  };

  const selectLane = () => {
    haptics.select();
    setSelected((prev) => {
      const next = new Set(prev);
      const allIn = laneTickets.every((t) => next.has(t.id));
      laneTickets.forEach((t) => { if (allIn) next.delete(t.id); else next.add(t.id); });
      return next;
    });
  };

  // ── Move (web drag & drop → override) ────────────────────────────────────
  const moveTo = async (target: SkillGroupCode) => {
    const t = moveTicket;
    setMoveTicket(null);
    if (!t || laneOf(t) === target) return;
    const before = { skill_group_code: t.skill_group_code, status: t.status, assigned_to: t.assigned_to, assignee_name: t.assignee_name };
    onTicketsChange((prev) => prev.map((x) => (x.id === t.id
      ? { ...x, skill_group_code: target, status: 'open', assigned_to: null, assignee_name: null }
      : x)));
    haptics.select();
    try {
      await overrideSkillGroup(t.id, target);
      toast.success(`Moved to ${skillTitle(target)}`, 'Assignment was reset. Assign it again when ready.');
    } catch (e) {
      onTicketsChange((prev) => prev.map((x) => (x.id === t.id ? { ...x, ...before } : x)));
      toast.fromError(e, "Couldn't move the ticket.");
    }
  };

  // ── Assign ───────────────────────────────────────────────────────────────
  const assignment = useQuery({
    queryKey: ['snag-intake-assignment-candidates', propertyId],
    queryFn: () => getAssignmentCandidates(propertyId),
    enabled: assignOpen && !!propertyId,
    staleTime: 60 * 1000,
  });
  const candidates = assignment.data?.candidates ?? [];

  const runAuto = async () => {
    if (assigningRef.current || targetIds.length === 0) return;
    assigningRef.current = true;
    setAssigning(true);
    try {
      const res = await bulkAutoAssign(propertyId, targetIds);
      const byId = new Map(res.results.map((r) => [r.ticketId, r]));
      onTicketsChange((prev) => prev.map((t) => {
        const r = byId.get(t.id);
        if (!r || r.status === 'error') return t;
        return { ...t, status: r.status, assigned_to: r.assignedTo, assignee_name: r.assignedTo ? res.assignees[r.assignedTo] ?? null : null };
      }));
      setAssignOpen(false);
      exitSelect();
      toast.success(
        `Assigned ${res.summary.assigned} ticket${res.summary.assigned === 1 ? '' : 's'}`,
        res.summary.unassigned > 0 ? `${res.summary.unassigned} left unassigned (no matching MST available).` : undefined,
      );
    } catch (e) {
      toast.fromError(e, 'Assignment failed');
    } finally {
      assigningRef.current = false;
      setAssigning(false);
    }
  };

  const runManual = (m: SnagAssignee) => {
    if (assigningRef.current || targetIds.length === 0) return;
    const n = targetIds.length;
    Alert.alert(
      'Assign tickets?',
      `Assign ${n} ticket${n === 1 ? '' : 's'} to ${m.full_name || 'this member'}? The ticket${n === 1 ? ' takes' : 's take'} their department.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Assign',
          onPress: async () => {
            if (assigningRef.current) return;
            assigningRef.current = true;
            setAssigning(true);
            try {
              const ids = targetIds;
              const { updated, failures } = await assignToMember(ids, m.id);
              const done = new Set(updated);
              const memberLane = SKILL_COLUMNS.some((c) => c.key === m.team) && m.skill_group_id ? (m.team as SkillGroupCode) : null;
              onTicketsChange((prev) => prev.map((t) => (done.has(t.id)
                ? { ...t, status: 'assigned', assigned_to: m.id, assignee_name: m.full_name || null, skill_group_code: memberLane ?? t.skill_group_code }
                : t)));
              setAssignOpen(false);
              exitSelect();
              if (failures.length > 0) {
                toast.warning(`Assigned ${updated.length} of ${ids.length}`, failures[0].error);
              } else {
                toast.success(`Assigned ${updated.length} to ${m.full_name || 'member'}`);
              }
            } catch (e) {
              toast.fromError(e, 'Assignment failed');
            } finally {
              assigningRef.current = false;
              setAssigning(false);
            }
          },
        },
      ],
    );
  };

  const assignedCount = tickets.filter((t) => !!t.assigned_to).length;

  const listHeader = (
    <View>
      {header}
      <View style={styles.statsRow}>
        <Text style={[styles.statsText, { color: colors.textSecondary }]}>
          {tickets.length} imported · {assignedCount} assigned · {tickets.length - assignedCount} waiting
        </Text>
      </View>
      {/* Department lanes (web columns + "Department Summary") */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.lanes}>
        {SKILL_COLUMNS.map((c) => {
          const active = lane === c.key;
          return (
            <PressableScale
              key={c.key}
              haptic="select"
              onPress={() => setLane(c.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`${c.title}, ${counts[c.key]} tickets`}
              style={[
                styles.lane,
                { borderColor: active ? c.color : colors.border, backgroundColor: active ? c.color + '1F' : colors.surface },
              ]}
            >
              <Text style={[styles.laneCount, { color: active ? c.color : colors.textPrimary }]}>{counts[c.key]}</Text>
              <Text style={[styles.laneTitle, { color: active ? c.color : colors.textSecondary }]}>{c.title}</Text>
            </PressableScale>
          );
        })}
      </ScrollView>
      <View style={styles.laneBar}>
        {selecting ? (
          <>
            <Text style={[styles.laneBarText, { color: colors.textPrimary }]}>{selected.size} selected</Text>
            <View style={{ flex: 1 }} />
            {laneTickets.length > 0 && (
              <PressableScale onPress={selectLane} style={styles.linkBtn} accessibilityRole="button">
                <Text style={[styles.link, { color: linkText }]}>
                  {laneTickets.every((t) => selected.has(t.id)) ? 'Clear lane' : 'Select lane'}
                </Text>
              </PressableScale>
            )}
            <PressableScale onPress={exitSelect} style={styles.linkBtn} accessibilityRole="button">
              <Text style={[styles.link, { color: colors.textSecondary }]}>Done</Text>
            </PressableScale>
          </>
        ) : (
          <>
            <Text style={[styles.hint, { color: mutedText }]}>Tap a ticket to move it · long-press to select</Text>
            <View style={{ flex: 1 }} />
            {tickets.length > 0 && (
              <PressableScale onPress={() => setSelecting(true)} style={styles.linkBtn} accessibilityRole="button">
                <Text style={[styles.link, { color: linkText }]}>Select</Text>
              </PressableScale>
            )}
          </>
        )}
      </View>
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={laneTickets}
        keyExtractor={(t) => t.id}
        ListHeaderComponent={listHeader}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}
        ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
        initialNumToRender={12}
        ListEmptyComponent={
          <EmptyState compact icon="layers-outline" title={`No ${skillTitle(lane)} tickets`} message="Move a ticket here from another department." />
        }
        renderItem={({ item }) => (
          <TicketCard
            ticket={item}
            selecting={selecting}
            checked={selected.has(item.id)}
            onPress={() => onPressTicket(item)}
            onLongPress={() => onLongPressTicket(item)}
          />
        )}
      />

      <View style={[styles.footer, { borderTopColor: colors.border, backgroundColor: colors.background, paddingBottom: 12 + bottomInset }]}>
        <PressableScale onPress={onImportMore} style={[styles.btn, styles.btnGhost, { borderColor: colors.border }]} accessibilityRole="button">
          <View style={styles.row}>
            <Ionicons name="add" size={18} color={colors.textSecondary} />
            <Text style={[styles.btnGhostText, { color: colors.textSecondary }]}>Import more</Text>
          </View>
        </PressableScale>
        <PressableScale
          onPress={() => setAssignOpen(true)}
          disabled={tickets.length === 0 || (selecting && selected.size === 0)}
          style={[styles.btn, styles.btnPrimary, { backgroundColor: colors.primaryFill }]}
          accessibilityRole="button"
        >
          <Text style={styles.btnPrimaryText}>
            {selecting ? `Assign selected (${selected.size})` : 'Assign all'}
          </Text>
        </PressableScale>
      </View>

      {/* Move sheet (web: drag to another department column) */}
      <AppSheet
        visible={!!moveTicket}
        onClose={() => setMoveTicket(null)}
        title="Move to department"
        subtitle={moveTicket ? (moveTicket.ticket_number || moveTicket.title) : undefined}
      >
        {moveTicket && (
          <Text style={[styles.sheetDesc, { color: colors.textSecondary }]} numberOfLines={3}>{moveTicket.description || moveTicket.title}</Text>
        )}
        <View style={{ gap: 8 }}>
          {SKILL_COLUMNS.map((c) => {
            const current = !!moveTicket && laneOf(moveTicket) === c.key;
            return (
              <PressableScale
                key={c.key}
                onPress={() => moveTo(c.key)}
                disabled={current}
                accessibilityRole="button"
                style={[styles.option, { borderColor: current ? c.color : colors.border, backgroundColor: current ? c.color + '14' : colors.surface }]}
              >
                <View style={[styles.dot, { backgroundColor: c.color }]} />
                <Text style={[styles.optionText, { color: colors.textPrimary }]}>{c.title}</Text>
                <View style={{ flex: 1 }} />
                {current ? (
                  <Text style={[styles.optionMeta, { color: c.color }]}>Current</Text>
                ) : (
                  <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
                )}
              </PressableScale>
            );
          })}
        </View>
        {!!moveTicket?.assigned_to && (
          <Text style={[styles.sheetNote, { color: mutedText }]}>
            Moving clears the current assignee ({moveTicket.assignee_name || 'assigned'}) and puts the ticket back to open.
          </Text>
        )}
      </AppSheet>

      {/* Assign sheet */}
      <AppSheet
        visible={assignOpen}
        onClose={() => { if (!assigning) setAssignOpen(false); }}
        dismissible={!assigning}
        title={`Assign ${targetIds.length} ticket${targetIds.length === 1 ? '' : 's'}`}
        subtitle={selecting && selected.size > 0 ? 'Selected tickets' : 'All imported tickets'}
        maxHeight="85%"
      >
        <PressableScale
          onPress={runAuto}
          disabled={assigning}
          accessibilityRole="button"
          style={[styles.autoCard, { borderColor: colors.primary, backgroundColor: colors.primary + '14' }]}
        >
          <Ionicons name="flash-outline" size={22} color={colors.primary} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.optionText, { color: colors.textPrimary }]}>Auto-assign</Text>
            <Text style={[styles.optionSub, { color: colors.textSecondary }]}>
              Matches each ticket to an available MST of its department (checked-in first, round-robin).
            </Text>
          </View>
          {assigning ? <ActivityIndicator color={colors.primary} /> : null}
        </PressableScale>

        <Text style={[styles.section, { color: mutedText }]}>OR ASSIGN TO ONE PERSON</Text>
        {assignment.isLoading ? (
          <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>
        ) : assignment.error && !assignment.data ? (
          <ErrorState compact error={assignment.error} fallback="We couldn't load the team." onRetry={() => assignment.refetch()} retrying={assignment.isFetching} />
        ) : !assignment.data?.canAssign ? (
          <Text style={[styles.optionSub, { color: colors.textSecondary }]}>You can't assign tickets to a person at this property.</Text>
        ) : candidates.length === 0 ? (
          <EmptyState compact icon="people-outline" title="No MST or staff" message="No active MST or staff members at this property." />
        ) : (
          <View style={{ gap: 8 }}>
            {candidates.map((m) => (
              <PressableScale
                key={m.id}
                onPress={() => runManual(m)}
                disabled={assigning}
                accessibilityRole="button"
                style={[styles.option, { borderColor: colors.border, backgroundColor: colors.surface }]}
              >
                <View style={[styles.avatar, { backgroundColor: skillColor(m.team) + '22' }]}>
                  <Text style={[styles.avatarText, { color: skillColor(m.team) }]}>
                    {(m.full_name || '?').split(' ').map((p) => p[0]).join('').slice(0, 2).toUpperCase()}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.optionText, { color: colors.textPrimary }]} numberOfLines={1}>{m.full_name || 'Unnamed'}</Text>
                  <Text style={[styles.optionSub, { color: colors.textSecondary }]} numberOfLines={1}>
                    {m.skill_group_name || skillTitle(m.team)}
                  </Text>
                </View>
                {m.is_checked_in ? (
                  <View style={[styles.badge, { backgroundColor: colors.success + '1F' }]}>
                    <Text style={[styles.badgeText, { color: colors.success }]}>On shift</Text>
                  </View>
                ) : (
                  <Text style={[styles.optionMeta, { color: mutedText }]}>Off shift</Text>
                )}
              </PressableScale>
            ))}
          </View>
        )}
      </AppSheet>
    </View>
  );
}

const TicketCard = React.memo(function TicketCard({
  ticket, selecting, checked, onPress, onLongPress,
}: {
  ticket: IntakeTicket;
  selecting: boolean;
  checked: boolean;
  onPress: () => void;
  onLongPress: () => void;
}) {
  const { colors, isDark } = useTheme();
  // Light mode: tertiary / brand teal are below 4.5:1 on white, so text uses darker tokens.
  const mutedText = isDark ? colors.textTertiary : colors.textSecondary;
  const linkText = isDark ? colors.primary : '#56707A';
  const pColor = PRIORITY_COLOR[(ticket.priority || '').toLowerCase()] ?? colors.textTertiary;
  const lc = skillColor(laneOf(ticket));
  return (
    <PressableScale
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={300}
      scaleTo={0.99}
      haptic={selecting ? false : 'tap'}
      accessibilityRole={selecting ? 'checkbox' : 'button'}
      accessibilityState={selecting ? { checked } : undefined}
      accessibilityHint={selecting ? undefined : 'Opens move to department'}
      style={[
        styles.card,
        { backgroundColor: colors.surface, borderColor: checked ? colors.primary : colors.border, borderLeftColor: lc },
      ]}
    >
      <View style={styles.cardRow}>
        {selecting && (
          <Ionicons
            name={checked ? 'checkbox' : 'square-outline'}
            size={22}
            color={checked ? colors.primary : colors.textTertiary}
            style={{ marginRight: 4 }}
          />
        )}
        <View style={{ flex: 1 }}>
          <View style={styles.cardTop}>
            <Text style={[styles.ticketNo, { color: mutedText }]} numberOfLines={1}>
              {ticket.ticket_number || 'Ticket'}
            </Text>
            <View style={[styles.pill, { backgroundColor: pColor + '1F', borderColor: pColor + '4D' }]}>
              <Text style={[styles.pillText, { color: pColor }]}>{ticket.priority || 'medium'}</Text>
            </View>
          </View>
          <Text style={[styles.desc, { color: colors.textPrimary }]} numberOfLines={3}>
            {ticket.description || ticket.title}
          </Text>
          <View style={styles.metaRow}>
            {!!ticket.issue_date && (
              <View style={styles.meta}>
                <Ionicons name="calendar-outline" size={12} color={colors.textTertiary} />
                <Text style={[styles.metaText, { color: mutedText }]}>{ticket.issue_date}</Text>
              </View>
            )}
            <View style={styles.meta}>
              <Ionicons
                name={ticket.assigned_to ? 'person-outline' : 'time-outline'}
                size={12}
                color={ticket.assigned_to ? colors.success : colors.warning}
              />
              <Text style={[styles.metaText, { color: ticket.assigned_to ? colors.success : colors.warning }]} numberOfLines={1}>
                {ticket.assigned_to ? ticket.assignee_name || 'Assigned' : 'Unassigned'}
              </Text>
            </View>
          </View>
        </View>
        {!selecting && <Ionicons name="swap-horizontal" size={16} color={colors.textTertiary} />}
      </View>
    </PressableScale>
  );
});

const styles = StyleSheet.create({
  statsRow: { marginBottom: 8 },
  statsText: { fontFamily: 'Urbanist-Regular', fontSize: 13 },
  lanes: { gap: 8, paddingVertical: 4 },
  lane: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, minWidth: 104 },
  laneCount: { fontFamily: 'Poppins-SemiBold', fontSize: 20 },
  laneTitle: { fontFamily: 'Poppins-Medium', fontSize: 12 },
  laneBar: { flexDirection: 'row', alignItems: 'center', minHeight: 44, marginTop: 4, marginBottom: 4 },
  laneBarText: { fontFamily: 'Poppins-Medium', fontSize: 13 },
  hint: { fontFamily: 'Urbanist-Regular', fontSize: 12, flexShrink: 1 },
  linkBtn: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  link: { fontFamily: 'Poppins-Medium', fontSize: 13 },
  card: { borderWidth: 1, borderLeftWidth: 4, borderRadius: 12, padding: 12 },
  cardRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  ticketNo: { fontFamily: 'Poppins-Medium', fontSize: 11, flex: 1 },
  pill: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  pillText: { fontFamily: 'Poppins-Medium', fontSize: 10, textTransform: 'capitalize' },
  desc: { fontFamily: 'Urbanist-Regular', fontSize: 14, lineHeight: 20 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 6 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  metaText: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  footer: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  btn: { minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  btnGhost: { borderWidth: 1, flex: 1 },
  btnGhostText: { fontFamily: 'Poppins-Medium', fontSize: 14 },
  btnPrimary: { flex: 1.4 },
  btnPrimaryText: { color: '#FFFFFF', fontFamily: 'Poppins-SemiBold', fontSize: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sheetDesc: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 19, marginBottom: 12 },
  sheetNote: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 12, lineHeight: 17 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, minHeight: 52, paddingVertical: 8 },
  optionText: { fontFamily: 'Poppins-Medium', fontSize: 14 },
  optionSub: { fontFamily: 'Urbanist-Regular', fontSize: 12, lineHeight: 17 },
  optionMeta: { fontFamily: 'Poppins-Medium', fontSize: 11 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  autoCard: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 14, padding: 14 },
  section: { fontFamily: 'Poppins-SemiBold', fontSize: 10, letterSpacing: 1, marginTop: 18, marginBottom: 8 },
  center: { paddingVertical: 20, alignItems: 'center' },
  avatar: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: 'Poppins-SemiBold', fontSize: 12 },
  badge: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  badgeText: { fontFamily: 'Poppins-Medium', fontSize: 10 },
});
