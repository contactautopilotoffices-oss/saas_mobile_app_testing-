/**
 * Ticket timeline (owner 2026-11-20 "make the timeline perfect").
 * Audit of the old "Sequence of Events":
 *  - events were listed by source (activity, then escalations, then procurement), not by time;
 *  - every event was a heavy bordered card in its own colour, hard to scan;
 *  - long date strings on every row, no day grouping, no sense of "where is it now".
 * Now: one feed sorted by time, grouped by day, light rows on a rail with a coloured icon,
 * "from → to" pills, notes as quotes, a "Now" node with the current status, filter chips
 * and a short staggered entrance. Same data and labels as before (web activity log names).
 */
import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown, LinearTransition } from 'react-native-reanimated';
import {
  ArrowRight, ArrowUpCircle, CircleCheck, CirclePlay, CirclePause, CirclePlus, CircleX, Flag, PackageCheck, Package,
  RefreshCw, ShoppingBag, TriangleAlert, Truck, UserRoundCheck, Wrench, FileText, Activity, Radio,
} from 'lucide-react-native';
import { OC, OF, OR, TINT } from '@/components/ops/theme';

type Tone = keyof typeof TINT;
type Kind = 'work' | 'assign' | 'material' | 'escalation' | 'other';

export interface TimelineEvent {
  id: string;
  at: string;
  kind: Kind;
  title: string;
  icon: any;
  tone: Tone;
  actor?: string | null;
  from?: string | null;
  to?: string | null;
  note?: string | null;
  badge?: string | null;
}

const pretty = (v?: string | null) => (v ? v.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase()) : '');

/** Turns the ticket's activity, escalation and procurement logs into one sorted list. */
export function buildTimelineEvents({
  ticket,
  activities,
  escalationLogs,
  procurementLogs,
  userNameMap,
  activityValues,
}: {
  ticket: any;
  activities: any[];
  escalationLogs: any[];
  procurementLogs: any[];
  userNameMap: Record<string, string>;
  activityValues: (a: any) => { old_value?: string | null; new_value?: string | null } | null;
}): TimelineEvent[] {
  const name = (id?: string | null) => (id ? userNameMap[id] ?? null : null);
  const out: TimelineEvent[] = [];
  if (ticket?.created_at) {
    out.push({ id: 'created', at: ticket.created_at, kind: 'other', title: 'Ticket raised', icon: CirclePlus, tone: 'slate', actor: ticket.creator?.full_name ?? null, note: ticket.description ?? null });
  }
  for (const act of activities ?? []) {
    const v = activityValues(act);
    const a: string = act.action ?? '';
    const actorId = act.performed_by || act.user_id;
    const actor = act.user?.full_name || name(actorId) || 'System';
    let e: Partial<TimelineEvent> = { kind: 'other', icon: Activity, tone: 'slate', title: pretty(a) || 'Update' };
    if (a.includes('reassign') || a === 'assigned') {
      e = { kind: 'assign', icon: UserRoundCheck, tone: 'blue', title: a === 'assigned' ? 'Assigned' : 'Reassigned', from: name(v?.old_value) ?? (v?.old_value ? null : 'Unassigned'), to: name(v?.new_value) ?? 'No assignee' };
    } else if (a === 'reopened') {
      e = { kind: 'work', icon: RefreshCw, tone: 'blue', title: 'Reopened' };
    } else if (a === 'work_started' || a === 'in_progress') {
      e = { kind: 'work', icon: CirclePlay, tone: 'amber', title: 'Work started' };
    } else if (a === 'work_paused' || a === 'paused') {
      e = { kind: 'work', icon: CirclePause, tone: 'amber', title: 'Work paused' };
    } else if (a === 'work_resumed' || a === 'resumed') {
      e = { kind: 'work', icon: CirclePlay, tone: 'amber', title: 'Work resumed' };
    } else if (a === 'completed' || a === 'resolved') {
      e = { kind: 'work', icon: CircleCheck, tone: 'green', title: 'Completed' };
    } else if (a === 'closed') {
      e = { kind: 'work', icon: CircleCheck, tone: 'green', title: 'Closed' };
    } else if (a === 'force_closed') {
      e = { kind: 'work', icon: CircleX, tone: 'red', title: 'Force closed' };
    } else if (a === 'priority_changed' || a === 'priority') {
      e = { kind: 'other', icon: Flag, tone: 'orange', title: 'Priority changed', from: v?.old_value ? pretty(v.old_value) : null, to: v?.new_value ? pretty(v.new_value) : null };
    } else if (a === 'asset_worked_on') {
      e = { kind: 'work', icon: Wrench, tone: 'blue', title: 'Asset work logged', badge: v?.old_value ?? null, note: v?.new_value ?? null };
    } else if (a === 'sla_breached') {
      e = { kind: 'escalation', icon: TriangleAlert, tone: 'red', title: 'SLA breached' };
    } else if (a === 'edited' || a === 'ticket_edited' || a === 'content_updated' || a === 'updated') {
      e = { kind: 'other', icon: FileText, tone: 'slate', title: 'Request edited', note: v?.new_value ?? null };
    } else if (a.startsWith('procurement_') || a.startsWith('material_')) {
      const deleted = a.includes('delet') || a.includes('cancel') || a.includes('reject');
      e = { kind: 'material', icon: deleted ? CircleX : Package, tone: deleted ? 'red' : 'purple', title: pretty(a).replace(/^Procurement /, 'Material ').replace(/^Material /, 'Material ').trim(), note: v?.new_value ?? null };
    } else if (a.startsWith('vendor_procurement_')) {
      const t: Record<string, string> = {
        vendor_procurement_tagged: 'Procurement tagged for vendor',
        vendor_procurement_updated: 'Vendor request updated',
        vendor_procurement_removed: 'Vendor request removed',
        vendor_procurement_arranged: 'Vendor arranged',
        vendor_procurement_arranged_updated: 'Vendor details updated',
      };
      e = { kind: 'material', icon: ShoppingBag, tone: a.includes('arranged') ? 'green' : 'amber', title: t[a] ?? pretty(a) };
    }
    // Generic status / value change for anything not handled above.
    const isToken = (x?: string | null) => !!x && x.length <= 24 && /^[a-z0-9_]+$/i.test(x);
    if (e.from === undefined && e.to === undefined && e.note === undefined && v?.new_value && !['asset_worked_on'].includes(a) && e.kind !== 'assign') {
      if (isToken(v.new_value)) {
        e.from = v.old_value && isToken(v.old_value) ? pretty(v.old_value) : null;
        e.to = pretty(v.new_value);
      } else {
        e.note = v.new_value;
      }
    }
    out.push({ id: `a-${act.id}`, at: act.created_at, actor, note: e.note ?? (!v?.new_value ? act.notes ?? null : null), ...e } as TimelineEvent);
  }
  for (const log of escalationLogs ?? []) {
    out.push({
      id: `e-${log.id}`,
      at: log.escalated_at,
      kind: 'escalation',
      icon: ArrowUpCircle,
      tone: 'red',
      title: `Escalated L${log.from_level} → L${log.to_level ?? 'Final'}`,
      badge: log.reason === 'timeout' ? 'SLA timeout' : log.reason === 'manual' ? 'Manual' : log.reason ?? null,
      from: log.from_employee?.full_name ?? 'Unassigned',
      to: log.to_employee?.full_name ?? 'No assignee',
    });
  }
  for (const log of procurementLogs ?? []) {
    const a: string = log.action ?? '';
    const map: Record<string, [any, Tone]> = {
      approved: [CircleCheck, 'green'],
      rejected: [CircleX, 'red'],
      cancelled: [CircleX, 'red'],
      ordered: [Truck, 'slate'],
      delivered: [PackageCheck, 'green'],
      quoted: [FileText, 'amber'],
    };
    const [icon, tone] = map[a] ?? [Package, 'purple'];
    out.push({
      id: `p-${log.id}`,
      at: log.created_at,
      kind: 'material',
      icon,
      tone,
      title: a ? `Material ${pretty(a).toLowerCase()}` : 'Material update',
      badge: log.status ? (log.status === 'pending_quotation' ? 'Pending quotation' : pretty(log.status)) : null,
      actor: log.user?.full_name || name(log.user_id) || 'System',
      note: log.notes ?? null,
    });
  }
  return out.filter((e) => e.at).sort((x, y) => new Date(x.at).getTime() - new Date(y.at).getTime());
}

const FILTERS: { key: 'all' | Kind; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'work', label: 'Work' },
  { key: 'assign', label: 'People' },
  { key: 'material', label: 'Materials' },
  { key: 'escalation', label: 'Escalations' },
];

const dayLabel = (d: Date) => {
  const today = new Date();
  const y = new Date();
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
};
const timeLabel = (d: Date) => d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
const initials = (n?: string | null) => (n ?? '?').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();

function sinceLabel(iso?: string | null) {
  if (!iso) return null;
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins}m`;
  const h = Math.round(mins / 60);
  if (h < 48) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}

export default function TicketTimeline({ events, statusLabel, statusTone, raisedAt }: { events: TimelineEvent[]; statusLabel: string; statusTone: Tone; raisedAt?: string | null }) {
  const [filter, setFilter] = useState<'all' | Kind>('all');
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: events.length };
    for (const e of events) c[e.kind] = (c[e.kind] ?? 0) + 1;
    return c;
  }, [events]);
  const shown = filter === 'all' ? events : events.filter((e) => e.kind === filter);

  // Group by day, oldest first, so the story reads top to bottom and ends at "Now".
  const groups = useMemo(() => {
    const g: { day: string; items: TimelineEvent[] }[] = [];
    for (const e of shown) {
      const d = dayLabel(new Date(e.at));
      if (!g.length || g[g.length - 1].day !== d) g.push({ day: d, items: [] });
      g[g.length - 1].items.push(e);
    }
    return g;
  }, [shown]);

  const age = sinceLabel(raisedAt);
  let n = 0;

  return (
    <View style={s.card}>
      <View style={s.head}>
        <Text style={s.title}>Timeline</Text>
        <Text style={s.headMeta}>{events.length} events{age ? ` · open ${age}` : ''}</Text>
      </View>

      <View style={s.filters}>
        {FILTERS.filter((f) => f.key === 'all' || (counts[f.key] ?? 0) > 0).map((f) => {
          const on = filter === f.key;
          return (
            <Pressable key={f.key} onPress={() => setFilter(f.key)} style={[s.chip, on && s.chipOn]} accessibilityRole="button" accessibilityState={{ selected: on }}>
              <Text style={[s.chipText, on && s.chipTextOn]}>
                {f.label} {counts[f.key] ?? 0}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {groups.length === 0 ? <Text style={s.empty}>Nothing here yet.</Text> : null}

      {groups.map((g) => (
        <Animated.View key={g.day + filter} layout={LinearTransition.duration(220)}>
          <Text style={s.day}>{g.day}</Text>
          {g.items.map((e) => {
            const t = TINT[e.tone];
            const Icon = e.icon;
            const d = new Date(e.at);
            const delay = Math.min(n++ * 45, 450);
            return (
              <Animated.View key={e.id} entering={FadeInDown.duration(280).delay(delay)} style={s.row}>
                <View style={s.rail}>
                  <View style={[s.dot, { backgroundColor: t.bg }]}>
                    <Icon size={15} color={t.fg} strokeWidth={2.2} />
                  </View>
                  <View style={s.line} />
                </View>
                <View style={s.body}>
                  <View style={s.titleRow}>
                    <Text style={s.evTitle} numberOfLines={2}>
                      {e.title}
                    </Text>
                    <Text style={s.time}>{timeLabel(d)}</Text>
                  </View>
                  {e.actor ? (
                    <View style={s.actorRow}>
                      <View style={s.avatar}>
                        <Text style={s.avatarText}>{initials(e.actor)}</Text>
                      </View>
                      <Text style={s.actor} numberOfLines={1}>
                        {e.actor}
                      </Text>
                      {e.badge ? (
                        <View style={[s.badge, { backgroundColor: t.bg }]}>
                          <Text style={[s.badgeText, { color: t.fg }]} numberOfLines={1}>
                            {e.badge}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  ) : e.badge ? (
                    <View style={[s.badge, { backgroundColor: t.bg, alignSelf: 'flex-start', marginTop: 4 }]}>
                      <Text style={[s.badgeText, { color: t.fg }]}>{e.badge}</Text>
                    </View>
                  ) : null}
                  {e.from || e.to ? (
                    <View style={s.change}>
                      {e.from ? (
                        <>
                          <Text style={s.changeFrom} numberOfLines={1}>
                            {e.from}
                          </Text>
                          <ArrowRight size={12} color={OC.textSoft} />
                        </>
                      ) : null}
                      <Text style={[s.changeTo, { color: t.fg }]} numberOfLines={1}>
                        {e.to}
                      </Text>
                    </View>
                  ) : null}
                  {e.note ? (
                    <Text style={s.note} numberOfLines={3}>
                      {e.note}
                    </Text>
                  ) : null}
                </View>
              </Animated.View>
            );
          })}
        </Animated.View>
      ))}

      {/* Where the ticket stands now */}
      {filter === 'all' ? (
        <Animated.View entering={FadeInDown.duration(280).delay(Math.min(n * 45, 500))} style={s.row}>
          <View style={s.rail}>
            <View style={[s.dot, s.nowDot, { borderColor: TINT[statusTone].fg }]}>
              <Radio size={14} color={TINT[statusTone].fg} strokeWidth={2.4} />
            </View>
          </View>
          <View style={[s.body, s.nowBody, { backgroundColor: TINT[statusTone].bg }]}>
            <Text style={[s.evTitle, { color: TINT[statusTone].fg }]}>Now · {pretty(statusLabel.toLowerCase())}</Text>
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: '#fff', borderRadius: 26, padding: 16, borderWidth: 1, borderColor: OC.hairline },
  head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  title: { fontFamily: OF.display, fontSize: 16, color: OC.text },
  headMeta: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12, marginBottom: 4 },
  chip: { height: 30, paddingHorizontal: 11, borderRadius: OR.pill, backgroundColor: OC.bg, justifyContent: 'center' },
  chipOn: { backgroundColor: OC.navy },
  chipText: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted },
  chipTextOn: { color: '#fff' },
  empty: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, paddingVertical: 16, textAlign: 'center' },
  day: { fontFamily: OF.display, fontSize: 12, color: OC.textSoft, letterSpacing: 0.6, textTransform: 'uppercase', marginTop: 14, marginBottom: 8 },
  row: { flexDirection: 'row' },
  rail: { width: 34, alignItems: 'center' },
  dot: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  nowDot: { backgroundColor: '#fff', borderWidth: 2 },
  line: { flex: 1, width: 2, borderRadius: 1, backgroundColor: OC.hairline, marginVertical: 3 },
  body: { flex: 1, marginLeft: 10, paddingBottom: 16 },
  nowBody: { flex: 1, paddingVertical: 7, paddingHorizontal: 12, borderRadius: 12, alignSelf: 'flex-start', marginTop: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, minHeight: 30, paddingTop: 5 },
  evTitle: { flex: 1, fontFamily: OF.display, fontSize: 14, color: OC.text },
  time: { fontFamily: OF.body, fontSize: 12, color: OC.textSoft, marginTop: 1 },
  actorRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  avatar: { width: 18, height: 18, borderRadius: 9, backgroundColor: OC.primary, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: OF.display, fontSize: 10, color: '#fff' },
  actor: { flexShrink: 1, fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  badge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, maxWidth: 140 },
  badgeText: { fontFamily: OF.body, fontSize: 11 },
  change: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', marginTop: 8, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, backgroundColor: OC.bg, maxWidth: '100%' },
  changeFrom: { flexShrink: 1, fontFamily: OF.body, fontSize: 12, color: OC.textMuted },
  changeTo: { flexShrink: 1, fontFamily: OF.display, fontSize: 12 },
  note: { marginTop: 8, paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: OC.border, fontFamily: OF.bodyRegular, fontSize: 13, lineHeight: 18, color: OC.textMuted },
});
