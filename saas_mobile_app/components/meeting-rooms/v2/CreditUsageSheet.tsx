/**
 * Client "Credit usage" (owner 2026-12-08: "how I can see how my credits are used"). Opens from the Credits card.
 * Data: GET /api/meeting-room-credits/history (the server lets a client read their own log, or their company's when
 * the credits are a company pool), each deduction / refund with the booking it came from. Read-only.
 * Cache-first: reopening paints the last list at once ('meeting-rooms' is a persisted query root).
 */
import React, { useMemo, useState } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import { format } from 'date-fns';
import { ArrowDownRight, ArrowUpRight, RefreshCcw, Settings2, Zap, CloudOff, ReceiptText } from 'lucide-react-native';
import { useServerQuery } from '@/hooks/useServerQuery';
import { getCreditHistoryApi, CreditLogEntry, MeetingRoomCredit } from '@/services/meetingRoomService';
import { OpsSheet } from '@/components/ops/Sheets';
import { OpsSkeleton } from '@/components/ops/States';
import { EmptyState, FilterChip, OBar } from '@/components/ops/primitives';
import { OC, OF } from '@/components/ops/theme';
import { hoursLabel, time12 } from './slotRules';

type Kind = 'used' | 'refund' | 'reset' | 'added' | 'admin';
const KIND: Record<Kind, { fg: string; bg: string; icon: typeof Zap }> = {
  used: { fg: '#DC2626', bg: '#FDECEC', icon: ArrowDownRight },
  refund: { fg: '#059669', bg: '#E7F8F1', icon: ArrowUpRight },
  added: { fg: '#059669', bg: '#E7F8F1', icon: Zap },
  reset: { fg: '#2563EB', bg: '#E0EAFE', icon: RefreshCcw },
  admin: { fg: '#7C3AED', bg: '#EFE8FE', icon: Settings2 },
};

function kindOf(action: string): Kind {
  switch (action) {
    case 'deducted':
    case 'spent':
      return 'used';
    case 'refunded':
      return 'refund';
    case 'monthly_reset':
    case 'reset':
      return 'reset';
    case 'manual_refill':
    case 'refilled':
    case 'request_approved':
      return 'added';
    default:
      return 'admin';
  }
}

const TITLE: Record<Kind, string> = {
  used: 'Room booking',
  refund: 'Refund · booking cancelled',
  added: 'Credits added',
  reset: 'Monthly reset',
  admin: 'Changed by admin',
};

const said = (t?: string | null) => (t && /[A-Za-z0-9]/.test(t) ? t.trim() : '');
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${hoursLabel(Math.abs(n))}`;

function bookingLine(b: NonNullable<CreditLogEntry['booking']>) {
  const [y, m, d] = String(b.booking_date || '').split('-').map(Number);
  const day = y ? new Date(y, (m || 1) - 1, d || 1).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
  return `${day}, ${time12(b.start_time, false)} to ${time12(b.end_time)}`;
}

export function CreditUsageSheet({
  visible,
  onClose,
  propertyId,
  credit,
  userId,
  companyName,
}: {
  visible: boolean;
  onClose: () => void;
  propertyId: string;
  credit: MeetingRoomCredit;
  userId?: string;
  companyName?: string | null;
}) {
  const companyId = (credit as any).company_id as string | undefined;
  const owner = companyId || userId || '';
  const [filter, setFilter] = useState<'all' | 'used' | 'added'>('all');

  const q = useServerQuery(
    ['meeting-rooms', propertyId, 'credit-log', owner],
    async () => {
      const res = await getCreditHistoryApi({ propertyId, companyId: companyId || undefined, userId: companyId ? undefined : userId });
      if (res.error) throw new Error(res.error);
      return res.logs ?? [];
    },
    { enabled: visible && !!propertyId && !!owner, staleTime: 30 * 1000 },
  );
  const logs = (q.data as CreditLogEntry[] | undefined) ?? [];

  const remaining = Number(credit.remaining_hours) || 0;
  const monthly = Number(credit.monthly_hours) || 0;
  const used = Math.max(0, monthly - remaining);
  let reset = '';
  try {
    reset = credit.next_reset_at ? format(new Date(credit.next_reset_at), 'd MMM') : '';
  } catch {
    reset = '';
  }

  const shown = useMemo(
    () =>
      logs.filter((l) => {
        const k = kindOf(l.action);
        if (filter === 'used') return k === 'used';
        if (filter === 'added') return k === 'refund' || k === 'added' || k === 'reset';
        return true;
      }),
    [logs, filter],
  );
  const usedCount = logs.filter((l) => kindOf(l.action) === 'used').length;

  return (
    <OpsSheet visible={visible} onClose={onClose} title="Credit usage" maxHeight="90%">
      <ScrollView showsVerticalScrollIndicator={false} style={{ flexGrow: 0 }}>
        {/* This month */}
        <View style={st.summary}>
          <View style={st.tiles}>
            <Tile label="Used" value={hoursLabel(used)} color="#DC2626" />
            <Tile label="Left" value={hoursLabel(remaining)} color="#059669" />
            <Tile label="Monthly" value={hoursLabel(monthly)} color={OC.navy} />
          </View>
          <OBar value={monthly > 0 ? (used / monthly) * 100 : 0} color="#DC2626" track="#E7F8F1" height={8} style={{ marginTop: 14 }} />
          <Text style={st.note}>
            {[reset ? `Resets ${reset}` : '', companyId ? `Shared by everyone at ${companyName || 'your company'}` : 'Your own credits', 'One credit hour per hour booked']
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingVertical: 12 }}>
          <FilterChip label="All" active={filter === 'all'} onPress={() => setFilter('all')} />
          <FilterChip label={`Used${usedCount ? ` (${usedCount})` : ''}`} active={filter === 'used'} onPress={() => setFilter('used')} />
          <FilterChip label="Added back" active={filter === 'added'} onPress={() => setFilter('added')} />
        </ScrollView>

        {q.isLoading && !q.data ? (
          <OpsSkeleton variant="list" count={4} />
        ) : q.isError && !q.data ? (
          <EmptyState icon={CloudOff} title="Couldn't load your credit history" sub="Check your connection and open this again." />
        ) : shown.length === 0 ? (
          <EmptyState icon={ReceiptText} title="Nothing here yet" sub={filter === 'all' ? 'Bookings and refunds will show here.' : 'No entries of this kind.'} />
        ) : (
          <View style={{ gap: 10, paddingBottom: 8 }}>
            {shown.map((l) => (
              <LogRow key={l.id} l={l} userId={userId} showWho={!!companyId} />
            ))}
          </View>
        )}
        {logs.length >= 50 ? <Text style={[st.note, { textAlign: 'center', marginTop: 10 }]}>Showing the latest 50 entries.</Text> : null}
      </ScrollView>
    </OpsSheet>
  );
}

function Tile({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <View style={st.tile}>
      <Text style={[st.tileValue, { color }]}>{value}</Text>
      <Text style={st.tileLabel}>{label}</Text>
    </View>
  );
}

function LogRow({ l, userId, showWho }: { l: CreditLogEntry; userId?: string; showWho: boolean }) {
  const k = kindOf(l.action);
  const t = KIND[k];
  const Icon = t.icon;
  const change = Number(l.hours_changed) || 0;
  const b = l.booking;
  const title = b?.meeting_room?.name ? (k === 'refund' ? `Refund · ${b.meeting_room.name}` : b.meeting_room.name) : TITLE[k];
  const by = b?.tenant?.full_name || l.performed_by_user?.full_name || '';
  const mine = !!userId && (l.user_id === userId);
  const lines = [
    b ? bookingLine(b) : said(l.notes),
    showWho && (k === 'used' || k === 'refund') ? (mine ? 'Booked by you' : by ? `Booked by ${by}` : '') : k === 'admin' || k === 'added' ? (l.performed_by_user?.full_name ? `By ${l.performed_by_user.full_name}` : '') : '',
  ].filter(Boolean);
  let when = '';
  try {
    when = format(new Date(l.created_at), 'd MMM, h:mm a');
  } catch {
    when = '';
  }
  return (
    <View style={[st.row, { borderLeftColor: t.fg }]}>
      <View style={[st.icon, { backgroundColor: t.bg }]}>
        <Icon size={18} color={t.fg} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={st.rowTitle} numberOfLines={1}>
          {title}
        </Text>
        {lines.map((s) => (
          <Text key={s} style={st.rowSub} numberOfLines={1}>
            {s}
          </Text>
        ))}
        <Text style={st.rowWhen}>{when}</Text>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={[st.change, { color: change < 0 ? '#DC2626' : change > 0 ? '#059669' : OC.textSoft }]}>{signed(change)}</Text>
        <Text style={st.after}>{hoursLabel(Number(l.hours_after) || 0)} left</Text>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  summary: { backgroundColor: '#F6F8F9', borderRadius: 20, padding: 16 },
  tiles: { flexDirection: 'row', gap: 10 },
  tile: { flex: 1, backgroundColor: '#fff', borderRadius: 16, paddingVertical: 12, alignItems: 'center' },
  tileValue: { fontFamily: OF.display, fontSize: 20 },
  tileLabel: { fontFamily: OF.body, fontSize: 12, color: OC.textSoft, marginTop: 2 },
  note: { fontFamily: OF.body, fontSize: 12, color: OC.textSoft, marginTop: 10, lineHeight: 17 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#fff', borderRadius: 18, padding: 12, borderWidth: 1, borderColor: OC.hairline, borderLeftWidth: 4 },
  icon: { width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  rowSub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 1 },
  rowWhen: { fontFamily: OF.body, fontSize: 11, color: OC.textSoft, marginTop: 3 },
  change: { fontFamily: OF.display, fontSize: 16 },
  after: { fontFamily: OF.body, fontSize: 11, color: OC.textSoft, marginTop: 2 },
});
