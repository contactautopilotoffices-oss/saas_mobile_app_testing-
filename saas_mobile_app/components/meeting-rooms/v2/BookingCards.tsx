/**
 * Mobile-style cards for the client's "My bookings" and "Refills" lists (owner 2026-12-08: "still looks web like",
 * then "use colors to look more interactive"). Each booking gets a colour by when it is: today green, tomorrow blue,
 * later purple, happening now amber, done slate, cancelled red, on the accent bar, the date tile and a "starts in"
 * chip. Rules (past, cancellable, refund note) stay with the caller.
 */
import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { MapPin, Mail, MessageSquareText, Zap, XCircle, Clock } from 'lucide-react-native';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { Initials } from '@/components/ops/DetailParts';
import { time12, hoursBetween, hoursLabel, toMins } from './slotRules';

type Tone = { fg: string; bg: string; soft: string };
// Owner 2026-12-14: web primary (#708F96 slate teal) and secondary (#AA895F bronze) only, no rainbow.
// Today = primary, happening now = secondary, later days = deep slate, done = grey; red only for cancelled/rejected.
const T: Record<string, Tone> = {
  today: { fg: '#5A737A', bg: '#E6EEF0', soft: '#F7FAFB' },
  now: { fg: '#8F7350', bg: '#F5EEE4', soft: '#FCF9F4' },
  tomorrow: { fg: '#2E474F', bg: '#E3EAEC', soft: '#FFFFFF' },
  later: { fg: '#2E474F', bg: '#E3EAEC', soft: '#FFFFFF' },
  done: { fg: '#64748B', bg: '#EEF1F4', soft: '#FAFBFC' },
  cancelled: { fg: '#B91C1C', bg: '#FBEAEA', soft: '#FDF8F8' },
  pending: { fg: '#8F7350', bg: '#F5EEE4', soft: '#FCF9F4' },
  approved: { fg: '#5A737A', bg: '#E6EEF0', soft: '#F7FAFB' },
  rejected: { fg: '#B91C1C', bg: '#FBEAEA', soft: '#FDF8F8' },
};

/** Skip filler like "..", "-" or blank notes. */
const said = (t?: string | null) => (t && /[A-Za-z0-9]/.test(t) ? t.trim() : '');

function localDate(dateStr: string, time?: string) {
  const [y, m, d] = String(dateStr || '').split('T')[0].split('-').map(Number);
  const mins = time ? toMins(time) : 0;
  return new Date(y, (m || 1) - 1, d || 1, Math.floor(mins / 60), mins % 60);
}

const DAY = 86400000;
function dayDiff(dateStr: string) {
  const a = localDate(dateStr);
  const t = new Date();
  const today = new Date(t.getFullYear(), t.getMonth(), t.getDate());
  return Math.round((a.getTime() - today.getTime()) / DAY);
}

function untilText(ms: number) {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h}h ${r}m` : `${h}h`;
}

/** Group a booking under Today / Tomorrow / This week / Later (upcoming) or its month (history). */
export function bookingGroup(item: any, history: boolean) {
  if (history) {
    const d = localDate(item.booking_date);
    return d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  }
  const diff = dayDiff(item.booking_date);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff < 7) return 'This week';
  return 'Later';
}

function whenOf(item: any, ended: boolean) {
  if (item.status === 'cancelled' || item.status === 'rejected') return { key: 'cancelled', chip: 'Cancelled' };
  const diff = dayDiff(item.booking_date);
  if (ended) {
    const ago = -diff;
    return { key: 'done', chip: ago <= 0 ? 'Earlier today' : ago === 1 ? 'Yesterday' : ago < 30 ? `${ago} days ago` : 'Done' };
  }
  const start = localDate(item.booking_date, item.start_time).getTime();
  const now = Date.now();
  if (start <= now) return { key: 'now', chip: `Now · ends ${time12(item.end_time)}` };
  if (diff <= 0) return { key: 'today', chip: `Starts in ${untilText(start - now)}` };
  if (diff === 1) return { key: 'tomorrow', chip: 'Tomorrow' };
  return { key: 'later', chip: `In ${diff} days` };
}

export function GroupHeader({ title, count, tone }: { title: string; count: number; tone?: string }) {
  const t = T[tone || ''] ?? null;
  return (
    <View style={c.groupRow}>
      {t ? <View style={[c.groupDot, { backgroundColor: t.fg }]} /> : null}
      <Text style={c.groupTitle}>{title}</Text>
      <View style={[c.groupCount, t && { backgroundColor: t.bg }]}>
        <Text style={[c.groupCountText, t && { color: t.fg }]}>{count}</Text>
      </View>
    </View>
  );
}
export const groupTone = (title: string) =>
  title === 'Today' ? 'today' : title === 'Tomorrow' ? 'tomorrow' : title === 'This week' || title === 'Later' ? 'later' : 'done';

export function MyBookingCard({
  item,
  isPast,
  showBooker,
  isMine = true,
  canCancel,
  onCancel,
  highlight,
}: {
  item: any;
  /** Opened from "Your next booking": outlined for a few seconds. */
  highlight?: boolean;
  /** The booking has ended. */
  isPast: boolean;
  showBooker?: boolean;
  isMine?: boolean;
  canCancel: boolean;
  onCancel: () => void;
}) {
  const w = whenOf(item, isPast);
  const tone = T[w.key];
  const cancelled = w.key === 'cancelled';
  const d = localDate(item.booking_date);
  const len = item.start_time && item.end_time ? hoursLabel(hoursBetween(item.start_time, item.end_time)) : '';
  const comment = isMine ? said(item.comment) : '';
  const guest = isMine ? item.attendee_email : '';
  const booker = item.tenant?.full_name || 'Colleague';

  return (
    <View style={[c.card, { backgroundColor: tone.soft }, highlight && { borderWidth: 2, borderColor: tone.fg }]}>
      <View style={[c.accent, { backgroundColor: tone.fg }]} />
      <View style={{ flex: 1 }}>
        <View style={c.top}>
          <View style={[c.dateTile, { backgroundColor: tone.bg }]}>
            <Text style={[c.dateMonth, { color: tone.fg }]} maxFontSizeMultiplier={1}>{d.toLocaleDateString('en-GB', { month: 'short' }).toUpperCase()}</Text>
            <Text style={[c.dateDay, { color: tone.fg }]} maxFontSizeMultiplier={1}>{d.getDate()}</Text>
            <Text style={[c.dateWeek, { color: tone.fg }]}>{d.toLocaleDateString('en-GB', { weekday: 'short' })}</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={[c.chip, { backgroundColor: tone.bg }]}>
              {w.key === 'now' || w.key === 'today' ? <Clock size={12} color={tone.fg} /> : <View style={[c.chipDot, { backgroundColor: tone.fg }]} />}
              <Text style={[c.chipText, { color: tone.fg }]} numberOfLines={1}>
                {w.chip}
              </Text>
            </View>
            <Text style={[c.room, cancelled && { textDecorationLine: 'line-through', color: OC.textSoft }]} numberOfLines={1}>
              {item.meeting_room?.name || 'Room'}
            </Text>
            <Text style={c.time} numberOfLines={1}>
              {time12(item.start_time, false)} – {time12(item.end_time)}
              {len ? <Text style={c.len}>{`  ·  ${len}`}</Text> : null}
            </Text>
          </View>
        </View>

        {item.meeting_room?.location || guest || comment ? (
          <View style={c.details}>
            {item.meeting_room?.location ? <Line icon={MapPin} text={item.meeting_room.location} color={tone.fg} /> : null}
            {guest ? <Line icon={Mail} text={`Guest: ${guest}`} color={tone.fg} /> : null}
            {comment ? <Line icon={MessageSquareText} text={comment} lines={2} color={tone.fg} /> : null}
          </View>
        ) : null}

        <View style={c.foot}>
          {showBooker ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
              <Initials name={booker} size={24} color={isMine ? OC.navy : tone.fg} />
              <Text style={c.footText} numberOfLines={1}>
                {isMine ? 'You booked this' : `Booked by ${booker}`}
              </Text>
            </View>
          ) : (
            <Text style={[c.footText, { flex: 1 }]} numberOfLines={1}>
              {item.created_at
                ? `Booked ${new Date(item.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`
                : ' '}
            </Text>
          )}
          {canCancel ? (
            <Pressable
              onPress={onCancel}
              hitSlop={6}
              style={({ pressed }) => [c.cancelBtn, pressed && { backgroundColor: '#FBD9D9' }]}
              accessibilityRole="button"
              accessibilityLabel="Cancel booking"
            >
              <XCircle size={15} color={OC.errorText} />
              <Text style={c.cancelText}>Cancel</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

function Line({ icon: Icon, text, lines = 1, color = OC.primary }: { icon: typeof MapPin; text: string; lines?: number; color?: string }) {
  return (
    <View style={c.line}>
      <Icon size={14} color={color} style={{ marginTop: 2 }} />
      <Text style={c.lineText} numberOfLines={lines}>
        {text}
      </Text>
    </View>
  );
}

export function RefillCard({ req }: { req: any }) {
  const key = String(req.status || 'pending').toLowerCase();
  const tone = T[key] ?? T.pending;
  const label = key[0].toUpperCase() + key.slice(1);
  const hours = Number(req.requested_hours) || 0;
  const reason = said(req.reason);
  const note = said(req.admin_note);
  const when = req.created_at ? new Date(req.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const reviewed = req.reviewed_at ? new Date(req.reviewed_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';

  return (
    <View style={[c.card, { backgroundColor: tone.soft }]}>
      <View style={[c.accent, { backgroundColor: tone.fg }]} />
      <View style={{ flex: 1 }}>
        <View style={c.top}>
          <View style={[c.iconTile, { backgroundColor: tone.bg }]}>
            <Zap size={22} color={tone.fg} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={[c.chip, { backgroundColor: tone.bg }]}>
              <View style={[c.chipDot, { backgroundColor: tone.fg }]} />
              <Text style={[c.chipText, { color: tone.fg }]}>{label}</Text>
            </View>
            <Text style={c.room} numberOfLines={1}>
              {hours > 0 ? `${hoursLabel(hours)} credit refill` : 'Credit refill'}
            </Text>
            <Text style={c.sub} numberOfLines={1}>
              {key === 'pending'
                ? `Asked ${when} · waiting for the admin`
                : reviewed
                  ? `${label} on ${reviewed}${req.reviewer?.full_name ? ` by ${req.reviewer.full_name}` : ''}`
                  : `Asked ${when}`}
            </Text>
          </View>
        </View>
        {reason || note ? (
          <View style={[c.details, { paddingBottom: 16 }]}>
            {reason ? <Line icon={MessageSquareText} text={reason} lines={3} color={tone.fg} /> : null}
            {note ? (
              <View style={[c.noteBox, { borderLeftColor: tone.fg }]}>
                <Text style={c.noteLabel}>Admin note</Text>
                <Text style={c.noteText}>{note}</Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

const c = StyleSheet.create({
  card: { flexDirection: 'row', borderRadius: 24, marginBottom: 12, overflow: 'hidden', ...shadowCard },
  accent: { width: 5 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, paddingLeft: 14 },
  dateTile: { width: 60, height: 72, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  dateMonth: { fontFamily: OF.body, fontSize: 11, letterSpacing: 1 },
  dateDay: { fontFamily: OF.display, fontSize: 24, lineHeight: 28 },
  dateWeek: { fontFamily: OF.body, fontSize: 11 },
  iconTile: { width: 60, height: 60, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 5, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3, maxWidth: '100%' },
  chipDot: { width: 6, height: 6, borderRadius: 3 },
  chipText: { fontFamily: OF.display, fontSize: 11 },
  room: { fontFamily: OF.display, fontSize: 16, color: OC.text, marginTop: 6 },
  time: { fontFamily: OF.display, fontSize: 14, color: OC.textMuted, marginTop: 2 },
  len: { fontFamily: OF.body, fontSize: 13, color: OC.textSoft },
  sub: { fontFamily: OF.body, fontSize: 13, color: OC.textSoft, marginTop: 2 },
  details: { paddingHorizontal: 16, paddingLeft: 14, paddingBottom: 14, marginTop: -4, gap: 6 },
  line: { flexDirection: 'row', gap: 8 },
  lineText: { flex: 1, fontFamily: OF.body, fontSize: 13, color: OC.textMuted, lineHeight: 18 },
  noteBox: { backgroundColor: '#fff', borderRadius: 12, padding: 12, marginTop: 2, borderLeftWidth: 3 },
  noteLabel: { fontFamily: OF.body, fontSize: 11, color: OC.textSoft, textTransform: 'uppercase', letterSpacing: 0.6 },
  noteText: { fontFamily: OF.body, fontSize: 13, color: OC.text, marginTop: 3, lineHeight: 18 },
  foot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 16,
    paddingLeft: 14,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(15,23,42,0.08)',
    backgroundColor: 'rgba(255,255,255,0.7)',
  },
  footText: { fontFamily: OF.body, fontSize: 12, color: OC.textSoft },
  cancelBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, paddingHorizontal: 14, borderRadius: 18, backgroundColor: '#FDECEC' },
  cancelText: { fontFamily: OF.display, fontSize: 13, color: OC.errorText },
  groupRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6, marginBottom: 10, marginLeft: 4 },
  groupDot: { width: 8, height: 8, borderRadius: 4 },
  groupTitle: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  groupCount: { minWidth: 22, minHeight: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: '#E8EEF2', alignItems: 'center', justifyContent: 'center' },
  groupCountText: { fontFamily: OF.display, fontSize: 12, color: OC.textMuted },
});
