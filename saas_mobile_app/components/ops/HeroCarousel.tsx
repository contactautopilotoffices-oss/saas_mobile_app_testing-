/**
 * Swipeable dark hero cards (02_01–02_04): Tickets · Electricity · Diesel & DG · Water · Purchases.
 * The next card peeks on the right; dots and a caption line show where you are.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useStartupDone } from '@/lib/startup';
import { View, Text, Pressable, ScrollView, StyleSheet, useWindowDimensions } from 'react-native';
import Animated, { FadeIn, interpolate, interpolateColor, runOnJS, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, withTiming, Extrapolation, type SharedValue } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { ChevronDown, ChevronRight, CalendarDays, CircleCheck, Ticket, Zap, Fuel, Droplets, Store, ShoppingCart } from 'lucide-react-native';
import { OC, OF, OR, formatINR, heroRateColor } from './theme';
import { CountUpText, GrowBar, AnimatedBar } from './Motion';
import { Badge } from './primitives';
import type { MoneyRow, Period, PurchasesSummary, TicketsSummary, UtilitySummary, VendorRevenueSummary } from './types';
import Tap from '@/components/ui/Tap';

export type HeroKey = 'tickets' | 'electricity' | 'diesel' | 'water' | 'purchases' | 'vendor';
const CAPTIONS: { key: HeroKey; label: string; icon: any }[] = [
  { key: 'tickets', label: 'Tickets', icon: Ticket },
  { key: 'electricity', label: 'Electricity', icon: Zap },
  { key: 'diesel', label: 'Diesel & DG', icon: Fuel },
  { key: 'water', label: 'Water', icon: Droplets },
  { key: 'purchases', label: 'Purchases', icon: ShoppingCart },
];
/** Property admin (03_01): the fifth card is vendor revenue instead of org purchases. */
const PROPERTY_CAPTIONS: { key: HeroKey; label: string; icon: any }[] = [...CAPTIONS.slice(0, 4), { key: 'vendor', label: 'Vendor revenue', icon: Store }];

const H_PAD = 20;
const GAP = 12;
const PEEK = 26;
const CARD_HEIGHT = 300;

export default function HeroCarousel({
  propertyName,
  tickets,
  electricity,
  diesel,
  water,
  purchases,
  ticketPeriod,
  onTicketPeriod,
  onOpen,
  loading,
  vendor,
  showPurchases = false,
}: {
  /** Set in property-admin mode: replaces the purchases card. */
  vendor?: VendorRevenueSummary;
  /** Purchases & bills only renders for org_super_admin (PO approver); hidden for ops_super_admin. */
  showPurchases?: boolean;
  propertyName: string | null; // null = all properties
  tickets: TicketsSummary;
  electricity: UtilitySummary;
  diesel: UtilitySummary;
  water: UtilitySummary;
  purchases: PurchasesSummary;
  ticketPeriod: Period;
  onTicketPeriod: (p: Period) => void;
  onOpen: (key: HeroKey) => void;
  loading?: boolean;
}) {
  const { width } = useWindowDimensions();
  const cardW = width - H_PAD - PEEK - GAP;
  const [index, setIndex] = useState(0);
  // Speed work 2026-11-23: only the first card is drawn during start-up; the other four (off screen)
  // keep their size and fill in just after the home appears.
  const restDrawn = useStartupDone(150);
  const ref = useRef<any>(null);
  const captions = vendor ? PROPERTY_CAPTIONS : showPurchases ? CAPTIONS : CAPTIONS.slice(0, 4);
  const step = cardW + GAP;
  const scrollX = useSharedValue(0);
  const lastIndex = useSharedValue(0);

  // Runs on the UI thread: cards scale/fade with the finger, the tab index updates once per card.
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollX.value = e.contentOffset.x;
    const i = Math.max(0, Math.min(captions.length - 1, Math.round(e.contentOffset.x / step)));
    if (i !== lastIndex.value) {
      lastIndex.value = i;
      runOnJS(setIndex)(i);
    }
  });
  const goTo = (i: number) => ref.current?.scrollTo({ x: i * step, animated: true });

  // The selected property is already shown above the cards (strip / chips), so only org-wide cards say their scope.
  const scope = propertyName ? null : 'all properties';
  const t = (label: string) => (scope ? `${label} · ${scope}` : label);

  return (
    <View>
      <Animated.ScrollView
        ref={ref}
        horizontal
        showsHorizontalScrollIndicator={false}
        decelerationRate="fast"
        snapToInterval={cardW + GAP}
        snapToAlignment="start"
        contentContainerStyle={{ paddingHorizontal: H_PAD, gap: GAP }}
        onScroll={onScroll}
        scrollEventThrottle={16}
      >
        <HeroShell width={cardW} loading={loading} index={0} step={step} scrollX={scrollX}>
          {propertyName ? (
            <PropertyTicketsHero name={propertyName} t={tickets} period={ticketPeriod} onPeriod={onTicketPeriod} onOpen={() => onOpen('tickets')} />
          ) : (
            <AllTicketsHero t={tickets} period={ticketPeriod} onPeriod={onTicketPeriod} onOpen={() => onOpen('tickets')} />
          )}
        </HeroShell>
        <HeroShell width={cardW} loading={loading} index={1} step={step} scrollX={scrollX} drawn={restDrawn}>
          <UtilityHero
            title={t('Electricity')}
            u={electricity}
            unit="projected bill"
            onOpen={() => onOpen('electricity')}
          />
        </HeroShell>
        <HeroShell width={cardW} loading={loading} index={2} step={step} scrollX={scrollX} drawn={restDrawn}>
          <UtilityHero title={t('Diesel & DG')} u={diesel} unit="diesel spend" onOpen={() => onOpen('diesel')} />
        </HeroShell>
        <HeroShell width={cardW} loading={loading} index={3} step={step} scrollX={scrollX} drawn={restDrawn}>
          <UtilityHero title={t('Water')} u={water} unit="water spend" onOpen={() => onOpen('water')} />
        </HeroShell>
        {vendor || showPurchases ? (
          <HeroShell width={cardW} loading={loading} index={4} step={step} scrollX={scrollX} drawn={restDrawn}>
            {vendor ? <VendorHero name={propertyName ?? 'this property'} v={vendor} onOpen={() => onOpen('vendor')} /> : <PurchasesHero p={purchases} onOpen={() => onOpen('purchases')} />}
          </HeroShell>
        ) : null}
      </Animated.ScrollView>

      {/* Owner 2026-11-20: keep the dots + caption line (the icon pill tabs were reverted). */}
      <View style={s.dots}>
        {captions.map((c, i) => (
          <Tap key={c.key} onPress={() => goTo(i)} hitSlop={6} accessibilityLabel={c.label}>
            <View style={[s.dot, i === index && s.dotOn]} />
          </Tap>
        ))}
      </View>
      <Text style={s.caption} numberOfLines={1}>
        {captions.map((c, i) => (
          <Text key={c.key} onPress={() => goTo(i)} style={i === index ? s.captionOn : null}>
            {c.label}
            {i < captions.length - 1 ? ' · ' : ''}
          </Text>
        ))}
      </Text>
    </View>
  );
}

function HeroShell({ width, children, loading, index, step, scrollX, drawn = true }: { width: number; children: React.ReactNode; loading?: boolean; index: number; step: number; scrollX: SharedValue<number>; drawn?: boolean }) {
  // Neighbours sit slightly smaller and dimmer, and grow in as they slide to the front.
  const anim = useAnimatedStyle(() => {
    const input = [(index - 1) * step, index * step, (index + 1) * step];
    return {
      opacity: interpolate(scrollX.value, input, [0.72, 1, 0.72], Extrapolation.CLAMP),
      transform: [{ scale: interpolate(scrollX.value, input, [0.94, 1, 0.94], Extrapolation.CLAMP) }],
    };
  });
  // Fade in only when real numbers replace the skeleton. With cached numbers the content mounts in the
  // same frame as the home's own FadeInDown, and a nested entering animation then stays at opacity 0 on
  // Android (start-up audit 2026-11-22: the tickets hero showed an empty teal card).
  const sawSkeleton = useRef(!!loading);
  if (loading) sawSkeleton.current = true;
  return (
    <Animated.View style={[{ width }, anim]}>
      <LinearGradient colors={[OC.heroFrom, OC.heroTo]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[s.card, { width }]}>
        <View style={s.ringOuter} pointerEvents="none" />
        <View style={s.ringInner} pointerEvents="none" />
        {!drawn ? null : loading ? (
          <HeroSkeleton />
        ) : (
          <Animated.View entering={sawSkeleton.current ? FadeIn.duration(260) : undefined} style={{ flex: 1 }}>
            {children}
          </Animated.View>
        )}
      </LinearGradient>
    </Animated.View>
  );
}

function HeroSkeleton() {
  return (
    <View style={{ gap: 12 }}>
      <View style={[s.sk, { width: '45%' }]} />
      <View style={[s.sk, { width: '35%', height: 26 }]} />
      <View style={[s.sk, { width: '70%' }]} />
      {[0, 1, 2, 3].map((i) => (
        <View key={i} style={[s.sk, { width: '100%', height: 14, marginTop: 6 }]} />
      ))}
    </View>
  );
}

function HeroTop({ title, chip, onChip }: { title: string; chip?: string; onChip?: () => void }) {
  return (
    <View style={s.top}>
      <Text style={s.topTitle} numberOfLines={1}>
        {title}
      </Text>
      {chip ? (
        <Tap onPress={onChip} disabled={!onChip} style={s.periodChip} hitSlop={6} accessibilityLabel={onChip ? `Period ${chip}, tap to change` : chip}>
          <CalendarDays size={12} color="#fff" />
          <Text style={s.periodText}>{chip}</Text>
          {onChip ? <ChevronDown size={13} color="#fff" /> : null}
        </Tap>
      ) : null}
    </View>
  );
}

function HeroFooter({ left, right, onRight }: { left: string; right: string; onRight: () => void }) {
  return (
    <View style={s.footer}>
      <Text style={s.footLeft} numberOfLines={1}>
        {left}
      </Text>
      <Tap onPress={onRight} hitSlop={8} style={({ pressed }) => [s.viewAll, pressed && { opacity: 0.7 }]} accessibilityRole="button">
        <Text style={s.footRight}>{right}</Text>
        <ChevronRight size={14} color="#fff" />
      </Tap>
    </View>
  );
}

const periodLabel = (p: Period) => (p === 'today' ? 'Today' : 'This month');

function AllTicketsHero({ t, period, onPeriod, onOpen }: { t: TicketsSummary; period: Period; onPeriod: (p: Period) => void; onOpen: () => void }) {
  // Owner 2026-11-24: the properties with the most open tickets first (same order as Tickets by property).
  const rows = [...t.byProperty].sort((a: any, b: any) => (b.open ?? 0) - (a.open ?? 0) || (b.critical ?? 0) - (a.critical ?? 0) || (b.raised ?? 0) - (a.raised ?? 0)).slice(0, 4);
  const more = Math.max(0, t.byProperty.length - rows.length);
  const periodWord = period === 'today' ? 'today' : 'this month';
  return (
    <View style={{ flex: 1 }}>
      <HeroTop title="Tickets by property" chip={periodLabel(period)} onChip={() => onPeriod(period === 'today' ? 'month' : 'today')} />
      <View style={s.bigRow}>
        <CountUpText style={s.big} text={t.raised} />
        <Text style={s.bigSub}>
          raised {periodWord} · {t.resolved} resolved ({t.resolvedPct}%)
        </Text>
      </View>
      <View style={s.backlogPills}>
        <View style={[s.statPill, { backgroundColor: 'rgba(15,28,32,0.34)', borderColor: 'rgba(250,204,21,0.35)' }]}>
          <Text style={[s.statPillText, { color: OC.heroYellow }]}>{t.open} active backlog</Text>
        </View>
        {t.critical > 0 ? (
          <View style={[s.statPill, { backgroundColor: 'rgba(15,28,32,0.34)', borderColor: 'rgba(254,205,211,0.40)' }]}>
            <Text style={[s.statPillText, { color: OC.heroPink }]}>{t.critical} critical</Text>
          </View>
        ) : null}
      </View>
      <View style={{ marginTop: 8, flex: 1 }}>
        {rows.length === 0 ? (
          <Text style={[s.rowName, { color: OC.heroMuted, marginTop: 8 }]}>No tickets {periodWord}</Text>
        ) : (
          rows.map((r, i) => {
            const hasPeriodData = r.raised > 0;
            const rateColor = hasPeriodData ? heroRateColor(r.resolvedPct) : OC.heroMuted;
            return (
              <TableRow
                key={r.propertyId}
                first={i === 0}
                name={r.name}
                mid={`${r.open} open`}
                bar={hasPeriodData ? r.resolvedPct : 0}
                barColor={hasPeriodData ? heroRateColor(r.resolvedPct) : OC.heroFaint}
                right={hasPeriodData ? `${r.resolvedPct}%` : '—'}
                rightColor={rateColor}
              />
            );
          })
        )}
      </View>
      <HeroFooter left={more > 0 ? `+${more} more ${more === 1 ? 'property' : 'properties'}` : `${t.byProperty.length} properties`} right="View all" onRight={onOpen} />
    </View>
  );
}

function PropertyTicketsHero({ name, t, period, onPeriod, onOpen }: { name: string; t: TicketsSummary; period: Period; onPeriod: (p: Period) => void; onOpen: () => void }) {
  // Server "open" already includes in-progress tickets (ops-home ticketsSection): split them here.
  const openOnly = Math.max(0, t.open - t.inProgress);
  const total = Math.max(1, t.resolved + t.inProgress + openOnly + t.review);
  const seg = [
    { v: t.resolved, c: OC.heroGreen, label: 'Resolved' },
    { v: t.inProgress, c: OC.heroYellow, label: 'In progress' },
    { v: openOnly, c: '#fff', label: 'Open' },
    { v: t.review, c: '#C4B5FD', label: 'Review' },
  ];
  const list = t.topOpen.slice(0, 2);
  const more = Math.max(0, t.open + t.review - list.length);
  return (
    <View style={{ flex: 1 }}>
      <HeroTop title="Tickets" chip={periodLabel(period)} onChip={() => onPeriod(period === 'today' ? 'month' : 'today')} />
      <View style={s.bigRow}>
        <CountUpText style={s.big} text={t.raised} />
        <Text style={s.bigSub}>raised{t.avgResolveHours != null ? ` · avg ${formatHours(t.avgResolveHours)} to resolve` : ''}</Text>
      </View>
      <GrowBar style={{ marginTop: 10 }} k={`${t.raised}-${t.resolved}`}>
      <View style={{ flexDirection: 'row', height: 6, gap: 3 }}>
        {seg.filter((x) => x.v > 0).map((x) => (
          <View key={x.label} style={{ flex: x.v / total, backgroundColor: x.c, borderRadius: 3 }} />
        ))}
        {t.raised === 0 && <View style={{ flex: 1, backgroundColor: OC.heroFaint, borderRadius: 3 }} />}
      </View>
      </GrowBar>
      <View style={{ flexDirection: 'row', marginTop: 10 }}>
        {seg.map((x) => (
          <View key={x.label} style={{ flex: 1 }}>
            <Text style={s.legendLabel}>{x.label}</Text>
            <CountUpText style={[s.legendValue, { color: x.c === '#fff' ? '#fff' : x.c }]} text={x.v} />
          </View>
        ))}
      </View>
      <View style={{ marginTop: 12, flex: 1, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.14)' }}>
        {list.length === 0 ? (
          <View style={s.empty}>
            <View style={s.emptyIcon}>
              <CircleCheck size={20} color={OC.heroGreen} />
            </View>
            <View style={{ flex: 1 }}>
              {/* topOpen is the live backlog (server 2026-11-22), so empty means nothing is waiting at all. */}
              <Text style={s.emptyTitle}>No open tickets</Text>
              <Text style={s.emptySub} numberOfLines={1}>Nothing waiting at this property</Text>
            </View>
          </View>
        ) : (
          list.map((tk, i) => (
            <View key={tk.id} style={[s.ticketRow, i > 0 && s.tRowBorder]}>
              <Badge label={tk.priority} kind={tk.priority} />
              <Text style={s.ticketTitle} numberOfLines={1}>
                {tk.title}
              </Text>
              {tk.assignee ? (
                <Text style={s.ticketAssignee} numberOfLines={1}>
                  {tk.assignee}
                </Text>
              ) : null}
            </View>
          ))
        )}
      </View>
      {/* Figma "2 waiting for your review": a property admin cannot validate (tenant / client does, web
          POST /api/tickets/[id]/validate), so this counts tickets awaiting the tenant's sign-off. */}
      <HeroFooter
        left={(t.pastSla ?? 0) > 0 ? `${t.pastSla} past SLA${more > 0 ? ` · ${more} more open` : ''}` : t.review > 0 ? `${t.review} awaiting tenant sign-off` : more > 0 ? `${more} more open tickets` : ''}
        right="View all"
        onRight={onOpen}
      />
    </View>
  );
}

function UtilityHero({ title, u, unit, onOpen }: { title: string; u: UtilitySummary; unit: string; onOpen: () => void }) {
  const rows = u.rows.slice(0, 4);
  const useQtyBar = rows.some((r) => r.valueLabel != null) || u.rows.every((r) => r.amount === 0);
  const max = Math.max(1, ...u.rows.map((r) => (useQtyBar ? r.qty : r.amount)));
  const showQtyBig = u.total === 0 && (u.usedQty ?? 0) > 0 && !!u.unit;
  const noMonthData = !u.available || (u.total === 0 && (u.usedQty ?? 0) === 0 && rows.length === 0);
  const bigValue = showQtyBig ? `${qty(u.usedQty!)} ${u.unit}` : formatINR(u.total);
  const bigUnit = u.unitLabel ?? unit;
  return (
    <View style={{ flex: 1 }}>
      <HeroTop title={title} chip="This month" />
      {noMonthData ? (
        <View style={{ flex: 1, justifyContent: 'center' }}>
          <View style={s.empty}>
            <View style={[s.emptyIcon, { backgroundColor: 'rgba(250,204,21,0.16)' }]}>
              <CalendarDays size={18} color={OC.heroYellow} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.emptyTitle}>No readings yet</Text>
              <Text style={s.emptySub} numberOfLines={1}>
                {u.lastMonth != null ? `Last month: ${formatINR(u.lastMonth)}` : 'Nothing logged this month'}
              </Text>
            </View>
            <Tap onPress={onOpen} style={({ pressed }) => [s.emptyBtn, pressed && { opacity: 0.7 }]} hitSlop={6} accessibilityRole="button">
              <Text style={s.emptyBtnText}>Open</Text>
              <ChevronRight size={13} color="#fff" />
            </Tap>
          </View>
        </View>
      ) : (
        <>
          <View style={s.bigRow}>
            <CountUpText style={s.big} text={bigValue} />
            <Text style={s.bigSub}>{bigUnit}</Text>
          </View>
          <StatLine
            items={[
              u.spentSoFar != null && { v: formatINR(u.spentSoFar), l: 'spent so far', c: OC.heroYellow },
              u.addedQty != null && { v: `${qty(u.addedQty)} ${u.unit ?? ''}`.trim(), l: 'added', c: OC.heroGreen },
              !showQtyBig && u.usedQty != null && { v: `${qty(u.usedQty)} ${u.unit ?? ''}`.trim(), l: 'used', c: OC.heroYellow },
              u.lastMonth != null && { v: formatINR(u.lastMonth), l: 'last month' },
              u.saving != null && u.saving > 0 && { v: formatINR(u.saving), l: 'saving', c: OC.heroGreen },
              u.alerts > 0 && { v: String(u.alerts), l: u.alerts === 1 ? 'alert' : 'alerts', c: OC.heroPink },
            ]}
          />
          <View style={{ marginTop: 10, flex: 1 }}>
            {rows.map((r, i) => (
              <MoneyTableRow key={r.propertyId} r={r} first={i === 0} max={max} useQtyBar={useQtyBar} />
            ))}
          </View>
        </>
      )}
      <HeroFooter left={u.footnote ?? ''} right="View all" onRight={onOpen} />
    </View>
  );
}

function PurchasesHero({ p, onOpen }: { p: PurchasesSummary; onOpen: () => void }) {
  const max = Math.max(1, ...p.rows.map((r) => r.amount));
  return (
    <View style={{ flex: 1 }}>
      <HeroTop title="Purchases & bills" chip="This month" />
      <View style={s.bigRow}>
        <CountUpText style={s.big} text={formatINR(p.totalValue)} />
        <Text style={s.bigSub}>{p.poCount} POs this month</Text>
      </View>
      <StatLine
        items={[
          { v: formatINR(p.completedValue), l: 'paid', c: OC.heroGreen },
          p.outstandingValue != null && { v: formatINR(p.outstandingValue), l: 'outstanding', c: OC.heroYellow },
          { v: String(p.awaitingUtr), l: 'awaiting UTR' },
        ]}
      />
      <View style={{ marginTop: 10, flex: 1 }}>
        {p.rows.slice(0, 4).map((r, i) => (
          <MoneyTableRow key={r.propertyId} r={r} first={i === 0} max={max} />
        ))}
      </View>
      <HeroFooter left={`${p.waitingApproval} to approve${p.billsAtRiskValue > 0 ? ` · ${formatINR(p.billsAtRiskValue)} bills at risk` : ''}`} right="Approve" onRight={onOpen} />
    </View>
  );
}

/** Vendor revenue at one property this month (03_01 / 03_12). */
function VendorHero({ name, v, onOpen }: { name: string; v: VendorRevenueSummary; onOpen: () => void }) {
  const max = Math.max(1, ...v.rows.map((r) => r.amount));
  return (
    <View style={{ flex: 1 }}>
      <HeroTop title="Vendor revenue" chip="This month" />
      {!v.available ? (
        <View style={{ flex: 1, justifyContent: 'center' }}>
          <Text style={[s.bigSub, { marginLeft: 0 }]}>No vendors set up for this property.</Text>
        </View>
      ) : (
        <>
          <View style={s.bigRow}>
            <CountUpText style={s.big} text={formatINR(v.revenue)} />
            <Text style={s.bigSub}>booked this month</Text>
          </View>
          <StatLine
            items={[
              { v: formatINR(v.commission), l: 'commission', c: OC.heroGreen },
              { v: String(v.vendors), l: v.vendors === 1 ? 'vendor' : 'vendors' },
              v.pending > 0 && { v: formatINR(v.pending), l: 'pending', c: OC.heroYellow },
            ]}
          />
          <View style={{ marginTop: 10, flex: 1 }}>
            {v.rows.slice(0, 4).map((r, i) => (
              <TableRow key={r.id} first={i === 0} name={r.name} mid={r.countLabel ?? ''} bar={(r.amount / max) * 100} barColor={i === 0 ? OC.heroGreen : OC.heroWhiteBar} right={formatINR(r.amount)} rightColor={i === 0 ? OC.heroGreen : '#fff'} />
            ))}
          </View>
        </>
      )}
      <HeroFooter left={v.pendingCount > 0 ? `${v.pendingCount} ${v.pendingCount === 1 ? 'collection' : 'collections'} pending` : 'Nothing pending'} right="View all" onRight={onOpen} />
    </View>
  );
}

/** "₹1.2L spent so far    ₹7.2L last month    1 spike": value coloured, words muted. */
function StatLine({ items }: { items: ({ v: string; l: string; c?: string } | null | false | undefined)[] }) {
  const list = items.filter(Boolean) as { v: string; l: string; c?: string }[];
  if (!list.length) return null;
  return (
    <Text style={s.stats} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
      {list.map((x, i) => (
        <Text key={i}>
          <Text style={{ color: x.c ?? '#fff' }}>{x.v}</Text>
          <Text style={{ color: OC.heroMuted }}> {x.l}</Text>
          {i < list.length - 1 ? '   ' : ''}
        </Text>
      ))}
    </Text>
  );
}

const qty = (n: number) => (n >= 1000 ? `${Math.round(n / 100) / 10}K` : String(Math.round(n)));

function MoneyTableRow({ r, first, max, useQtyBar }: { r: MoneyRow; first: boolean; max: number; useQtyBar?: boolean }) {
  const hasLabel = !!r.valueLabel;
  const color = r.highlight === 'warn' ? OC.heroPink : r.highlight === 'good' ? OC.heroGreen : OC.heroWhiteBar;
  const metric = useQtyBar ? r.qty : r.amount;
  const rightText = hasLabel ? r.valueLabel! : formatINR(r.amount);
  const rightColor = hasLabel ? (r.highlight === 'warn' ? OC.heroPink : OC.heroMuted) : r.highlight ? color : '#fff';
  return <TableRow first={first} name={r.name} mid={r.qtyLabel} bar={(metric / max) * 100} barColor={hasLabel && r.highlight !== 'warn' ? OC.heroWhiteBar : color} right={rightText} rightColor={rightColor} rightSmall={hasLabel} />;
}

function TableRow({ name, mid, bar, barColor, right, rightColor, first, rightSmall }: { name: string; mid: string; bar: number; barColor: string; right: string; rightColor: string; first?: boolean; rightSmall?: boolean }) {
  return (
    <View style={[s.tRow, !first && s.tRowBorder]}>
      <Text style={s.rowName} numberOfLines={1}>
        {name}
      </Text>
      <Text style={s.rowMid} numberOfLines={1}>
        {mid}
      </Text>
      <View style={s.track}>
        <View style={{ width: `${Math.max(4, Math.min(100, bar))}%`, height: '100%', backgroundColor: barColor, borderRadius: 3 }} />
      </View>
      <Text style={[s.rowRight, rightSmall && s.rowRightSmall, { color: rightColor }]} numberOfLines={1}>
        {right}
      </Text>
    </View>
  );
}

function formatHours(h: number) {
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  if (h < 48) return `${Math.round(h * 10) / 10} hr`.replace('.0 ', ' ');
  return `${Math.round(h / 24)} days`;
}

const s = StyleSheet.create({
  card: { height: CARD_HEIGHT, borderRadius: 30, padding: 18, overflow: 'hidden' },
  ringOuter: { position: 'absolute', right: -40, top: -40, width: 190, height: 190, borderRadius: 95, borderWidth: 22, borderColor: 'rgba(255,255,255,0.06)' },
  ringInner: { position: 'absolute', right: 2, top: 2, width: 106, height: 106, borderRadius: 53, backgroundColor: 'rgba(0,0,0,0.18)' },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  topTitle: { flex: 1, fontFamily: OF.body, fontSize: 13, color: OC.heroMuted },
  periodChip: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(255,255,255,0.18)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)', borderRadius: OR.pill, paddingHorizontal: 10, paddingVertical: 4 },
  periodText: { fontFamily: OF.displayMedium, fontSize: 12, color: '#fff' },
  bigRow: { flexDirection: 'row', alignItems: 'flex-end', marginTop: 10 },
  big: { fontFamily: OF.display, fontSize: 28, lineHeight: 34, color: '#fff' },
  bigSub: { fontFamily: OF.body, fontSize: 13, color: OC.heroMuted, marginLeft: 8, marginBottom: 6 },
  stats: { fontFamily: OF.body, fontSize: 12, marginTop: 4, color: OC.heroMuted },
  backlogPills: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 },
  statPill: { borderRadius: OR.pill, borderWidth: 1, paddingHorizontal: 9, paddingVertical: 2 },
  statPillText: { fontFamily: OF.displayMedium, fontSize: 11 },
  tRow: { flexDirection: 'row', alignItems: 'center', height: 32 },
  tRowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.12)' },
  rowName: { flex: 1.25, fontFamily: OF.body, fontSize: 13, color: '#fff' },
  rowMid: { width: 64, textAlign: 'right', fontFamily: OF.body, fontSize: 11, color: OC.heroMuted, marginRight: 8 },
  track: { flex: 1, height: 5, borderRadius: 3, backgroundColor: OC.heroFaint, overflow: 'hidden' },
  rowRight: { width: 62, textAlign: 'right', fontFamily: OF.display, fontSize: 13 },
  rowRightSmall: { fontFamily: OF.body, fontSize: 11 },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 },
  footLeft: { flex: 1, fontFamily: OF.body, fontSize: 12, color: OC.heroMuted },
  footRight: { fontFamily: OF.displayMedium, fontSize: 12, color: '#fff' },
  legendLabel: { fontFamily: OF.body, fontSize: 11, color: OC.heroMuted },
  legendValue: { fontFamily: OF.display, fontSize: 15, marginTop: 1 },
  ticketRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9 },
  ticketTitle: { flex: 1, fontFamily: OF.body, fontSize: 13, color: '#fff' },
  ticketAssignee: { maxWidth: 70, fontFamily: OF.body, fontSize: 11, color: OC.heroMuted },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginTop: 14 },
  tabs: { paddingHorizontal: H_PAD, gap: 8, paddingTop: 14, paddingBottom: 2 },
  tab: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 34, paddingHorizontal: 12, borderRadius: OR.pill, borderWidth: 1 },
  tabText: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  tabTextOn: { color: '#fff', fontFamily: OF.display },
  viewAll: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingLeft: 12, paddingRight: 8, height: 30, borderRadius: OR.pill, backgroundColor: 'rgba(255,255,255,0.18)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)' },
  empty: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.07)' },
  emptyIcon: { width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(110,231,183,0.16)', alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontFamily: OF.display, fontSize: 14, color: '#fff' },
  emptySub: { fontFamily: OF.body, fontSize: 12, color: OC.heroMuted, marginTop: 1 },
  emptyBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, height: 30, borderRadius: OR.pill, backgroundColor: 'rgba(255,255,255,0.16)' },
  emptyBtnText: { fontFamily: OF.displayMedium, fontSize: 12, color: '#fff' },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#CBD5DC' },
  dotOn: { width: 22, backgroundColor: OC.navy },
  caption: { textAlign: 'center', marginTop: 8, fontFamily: OF.body, fontSize: 12, color: OC.textMuted },
  captionOn: { color: OC.text, fontFamily: OF.display },
  sk: { height: 10, borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.10)' },
});
