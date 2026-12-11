/**
 * Checklists · day timeline (Figma pending/08-01) — the screen's landing view.
 *  - today's slots done, on time / late / missed / left (no AI average: sop_completions.ai_avg_score
 *    is never written, so the real on-time rate is shown instead)
 *  - one alert: a missed slot (late entry) or the slot due now
 *  - Mon–Sun strip; past days load that day's runs (GET /api/checklist/history?date=)
 *  - timeline rows open the run (done), start / resume (due, in progress) or a late entry (missed)
 */
import React, { useMemo, useState } from 'react';
import { AnimatedRing, CountUpText, GrowBar } from '@/components/ops/Motion';
import { OpsSkeleton, OpsState, stateKind } from '@/components/ops/States';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { FadeInDown } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { AlertCircle, ChevronLeft, ChevronRight, ClipboardList, History, MoreHorizontal, QrCode, Settings, Sparkles, CloudOff } from 'lucide-react-native';
import { OC, OF, OR, TINT, shadowCard } from '@/components/ops/theme';
import PopoverMenu, { usePopoverAnchor } from '@/components/ops/PopoverMenu';
import { checklistService } from '@/services/checklistService';
import { getISTDateParts, fmt12h, fmtRemaining } from '@/utils/checklistTime';
import { haptics } from '@/lib/haptics';
import { buildDaySlots, daySummary, weekOf, type DaySlot } from './daySlots';
import Tap from '@/components/ui/Tap';

const FREQ: Record<string, string> = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', on_demand: 'On demand' };
const freqLabel = (f?: string) => {
  const m = String(f ?? '').match(/^every_(\d+)_hours?$/);
  return m ? `Every ${m[1]} hr${m[1] === '1' ? '' : 's'}` : FREQ[String(f)] ?? '';
};
const t12 = (d: Date) => fmt12h(`${String(getISTDateParts(d).hour).padStart(2, '0')}:${String(getISTDateParts(d).minute).padStart(2, '0')}`);
const who = (r: any) => r?.user?.full_name || r?.completed_by_user?.full_name || null;

export default function ChecklistToday(p: {
  propertyId: string;
  propertyName: string;
  templates: any[];
  recentRuns: any[];
  now: Date;
  isAdmin: boolean;
  loading: boolean;
  error: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onStart: (template: any, run?: any) => void;
  onLateEntry: (template: any, dateIso: string, slotTime: string) => void;
  onOpenRun: (run: any) => void;
  onHistory: () => void;
  onTemplates: () => void;
  onSettings: () => void;
  onLearning: () => void;
  onBack?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const todayIso = getISTDateParts(p.now).isoDate;
  const [day, setDay] = useState(todayIso);
  const isToday = day === todayIso;
  const menu = usePopoverAnchor();

  // Past days: the list endpoint only carries recent runs, so fetch that day's runs.
  const past = useQuery({
    queryKey: ['checklist', p.propertyId, 'day', day],
    enabled: !isToday && !!p.propertyId,
    staleTime: 60_000,
    queryFn: async () => (await checklistService.fetchHistory(p.propertyId, { date: day })).completions ?? [],
  });

  const runs = useMemo(() => {
    const byId = new Map<string, any>();
    for (const r of p.recentRuns) byId.set(r.id, r);
    for (const r of past.data ?? []) byId.set(r.id, { ...byId.get(r.id), ...r });
    return Array.from(byId.values());
  }, [p.recentRuns, past.data]);

  const slots = useMemo(() => buildDaySlots(p.templates, runs, day, p.now), [p.templates, runs, day, p.now]);
  const sum = useMemo(() => daySummary(slots), [slots]);
  const week = useMemo(() => weekOf(todayIso), [todayIso]);
  const runDays = useMemo(() => new Set(p.recentRuns.map((r) => r.completion_date)), [p.recentRuns]);

  const alert = useMemo(() => {
    const missed = slots.find((s) => s.status === 'missed');
    if (missed) return { slot: missed, text: `${missed.template.title} · missed the ${t12(missed.start)} slot`, action: 'Late entry' };
    const due = isToday ? slots.find((s) => s.status === 'due') : null;
    if (due) return { slot: due, text: `${due.template.title} is due now · until ${t12(due.end)}`, action: 'Start' };
    return null;
  }, [slots, isToday]);

  const tap = (s: DaySlot) => {
    haptics.tap();
    if (s.status === 'done' || s.status === 'late') return s.run && p.onOpenRun(s.run);
    if (s.status === 'in_progress') return p.onStart(s.template, s.run);
    // A pre-made pending row for this slot is reused, like the old list's Start.
    if (s.status === 'due') return p.onStart(s.template, s.run && s.run.status !== 'completed' ? s.run : undefined);
    if (s.status === 'missed') {
      return Alert.alert('Start a late entry?', `${s.template.title}\n${t12(s.start)} to ${t12(s.end)} slot. It will be marked late.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Start late entry', onPress: () => p.onLateEntry(s.template, day, s.startLabel) },
      ]);
    }
  };

  const done = sum.finished;
  const total = Math.max(sum.total, 1);
  const R = 46;
  const C = 2 * Math.PI * R;

  return (
    <View style={{ flex: 1, backgroundColor: OC.bg }}>
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 120 }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={p.refreshing} onRefresh={p.onRefresh} tintColor={OC.primary} />}
      >
        <View style={s.topRow}>
          <Tap onPress={p.onBack ?? (() => router.back())} style={s.round} accessibilityLabel="Back" hitSlop={6}>
            <ChevronLeft size={22} color={OC.text} />
          </Tap>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Tap onPress={() => router.push(`/property/${p.propertyId}/checklist/scan` as any)} style={s.round} accessibilityLabel="Scan a checklist QR" hitSlop={6}>
              <QrCode size={19} color={OC.text} />
            </Tap>
            <Pressable ref={menu.ref} onPress={menu.open} style={s.round} accessibilityLabel="More" hitSlop={6}>
              <MoreHorizontal size={20} color={OC.text} />
            </Pressable>
          </View>
        </View>
        <Text style={s.eyebrow} numberOfLines={1}>
          {[p.propertyName, new Date(`${day}T12:00:00+05:30`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })].filter(Boolean).join(' · ')}
        </Text>
        <Text style={s.title}>Checklists</Text>

        {p.error && !p.templates.length ? (
          <View style={[s.card, s.center]}>
            <CloudOff size={22} color={OC.textMuted} />
            <Text style={s.emptyTitle}>Couldn't load checklists</Text>
            <Tap onPress={p.onRefresh} style={s.retry}>
              <Text style={s.retryText}>Try again</Text>
            </Tap>
          </View>
        ) : null}

        {/* Day summary */}
        <Animated.View entering={FadeInDown.duration(240)} style={[s.card, s.sumCard]}>
          <AnimatedRing size={112} stroke={11} value={p.loading ? 0 : (done / total) * 100}>
            <CountUpText style={s.ringNum} text={p.loading ? '–' : `${done}/${sum.total}`} />
            <Text style={s.ringSub}>slots done</Text>
          </AnimatedRing>
          <View style={{ flex: 1, marginLeft: 16 }}>
            <Text style={s.label}>{isToday ? 'Today' : 'This day'}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
              <CountUpText style={s.big} text={sum.onTimePct != null ? `${sum.onTimePct}%` : '—'} />
              <Text style={s.bigSub}> on time</Text>
            </View>
            <GrowBar k={`${day}-${sum.done}-${sum.missed}`}>
            <View style={s.bar}>
              {[
                [sum.done, OC.primary],
                [sum.late, '#A7C0C5'],
                [sum.missed, OC.navy],
                [sum.left, '#E6EEF0'],
              ].map(([v, c], i) => (Number(v) > 0 ? <View key={i} style={{ flex: Number(v), backgroundColor: c as string, borderRadius: 3 }} /> : null))}
              {sum.total === 0 ? <View style={{ flex: 1, backgroundColor: '#E6EEF0', borderRadius: 3 }} /> : null}
            </View>
            </GrowBar>
            <View style={s.legend}>
              {[
                ['On time', sum.done, OC.primary],
                ['Late', sum.late, '#A7C0C5'],
                ['Missed', sum.missed, OC.navy],
                ['Left', sum.left, '#E6EEF0'],
              ].map(([l, v, c]) => (
                <View key={l as string} style={s.legendItem}>
                  <View style={[s.legendDot, { backgroundColor: c as string }]} />
                  <Text style={s.legendText}>
                    {l} <Text style={s.legendNum}>{v as number}</Text>
                  </Text>
                </View>
              ))}
            </View>
          </View>
        </Animated.View>

        {alert ? (
          <Animated.View entering={FadeInDown.duration(240).delay(40)}>
            <Tap scaleTo={0.985} onPress={() => tap(alert.slot)} style={s.alert} accessibilityRole="button">
              <View style={s.alertIcon}>
                <AlertCircle size={14} color="#fff" />
              </View>
              <Text style={s.alertText} numberOfLines={2}>{alert.text}</Text>
              <Text style={s.alertAction}>{alert.action}</Text>
              <ChevronRight size={15} color="#C9D6DA" />
            </Tap>
          </Animated.View>
        ) : null}

        {/* Week strip */}
        <View style={s.week}>
          {week.map((d) => {
            const dt = new Date(`${d}T12:00:00+05:30`);
            const on = d === day;
            const future = d > todayIso;
            return (
              <Tap
                key={d}
                disabled={future}
                onPress={() => { haptics.select(); setDay(d); }}
                style={[s.dayCell, on && s.dayOn, future && { opacity: 0.45 }]}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
              >
                <Text style={[s.dow, on && { color: '#fff' }]}>{dt.toLocaleDateString('en-GB', { weekday: 'narrow' })}</Text>
                <Text style={[s.dnum, on && { color: '#fff' }]}>{dt.getUTCDate()}</Text>
                <View style={[s.dayDot, { backgroundColor: runDays.has(d) ? (on ? '#fff' : OC.primary) : 'transparent' }]} />
              </Tap>
            );
          })}
        </View>

        <View style={s.tlHead}>
          <Text style={s.label}>Timeline</Text>
          <Text style={s.tlMeta}>{sum.total} slot{sum.total === 1 ? '' : 's'}</Text>
        </View>

        {p.loading || (!isToday && past.isLoading) ? <OpsSkeleton variant="list" count={3} style={{ marginTop: 6 }} /> : null}
        {!p.loading && !past.isLoading && slots.length === 0 ? (
          <View style={[s.card, s.center]}>
            <ClipboardList size={22} color={OC.textMuted} />
            <Text style={s.emptyTitle}>Nothing scheduled{isToday ? ' today' : ' this day'}</Text>
            <Text style={s.emptySub}>Running checklists with a time window show here.</Text>
          </View>
        ) : null}

        {slots.map((sl, i) => (
          <SlotRow key={sl.key} slot={sl} index={i} last={i === slots.length - 1} now={p.now} isToday={isToday} onPress={() => tap(sl)} />
        ))}
      </ScrollView>

      <PopoverMenu
        {...menu.props}
        sections={[
          [{ key: 'history', label: 'All runs', icon: History, onPress: p.onHistory }],
          p.isAdmin
            ? [
                { key: 'templates', label: 'Templates', icon: ClipboardList, onPress: p.onTemplates },
                { key: 'settings', label: 'Settings', icon: Settings, onPress: p.onSettings },
                { key: 'learning', label: 'AI learning loop', icon: Sparkles, onPress: p.onLearning },
              ]
            : [],
        ]}
      />
    </View>
  );
}

function SlotRow({ slot, index, last, now, isToday, onPress }: { slot: DaySlot; index: number; last: boolean; now: Date; isToday: boolean; onPress: () => void }) {
  const t = slot.template;
  const window = slot.end > slot.start ? `${t12(slot.start)} to ${t12(slot.end)}` : t12(slot.start);
  let chip: { text: string; fg: string; bg?: string } = { text: '', fg: OC.textMuted };
  let sub = [freqLabel(t.frequency), window].filter(Boolean).join(' · ');
  switch (slot.status) {
    case 'done':
      chip = { text: 'Done', fg: OC.successText, bg: TINT.green.bg };
      sub = [who(slot.run), slot.run?.completed_at ? `done ${t12(new Date(slot.run.completed_at))}` : null].filter(Boolean).join(' · ') || sub;
      break;
    case 'late':
      chip = { text: 'Late', fg: OC.warningText, bg: TINT.amber.bg };
      sub = [who(slot.run), slot.run?.completed_at ? `done ${t12(new Date(slot.run.completed_at))}` : null].filter(Boolean).join(' · ') || sub;
      break;
    case 'in_progress':
      chip = { text: 'In progress', fg: '#1D4ED8', bg: TINT.blue.bg };
      sub = [who(slot.run), 'tap to resume'].filter(Boolean).join(' · ');
      break;
    case 'missed':
      chip = { text: 'Missed slot', fg: OC.errorText, bg: TINT.red.bg };
      break;
    case 'due':
      chip = { text: 'Due now', fg: OC.navy };
      break;
    case 'upcoming':
      chip = { text: isToday ? `Next in ${fmtRemaining(slot.start.getTime() - now.getTime())}` : 'Scheduled', fg: OC.textMuted };
      break;
    default:
      chip = { text: 'Not done', fg: OC.textSoft };
  }
  const due = slot.status === 'due';
  const dotStyle =
    slot.status === 'done' || slot.status === 'late'
      ? { backgroundColor: OC.primary, borderColor: OC.primary }
      : slot.status === 'missed'
        ? { backgroundColor: OC.navy, borderColor: OC.navy }
        : slot.status === 'due' || slot.status === 'in_progress'
          ? { backgroundColor: '#fff', borderColor: OC.navy, borderWidth: 4 }
          : { backgroundColor: '#fff', borderColor: '#CBD8DB' };

  return (
    <Animated.View entering={index < 10 ? FadeInDown.duration(220).delay(index * 35) : undefined} style={s.row}>
      <Text style={[s.time, (slot.status === 'upcoming' || slot.status === 'not_done') && { color: OC.textSoft }]}>{slot.startLabel}</Text>
      <View style={s.rail}>
        <View style={[s.dot, dotStyle]} />
        {!last ? <View style={s.line} /> : null}
      </View>
      <Tap scaleTo={0.985} onPress={onPress} style={({ pressed }) => [s.slot, due && s.slotDue, pressed && { transform: [{ scale: 0.985 }] }]} accessibilityRole="button">
        <View style={{ flex: 1 }}>
          <Text style={s.slotTitle} numberOfLines={1}>{t.title}</Text>
          <Text style={s.slotSub} numberOfLines={1}>{sub}</Text>
        </View>
        <View style={[s.chip, chip.bg ? { backgroundColor: chip.bg } : null]}>
          {due ? <View style={s.ringDot} /> : null}
          <Text style={[s.chipText, { color: chip.fg }]} numberOfLines={1}>{chip.text}</Text>
        </View>
      </Tap>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  topRow: { flexDirection: 'row', justifyContent: 'space-between' },
  round: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadowCard },
  eyebrow: { fontFamily: OF.display, fontSize: 12, letterSpacing: 0.8, textTransform: 'uppercase', color: OC.textSoft, marginTop: 16 },
  title: { fontFamily: OF.display, fontSize: 30, lineHeight: 38, color: OC.text, marginTop: 2 },
  card: { backgroundColor: '#fff', borderRadius: OR.xl, padding: 16, marginTop: 14, ...shadowCard },
  center: { alignItems: 'center', gap: 6, paddingVertical: 22 },
  sumCard: { flexDirection: 'row', alignItems: 'center' },
  ringNum: { fontFamily: OF.display, fontSize: 22, color: OC.text },
  ringSub: { fontFamily: OF.body, fontSize: 11, color: OC.textMuted },
  label: { fontFamily: OF.display, fontSize: 12, letterSpacing: 0.8, textTransform: 'uppercase', color: OC.textSoft },
  big: { fontFamily: OF.display, fontSize: 26, color: OC.text, marginTop: 4 },
  bigSub: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  bar: { flexDirection: 'row', gap: 3, height: 7, marginTop: 10 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 10, rowGap: 4, marginTop: 10 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendDot: { width: 9, height: 9, borderRadius: 3 },
  legendText: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted },
  legendNum: { fontFamily: OF.display, color: OC.text },
  alert: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: OC.navy, borderRadius: 22, padding: 14, marginTop: 12 },
  alertIcon: { width: 26, height: 26, borderRadius: 13, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },
  alertText: { flex: 1, fontFamily: OF.body, fontSize: 14, color: '#fff' },
  alertAction: { fontFamily: OF.display, fontSize: 13, color: '#C9D6DA' },
  week: { flexDirection: 'row', gap: 6, marginTop: 14 },
  dayCell: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: 18, backgroundColor: '#fff', ...shadowCard },
  dayOn: { backgroundColor: OC.navy },
  dow: { fontFamily: 'Urbanist-Bold', fontSize: 12, color: OC.textMuted },
  dnum: { fontFamily: OF.display, fontSize: 17, color: OC.text, marginTop: 2 },
  dayDot: { width: 5, height: 5, borderRadius: 3, marginTop: 4 },
  tlHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 20, marginBottom: 6 },
  tlMeta: { fontFamily: 'Urbanist-Bold', fontSize: 13, color: OC.primaryDark },
  row: { flexDirection: 'row', alignItems: 'stretch' },
  time: { width: 46, fontFamily: OF.display, fontSize: 13, color: OC.text, paddingTop: 24 },
  rail: { width: 22, alignItems: 'center' },
  dot: { width: 16, height: 16, borderRadius: 8, borderWidth: 2.5, marginTop: 26 },
  line: { flex: 1, width: 2, backgroundColor: '#DCE6E8', marginTop: 3 },
  slot: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#fff', borderRadius: 20, padding: 14, marginLeft: 6, marginVertical: 5, borderWidth: 2, borderColor: 'transparent', ...shadowCard },
  slotDue: { borderColor: OC.navy },
  slotTitle: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  slotSub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 999, paddingHorizontal: 9, height: 26, maxWidth: 130 },
  chipText: { fontFamily: OF.display, fontSize: 12 },
  ringDot: { width: 9, height: 9, borderRadius: 5, borderWidth: 2.5, borderColor: OC.navy },
  emptyTitle: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  emptySub: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, textAlign: 'center' },
  retry: { marginTop: 8, backgroundColor: OC.navy, borderRadius: 14, paddingHorizontal: 18, paddingVertical: 10 },
  retryText: { fontFamily: OF.display, fontSize: 14, color: '#fff' },
});
