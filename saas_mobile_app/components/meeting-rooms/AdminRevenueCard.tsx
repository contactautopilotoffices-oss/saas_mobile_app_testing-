/**
 * Meeting room revenue for property / org admins: port of web AdminRevenuePanel
 * (saas_one frontend/components/meeting-rooms/AdminRevenuePanel.tsx) on GET /api/meeting-rooms/revenue.
 *  - month (prev / next) and whose bookings: Clients (revenue) · Internal (hours only, never charged) · All;
 *  - stat tiles: Exceeded revenue (billable) · Credit value · Total value · Hours (credit / exceeded) · Internal hours;
 *    the Internal view shows Internal hours · Bookings · People instead (no ₹0 tiles);
 *  - per client / person row: tags (Internal, No credit plan), hours and value; tap to open its booking lines
 *    (with "Matched from note" when the client came from the booking note);
 *  - every room with its rate, hours and value; rooms without a rate are flagged;
 *  - Download Excel: the same workbook as web (format=xlsx), opened in the share sheet.
 */
import React, { useState } from 'react';
import { View, Text, StyleSheet, Pressable, ActivityIndicator } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, ChevronDown, ChevronUp, Download, AlertTriangle, CalendarX, CloudOff } from 'lucide-react-native';
import {
  getMeetingRoomRevenueApi,
  MeetingRoomRevenueSummary,
  MeetingRoomRevenueView,
  MeetingRoomRevenueClient,
  MeetingRoomRevenueBookingLine,
} from '@/services/meetingRoomService';
import { downloadServerFile, XLSX_MIME } from '@/components/water/serverFile';
import { Segmented } from '@/components/ops/primitives';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { toast } from '@/lib/toast';
import * as haptics from '@/lib/haptics';
import { time12 } from './v2/slotRules';

const currentMonthStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const VIEW_COPY: Record<MeetingRoomRevenueView, { helper: string; clientTitle: string; roomTitle: string; empty: (m: string) => string; emptySub: string }> = {
  clients: {
    helper: 'Companies and tenants. Only these count as revenue.',
    clientTitle: 'Revenue by client',
    roomTitle: 'Revenue by meeting room',
    empty: (m) => `No client bookings in ${m}.`,
    emptySub: 'Confirmed bookings by companies and tenants will show up here.',
  },
  internal: {
    helper: 'Staff, admins and internal teams. Hours only, never charged.',
    clientTitle: 'Usage by internal users',
    roomTitle: 'Usage by meeting room',
    empty: (m) => `No internal bookings in ${m}.`,
    emptySub: 'Bookings by staff, admins and internal teams will show up here.',
  },
  all: {
    helper: 'Everyone. Revenue still comes from clients only.',
    clientTitle: 'Revenue and usage by person',
    roomTitle: 'Revenue and usage by meeting room',
    empty: (m) => `No bookings in ${m}.`,
    emptySub: 'Confirmed bookings for this month will show up here.',
  },
};

const inr = (n?: number) => `₹${Math.round(n || 0).toLocaleString('en-IN')}`;
const hrs = (n?: number) => Number((n || 0).toFixed(2)).toLocaleString('en-IN');
const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
const shortDate = (d: string) => {
  const dt = new Date(`${String(d).split('T')[0]}T00:00:00`);
  return isNaN(dt.getTime()) ? d : dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

function Tile({ label, value, sub, hero, wide }: { label: string; value: string; sub?: string; hero?: boolean; wide?: boolean }) {
  return (
    <View style={[s.tile, wide && { width: '100%' }, hero && s.tileHero]}>
      <Text style={[s.tileLabel, hero && { color: 'rgba(255,255,255,0.75)' }]}>{label.toUpperCase()}</Text>
      <Text style={[s.tileValue, hero && { color: '#fff', fontSize: 28, lineHeight: 34 }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
        {value}
      </Text>
      {sub ? <Text style={[s.tileSub, hero && { color: 'rgba(255,255,255,0.75)' }]}>{sub}</Text> : null}
    </View>
  );
}

function Tag({ label, tone = 'muted' }: { label: string; tone?: 'muted' | 'amber' }) {
  return (
    <View style={[s.tag, tone === 'amber' && { backgroundColor: '#FEF3C7' }]}>
      <Text style={[s.tagText, tone === 'amber' && { color: '#B45309' }]}>{label}</Text>
    </View>
  );
}

function BookingLines({ lines, internal }: { lines: MeetingRoomRevenueBookingLine[]; internal: boolean }) {
  if (!lines.length) return <Text style={s.lineMeta}>No booking lines.</Text>;
  return (
    <View style={{ marginTop: 10, gap: 8 }}>
      {lines.map((b) => (
        <View key={b.bookingId} style={s.line}>
          <View style={{ flex: 1 }}>
            <Text style={s.lineTitle} numberOfLines={1}>
              {shortDate(b.date)} · {time12(b.startTime, false)} to {time12(b.endTime)} · {b.roomName}
            </Text>
            <Text style={s.lineMeta} numberOfLines={2}>
              {b.bookedBy}
              {b.comment ? ` · "${b.comment}"` : ''}
            </Text>
            {b.clientMatchedFromNote ? <Text style={s.matched}>✓ Matched from note</Text> : null}
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={s.lineValue}>{internal ? '₹0' : inr(b.exceededRevenue)}</Text>
            <Text style={s.lineMeta}>
              {internal ? `${hrs(b.hours)}h` : `${hrs(b.creditHours)}h credit · ${hrs(b.exceededHours)}h extra`}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}

function ClientRow({ c }: { c: MeetingRoomRevenueClient }) {
  const [open, setOpen] = useState(false);
  const internal = c.category === 'internal';
  return (
    <View style={s.row}>
      <Pressable
        onPress={() => {
          haptics.select();
          setOpen((o) => !o);
        }}
        style={s.rowHead}
        accessibilityRole="button"
        accessibilityLabel={`${open ? 'Hide' : 'Show'} bookings for ${c.name}`}
      >
        <View style={{ flex: 1 }}>
          <Text style={s.rowName} numberOfLines={1}>
            {c.name}
          </Text>
          <View style={s.tags}>
            {internal ? <Tag label="Internal" /> : <Tag label={c.type === 'company' ? 'Company' : 'Tenant'} />}
            {!internal && !c.hasCreditPlan ? <Tag label="No credit plan" tone="amber" /> : null}
          </View>
          <Text style={s.rowMeta}>
            {plural(c.bookingCount, 'booking', 'bookings')} · {hrs(c.bookedHours)}h
            {internal ? ' · no charge' : ` · ${hrs(c.creditHours)}h credit · ${hrs(c.exceededHours)}h extra`}
          </Text>
          {!internal && c.hasCreditPlan && c.unusedCreditHours > 0 ? <Text style={s.rowMeta}>{hrs(c.unusedCreditHours)} credit hrs unused</Text> : null}
        </View>
        <View style={{ alignItems: 'flex-end', gap: 2 }}>
          <Text style={s.rowValue}>{internal ? `${hrs(c.internalHours || c.bookedHours)}h` : inr(c.exceededRevenue)}</Text>
          {!internal ? <Text style={s.rowMeta}>of {inr(c.totalValue)}</Text> : null}
          {open ? <ChevronUp size={18} color={OC.textMuted} /> : <ChevronDown size={18} color={OC.textMuted} />}
        </View>
      </Pressable>
      {open ? <BookingLines lines={c.bookings ?? []} internal={internal} /> : null}
    </View>
  );
}

export default function AdminRevenueCard({ propertyId }: { propertyId: string }) {
  const [month, setMonth] = useState(currentMonthStr());
  const [view, setView] = useState<MeetingRoomRevenueView>('clients');
  const [downloading, setDownloading] = useState(false);

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['meeting-rooms', propertyId, 'revenue', month, view],
    queryFn: async (): Promise<MeetingRoomRevenueSummary | null> => {
      const res = await getMeetingRoomRevenueApi(propertyId, month, view);
      if (res.error) throw new Error(res.error);
      return res.data ?? null;
    },
    staleTime: 60 * 1000,
    placeholderData: (prev) => (prev && (prev as any).view === view ? prev : undefined),
  });

  const changeMonth = (delta: number) => {
    haptics.select();
    const [y, m] = month.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };
  const monthLabel = (() => {
    const [y, m] = month.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  })();
  const isCurrent = month === currentMonthStr();

  const download = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const qs = new URLSearchParams({ propertyId, month, view, format: 'xlsx' });
      await downloadServerFile(`/api/meeting-rooms/revenue?${qs.toString()}`, `MeetingRoomRevenue-${month}${view === 'clients' ? '' : `-${view}`}.xlsx`, XLSX_MIME);
    } catch (e: any) {
      toast.fromError(e, "Couldn't download the Excel sheet.");
    } finally {
      setDownloading(false);
    }
  };

  const copy = VIEW_COPY[view];
  const totals = data?.totals;
  const internalHours = data?.internal?.hours ?? data?.summary?.internalHours ?? 0;
  const internalCount = data?.internal?.bookingCount ?? 0;
  const clients = data?.clients ?? [];
  const rooms = data?.rooms ?? [];
  const hasBookings = (totals?.bookingCount ?? data?.summary?.totalBookings ?? 0) > 0;

  return (
    <View style={{ gap: 14 }}>
      {/* Month + Excel */}
      <View style={s.card}>
        <View style={s.monthRow}>
          <Pressable onPress={() => changeMonth(-1)} style={s.monthBtn} hitSlop={8} accessibilityRole="button" accessibilityLabel="Previous month">
            <ChevronLeft size={20} color={OC.text} />
          </Pressable>
          <View style={{ flex: 1, alignItems: 'center' }}>
            <Text style={s.monthText}>{monthLabel}</Text>
            {isFetching && !isLoading ? <Text style={s.tileSub}>Updating…</Text> : null}
          </View>
          <Pressable
            onPress={() => changeMonth(1)}
            disabled={isCurrent}
            style={[s.monthBtn, isCurrent && { opacity: 0.35 }]}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Next month"
          >
            <ChevronRight size={20} color={OC.text} />
          </Pressable>
        </View>
        <View style={{ marginTop: 12 }}>
          <Segmented
            options={[
              { key: 'clients', label: 'Clients' },
              { key: 'internal', label: 'Internal' },
              { key: 'all', label: 'All' },
            ]}
            value={view}
            onChange={(v) => setView(v as MeetingRoomRevenueView)}
          />
        </View>
        <Text style={s.helper}>{copy.helper}</Text>
        <Pressable onPress={download} disabled={downloading || !data} style={[s.dlBtn, (downloading || !data) && { opacity: 0.6 }]} accessibilityRole="button">
          {downloading ? <ActivityIndicator color={OC.text} size="small" /> : <Download size={16} color={OC.text} />}
          <Text style={s.dlText}>{downloading ? 'Preparing Excel…' : 'Download Excel'}</Text>
        </Pressable>
      </View>

      {isLoading && !data ? (
        <View style={[s.card, { alignItems: 'center', paddingVertical: 28 }]}>
          <ActivityIndicator color={OC.primary} />
        </View>
      ) : error && !data ? (
        <Pressable onPress={() => refetch()} style={[s.card, { alignItems: 'center', gap: 8, paddingVertical: 24 }]} accessibilityRole="button">
          <CloudOff size={24} color={OC.textMuted} />
          <Text style={s.rowName}>Couldn't load revenue</Text>
          <Text style={s.tileSub}>{(error as Error)?.message?.includes('Forbidden') ? 'Only property and org admins can see revenue.' : 'Tap to try again.'}</Text>
        </Pressable>
      ) : data ? (
        <>
          {data.rateColumnMissing || (data.roomsWithoutRate?.length ?? 0) > 0 ? (
            <View style={s.warn}>
              <AlertTriangle size={16} color="#B45309" />
              <Text style={s.warnText}>
                {data.rateColumnMissing ? 'Room rates are not set up yet, so values show as ₹0.' : `No hourly rate set: ${data.roomsWithoutRate.join(', ')}. Their hours count as ₹0.`}
              </Text>
            </View>
          ) : null}

          <View style={s.tiles}>
            {view === 'internal' ? (
              <>
                <Tile hero wide label="Internal hours" value={`${hrs(totals?.internalHours ?? internalHours)}h`} sub={`No charge. ${plural(totals?.bookingCount ?? 0, 'booking', 'bookings')} by ${plural(clients.length, 'person', 'people')}`} />
                <Tile label="Bookings" value={(totals?.bookingCount ?? 0).toLocaleString('en-IN')} sub="Confirmed this month" />
                <Tile label="People" value={clients.length.toLocaleString('en-IN')} sub="Staff, admins and teams" />
              </>
            ) : (
              <>
                <Tile hero wide label="Exceeded revenue" value={inr(totals?.exceededRevenue ?? data.summary?.billableRevenue)} sub={`Billable. ${hrs(totals?.exceededHours ?? data.summary?.exceededHours)} hrs beyond credit plans`} />
                <Tile label="Credit value" value={inr(totals?.creditValue ?? data.summary?.creditValue)} sub="Covered by credit plans" />
                <Tile label="Total value" value={inr(totals?.totalValue ?? data.summary?.totalValue)} sub="Credit + exceeded" />
                <Tile label="Hours" value={`${hrs(totals?.creditHours ?? data.summary?.creditHours)} / ${hrs(totals?.exceededHours ?? data.summary?.exceededHours)}`} sub="Credit hrs / exceeded hrs" />
                <Tile
                  label="Internal hours"
                  value={view === 'clients' ? 'n/a' : `${hrs(internalHours)}h`}
                  sub={view === 'clients' ? 'Switch to Internal or All.' : `No charge. ${plural(internalCount, 'booking', 'bookings')}`}
                />
              </>
            )}
          </View>

          {!hasBookings ? (
            <View style={[s.card, { alignItems: 'center', gap: 6, paddingVertical: 28 }]}>
              <CalendarX size={26} color={OC.textSoft} />
              <Text style={s.rowName}>{copy.empty(monthLabel)}</Text>
              <Text style={[s.tileSub, { textAlign: 'center' }]}>{copy.emptySub}</Text>
            </View>
          ) : (
            <>
              {clients.length ? (
                <View style={s.card}>
                  <Text style={s.sectionTitle}>
                    {copy.clientTitle} · {clients.length}
                  </Text>
                  {clients.map((c) => (
                    <ClientRow key={c.key} c={c} />
                  ))}
                </View>
              ) : null}
              <View style={s.card}>
                <Text style={s.sectionTitle}>
                  {copy.roomTitle} · {rooms.length} room{rooms.length === 1 ? '' : 's'}
                </Text>
                {rooms.map((r) => (
                  <View key={r.roomId} style={[s.row, s.rowHead]}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.rowName} numberOfLines={1}>
                        {r.roomName}
                      </Text>
                      <Text style={s.rowMeta}>
                        {r.rateSet ? `₹${Number(r.hourlyRate).toLocaleString('en-IN')}/hr` : 'No rate set'} · {plural(r.bookingCount, 'booking', 'bookings')}
                      </Text>
                      <Text style={s.rowMeta}>
                        {hrs(r.creditHours)}h credit · {hrs(r.exceededHours)}h extra{r.internalHours > 0 ? ` · ${hrs(r.internalHours)}h internal` : ''}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={s.rowValue}>{view === 'internal' ? `${hrs(r.internalHours)}h` : inr(r.exceededRevenue)}</Text>
                      {view !== 'internal' ? <Text style={s.rowMeta}>of {inr(r.totalValue)}</Text> : null}
                    </View>
                  </View>
                ))}
              </View>
            </>
          )}
        </>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: '#fff', borderRadius: 24, padding: 16, ...shadowCard },
  monthRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  monthBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#F4F7F8', alignItems: 'center', justifyContent: 'center' },
  monthText: { fontFamily: OF.display, fontSize: 17, color: OC.text },
  helper: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginTop: 10 },
  dlBtn: { marginTop: 12, height: 46, borderRadius: 16, backgroundColor: '#F4F7F8', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  dlText: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  warn: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', backgroundColor: '#FFFBEB', borderRadius: 16, padding: 12, borderWidth: 1, borderColor: '#FDE68A' },
  warnText: { flex: 1, fontFamily: OF.body, fontSize: 13, color: '#92400E' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { width: '48.4%', backgroundColor: '#fff', borderRadius: 20, padding: 14, ...shadowCard },
  tileHero: { backgroundColor: OC.navy },
  tileLabel: { fontFamily: OF.display, fontSize: 11, letterSpacing: 1, color: OC.textSoft },
  tileValue: { fontFamily: OF.display, fontSize: 20, lineHeight: 26, color: OC.text, marginTop: 6 },
  tileSub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 4 },
  sectionTitle: { fontFamily: OF.display, fontSize: 15, color: OC.text, marginBottom: 4 },
  row: { borderTopWidth: 1, borderTopColor: OC.hairline, paddingVertical: 12 },
  rowHead: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  rowName: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  rowMeta: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 3 },
  rowValue: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 5 },
  tag: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, backgroundColor: '#EEF1F3' },
  tagText: { fontFamily: OF.display, fontSize: 11, color: OC.textMuted },
  line: { flexDirection: 'row', gap: 10, backgroundColor: '#F4F7F8', borderRadius: 14, padding: 10 },
  lineTitle: { fontFamily: OF.display, fontSize: 13, color: OC.text },
  lineMeta: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 },
  lineValue: { fontFamily: OF.display, fontSize: 13, color: OC.text },
  matched: { fontFamily: OF.display, fontSize: 11, color: OC.successText, marginTop: 3 },
});
