/**
 * Ticket card — follows the web ticket card (saas_one frontend/components/shared/TicketCard.tsx, 2026-11 redesign
 * 4ef3d623 / 56602a98 / e86b8442): a progress strip with a live "Open" timer, photo with a priority road
 * sign, title (3 lines), status and flag chips (Internal, Within SLA, Vendor tagged, Materials), SLA paused / breached
 * notes, who raised it and who is serving, the escalation chain, then number · date and "View".
 * Owner 2026-11-24: "for ticket list take inspiration from web app UI".
 */
import React, { memo, useEffect, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Circle, Path, Polygon, Text as SvgText, Defs, Pattern, Rect } from 'react-native-svg';
import Animated, { useSharedValue, useAnimatedStyle, withRepeat, withTiming, interpolateColor, Easing, cancelAnimation } from 'react-native-reanimated';
import { Lock, Package, MoreHorizontal, ImageOff, Tag, Pause, AlertCircle, ChevronRight, ArrowRight } from 'lucide-react-native';
import SafeImage from '@/components/ui/SafeImage';
import { OC, OF } from '@/components/ops/theme';
import { resolveStorageUrl } from '@/lib/storageUrl';
import Tap from '@/components/ui/Tap';
import { getTicketProgress } from '@/utils/ticketing/ticketProgress';

/** Fix jammed @mentions in raw titles ("leakge@SANJAY") without hiding info. */
function cleanTitleText(raw?: string | null) {
  const s = String(raw || '').trim();
  if (!s) return 'Untitled ticket';
  return s.replace(/([A-Za-z0-9.])@/g, '$1 @').replace(/\s{2,}/g, ' ');
}

/* ------------------------------------------------------------------ shared one-second tick */

// One interval for every visible card (a per-card interval would be N timers on a long list).
const tickers = new Set<(n: number) => void>();
let tickTimer: ReturnType<typeof setInterval> | null = null;
function useSecondTick(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    tickers.add(setNow);
    if (!tickTimer) tickTimer = setInterval(() => { const n = Date.now(); tickers.forEach((f) => f(n)); }, 1000);
    return () => {
      tickers.delete(setNow);
      if (!tickers.size && tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    };
  }, [active]);
  return now;
}

/* ------------------------------------------------------------------ web rules */

const CLOSED = ['resolved', 'closed', 'completed'];
const STEP_FG = { Raised: '#374151', Assigned: OC.primaryDark, Working: '#92400E', Check: '#6D28D9', Done: '#047857' };

/** Web TicketsView status mapping: closed → Completed; in progress / validation / waitlist as they are; else Assigned or Open. */
type CardStatus = 'OPEN' | 'ASSIGNED' | 'IN_PROGRESS' | 'COMPLETED' | 'PENDING_VALIDATION' | 'WAITLIST';
function cardStatus(status: string, assigned: boolean): CardStatus {
  const s = String(status || '').toLowerCase();
  if (CLOSED.includes(s)) return 'COMPLETED';
  if (['in_progress', 'paused', 'work_started'].includes(s)) return 'IN_PROGRESS';
  if (s === 'pending_validation') return 'PENDING_VALIDATION';
  if (s === 'waitlist') return 'WAITLIST';
  return assigned || s === 'assigned' ? 'ASSIGNED' : 'OPEN';
}
const CHIP: Record<CardStatus, { label: string; bg: string; fg: string }> = {
  OPEN: { label: 'Open', bg: '#F3F4F6', fg: '#374151' },
  ASSIGNED: { label: 'Assigned', bg: '#E6EEF0', fg: OC.primaryDark },
  IN_PROGRESS: { label: 'In progress', bg: '#FEF3C7', fg: '#B45309' },
  COMPLETED: { label: 'Completed', bg: '#D1FAE5', fg: '#047857' },
  PENDING_VALIDATION: { label: 'Pending validation', bg: '#EDE9FE', fg: '#6D28D9' },
  WAITLIST: { label: 'Waitlisted', bg: '#F3E8FF', fg: '#7E22CE' },
};

/** 1d 2h 3m · 2h 5m 3s · 4m 10s · 9s */
function elapsed(ms: number) {
  const t = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(t / 86400), h = Math.floor((t % 86400) / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  if (d) return `${d}d ${h}h ${m}m`;
  if (h) return `${h}h ${m}m ${s}s`;
  if (m) return `${m}m ${s}s`;
  return `${s}s`;
}
const ageColor = (ms: number) => (ms < 3_600_000 ? '#047857' : ms < 86_400_000 ? '#92400E' : ms < 3 * 86_400_000 ? '#C2410C' : '#BE123C');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 24 Nov 2026 • 03:15 PM (device local time, like the web). */
function stamp(iso?: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const h = d.getHours(), m = d.getMinutes();
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()} • ${String(h % 12 || 12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
const initials = (n?: string | null) => (n || '?').split(' ').filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

/* ------------------------------------------------------------------ priority road signs (web W:249-268) */

function PrioritySign({ priority, size = 22 }: { priority: string; size?: number }) {
  const p = String(priority || 'medium').toLowerCase();
  const kind = p === 'low' ? 'low' : p === 'high' ? 'high' : p === 'critical' || p === 'urgent' ? 'critical' : 'medium';
  const label = kind === 'critical' ? 'Critical' : kind.charAt(0).toUpperCase() + kind.slice(1);
  return (
    <View accessible accessibilityLabel={`Priority: ${label}`} style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox="0 0 24 24">
        {kind === 'low' ? <Circle cx="12" cy="12" r="10.5" fill="#3446A8" stroke="#fff" strokeWidth={2.2} /> : null}
        {kind === 'medium' ? <Path d="M12 1.8 L22.6 21 H1.4 Z" fill="#9A5800" stroke="#fff" strokeWidth={2.2} strokeLinejoin="round" /> : null}
        {kind === 'high' ? <Polygon points="12,1.2 22.8,12 12,22.8 1.2,12" fill="#C4320A" stroke="#fff" strokeWidth={2.2} strokeLinejoin="round" /> : null}
        {kind === 'critical' ? <Polygon points="7.4,1.2 16.6,1.2 22.8,7.4 22.8,16.6 16.6,22.8 7.4,22.8 1.2,16.6 1.2,7.4" fill="#B42318" stroke="#fff" strokeWidth={2.2} strokeLinejoin="round" /> : null}
        <SvgText x="12" y={kind === 'medium' ? 18.4 : 16.6} fontSize={kind === 'medium' ? 11 : 12.5} fontWeight="bold" fill="#fff" textAnchor="middle">
          {kind === 'low' ? 'i' : '!'}
        </SvgText>
      </Svg>
    </View>
  );
}

/* ------------------------------------------------------------------ progress strip */

function Strip({ stages, index, paused }: { stages: readonly string[]; index: number; paused: boolean }) {
  return (
    <View style={s.strip} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {stages.map((stage, i) => {
        const done = i < index || index === stages.length - 1;
        const current = i === index && !done;
        if (current && paused) {
          return (
            <View key={stage} style={[s.bar, { overflow: 'hidden' }]}>
              <Svg width="100%" height="4">
                <Defs>
                  <Pattern id="stripes" patternUnits="userSpaceOnUse" width="10" height="10" patternTransform="rotate(45)">
                    <Rect width="5" height="10" fill="#E08A00" />
                    <Rect x="5" width="5" height="10" fill="#F7C97A" />
                  </Pattern>
                </Defs>
                <Rect width="100%" height="4" fill="url(#stripes)" />
              </Svg>
            </View>
          );
        }
        return <View key={stage} style={[s.bar, { backgroundColor: done ? '#059669' : current ? '#F59E0B' : '#E5E7EB' }]} />;
      })}
    </View>
  );
}

/* ------------------------------------------------------------------ props */

export interface EscalationPerson { name: string; avatar?: string | null }
export interface TicketRowProps {
  title: string;
  status: string;
  validationEnabled: boolean;
  assigned: boolean;
  workStartedAt?: string | null;
  priority: string;
  ticketNumber: string;
  createdAt?: string | null;
  updatedAt?: string | null;
  resolvedAt?: string | null;
  assignedTo?: string | null;
  assignedPhoto?: string | null;
  assignedAt?: string | null;
  raisedBy?: string | null;
  raisedByPhoto?: string | null;
  photoUrl?: string | null;
  slaDeadline?: string | null;
  slaBreached?: boolean | null;
  slaPaused?: boolean | null;
  slaPauseReason?: string | null;
  vendorTagged?: boolean | null;
  isInternal?: boolean;
  raisedByTenant?: boolean;
  materialCount?: number;
  escalated?: boolean;
  escalationChain?: EscalationPerson[];
  place?: string | null;
  propertyName?: string | null;
  onPress: () => void;
  onMorePress?: () => void;
}

function Avatar({ name, photo, bg, border, fg }: { name?: string | null; photo?: string | null; bg: string; border: string; fg: string }) {
  const uri = photo ? resolveStorageUrl(photo) : null;
  return (
    <View style={[s.avatar, { backgroundColor: bg, borderColor: border }]}>
      {uri ? <SafeImage source={{ uri }} style={s.avatarImg} contentFit="cover" cachePolicy="memory-disk" /> : <Text style={[s.avatarText, { color: fg }]}>{initials(name)}</Text>}
    </View>
  );
}

/* ------------------------------------------------------------------ card */

function TicketRowImpl(p: TicketRowProps) {
  const raw = String(p.status || '').toLowerCase();
  const cs = cardStatus(raw, p.assigned);
  const chip = CHIP[cs];
  const closed = cs === 'COMPLETED';
  const validating = cs === 'PENDING_VALIDATION';
  const { stages, index } = getTicketProgress({
    status: raw,
    validationEnabled: p.validationEnabled,
    isInternal: p.isInternal,
    assigned: p.assigned,
    workStartedAt: p.workStartedAt,
  });
  const paused = !closed && !validating && (!!p.slaPaused || raw === 'paused' || raw === 'blocked');
  const critical = ['critical', 'urgent'].includes(String(p.priority || '').toLowerCase()) && !closed;

  const now = useSecondTick(!closed && !validating);
  const created = p.createdAt ? new Date(p.createdAt).getTime() : now;
  const deadline = p.slaDeadline ? new Date(p.slaDeadline).getTime() : null;
  const breached = !paused && !validating && !closed && (!!p.slaBreached || (deadline != null && deadline < now));
  const closedBreached = closed && !!p.slaBreached;
  const withinSla = deadline != null && !breached && !closedBreached && !paused;

  // Strip text: left = step, right = live timer (web W:402-419).
  const stage = stages[index];
  const left = closed ? (closedBreached ? 'Done · SLA breached' : 'Done') : `Step ${index + 1} of ${stages.length} · ${stage}${paused ? ' (paused)' : ''}`;
  const leftFg = closedBreached || breached ? '#B91C1C' : paused ? '#92400E' : STEP_FG[stage];
  const endAt = p.resolvedAt || p.updatedAt;
  const doneMs = (endAt ? new Date(endAt).getTime() : now) - created;
  const right = closed ? `Done in ${elapsed(doneMs)}` : validating ? 'Awaiting validation' : `Open ${elapsed(now - created)}`;
  const rightFg = closed ? (closedBreached ? '#B91C1C' : '#047857') : validating ? '#6D28D9' : ageColor(now - created);

  const photo = p.photoUrl ? resolveStorageUrl(p.photoUrl) : null;
  const sub = [p.propertyName, p.place].filter(Boolean).join(' · ');
  const chain = p.escalationChain && p.escalationChain.length > 1 ? p.escalationChain : null;

  // Critical pulse: border rose ↔ pink, soft glow, every 2 s (web W:431-446).
  const pulse = useSharedValue(0);
  useEffect(() => {
    if (critical) pulse.value = withRepeat(withTiming(1, { duration: 1000, easing: Easing.inOut(Easing.ease) }), -1, true);
    else { cancelAnimation(pulse); pulse.value = 0; }
    return () => cancelAnimation(pulse);
  }, [critical, pulse]);
  const pulseStyle = useAnimatedStyle(() =>
    critical
      ? { borderColor: interpolateColor(pulse.value, [0, 1], ['#E11D48', '#FB7185']), shadowOpacity: 0.15 + pulse.value * 0.35, transform: [{ scale: 1 + pulse.value * 0.01 }] }
      : {},
  );

  return (
    <Animated.View style={[s.card, p.raisedByTenant ? s.cardClient : null, critical ? s.cardCritical : null, pulseStyle]}>
      <Tap scaleTo={0.99} onPress={p.onPress} accessibilityRole="button" accessibilityLabel={`${p.title}. ${chip.label}. ${left}. ${right}`}>
        <Strip stages={stages} index={index} paused={paused} />
        <View style={s.stripText}>
          <Text style={[s.stripLeft, { color: leftFg }]} numberOfLines={1}>{left}</Text>
          <Text style={[s.stripRight, { color: rightFg }]} numberOfLines={1}>{right}</Text>
        </View>

        <View style={s.head}>
          <View style={s.photoWrap}>
            {photo ? (
              <SafeImage source={{ uri: photo }} style={s.photo} contentFit="cover" cachePolicy="memory-disk" transition={120} />
            ) : (
              <View style={[s.photo, s.noPhoto]}>
                <ImageOff size={18} color="#6B7280" />
              </View>
            )}
            <View style={s.sign}>
              <PrioritySign priority={p.priority} />
            </View>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.title} numberOfLines={3}>{cleanTitleText(p.title)}</Text>
            {sub ? <Text style={s.sub} numberOfLines={1}>{sub}</Text> : null}
          </View>
          {p.onMorePress ? (
            <Tap onPress={p.onMorePress} hitSlop={6} style={s.more} accessibilityRole="button" accessibilityLabel="Ticket actions">
              <MoreHorizontal size={22} color="#4B5563" />
            </Tap>
          ) : null}
        </View>

        <View style={s.chips}>
          <View style={[s.chip, { backgroundColor: chip.bg, borderColor: chip.bg }]}>
            <Text style={[s.chipText, { color: chip.fg }]}>{chip.label}</Text>
          </View>
          {p.isInternal ? (
            <View style={[s.chip, { backgroundColor: '#1E293B', borderColor: '#1E293B' }]}>
              <Lock size={11} color="#fff" strokeWidth={2.6} />
              <Text style={[s.chipText, { color: '#fff' }]}>Internal</Text>
            </View>
          ) : null}
          {withinSla ? (
            <View style={[s.chip, { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' }]}>
              <Text style={[s.chipText, { color: '#047857' }]}>Within SLA</Text>
            </View>
          ) : null}
          {p.vendorTagged ? (
            <View style={[s.chip, { backgroundColor: '#ECFEFF', borderColor: '#A5F3FC' }]}>
              <Tag size={11} color="#155E75" strokeWidth={2.6} />
              <Text style={[s.chipText, { color: '#155E75' }]}>Vendor tagged</Text>
            </View>
          ) : null}
          {p.materialCount ? (
            <View style={[s.chip, { backgroundColor: '#FAE8FF', borderColor: '#F5D0FE' }]}>
              <Package size={11} color="#86198F" strokeWidth={2.6} />
              <Text style={[s.chipText, { color: '#86198F' }]}>Materials{p.materialCount > 1 ? ` · ${p.materialCount}` : ''}</Text>
            </View>
          ) : null}
        </View>

        {paused ? (
          <View style={[s.note, { backgroundColor: '#FFFBEB' }]}>
            <Pause size={14} color="#78350F" />
            <Text style={[s.noteText, { color: '#78350F' }]} numberOfLines={2}>
              <Text style={s.noteBold}>SLA paused: </Text>
              {p.slaPauseReason || 'the SLA clock is on hold'}
            </Text>
          </View>
        ) : breached || closedBreached ? (
          <View style={[s.note, { backgroundColor: '#FEF2F2' }]}>
            <AlertCircle size={14} color="#991B1B" />
            <Text style={[s.noteText, { color: '#991B1B' }]} numberOfLines={2}>
              <Text style={s.noteBold}>SLA breached: </Text>
              {closed ? 'closed after the SLA time ran out' : 'the SLA time has run out'}
            </Text>
          </View>
        ) : null}

        <View style={s.people}>
          <View style={s.personRow}>
            <Text style={s.personLabel}>Raised by</Text>
            <Avatar name={p.raisedBy} photo={p.raisedByPhoto} bg="#F1F5F9" border="#CBD5E1" fg={OC.text} />
            <Text style={[s.personName, { color: OC.text }]} numberOfLines={1}>
              {p.raisedBy || 'Unknown'}
              {p.raisedByTenant ? <Text style={s.clientTag}>  · Client</Text> : null}
            </Text>
          </View>
          {cs !== 'OPEN' && p.assignedTo ? (
            <View style={s.personRow}>
              <Text style={s.personLabel}>Serving</Text>
              <Avatar name={p.assignedTo} photo={p.assignedPhoto} bg="#E6EEF0" border="#B9CBD0" fg={OC.primaryDark} />
              <Text style={[s.personName, { color: '#111827' }]} numberOfLines={1}>{p.assignedTo}</Text>
            </View>
          ) : null}
        </View>

        {chain ? (
          <View style={s.esc} accessibilityLabel={`Escalated: ${chain.map((c) => c.name).join(' to ')}`}>
            <Text style={s.escLabel}>ESCALATED</Text>
            {chain.map((c, i) => (
              <React.Fragment key={`${c.name}-${i}`}>
                {i > 0 ? <ArrowRight size={12} color="#9CA3AF" /> : null}
                <View style={i === chain.length - 1 ? s.escLast : null}>
                  <Avatar name={c.name} photo={c.avatar} bg="#F3F4F6" border="#E5E7EB" fg="#374151" />
                </View>
              </React.Fragment>
            ))}
          </View>
        ) : null}

        <View style={s.foot}>
          <Text style={s.footMeta} numberOfLines={1}>
            <Text style={s.mono}>{p.ticketNumber}</Text>
            {p.createdAt ? ` · ${stamp(p.createdAt)}` : ''}
          </Text>
          <View style={s.view}>
            <Text style={s.viewText}>View</Text>
            <ChevronRight size={16} color={OC.primaryDark} strokeWidth={2.6} />
          </View>
        </View>
      </Tap>
    </Animated.View>
  );
}

export default memo(TicketRowImpl);

const s = StyleSheet.create({
  card: {
    backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#E5E7EB', marginBottom: 10,
    shadowColor: '#E11D48', shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0, shadowRadius: 14,
  },
  cardClient: { borderWidth: 2, borderColor: '#F59E0B' },
  cardCritical: { borderWidth: 2, borderColor: '#E11D48', elevation: 3 },
  strip: { flexDirection: 'row', gap: 3, paddingHorizontal: 14, paddingTop: 12 },
  bar: { flex: 1, height: 4, borderRadius: 2 },
  stripText: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, paddingHorizontal: 14, marginTop: 6 },
  stripLeft: { fontFamily: 'Urbanist-Bold', fontSize: 12.5, flexShrink: 1 },
  stripRight: { fontFamily: 'Urbanist-Bold', fontSize: 12.5, fontVariant: ['tabular-nums'] },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 14, marginTop: 10 },
  photoWrap: { width: 44, height: 44 },
  photo: { width: 44, height: 44, borderRadius: 10, borderWidth: 1, borderColor: '#E5E7EB', backgroundColor: '#F9FAFB' },
  noPhoto: { borderStyle: 'dashed', borderWidth: 1.5, borderColor: '#D1D5DB', alignItems: 'center', justifyContent: 'center' },
  sign: { position: 'absolute', right: -6, bottom: -6 },
  title: { fontFamily: 'Urbanist-Bold', fontSize: 15.5, lineHeight: 20, color: '#111827' },
  sub: { fontFamily: OF.bodyRegular, fontSize: 13, color: '#4B5563', marginTop: 2 },
  more: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginTop: -4, marginRight: -6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 14, marginTop: 10 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 24, borderRadius: 999, borderWidth: 1, paddingHorizontal: 10 },
  chipText: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, marginHorizontal: 14, marginTop: 10 },
  noteText: { flex: 1, fontFamily: OF.bodyRegular, fontSize: 13, lineHeight: 17 },
  noteBold: { fontFamily: 'Urbanist-Bold' },
  people: { paddingHorizontal: 14, marginTop: 10, gap: 6 },
  personRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  personLabel: { width: 72, fontFamily: OF.bodyRegular, fontSize: 14, color: '#4B5563' },
  personName: { flexShrink: 1, fontFamily: 'Urbanist-Bold', fontSize: 14 },
  clientTag: { fontFamily: 'Urbanist-Bold', fontSize: 12, color: '#B45309' },
  avatar: { width: 22, height: 22, borderRadius: 11, borderWidth: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  avatarImg: { width: 22, height: 22 },
  avatarText: { fontFamily: 'Urbanist-Bold', fontSize: 10 },
  esc: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, paddingHorizontal: 14, marginTop: 10 },
  escLabel: { fontFamily: 'Urbanist-Bold', fontSize: 10, letterSpacing: 0.6, color: '#DC2626', marginRight: 2 },
  escLast: { borderRadius: 13, borderWidth: 2, borderColor: '#FCA5A5' },
  foot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderTopWidth: 1, borderTopColor: '#F1F5F9', marginTop: 12, paddingLeft: 14, paddingRight: 8, minHeight: 44 },
  footMeta: { flexShrink: 1, fontFamily: OF.bodyRegular, fontSize: 12, color: '#4B5563' },
  mono: { fontFamily: 'monospace', fontSize: 12, color: '#374151' },
  view: { flexDirection: 'row', alignItems: 'center', gap: 2, height: 44, paddingHorizontal: 6 },
  viewText: { fontFamily: 'Urbanist-Bold', fontSize: 15, color: OC.primaryDark },
});
