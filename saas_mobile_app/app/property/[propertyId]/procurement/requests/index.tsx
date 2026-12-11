/**
 * Material requests · Orders (Figma pending/12-01) for one property.
 * Data: GET /api/procurement/requests (web visibility + price masking, comparatives with can_act).
 *  - "Orders this month": requests raised this month and how far each got; avg request → delivery (90 days)
 *  - one alert: a quote waiting for the viewer's decision (can_act), else the request open longest
 *  - Active / Delivered / All with order cards and the 5-step tracker
 *  - "+" asks which ticket first (web and the server require ticket_id), then the item picker
 */
import React, { useMemo, useState } from 'react';
import { CountUpText } from '@/components/ops/Motion';
import { OpsSkeleton, OpsState, stateKind } from '@/components/ops/States';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useModuleBack } from '@/lib/useModuleBack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { AlertCircle, ChevronLeft, ChevronRight, Package, Plus, Search, Ticket } from 'lucide-react-native';
import { OC, OF, OR, shadowCard } from '@/components/ops/theme';
import { Segmented } from '@/components/ops/primitives';
import { OpsSheet } from '@/components/ops/Sheets';
import { LightThemeScope } from '@/context/ThemeContext';
import { useAuth } from '@/hooks/useAuth';
import { serverApi } from '@/lib/serverApi';
import { haptics } from '@/lib/haptics';
import ProcurementCatalogModal from '@/components/procurement/ProcurementCatalogModal';
import MrTracker from '@/components/procurement/mr/MrTracker';
import { inr, mrActive, mrAlert, mrItemCount, mrMonthStats, mrNumber, mrStatusLabel, mrStep, mrTitle, mrWaitLine, useMaterialRequests } from '@/components/procurement/mr/mrShared';
import type { MaterialRequest } from '@/utils/api/mobileApi';
import Tap from '@/components/ui/Tap';

type Tab = 'active' | 'delivered' | 'all';
const OPEN_TICKET_STATUSES = ['open', 'assigned', 'in_progress', 'waitlist', 'blocked', 'paused'];

export default function MaterialRequestsRoute() {
  return (
    <LightThemeScope>
      <MaterialRequestsScreen />
    </LightThemeScope>
  );
}

function MaterialRequestsScreen() {
  const { propertyId } = useLocalSearchParams<{ propertyId: string }>();
  const insets = useSafeAreaInsets();
  const moduleBack = useModuleBack();
  const { membership } = useAuth();
  const propertyName = String(membership?.properties?.find((p: any) => p.id === propertyId)?.name ?? '').replace(/[\s,]+$/, '');
  const { data: list = [], isLoading, isRefetching, refetch, error } = useMaterialRequests(propertyId);
  const [tab, setTab] = useState<Tab>('active');
  const [pickOpen, setPickOpen] = useState(false);
  const [ticketForRequest, setTicketForRequest] = useState<string | null>(null);

  const stats = useMemo(() => mrMonthStats(list), [list]);
  const alert = useMemo(() => mrAlert(list), [list]);
  const active = list.filter(mrActive);
  const delivered = list.filter((r) => r.status === 'delivered');
  const shown = tab === 'active' ? active : tab === 'delivered' ? delivered : list;
  const open = (r: MaterialRequest) => router.push(`/property/${propertyId}/procurement/requests/${r.id}` as any);

  const header = (
    <View>
      <View style={[s.top, { paddingTop: insets.top + 8 }]}>
        <Tap onPress={moduleBack} style={s.round} accessibilityLabel="Back" hitSlop={6}>
          <ChevronLeft size={22} color={OC.text} />
        </Tap>
      </View>
      <View style={s.titleRow}>
        <View style={{ flex: 1 }}>
          <Text style={s.eyebrow} numberOfLines={1}>{[propertyName, 'This month'].filter(Boolean).join(' · ')}</Text>
          <Text style={s.title}>Material requests</Text>
        </View>
        <Tap onPress={() => { haptics.tap(); setPickOpen(true); }} style={s.plus} accessibilityLabel="New material request">
          <Plus size={24} color="#fff" strokeWidth={2.4} />
        </Tap>
      </View>

      {/* Orders this month */}
      <Animated.View entering={FadeInDown.duration(320)} style={s.card}>
        <Text style={s.cardLabel}>Orders this month</Text>
        <View style={s.statRow}>
          {[
            ['Raised', stats.raised],
            ['Quoted', stats.quoted],
            ['Approved', stats.approved],
            ['Ordered', stats.ordered],
            ['Delivered', stats.delivered],
          ].map(([l, v], i) => (
            <View key={l as string} style={[s.stat, i > 0 && s.statDivider]}>
              <CountUpText style={[s.statNum, l === 'Delivered' && { color: OC.primary }]} text={isLoading ? '–' : (v as number)} />
              <Text style={s.statLabel}>{l}</Text>
            </View>
          ))}
        </View>
        <View style={s.avgRow}>
          <Text style={s.avgLabel}>Avg request to delivery</Text>
          <Text style={s.avgValue}>
            {stats.avgDays != null ? `${stats.avgDays.toFixed(1)} days` : '—'}
            <Text style={s.avgSub}>{stats.avgDays != null ? ` · ${stats.avgBasis} order${stats.avgBasis === 1 ? '' : 's'}` : ' · no deliveries yet'}</Text>
          </Text>
        </View>
      </Animated.View>

      {alert ? (
        <Animated.View entering={FadeInDown.duration(320).delay(60)}>
          <Tap scaleTo={0.985} onPress={() => open(alert.req)} style={s.alert} accessibilityRole="button">
            <View style={s.alertIcon}>
              <AlertCircle size={14} color="#fff" />
            </View>
            <Text style={s.alertText} numberOfLines={2}>{alert.text}</Text>
            <Text style={s.alertAction}>{alert.action}</Text>
            <ChevronRight size={15} color="#C9D6DA" />
          </Tap>
        </Animated.View>
      ) : null}

      <View style={{ marginTop: 16, marginBottom: 6 }}>
        <Segmented
          options={[
            { key: 'active', label: `Active · ${active.length}` },
            { key: 'delivered', label: `Delivered · ${delivered.length}` },
            { key: 'all', label: 'All' },
          ]}
          value={tab}
          onChange={(k: any) => setTab(k)}
        />
      </View>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: OC.bg }}>
      <FlatList
        data={shown}
        keyExtractor={(r) => r.id}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 120 }}
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={refetch} tintColor={OC.primary} />}
        renderItem={({ item, index }) => <OrderCard r={item} index={index} onPress={() => open(item)} />}
        ListEmptyComponent={
          isLoading ? (
            <OpsSkeleton variant="list" count={3} style={{ marginTop: 10 }} />
          ) : error ? (
            <OpsState kind={stateKind(error)} onRetry={() => refetch()} />
          ) : (
            <View style={s.empty}>
              <View style={s.emptyIcon}>
                <Package size={22} color={OC.primaryDark} />
              </View>
              <Text style={s.emptyTitle}>{error ? "Couldn't load requests" : tab === 'delivered' ? 'Nothing delivered yet' : tab === 'active' ? 'No open requests' : 'No material requests yet'}</Text>
              <Text style={s.emptySub}>{error ? 'Pull down to try again.' : 'Raise one from a ticket with the + button.'}</Text>
            </View>
          )
        }
      />

      <TicketPicker
        visible={pickOpen}
        propertyId={propertyId}
        onClose={() => setPickOpen(false)}
        onPick={(id) => {
          setPickOpen(false);
          setTimeout(() => setTicketForRequest(id), 250);
        }}
      />
      {ticketForRequest ? (
        <ProcurementCatalogModal
          isOpen={!!ticketForRequest}
          onClose={() => setTicketForRequest(null)}
          ticketId={ticketForRequest}
          propertyId={propertyId as string}
          organizationId={membership?.org_id}
          allowCustomItems={false}
          onSuccess={() => refetch()}
        />
      ) : null}
    </View>
  );
}

function OrderCard({ r, index, onPress }: { r: MaterialRequest; index: number; onPress: () => void }) {
  const step = mrStep(r.status);
  const off = step < 0;
  const quotes = (r.comparatives ?? []).length;
  const total = inr(r.total_amount);
  const sub = [`${mrItemCount(r)} item${mrItemCount(r) === 1 ? '' : 's'}`, quotes ? `${quotes} quote${quotes === 1 ? '' : 's'}` : null, r.vendor_name ? r.vendor_name : null].filter(Boolean).join(' · ');
  return (
    <Animated.View entering={index < 8 ? FadeInDown.duration(220).delay(index * 35) : undefined}>
      <Tap scaleTo={0.985} onPress={onPress} style={({ pressed }) => [s.order, pressed && { transform: [{ scale: 0.985 }] }]} accessibilityRole="button">
        <View style={s.orderTop}>
          <Text style={s.orderMeta} numberOfLines={1}>
            {[mrNumber(r), r.ticket?.ticket_number].filter(Boolean).join(' · ')}
          </Text>
          {total ? <Text style={s.orderTotal}>{total}</Text> : null}
        </View>
        <Text style={s.orderTitle} numberOfLines={2}>{mrTitle(r)}</Text>
        <Text style={s.orderSub} numberOfLines={1}>{sub}</Text>
        <View style={{ marginTop: 14 }}>
          <MrTracker step={off ? 0 : step} off={off} />
        </View>
        <View style={s.orderFoot}>
          <Text style={[s.orderStatus, off && { color: OC.errorText }]}>{mrStatusLabel(r.status)}</Text>
          <Text style={s.orderWait} numberOfLines={1}>{mrWaitLine(r)}</Text>
        </View>
      </Tap>
    </Animated.View>
  );
}

/** "+": pick the ticket the material is for (the request is tied to a ticket on web and on the server). */
function TicketPicker({ visible, propertyId, onClose, onPick }: { visible: boolean; propertyId?: string; onClose: () => void; onPick: (ticketId: string) => void }) {
  const [q, setQ] = useState('');
  const { data = [], isLoading } = useQuery({
    queryKey: ['procurement', propertyId ?? '', 'mr-ticket-picker'],
    enabled: visible && !!propertyId,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await serverApi.query<any[]>({
        table: 'tickets',
        action: 'select',
        select: 'id, title, ticket_number, status',
        filters: [
          { op: 'eq', column: 'property_id', value: propertyId },
          { op: 'in', column: 'status', values: OPEN_TICKET_STATUSES },
        ],
        orders: [{ column: 'created_at', ascending: false }],
        limit: 50,
      } as any);
      if (res.error) throw new Error(res.error.message);
      return res.data ?? [];
    },
  });
  const needle = q.trim().toLowerCase();
  const rows = data.filter((t: any) => !needle || String(t.title).toLowerCase().includes(needle) || String(t.ticket_number).toLowerCase().includes(needle));
  return (
    <OpsSheet visible={visible} onClose={onClose} title="Which ticket is this for?">
      <Text style={s.pickHelp}>Material requests are raised against a ticket, as on the web.</Text>
      <View style={s.search}>
        <Search size={16} color={OC.textSoft} />
        <TextInput value={q} onChangeText={setQ} placeholder="Search open tickets" placeholderTextColor={OC.textSoft} style={s.searchInput} />
      </View>
      {isLoading ? <ActivityIndicator color={OC.primary} style={{ marginVertical: 20 }} /> : null}
      {!isLoading && rows.length === 0 ? <Text style={[s.pickHelp, { textAlign: 'center', paddingVertical: 18 }]}>No open tickets{needle ? ' match that search' : ''}.</Text> : null}
      <View style={{ gap: 8 }}>
        {rows.slice(0, 30).map((t: any) => (
          <Tap scaleTo={0.985} key={t.id} onPress={() => { haptics.select(); onPick(t.id); }} style={({ pressed }) => [s.pickRow, pressed && { backgroundColor: OC.bg }]}>
            <View style={s.pickIcon}>
              <Ticket size={16} color={OC.primaryDark} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.pickTitle} numberOfLines={1}>{t.title}</Text>
              <Text style={s.pickSub}>{t.ticket_number} · {mrStatusLabelTicket(t.status)}</Text>
            </View>
            <ChevronRight size={16} color={OC.textSoft} />
          </Tap>
        ))}
      </View>
    </OpsSheet>
  );
}
const mrStatusLabelTicket = (s?: string) => String(s ?? '').replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

const s = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center' },
  round: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadowCard },
  titleRow: { flexDirection: 'row', alignItems: 'flex-end', marginTop: 14 },
  eyebrow: { fontFamily: OF.display, fontSize: 12, letterSpacing: 0.8, textTransform: 'uppercase', color: OC.textSoft },
  title: { fontFamily: OF.display, fontSize: 28, lineHeight: 36, color: OC.text, marginTop: 2 },
  plus: { width: 52, height: 52, borderRadius: 26, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  card: { backgroundColor: '#fff', borderRadius: OR.xl, padding: 16, marginTop: 16, ...shadowCard },
  cardLabel: { fontFamily: OF.display, fontSize: 12, letterSpacing: 0.8, textTransform: 'uppercase', color: OC.textSoft },
  statRow: { flexDirection: 'row', marginTop: 12 },
  stat: { flex: 1, alignItems: 'center' },
  statDivider: { borderLeftWidth: 1, borderLeftColor: OC.hairline },
  statNum: { fontFamily: OF.display, fontSize: 22, color: OC.text },
  statLabel: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 },
  avgRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: OC.hairline, marginTop: 14, paddingTop: 12 },
  avgLabel: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  avgValue: { fontFamily: OF.display, fontSize: 16, color: OC.text },
  avgSub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted },
  alert: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: OC.navy, borderRadius: 22, paddingVertical: 14, paddingHorizontal: 14, marginTop: 12 },
  alertIcon: { width: 26, height: 26, borderRadius: 13, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },
  alertText: { flex: 1, fontFamily: OF.body, fontSize: 14, color: '#fff' },
  alertAction: { fontFamily: OF.display, fontSize: 13, color: '#C9D6DA' },
  order: { backgroundColor: '#fff', borderRadius: OR.xl, padding: 16, marginTop: 10, ...shadowCard },
  orderTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  orderMeta: { flex: 1, fontFamily: OF.body, fontSize: 13, color: OC.textSoft },
  orderTotal: { fontFamily: OF.display, fontSize: 16, color: OC.text },
  orderTitle: { fontFamily: OF.display, fontSize: 17, lineHeight: 22, color: OC.text, marginTop: 6 },
  orderSub: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginTop: 2 },
  orderFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 },
  orderStatus: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  orderWait: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, maxWidth: '60%' },
  empty: { alignItems: 'center', paddingVertical: 36 },
  emptyIcon: { width: 52, height: 52, borderRadius: 26, backgroundColor: '#E6EEF0', alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontFamily: OF.display, fontSize: 15, color: OC.text, marginTop: 12 },
  emptySub: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginTop: 4 },
  pickHelp: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: OC.bg, borderRadius: 16, paddingHorizontal: 12, height: 44, marginVertical: 12 },
  searchInput: { flex: 1, fontFamily: OF.body, fontSize: 14, color: OC.text },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 16, borderWidth: 1, borderColor: OC.hairline },
  pickIcon: { width: 34, height: 34, borderRadius: 12, backgroundColor: '#E6EEF0', alignItems: 'center', justifyContent: 'center' },
  pickTitle: { fontFamily: 'Urbanist-Bold', fontSize: 14, color: OC.text },
  pickSub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 1 },
});
