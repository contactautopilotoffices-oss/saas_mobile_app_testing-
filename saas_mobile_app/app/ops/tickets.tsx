/** Figma 02_09 · Tickets by property. */
import React, { useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { SlidersHorizontal, ChevronRight, Ticket, Check } from 'lucide-react-native';
import OpsPage from '@/components/ops/OpsPage';
import { DarkCard, BigNumber, DarkStats, DarkBreakdown, SectionHead, Initials, rateColor } from '@/components/ops/DetailParts';
import { Segmented, OBar, OCard } from '@/components/ops/primitives';
import { OpsSheet } from '@/components/ops/Sheets';
import { OC, OF, OR } from '@/components/ops/theme';
import { useOpsDetail, useOpsScope } from '@/hooks/useOpsDetail';
import { useOpsScopeKind, useOpsProperties } from '@/hooks/useOpsDashboard';
import { haptics } from '@/lib/haptics';
import Tap from '@/components/ui/Tap';
import type { TicketPeriod } from '@/components/ops/detailTypes';

const PERIOD_LABEL: Record<TicketPeriod, string> = { today: 'Today', month: 'This month', all: 'All time' };
type SortMode = 'most_open' | 'lowest_resolved' | 'highest_resolved';
const SORT_LABELS: Record<SortMode, string> = {
  most_open: 'Most open tickets',
  lowest_resolved: 'Lowest resolved %',
  highest_resolved: 'Highest resolved %',
};

/** `embedded`: shown as the Tickets tab of the Ops shell (no back button, the shell draws the nav). */
export default function OpsTicketsScreen({ embedded, propertyIdOverride }: { embedded?: boolean; propertyIdOverride?: string | null } = {}) {
  const router = useRouter();
  const scopeInfo = useOpsScope();
  const allProps = useOpsProperties();
  // Property admin (Figma 03_08): always one property — the one chosen on the home, else their first.
  const propertyMode = useOpsScopeKind() === 'property';
  const propertyId = propertyIdOverride ?? scopeInfo.propertyId ?? (propertyMode ? allProps[0]?.id ?? null : null);
  const scopeLabel = propertyId ? allProps.find((p) => p.id === propertyId)?.name ?? scopeInfo.scopeLabel : scopeInfo.scopeLabel;
  const [period, setPeriod] = useState<TicketPeriod>('today');
  const [sortMode, setSortMode] = useState<SortMode>('most_open');
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const { data, isLoading, isFetching, isPlaceholderData, isRefetching, error, refetch } = useOpsDetail('tickets', { propertyId, period });
  const isPeriodSwitching = isPlaceholderData && isFetching;
  const sortTitle = `Sorted by ${SORT_LABELS[sortMode].toLowerCase()}${onlyOpen ? ' · open only' : ''}`;

  const rows = useMemo(() => {
    let list = [...(data?.properties ?? [])];
    if (onlyOpen) list = list.filter((p) => p.open > 0);
    list.sort((a, b) =>
      sortMode === 'most_open'
        ? b.open - a.open || b.critical - a.critical || b.raised - a.raised
        : (sortMode === 'lowest_resolved' ? a.resolvedPct - b.resolvedPct : b.resolvedPct - a.resolvedPct) || b.raised - a.raised,
    );
    return list;
  }, [data, sortMode, onlyOpen]);

  const cycle = () => setPeriod(period === 'today' ? 'month' : period === 'month' ? 'all' : 'today');
  const periodWord = period === 'today' ? 'today' : period === 'month' ? 'this month' : 'all time';
  const totalOpen = data?.liveOpen ?? (data ? data.open + data.working : 0);
  const totalCritical = data?.liveCritical ?? data?.critical ?? 0;

  return (
    <OpsPage
      title={propertyId ? 'Tickets' : 'Tickets by property'}
      showNav={!embedded}
      showBack={!embedded}
      subtitle={`${scopeLabel} · ${PERIOD_LABEL[period]}`}
      right={propertyId ? undefined : SlidersHorizontal}
      rightLabel="Sort and filter"
      onRight={propertyId ? undefined : () => setSheetOpen(true)}
      loading={isLoading || isPeriodSwitching}
      error={!data || isPlaceholderData ? error : null}
      refreshing={isRefetching}
      onRefresh={refetch}
      controls={
        <Segmented<TicketPeriod>
          value={period}
          onChange={setPeriod}
          options={[
            { key: 'today', label: 'Today' },
            { key: 'month', label: 'This month' },
            { key: 'all', label: 'All time' },
          ]}
        />
      }
      empty={data && !data.available ? { icon: Ticket, title: 'No tickets yet', sub: 'Tickets raised at your properties show here.' } : null}
    >
      {data && propertyId ? (
        <SingleProperty data={data} name={scopeLabel} period={period} onCycle={cycle} onOpenList={() => router.push(`/property/${propertyId}/tickets` as any)} />
      ) : data ? (
        <DarkCard label={propertyId ? scopeLabel : 'Portfolio'}>
          <BigNumber value={String(data.raised)} unit={`raised ${periodWord} · ${data.resolved} resolved`} />
          <View style={s.backlogRow}>
            <View style={[s.backlogPill, { backgroundColor: 'rgba(15,28,32,0.34)', borderColor: 'rgba(250,204,21,0.35)' }]}>
              <Text style={[s.backlogText, { color: OC.heroYellow }]}>{totalOpen} active backlog</Text>
            </View>
            {totalCritical > 0 ? (
              <View style={[s.backlogPill, { backgroundColor: 'rgba(15,28,32,0.34)', borderColor: 'rgba(254,205,211,0.40)' }]}>
                <Text style={[s.backlogText, { color: OC.heroPink }]}>{totalCritical} critical</Text>
              </View>
            ) : null}
          </View>
          <DarkStats
            items={[
              { value: String(data.open + data.working), label: period === 'all' ? 'open' : `open from ${periodWord}`, color: '#FFFFFF' },
              { value: `${data.resolvedPct}%`, label: 'resolved', color: OC.heroGreen },
            ]}
          />
          <DarkBreakdown
            parts={[
              { label: 'Resolved', value: data.resolved, color: OC.heroGreen },
              { label: 'Working', value: data.working, color: OC.heroYellow },
              { label: 'Open', value: data.open, color: '#CBD5DC' },
              { label: 'Critical', value: data.critical, color: OC.heroPink },
            ]}
          />
        </DarkCard>
      ) : null}

      {propertyId ? null : (
        <SectionHead title={sortTitle} right="Filter" onRight={() => setSheetOpen(true)} />
      )}
      {(propertyId ? [] : rows).map((p) => {
        const color = p.raised ? rateColor(p.resolvedPct) : OC.textSoft;
        return (
          <OCard key={p.propertyId} onPress={() => router.push(`/property/${p.propertyId}/tickets` as any)} style={s.card}>
            <View style={s.top}>
              <Initials name={p.name} size={44} />
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={s.name} numberOfLines={1}>
                  {p.name}
                </Text>
                <Text style={s.sub}>
                  {p.open} open · {p.critical} critical
                </Text>
              </View>
              <Text style={[s.pct, { color: color === OC.primary ? OC.primaryDark : color }]}>{p.raised ? `${p.resolvedPct}%` : '—'}</Text>
              <ChevronRight size={18} color={OC.textSoft} style={{ marginLeft: 8 }} />
            </View>
            <OBar value={p.resolvedPct} color={color} height={7} style={{ marginTop: 14 }} />
            <View style={s.foot}>
              <Text style={s.footText}>Raised {p.raised}</Text>
              <Text style={s.footText}>Resolved {p.resolved}</Text>
              <Text style={s.footText}>Avg {p.avgResolveHours != null ? `${p.avgResolveHours}h` : '—'}</Text>
            </View>
          </OCard>
        );
      })}
      {data && !propertyId && rows.length === 0 ? (
        <Text style={[s.sub, { textAlign: 'center' }]}>
          {onlyOpen ? 'No properties have open tickets.' : `No tickets ${periodWord}.`}
        </Text>
      ) : null}

      <OpsSheet visible={sheetOpen} onClose={() => setSheetOpen(false)} title="Sort & filter properties">
        <Text style={s.sheetLabel}>Sort order</Text>
        <View style={{ gap: 8, marginTop: 8 }}>
          {(Object.keys(SORT_LABELS) as SortMode[]).map((mode) => {
            const on = sortMode === mode;
            return (
              <Tap
                key={mode}
                onPress={() => {
                  haptics.select();
                  setSortMode(mode);
                  setSheetOpen(false);
                }}
                style={[s.sheetRow, on && s.sheetRowOn]}
              >
                <Text style={[s.sheetRowText, on && { color: OC.primaryDark, fontFamily: OF.display }]}>{SORT_LABELS[mode]}</Text>
                {on ? <Check size={16} color={OC.primaryDark} /> : null}
              </Tap>
            );
          })}
        </View>
        <Text style={[s.sheetLabel, { marginTop: 18 }]}>Visibility</Text>
        <Tap
          onPress={() => {
            haptics.select();
            setOnlyOpen((v) => !v);
          }}
          style={[s.sheetRow, { marginTop: 8 }, onlyOpen && s.sheetRowOn]}
        >
          <Text style={[s.sheetRowText, onlyOpen && { color: OC.primaryDark, fontFamily: OF.display }]}>Only show properties with open tickets</Text>
          {onlyOpen ? <Check size={16} color={OC.primaryDark} /> : null}
        </Tap>
      </OpsSheet>
    </OpsPage>
  );
}

/** Figma 03_08 · Tickets at one property: status split, by skill group, by team member. */
function SingleProperty({ data, name, period, onCycle, onOpenList }: { data: any; name: string; period: TicketPeriod; onCycle: () => void; onOpenList: () => void }) {
  const review = data.review ?? 0;
  const cats: { key: string; name: string; total: number; open: number }[] = data.byCategory ?? [];
  const team: { userId: string; name: string; closed: number; open: number; avgHours: number | null }[] = data.byAssignee ?? [];
  const maxCat = Math.max(1, ...cats.map((c) => c.total));
  const avg = data.avgResolveHours;
  const dur = (h: number) => (h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${Math.round(h * 10) / 10}h` : `${Math.round(h / 24)} days`);
  const avgText = avg == null ? null : dur(avg);
  const tone = (h: number | null) => (h == null ? { bg: OC.hairline, fg: OC.textMuted } : h <= 2 ? { bg: '#E7F8F1', fg: OC.successText } : h <= 6 ? { bg: '#FEF6E4', fg: OC.warningText } : { bg: '#FDECEC', fg: OC.errorText });
  return (
    <>
      <DarkCard label={`Tickets at ${name}`} chip={PERIOD_LABEL[period]} onChip={onCycle}>
        <BigNumber value={String(data.raised)} unit={avgText ? `raised · avg ${avgText} to resolve` : 'raised'} />
        <DarkBreakdown
          parts={[
            { label: 'Resolved', value: data.resolved, color: OC.heroGreen },
            { label: 'In progress', value: data.working, color: OC.heroYellow },
            { label: 'Open', value: data.open, color: '#FFFFFF' },
            { label: 'Review', value: review, color: '#C4B5FD' },
          ]}
        />
      </DarkCard>

      {cats.length ? (
        <View>
          <SectionHead title="By category" right="All tickets" onRight={onOpenList} />
          <OCard style={s.card}>
            {cats.map((c, i) => (
              <View key={c.key} style={i > 0 ? { marginTop: 14 } : null}>
                <View style={s.rowBetween}>
                  <Text style={s.name}>{c.name}</Text>
                  <Text style={s.sub}>
                    {c.open} open · {c.total} total
                  </Text>
                </View>
                <OBar value={(c.total / maxCat) * 100} color={OC.primary} height={7} style={{ marginTop: 8 }} />
              </View>
            ))}
          </OCard>
        </View>
      ) : null}

      {team.length ? (
        <View>
          <SectionHead title="By team member" />
          <OCard style={[s.card, { paddingVertical: 4 }]}>
            {team.map((m, i) => {
              const t = tone(m.avgHours);
              return (
                <View key={m.userId} style={[s.member, i > 0 && s.memberBorder]}>
                  <Initials name={m.name} size={44} />
                  <View style={{ flex: 1, marginLeft: 12 }}>
                    <Text style={s.name} numberOfLines={1}>
                      {m.name}
                    </Text>
                    <Text style={s.sub}>
                      {m.closed} closed · {m.open} open
                    </Text>
                  </View>
                  {m.avgHours != null ? (
                    <View style={[s.avgPill, { backgroundColor: t.bg }]}>
                      <Text style={[s.avgText, { color: t.fg }]}>{dur(m.avgHours)} avg</Text>
                    </View>
                  ) : null}
                </View>
              );
            })}
          </OCard>
        </View>
      ) : null}

      {!data.raised ? <Text style={[s.sub, { textAlign: 'center' }]}>No tickets {period === 'today' ? 'today' : period === 'month' ? 'this month' : 'yet'}.</Text> : null}
      <OCard onPress={onOpenList} style={[s.card, s.rowBetween]}>
        <Text style={s.name}>Open the ticket list</Text>
        <ChevronRight size={18} color={OC.textSoft} />
      </OCard>
    </>
  );
}

const s = StyleSheet.create({
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  member: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  memberBorder: { borderTopWidth: 1, borderTopColor: OC.hairline },
  avgPill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  avgText: { fontFamily: OF.display, fontSize: 12 },
  card: { padding: 16, borderRadius: 22 },
  top: { flexDirection: 'row', alignItems: 'center' },
  name: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  sub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 },
  pct: { fontFamily: OF.display, fontSize: 20 },
  foot: { flexDirection: 'row', gap: 18, marginTop: 10 },
  footText: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted },
  backlogRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  backlogPill: { borderRadius: OR.pill, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 3 },
  backlogText: { fontFamily: OF.displayMedium, fontSize: 11 },
  sheetLabel: { fontFamily: OF.display, fontSize: 12, color: OC.textMuted, textTransform: 'uppercase', letterSpacing: 0.6 },
  sheetRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 13, borderRadius: 16, backgroundColor: OC.bg, borderWidth: 1, borderColor: OC.hairline },
  sheetRowOn: { backgroundColor: '#EEF3F4', borderColor: OC.primary },
  sheetRowText: { fontFamily: OF.body, fontSize: 14, color: OC.text },
});
