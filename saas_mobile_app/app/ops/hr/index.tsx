/**
 * HR desk (grievances, HR queries, confidential and anonymous feedback) in the interactive Ops style (owner,
 * 2026-11-19: "make it like the dashboard"). Rules are the web list (saas_one HRTicketsContent.tsx): scope pills
 * with counts, KPI filters, web type / status filters, overdue = past due and not resolved/closed, search by
 * number / subject / submitter. Everything here filters the server's already-scoped list; nothing decides access.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, TextInput, ScrollView, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import { Plus, Search, MessageSquareWarning, Zap, Lock, Clock, Users, CircleHelp, EyeOff, X, ChevronRight } from 'lucide-react-native';
import OpsPage from '@/components/ops/OpsPage';
import { Segmented } from '@/components/ops/primitives';
import Animated, { FadeIn } from 'react-native-reanimated';
import { FilterBar, ActiveFilters, FilterSheet, Appear, type FilterSection, type FilterValues } from '@/components/ops/Filters';
import { DarkCard, BigNumber, SectionHead, Initials } from '@/components/ops/DetailParts';
import { OC, OF, TINT, TintName, shadowCard } from '@/components/ops/theme';
import { useServerQuery } from '@/hooks/useServerQuery';
import { useAuth } from '@/hooks/useAuth';
import { hrService, hrTypeLabel, hrStatusLabel, type HRTicket } from '@/services/hrService';
import { HRSlaChip } from '@/components/hr/hrUi';
import {
  useHrOrg,
  hrScopes,
  inScope,
  matches,
  typeFilters,
  hrRoleFlags,
  isGrievance,
  isHrQuery,
  isConfidentialOrAnon,
  isListOverdue,
  isPendingStatus,
  submitterName,
  handlerName,
  relativeTime,
  HR_STATUS_FILTERS,
  type HrScope,
  type HrStatusFilter,
  type HrTypeFilter,
} from '@/components/ops/hrDesk';

const EMPTY: HRTicket[] = [];

/** One look per request type (icon + tint), shared by tiles and cards. */
function lookOf(t: HRTicket): { Icon: any; tint: TintName } {
  if (t.is_anonymous || t.ticket_type === 'anonymous_feedback') return { Icon: EyeOff, tint: 'slate' };
  if (t.is_confidential || t.ticket_type === 'confidential_feedback') return { Icon: Lock, tint: 'purple' };
  if (t.ticket_type === 'hr_query') return { Icon: CircleHelp, tint: 'blue' };
  return { Icon: Users, tint: 'orange' };
}

/** Status pill colours (web getStatusDotBadge palette, light only). */
const STATUS: Record<string, { bg: string; fg: string }> = {
  new: { bg: '#E0E7FF', fg: '#4338CA' },
  in_progress: { bg: '#DBEAFE', fg: '#1D4ED8' },
  escalated: { bg: '#EDE9FE', fg: '#6D28D9' },
  pending_acknowledgement: { bg: '#FEF3C7', fg: '#92400E' },
  resolved: { bg: '#CCFBF1', fg: '#115E59' },
  closed: { bg: '#D1FAE5', fg: '#047857' },
  reopened: { bg: '#FEE2E2', fg: '#B91C1C' },
};

/** L1 ● ● ○ ○ L4 — where the ticket sits on its escalation path. */
function LevelPath({ level, max }: { level: number; max: number }) {
  const n = Math.max(1, Math.min(6, max || 1));
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
      {Array.from({ length: n }).map((_, i) => (
        <View key={i} style={[s.dot, i + 1 < level && { backgroundColor: OC.success }, i + 1 === level && { backgroundColor: OC.navy, width: 16 }]} />
      ))}
      <Text style={s.levelText}>
        L{level || 1}/{n}
      </Text>
    </View>
  );
}

export default function OpsHrDesk() {
  useHrOrg();
  const router = useRouter();
  const { membership } = useAuth();
  const { isOrgSuperAdmin, isPropertyAdmin } = hrRoleFlags(membership);
  const [scopeChoice, setScopeChoice] = useState<HrScope | null>(null);
  const [type, setType] = useState<HrTypeFilter>('all');
  const [status, setStatus] = useState<HrStatusFilter>('all');
  const [mineOnly, setMineOnly] = useState(false);
  const [escOnly, setEscOnly] = useState(false);
  const [q, setQ] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  const { data, isLoading, isFetching, error, refetch } = useServerQuery(['hr', 'tickets'], () => hrService.getTickets(), { staleTime: 30_000 });
  const tickets = data?.tickets ?? EMPTY;
  const viewer = data?.viewer ?? null;
  const scopes = useMemo(() => hrScopes(tickets, viewer), [tickets, viewer]);
  const scope: HrScope = scopeChoice ?? scopes.defaultScope;
  // Derived lists, memoised: the 30 s clock tick only re-runs the time-dependent ones (shown, overdue).
  const { scoped, open, mine, escalated, awaiting, segs, segTotal, grievances, queries, confidential, actionList } = useMemo(() => {
    const scoped = tickets.filter((t) => inScope(t, scope));
    // Hero numbers: the current scope (web KPI cards count every viewable ticket; the tiles below do that).
    const open = scoped.filter(isPendingStatus);
    const mine = scoped.filter((t) => t.relation?.needs_my_action);
    const escalated = scoped.filter((t) => t.status === 'escalated');
    const awaiting = scoped.filter((t) => t.status === 'pending_acknowledgement');
    const segs = [
      { v: scoped.filter((t) => t.status === 'new' || t.status === 'reopened').length, c: '#fff' },
      { v: scoped.filter((t) => t.status === 'in_progress').length, c: OC.heroYellow },
      { v: escalated.length, c: '#C4B5FD' },
      { v: awaiting.length, c: '#FCD34D' },
      { v: scoped.filter((t) => !isPendingStatus(t)).length, c: OC.heroGreen },
    ];
    const segTotal = Math.max(1, segs.reduce((a, x) => a + x.v, 0));
    const grievances = tickets.filter(isGrievance);
    const queries = tickets.filter(isHrQuery);
    const confidential = tickets.filter(isConfidentialOrAnon);
    const actionList = tickets.filter((t) => t.relation?.needs_my_action).slice(0, 8);
    return { scoped, open, mine, escalated, awaiting, segs, segTotal, grievances, queries, confidential, actionList };
  }, [tickets, scope]);
  const shown = useMemo(
    () => scoped.filter((t) => matches(t, type, status, q, now) && (!mineOnly || t.relation?.needs_my_action) && (!escOnly || t.status === 'escalated')),
    [scoped, type, status, q, now, mineOnly, escOnly]
  );
  const overdue = useMemo(() => scoped.filter((t) => isListOverdue(t, now)), [scoped, now]);
  const showQueries = !isPropertyAdmin && (isOrgSuperAdmin || Boolean(viewer?.can_view_org_wide) || queries.length > 0);
  const showConfidential = isOrgSuperAdmin || confidential.length > 0;
  const types = typeFilters(isOrgSuperAdmin, isPropertyAdmin, confidential.length);
  type Focus = 'all' | 'mine' | 'escalated';
  const focus: Focus = mineOnly ? 'mine' : escOnly ? 'escalated' : 'all';
  const DEFAULTS: FilterValues = { focus: 'all', type: 'all', status: 'all' };
  const values: FilterValues = { focus, type, status };
  const passes = (t: HRTicket, v: FilterValues) =>
    matches(t, v.type as HrTypeFilter, v.status as HrStatusFilter, q, now) &&
    (v.focus !== 'mine' || !!t.relation?.needs_my_action) &&
    (v.focus !== 'escalated' || t.status === 'escalated');
  const countWith = (patch: Partial<FilterValues>) => scoped.filter((t) => passes(t, { ...values, ...patch } as FilterValues)).length;
  const TYPE_DOT: Record<string, string> = { all: OC.textSoft, grievance: TINT.orange.fg, hr_query: TINT.blue.fg, confidential: TINT.purple.fg };
  const STATUS_DOT: Record<string, string> = {
    all: OC.textSoft,
    pending: OC.warning,
    new: '#4338CA',
    pending_acknowledgement: '#B45309',
    resolved: '#0F766E',
    closed: OC.success,
    overdue: OC.error,
  };
  const sections: FilterSection[] = [
    {
      key: 'focus',
      title: 'Show',
      options: [
        { id: 'all', label: 'Everything', count: countWith({ focus: 'all' }) },
        { id: 'mine', label: 'Needs my action', icon: Zap, dot: OC.warningText, count: countWith({ focus: 'mine' }) },
        { id: 'escalated', label: 'Escalated', dot: '#7C3AED', count: countWith({ focus: 'escalated' }) },
      ],
    },
    { key: 'type', title: 'Request type', options: types.map((f) => ({ id: f.id, label: f.label, dot: TYPE_DOT[f.id], count: countWith({ type: f.id }) })) },
    { key: 'status', title: 'Status', hint: 'Overdue = past TAT, not resolved', options: HR_STATUS_FILTERS.map((f) => ({ id: f.id, label: f.label, dot: STATUS_DOT[f.id], count: countWith({ status: f.id }) })) },
  ];
  const applyValues = (v: FilterValues) => {
    setType(v.type as HrTypeFilter);
    setStatus(v.status as HrStatusFilter);
    setMineOnly(v.focus === 'mine');
    setEscOnly(v.focus === 'escalated');
  };
  const activeChips = [
    focus !== 'all' && { key: 'focus', label: focus === 'mine' ? 'Needs my action' : 'Escalated', dot: focus === 'mine' ? OC.warningText : '#7C3AED', onRemove: () => applyValues({ ...values, focus: 'all' }) },
    type !== 'all' && { key: 'type', label: types.find((f) => f.id === type)?.label ?? type, dot: TYPE_DOT[type], onRemove: () => setType('all') },
    status !== 'all' && { key: 'status', label: HR_STATUS_FILTERS.find((f) => f.id === status)?.label ?? status, dot: STATUS_DOT[status], onRemove: () => setStatus('all') },
  ].filter(Boolean) as { key: string; label: string; dot?: string; onRemove: () => void }[];
  const listKey = `${scope}|${type}|${status}|${focus}`;

  const reset = () => {
    setType('all');
    setStatus('all');
    setMineOnly(false);
    setEscOnly(false);
    setQ('');
  };
  const quick = (fn: () => void) => {
    reset();
    fn();
  };
  const filtered = type !== 'all' || status !== 'all' || mineOnly || escOnly || q.trim() !== '';
  const title = viewer?.can_view_org_wide ? 'HR helpdesk' : scopes.defaultScope === 'assigned' ? 'Team grievance requests' : 'HR requests';

  return (
    <OpsPage
      title={title}
      subtitle="Grievances, HR queries and feedback"
      right={Plus}
      rightLabel="Raise an HR request"
      onRight={() => router.push('/ops/hr/new' as any)}
      loading={isLoading && !data}
      error={!data ? error : null}
      refreshing={isFetching && !isLoading}
      onRefresh={refetch}
    >
      <DarkCard label={scopes.list.find((x) => x.id === scope)?.label.replace(/ \d+$/, '') ?? 'Tickets'} chip={`${scoped.length} total`}>
        <BigNumber value={String(open.length)} unit={`open · ${scoped.length - open.length} done`} />
        <View style={s.segBar}>
          {segs.map((x, i) => (x.v > 0 ? <View key={i} style={{ flex: x.v / segTotal, backgroundColor: x.c, borderRadius: 4 }} /> : null))}
          {scoped.length === 0 ? <View style={{ flex: 1, backgroundColor: OC.heroFaint, borderRadius: 4 }} /> : null}
        </View>
        <View style={s.cells}>
          {[
            { k: 'mine', n: mine.length, l: 'Need you', c: OC.heroYellow, on: mineOnly, go: () => quick(() => setMineOnly(true)) },
            { k: 'overdue', n: overdue.length, l: 'Overdue', c: OC.heroPink, on: status === 'overdue', go: () => quick(() => setStatus('overdue')) },
            { k: 'esc', n: escalated.length, l: 'Escalated', c: '#C4B5FD', on: escOnly, go: () => quick(() => setEscOnly(true)) },
            { k: 'ack', n: awaiting.length, l: 'Pending ack', c: OC.heroGreen, on: status === 'pending_acknowledgement', go: () => quick(() => setStatus('pending_acknowledgement')) },
          ].map((x) => (
            <Pressable key={x.k} onPress={x.go} style={[s.cell, x.on && s.cellOn]} accessibilityRole="button">
              <Text style={[s.cellNum, { color: x.c }]}>{x.n}</Text>
              <Text style={s.cellLabel} numberOfLines={1}>
                {x.l}
              </Text>
            </Pressable>
          ))}
        </View>
      </DarkCard>

      {/* Type tiles (web KPI cards): tap to filter. */}
      <View style={s.tiles}>
        {[
          { k: 'grievance' as HrTypeFilter, show: true, Icon: Users, tint: 'orange' as TintName, n: grievances.length, sub: `${grievances.filter(isPendingStatus).length} pending`, l: 'Grievances' },
          { k: 'hr_query' as HrTypeFilter, show: showQueries, Icon: CircleHelp, tint: 'blue' as TintName, n: queries.length, sub: `${queries.filter(isPendingStatus).length} pending`, l: 'HR queries' },
          { k: 'confidential' as HrTypeFilter, show: showConfidential, Icon: Lock, tint: 'purple' as TintName, n: confidential.length, sub: 'restricted', l: 'Confidential' },
        ]
          .filter((x) => x.show)
          .map((x) => {
            const on = type === x.k;
            return (
              <Pressable key={x.k} onPress={() => setType(on ? 'all' : x.k)} style={[s.tile, on && { borderColor: TINT[x.tint].fg, borderWidth: 1.5 }]}>
                <View style={[s.tileIcon, { backgroundColor: TINT[x.tint].bg }]}>
                  <x.Icon size={17} color={TINT[x.tint].fg} />
                </View>
                <Text style={s.tileNum}>{x.n}</Text>
                <Text style={s.tileLabel} numberOfLines={1}>
                  {x.l}
                </Text>
                <Text style={[s.tileSub, { color: TINT[x.tint].fg }]} numberOfLines={1}>
                  {x.sub}
                </Text>
              </Pressable>
            );
          })}
      </View>

      {actionList.length ? (
        <View>
          <SectionHead title="Needs your action" right={`${actionList.length}`} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 10 }}>
            {actionList.map((t) => {
              const L = lookOf(t);
              return (
                <Pressable key={t.id} onPress={() => router.push(`/ops/hr/${t.id}` as any)} style={s.actionCard}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={[s.miniIcon, { backgroundColor: TINT[L.tint].bg }]}>
                      <L.Icon size={14} color={TINT[L.tint].fg} />
                    </View>
                    <Text style={s.actionNum} numberOfLines={1}>
                      {t.ticket_number}
                    </Text>
                  </View>
                  <Text style={s.actionSubject} numberOfLines={2}>
                    {t.subject}
                  </Text>
                  <Text style={s.actionMeta} numberOfLines={1}>
                    {submitterName(t)}
                  </Text>
                  <View style={{ marginTop: 8 }}>
                    <HRSlaChip ticket={t} now={now} />
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      <Segmented<HrScope> value={scope} onChange={setScopeChoice} options={scopes.list.map((x) => ({ key: x.id, label: x.label }))} />

      <FilterBar query={q} onQuery={setQ} placeholder="Search number, subject or employee" activeCount={activeChips.length} onOpen={() => setFilterOpen(true)} />
      <ActiveFilters chips={activeChips} onClearAll={reset} />

      <Animated.View key={`head-${listKey}`} entering={FadeIn.duration(200)} style={s.listHead}>
        <Text style={s.listCount}>
          {shown.length} {shown.length === 1 ? 'request' : 'requests'}
          {q.trim() ? ` for “${q.trim()}”` : ''}
        </Text>
      </Animated.View>

      {shown.length === 0 ? (
        <View style={s.empty}>
          <MessageSquareWarning size={26} color={OC.textSoft} />
          <Text style={s.emptyText}>{tickets.length ? 'No HR requests or grievances match these filters.' : 'No HR requests yet.'}</Text>
        </View>
      ) : (
        shown.map((t, i) => {
          const L = lookOf(t);
          const st = STATUS[t.status] ?? STATUS.new;
          const finalLevel = t.has_next_level === false && !['resolved', 'closed', 'pending_acknowledgement'].includes(t.status);
          const sName = submitterName(t);
          return (
            <Appear key={`${listKey}-${t.id}`} index={i}>
            <Pressable onPress={() => router.push(`/ops/hr/${t.id}` as any)} style={[s.card, t.relation?.needs_my_action && s.cardMine]}>
              <View style={s.cardTop}>
                <View style={[s.typeIcon, { backgroundColor: TINT[L.tint].bg }]}>
                  <L.Icon size={18} color={TINT[L.tint].fg} />
                </View>
                <View style={{ flex: 1, marginLeft: 10 }}>
                  <Text style={s.subject} numberOfLines={1}>
                    {t.subject}
                  </Text>
                  <Text style={s.meta} numberOfLines={1}>
                    #{t.ticket_number} · {hrTypeLabel(t.ticket_type)}
                    {t.category?.category_name ? ` · ${t.category.category_name}` : ''}
                  </Text>
                </View>
                <View style={[s.status, { backgroundColor: st.bg }]}>
                  <Text style={[s.statusText, { color: st.fg }]} numberOfLines={1}>
                    {hrStatusLabel(t.status, t.current_level)}
                  </Text>
                </View>
              </View>

              <View style={s.people}>
                {t.is_anonymous ? (
                  <View style={s.anon}>
                    <EyeOff size={12} color={OC.textMuted} />
                  </View>
                ) : (
                  <Initials name={sName} size={24} />
                )}
                <Text style={s.person} numberOfLines={1}>
                  {sName}
                </Text>
                <ChevronRight size={13} color={OC.textSoft} />
                <Initials name={handlerName(t)} size={24} color={OC.primary} />
                <Text style={s.person} numberOfLines={1}>
                  {handlerName(t)}
                </Text>
              </View>

              <View style={s.cardFoot}>
                <LevelPath level={t.current_level} max={t.max_level} />
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
                  {t.relation?.needs_my_action ? (
                    <View style={s.mineTag}>
                      <Zap size={11} color={OC.warningText} />
                      <Text style={s.mineText}>You</Text>
                    </View>
                  ) : null}
                  {finalLevel ? <Text style={s.final}>Final level</Text> : <HRSlaChip ticket={t} now={now} />}
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                    <Clock size={11} color={OC.textSoft} />
                    <Text style={s.time}>{relativeTime(t.created_at, now)}</Text>
                  </View>
                </View>
              </View>
            </Pressable>
            </Appear>
          );
        })
      )}

      <FilterSheet
        visible={filterOpen}
        onClose={() => setFilterOpen(false)}
        sections={sections}
        values={values}
        defaults={DEFAULTS}
        onApply={applyValues}
        countFor={(d) => scoped.filter((t) => passes(t, d)).length}
        noun="requests"
      />
    </OpsPage>
  );
}

const s = StyleSheet.create({
  segBar: { flexDirection: 'row', height: 8, gap: 4, marginTop: 14 },
  cells: { flexDirection: 'row', gap: 6, marginTop: 12 },
  cell: { flex: 1, borderRadius: 14, paddingVertical: 8, paddingHorizontal: 8, backgroundColor: 'rgba(255,255,255,0.06)' },
  cellOn: { backgroundColor: 'rgba(255,255,255,0.18)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)' },
  cellNum: { fontFamily: OF.display, fontSize: 20 },
  cellLabel: { fontFamily: OF.body, fontSize: 11, color: OC.heroMuted, marginTop: 1 },
  tiles: { flexDirection: 'row', gap: 10 },
  tile: { flex: 1, backgroundColor: '#fff', borderRadius: 20, padding: 12, borderWidth: 1, borderColor: 'transparent', ...shadowCard },
  tileIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  tileNum: { fontFamily: OF.display, fontSize: 22, color: OC.text, marginTop: 8 },
  tileLabel: { fontFamily: OF.body, fontSize: 12, color: OC.text },
  tileSub: { fontFamily: 'Urbanist-Bold', fontSize: 11, marginTop: 1 },
  actionCard: { width: 200, backgroundColor: '#fff', borderRadius: 20, padding: 14, borderLeftWidth: 3, borderLeftColor: OC.warning, ...shadowCard },
  miniIcon: { width: 24, height: 24, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  actionNum: { flex: 1, fontFamily: 'Urbanist-Bold', fontSize: 11, color: OC.textMuted },
  actionSubject: { fontFamily: OF.display, fontSize: 14, color: OC.text, marginTop: 8, minHeight: 36 },
  actionMeta: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 4 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 46, borderRadius: 16, backgroundColor: '#fff', paddingHorizontal: 14 },
  searchInput: { flex: 1, fontFamily: OF.body, fontSize: 14, color: OC.text, paddingVertical: 0 },
  listHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  listCount: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  resetPill: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#E6EEF0', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  resetPillText: { fontFamily: OF.display, fontSize: 12, color: OC.primaryDark },
  card: { backgroundColor: '#fff', borderRadius: 22, padding: 14, gap: 10, ...shadowCard },
  cardMine: { borderLeftWidth: 3, borderLeftColor: OC.warning },
  cardTop: { flexDirection: 'row', alignItems: 'center' },
  typeIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  subject: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  meta: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 },
  status: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4, marginLeft: 8, maxWidth: 120 },
  statusText: { fontFamily: OF.display, fontSize: 11 },
  people: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#F6F8F9', borderRadius: 14, paddingHorizontal: 8, paddingVertical: 6 },
  anon: { width: 24, height: 24, borderRadius: 12, backgroundColor: OC.hairline, alignItems: 'center', justifyContent: 'center' },
  person: { flex: 1, fontFamily: 'Urbanist-Bold', fontSize: 12, color: OC.text },
  cardFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  dot: { width: 8, height: 6, borderRadius: 3, backgroundColor: OC.border },
  levelText: { fontFamily: 'Urbanist-Bold', fontSize: 11, color: OC.textMuted, marginLeft: 4 },
  mineTag: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: '#FEF3C7', borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2 },
  mineText: { fontFamily: OF.display, fontSize: 11, color: OC.warningText },
  final: { fontFamily: OF.body, fontStyle: 'italic', fontSize: 11, color: OC.textSoft },
  time: { fontFamily: OF.body, fontSize: 11, color: OC.textSoft },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 30 },
  emptyText: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, textAlign: 'center' },
});
