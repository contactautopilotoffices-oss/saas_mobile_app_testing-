/**
 * Figma 03_15 · Stock at one property, in the interactive Ops style (owner, 2026-11-19: "make it like the dashboard,
 * photos of stock"). Rules are web's: items from GET /api/stock/items (only the list the property uses), low =
 * quantity < (min_threshold || 10), out = 0 (StockDashboard). Photos come from the linked procurement catalog item
 * (stock_items has no photo of its own); "days left" = quantity ÷ (units used in the last 30 days ÷ 30).
 * Changing stock stays in the existing stock flow (/property/{id}/stock); requests open material requests.
 */
import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { Package, Plus, Clock, MapPin, ArrowUpDown, ChevronRight } from 'lucide-react-native';
import OpsPage from '@/components/ops/OpsPage';
import { Segmented, OBar } from '@/components/ops/primitives';
import Animated, { FadeIn } from 'react-native-reanimated';
import { FilterBar, ActiveFilters, FilterSheet, Appear, type FilterSection, type FilterValues } from '@/components/ops/Filters';
import { DarkCard, BigNumber, SectionHead } from '@/components/ops/DetailParts';
import { OpsSheet } from '@/components/ops/Sheets';
import { OC, OF, TINT, formatINR, shadowCard } from '@/components/ops/theme';
import { useOpsScope } from '@/hooks/useOpsDetail';
import { useOpsDashboard } from '@/hooks/useOpsDashboard';
import { stockService, type StockItem } from '@/services/stockService';
import { type Health, limitOf, qtyOf, healthOf, qtyText, daysLeft, HEALTH, lookOf, Thumb } from '@/components/stock/v2/stockLook';

type Tab = 'low' | 'all' | 'requests';
// Look + rules shared with the property stock screen (components/stock/v2/stockLook).

export default function OpsStockScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { propertyId, property, properties } = useOpsScope();
  const pid = propertyId ?? properties[0]?.id ?? null;
  const name = property?.shortName ?? properties.find((p) => p.id === pid)?.shortName ?? 'Property';
  const [tab, setTab] = useState<Tab>('low');
  const [health, setHealth] = useState<Health | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortBy, setSortBy] = useState<'urgent' | 'days' | 'name'>('urgent');
  const [open, setOpen] = useState<StockItem | null>(null);

  const items = useQuery({
    queryKey: ['ops', 'stock', pid, 'insights'],
    enabled: !!pid,
    staleTime: 60_000,
    queryFn: async () => {
      const r = await stockService.getItems(pid!, { withInsights: true });
      if (!r.success) throw new Error(String(r.error || 'Could not load stock'));
      return r.data ?? [];
    },
  });
  // Open requests count / age: the same numbers as the home tile (ops-home stock section).
  const dash = useOpsDashboard({ propertyId: pid, period: 'today', properties });
  const requests = dash.data.stock?.requests ?? 0;
  const oldest = dash.data.stock?.oldestDays ?? null;

  const all = items.data ?? [];
  const counts = useMemo(() => {
    const c = { out: 0, low: 0, ok: 0, value: 0 };
    for (const i of all) {
      c[healthOf(i)]++;
      c.value += qtyOf(i) * (Number(i.per_unit_cost) || 0);
    }
    return c;
  }, [all]);
  const categories = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of all) m.set(i.category || 'Other', (m.get(i.category || 'Other') || 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [all]);
  // "Runs out soon": in stock today but under 7 days at the last 30 days' pace.
  const soon = useMemo(
    () =>
      all
        .filter((i) => qtyOf(i) > 0 && daysLeft(i) != null && (daysLeft(i) as number) <= 7)
        .sort((a, b) => (daysLeft(a) as number) - (daysLeft(b) as number))
        .slice(0, 10),
    [all]
  );

  const term = q.trim().toLowerCase();
  const list = useMemo(() => {
    let l = all.filter((i) => (tab === 'low' ? healthOf(i) !== 'ok' : true));
    if (health) l = l.filter((i) => healthOf(i) === health);
    if (category) l = l.filter((i) => (i.category || 'Other') === category);
    if (term) l = l.filter((i) => i.name.toLowerCase().includes(term) || (i.item_code || '').toLowerCase().includes(term) || (i.location || '').toLowerCase().includes(term));
    const rank = (i: StockItem) => (healthOf(i) === 'out' ? 0 : healthOf(i) === 'low' ? 1 : 2);
    return [...l].sort((a, b) => {
      if (sortBy === 'days') return (daysLeft(a) ?? 9999) - (daysLeft(b) ?? 9999);
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (tab === 'low' || sortBy === 'urgent') return rank(a) - rank(b) || qtyOf(a) / limitOf(a) - qtyOf(b) / limitOf(b);
      return a.name.localeCompare(b.name);
    });
  }, [all, tab, health, category, term, sortBy]);

  const onTab = (t: Tab) => {
    if (t === 'requests') return router.push(`/ops/material?propertyId=${pid}` as any);
    setTab(t);
    setHealth(null);
  };
  const pickHealth = (h: Health) => {
    setHealth((cur) => (cur === h ? null : h));
    if (h === 'ok') setTab('all');
  };
  const shortCat = (c: string) => c.replace(/ Expenses?( Sources)?$/i, '');
  const DEFAULTS: FilterValues = { health: 'all', category: 'all', sort: 'urgent' };
  const values: FilterValues = { health: health ?? 'all', category: category ?? 'all', sort: sortBy };
  const inTab = (i: StockItem) => (tab === 'low' ? healthOf(i) !== 'ok' : true);
  const passes = (i: StockItem, v: FilterValues) =>
    inTab(i) && (v.health === 'all' || healthOf(i) === v.health) && (v.category === 'all' || (i.category || 'Other') === v.category) &&
    (!term || i.name.toLowerCase().includes(term) || (i.item_code || '').toLowerCase().includes(term) || (i.location || '').toLowerCase().includes(term));
  const countWith = (patch: Partial<FilterValues>) => all.filter((i) => passes(i, { ...values, ...patch } as FilterValues)).length;
  const sections: FilterSection[] = [
    {
      key: 'health',
      title: 'Stock level',
      options: [
        { id: 'all', label: 'Any level', count: countWith({ health: 'all' }) },
        { id: 'out', label: 'Out of stock', dot: OC.error, count: countWith({ health: 'out' }) },
        { id: 'low', label: 'Below minimum', dot: OC.warning, count: countWith({ health: 'low' }) },
        ...(tab === 'all' ? [{ id: 'ok', label: 'Healthy', dot: OC.success, count: countWith({ health: 'ok' }) }] : []),
      ],
    },
    {
      key: 'category',
      title: 'Category',
      options: [
        { id: 'all', label: 'All categories', count: countWith({ category: 'all' }) },
        ...categories.map(([c]) => ({ id: c, label: shortCat(c), icon: lookOf(c).Icon, dot: TINT[lookOf(c).tint].fg, count: countWith({ category: c }) })),
      ],
    },
    {
      key: 'sort',
      title: 'Sort by',
      options: [
        { id: 'urgent', label: 'Most urgent' },
        { id: 'days', label: 'Days left', icon: Clock, dot: OC.textMuted },
        { id: 'name', label: 'Name A–Z' },
      ],
    },
  ];
  const applyValues = (v: FilterValues) => {
    setHealth(v.health === 'all' ? null : (v.health as Health));
    setCategory(v.category === 'all' ? null : v.category);
    setSortBy(v.sort as 'urgent' | 'days' | 'name');
  };
  const activeChips = [
    health && { key: 'health', label: health === 'out' ? 'Out of stock' : health === 'low' ? 'Below minimum' : 'Healthy', dot: HEALTH[health].bar, onRemove: () => setHealth(null) },
    category && { key: 'category', label: shortCat(category), dot: TINT[lookOf(category).tint].fg, onRemove: () => setCategory(null) },
    sortBy !== 'urgent' && { key: 'sort', label: sortBy === 'days' ? 'Sorted by days left' : 'Sorted A–Z', onRemove: () => setSortBy('urgent') },
  ].filter(Boolean) as { key: string; label: string; dot?: string; onRemove: () => void }[];
  const resetFilters = () => {
    setHealth(null);
    setCategory(null);
    setSortBy('urgent');
    setQ('');
  };
  const listKey = `${tab}|${health}|${category}|${sortBy}`;
  const stockFlow = () => pid && router.push(`/property/${pid}/stock` as any);
  const raise = () => pid && router.push(`/property/${pid}/procurement` as any);
  const total = Math.max(1, all.length);

  return (
    <View style={{ flex: 1 }}>
      <OpsPage
        title="Stock"
        subtitle={`${name} · ${all.length} items`}
        loading={items.isLoading}
        error={!items.data ? items.error : null}
        refreshing={items.isRefetching}
        onRefresh={() => {
          items.refetch();
          dash.refetch();
        }}
        showNav={false}
        empty={items.data && all.length === 0 ? { icon: Package, title: 'No stock items yet', sub: 'Items added to this property’s stock list show here.' } : null}
      >
        <DarkCard label={`Stock at ${name}`} chip={formatINR(counts.value)}>
          <BigNumber value={String(counts.out + counts.low)} unit={`of ${all.length} items need restock`} />
          {/* Tappable health split: filters the list below. */}
          <View style={s.healthBar}>
            {(['out', 'low', 'ok'] as Health[]).map((h) =>
              counts[h] > 0 ? <View key={h} style={{ flex: counts[h] / total, backgroundColor: h === 'ok' ? OC.heroGreen : h === 'low' ? OC.heroYellow : OC.heroPink, borderRadius: 4 }} /> : null
            )}
          </View>
          <View style={s.healthRow}>
            {(['out', 'low', 'ok'] as Health[]).map((h) => {
              const on = health === h;
              const color = h === 'ok' ? OC.heroGreen : h === 'low' ? OC.heroYellow : OC.heroPink;
              return (
                <Pressable key={h} onPress={() => pickHealth(h)} style={[s.healthCell, on && s.healthOn]} accessibilityRole="button" accessibilityState={{ selected: on }}>
                  <Text style={[s.healthNum, { color }]}>{counts[h]}</Text>
                  <Text style={s.healthLabel}>{h === 'out' ? 'Out of stock' : h === 'low' ? 'Below minimum' : 'Healthy'}</Text>
                </Pressable>
              );
            })}
          </View>
          <Pressable onPress={() => onTab('requests')} style={s.heroFoot}>
            <Text style={s.heroFootText}>
              {requests} open {requests === 1 ? 'request' : 'requests'}
              {oldest != null ? ` · oldest ${oldest}d` : ''}
            </Text>
            <ChevronRight size={15} color="#fff" />
          </Pressable>
        </DarkCard>

        {soon.length ? (
          <View>
            <SectionHead title="Runs out soon" />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 10 }}>
              {soon.map((i) => (
                <Pressable key={i.id} onPress={() => setOpen(i)} style={s.soonCard}>
                  <Thumb item={i} size={64} />
                  <Text style={s.soonName} numberOfLines={2}>
                    {i.name}
                  </Text>
                  <View style={s.soonPill}>
                    <Clock size={11} color={OC.errorText} />
                    <Text style={s.soonPillText}>{daysLeft(i) === 0 ? '<1 day left' : `~${daysLeft(i)}d left`}</Text>
                  </View>
                  <Text style={s.soonQty}>{qtyText(i)} in stock</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        ) : null}

        <Segmented<Tab>
          value={tab}
          onChange={onTab}
          options={[
            { key: 'low', label: `Restock · ${counts.out + counts.low}` },
            { key: 'all', label: `All · ${all.length}` },
            { key: 'requests', label: `Requests · ${requests}` },
          ]}
        />

        <FilterBar query={q} onQuery={setQ} placeholder="Search item, code or location" activeCount={activeChips.length} onOpen={() => setFilterOpen(true)} />
        <ActiveFilters chips={activeChips} onClearAll={resetFilters} />

        <Animated.View key={`head-${listKey}`} entering={FadeIn.duration(200)} style={s.listHead}>
          <Text style={s.listCount}>
            {list.length} {list.length === 1 ? 'item' : 'items'}
            {term ? ` for “${q.trim()}”` : ''}
          </Text>
          <Text style={s.sortText}>{sortBy === 'days' ? 'By days left' : sortBy === 'name' ? 'A–Z' : 'Most urgent first'}</Text>
        </Animated.View>

        {list.length === 0 ? (
          <View style={s.empty}>
            <Package size={26} color={OC.textSoft} />
            <Text style={s.emptyText}>{tab === 'low' && !term && !category ? 'Nothing is below its minimum.' : 'No item matches these filters.'}</Text>
          </View>
        ) : (
          list.map((i, idx) => {
            const h = HEALTH[healthOf(i)];
            const d = daysLeft(i);
            return (
              <Appear key={`${listKey}-${i.id}`} index={idx}>
              <Pressable onPress={() => setOpen(i)} style={s.item}>
                <Thumb item={i} size={58} />
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <View style={s.itemTop}>
                    <Text style={s.itemName} numberOfLines={1}>
                      {i.name}
                    </Text>
                    <View style={[s.pill, { backgroundColor: h.bg }]}>
                      <Text style={[s.pillText, { color: h.fg }]}>{h.label}</Text>
                    </View>
                  </View>
                  <Text style={s.itemMeta} numberOfLines={1}>
                    {[i.category, i.location].filter(Boolean).join(' · ') || i.item_code}
                  </Text>
                  <View style={s.itemBarRow}>
                    <OBar value={Math.min(100, (qtyOf(i) / (limitOf(i) * 2)) * 100)} color={h.bar} height={6} style={{ flex: 1 }} />
                    <Text style={[s.itemQty, { color: h.fg }]}>{qtyText(i)}</Text>
                  </View>
                  <Text style={s.itemFoot} numberOfLines={1}>
                    Min {limitOf(i)}
                    {Number(i.used_30d) ? ` · used ${i.used_30d} in 30d` : ' · no use logged in 30d'}
                    {d != null && qtyOf(i) > 0 ? ` · ~${d}d left` : ''}
                  </Text>
                </View>
              </Pressable>
              </Appear>
            );
          })
        )}
        <View style={{ height: 70 }} />
      </OpsPage>

      <View style={[s.footer, { paddingBottom: Math.max(insets.bottom, 12) + 6 }]}>
        <Pressable onPress={stockFlow} style={[s.secondary]}>
          <ArrowUpDown size={17} color={OC.text} />
          <Text style={s.secondaryText}>Update stock</Text>
        </Pressable>
        <Pressable onPress={raise} style={s.primary}>
          <Plus size={18} color="#fff" />
          <Text style={s.primaryText}>Raise request</Text>
        </Pressable>
      </View>

      <FilterSheet
        visible={filterOpen}
        onClose={() => setFilterOpen(false)}
        sections={sections}
        values={values}
        defaults={DEFAULTS}
        onApply={applyValues}
        countFor={(d) => all.filter((i) => passes(i, d)).length}
        noun="items"
      />

      <OpsSheet visible={!!open} onClose={() => setOpen(null)} title="Stock item">
        {open ? (
          <View style={{ gap: 14 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <Thumb item={open} size={88} />
              <View style={{ flex: 1 }}>
                <Text style={s.sheetName}>{open.name}</Text>
                <Text style={s.itemMeta}>{[open.category, open.item_code].filter(Boolean).join(' · ')}</Text>
                <View style={[s.pill, { backgroundColor: HEALTH[healthOf(open)].bg, alignSelf: 'flex-start', marginTop: 6 }]}>
                  <Text style={[s.pillText, { color: HEALTH[healthOf(open)].fg }]}>{HEALTH[healthOf(open)].label}</Text>
                </View>
              </View>
            </View>
            <View style={s.statGrid}>
              {[
                { l: 'In stock', v: qtyText(open), c: HEALTH[healthOf(open)].fg },
                { l: 'Minimum', v: String(limitOf(open)) },
                { l: 'Used · 30d', v: String(open.used_30d || 0) },
                { l: 'Days left', v: daysLeft(open) != null && qtyOf(open) > 0 ? `~${daysLeft(open)}` : '—' },
                { l: 'Unit cost', v: Number(open.per_unit_cost) >= 0.5 ? formatINR(Number(open.per_unit_cost), { compact: false }) : '—' },
                { l: 'Value', v: qtyOf(open) * (Number(open.per_unit_cost) || 0) >= 0.5 ? formatINR(qtyOf(open) * (Number(open.per_unit_cost) || 0)) : '—' },
              ].map((x) => (
                <View key={x.l} style={s.stat}>
                  <Text style={s.statLabel}>{x.l}</Text>
                  <Text style={[s.statValue, x.c ? { color: x.c } : null]}>{x.v}</Text>
                </View>
              ))}
            </View>
            {open.location ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <MapPin size={14} color={OC.textMuted} />
                <Text style={s.itemMeta}>{open.location}</Text>
              </View>
            ) : null}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Pressable
                onPress={() => {
                  setOpen(null);
                  stockFlow();
                }}
                style={[s.secondary, { flex: 1 }]}
              >
                <ArrowUpDown size={17} color={OC.text} />
                <Text style={s.secondaryText}>Stock in / out</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setOpen(null);
                  raise();
                }}
                style={[s.primary, { flex: 1 }]}
              >
                <Plus size={18} color="#fff" />
                <Text style={s.primaryText}>Request</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </OpsSheet>
    </View>
  );
}

const s = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 46, borderRadius: 16, backgroundColor: '#fff', paddingHorizontal: 14 },
  searchInput: { flex: 1, fontFamily: OF.body, fontSize: 14, color: OC.text, paddingVertical: 0 },
  healthBar: { flexDirection: 'row', height: 8, gap: 4, marginTop: 14 },
  healthRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  healthCell: { flex: 1, borderRadius: 14, paddingVertical: 8, paddingHorizontal: 10, backgroundColor: 'rgba(255,255,255,0.06)' },
  healthOn: { backgroundColor: 'rgba(255,255,255,0.18)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)' },
  healthNum: { fontFamily: OF.display, fontSize: 20 },
  healthLabel: { fontFamily: OF.body, fontSize: 11, color: OC.heroMuted, marginTop: 1 },
  heroFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.14)' },
  heroFootText: { fontFamily: OF.body, fontSize: 13, color: '#fff' },
  soonCard: { width: 132, backgroundColor: '#fff', borderRadius: 20, padding: 12, ...shadowCard },
  soonName: { fontFamily: OF.display, fontSize: 13, color: OC.text, marginTop: 10, minHeight: 34 },
  soonPill: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', backgroundColor: '#FDECEC', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3, marginTop: 6 },
  soonPillText: { fontFamily: OF.display, fontSize: 11, color: OC.errorText },
  soonQty: { fontFamily: OF.body, fontSize: 11, color: OC.textMuted, marginTop: 6 },
  listHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  listCount: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  sortBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#E6EEF0', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  sortText: { fontFamily: OF.display, fontSize: 12, color: OC.primaryDark },
  item: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: 20, padding: 12, ...shadowCard },
  itemTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  itemName: { flex: 1, fontFamily: OF.display, fontSize: 14, color: OC.text },
  itemMeta: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 },
  itemBarRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 },
  itemQty: { fontFamily: OF.display, fontSize: 14, minWidth: 44, textAlign: 'right' },
  itemFoot: { fontFamily: OF.body, fontSize: 11, color: OC.textSoft, marginTop: 5 },
  pill: { borderRadius: 8, paddingHorizontal: 7, paddingVertical: 2 },
  pillText: { fontFamily: OF.display, fontSize: 10, letterSpacing: 0.4 },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 30 },
  emptyText: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, textAlign: 'center' },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 20, paddingTop: 10, flexDirection: 'row', gap: 10, backgroundColor: 'rgba(243,246,247,0.96)' },
  primary: { flex: 1.3, height: 54, borderRadius: 18, backgroundColor: OC.navy, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  primaryText: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
  secondary: { flex: 1, height: 54, borderRadius: 18, backgroundColor: '#fff', borderWidth: 1, borderColor: OC.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  secondaryText: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  sheetName: { fontFamily: OF.display, fontSize: 17, color: OC.text },
  statGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  stat: { width: '31.6%', backgroundColor: '#F4F7F8', borderRadius: 14, padding: 10 },
  statLabel: { fontFamily: OF.body, fontSize: 11, color: OC.textMuted },
  statValue: { fontFamily: OF.display, fontSize: 15, color: OC.text, marginTop: 2 },
});
