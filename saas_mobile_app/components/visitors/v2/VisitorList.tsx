/**
 * Figma 02 Visitors · 01 "Visitors Today": hero card, approval banner, status chips and visitor rows.
 * Swaps (owner, figma-services-flow-check-2026-11-20): "Expected" → "Waiting for approval" (approval_status=pending);
 * "+4 vs usual" → "of N today" (no baseline data); the line chart is check-ins per hour from the loaded list.
 */
import React, { useMemo } from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView } from 'react-native';
import Svg, { Path, Circle } from 'react-native-svg';
import { ChevronRight } from 'lucide-react-native';
import type { ApprovalStatus, VisitorLog } from '@/services/vmsService';
import { ApproveRejectButtons } from '@/components/vms/mobile/approval';
import { FilterChip, OBar } from '@/components/ops/primitives';
import { LightThemeScope } from '@/context/ThemeContext';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { VisitorAvatar, StatusDot, visitorStatus, categoryLabel, hm } from './parts';

/** Check-ins per hour (06:00 → now or last check-in), for the hero sparkline. */
function hourlySeries(visitors: VisitorLog[]): number[] {
  const hours = visitors.map((v) => new Date(v.checkin_time).getHours()).filter((h) => !isNaN(h));
  if (hours.length < 2) return [];
  const from = Math.min(6, ...hours);
  const to = Math.max(...hours, new Date().getHours());
  const out = Array.from({ length: Math.max(2, to - from + 1) }, () => 0);
  hours.forEach((h) => (out[h - from] += 1));
  return out;
}

function Sparkline({ data, width = 110, height = 44 }: { data: number[]; width?: number; height?: number }) {
  if (data.length < 2) return null;
  const max = Math.max(1, ...data);
  const step = width / (data.length - 1);
  const pts = data.map((v, i) => [i * step, height - 4 - (v / max) * (height - 10)]);
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const last = pts[pts.length - 1];
  return (
    <Svg width={width + 6} height={height}>
      <Path d={d} stroke={OC.primary} strokeWidth={2.2} fill="none" strokeLinejoin="round" strokeLinecap="round" />
      <Circle cx={last[0]} cy={last[1]} r={4} fill={OC.navy} />
    </Svg>
  );
}

export function VisitorsHero({
  label,
  onPremise,
  total,
  checkedOut,
  waiting,
  visitors,
  periodWord,
}: {
  label: string;
  onPremise: number;
  total: number;
  checkedOut: number;
  waiting: number;
  visitors: VisitorLog[];
  periodWord: string;
}) {
  const series = useMemo(() => hourlySeries(visitors), [visitors]);
  return (
    <View style={h.card}>
      <Text style={h.label}>{label}</Text>
      <View style={h.topRow}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', flexShrink: 1, flexWrap: 'wrap' }}>
          <Text style={h.big}>{onPremise}</Text>
          <Text style={h.unit}> {onPremise === 1 ? 'person' : 'people'}</Text>
          <Text style={h.ctx}>  of {total} {periodWord}</Text>
        </View>
        <Sparkline data={series} />
      </View>
      <OBar
        height={8}
        style={{ marginTop: 14 }}
        segments={[
          { value: onPremise, color: OC.primary },
          { value: checkedOut, color: OC.navy },
        ]}
      />
      <View style={h.cols}>
        <Col value={total} label="Checked in" />
        <View style={h.sep} />
        <Col value={checkedOut} label="Checked out" />
        <View style={h.sep} />
        <Col value={waiting} label="Waiting" color={waiting > 0 ? '#D97706' : undefined} />
      </View>
    </View>
  );
}

function Col({ value, label, color }: { value: number; label: string; color?: string }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={[h.colValue, color ? { color } : null]}>{value}</Text>
      <Text style={h.colLabel}>{label}</Text>
    </View>
  );
}

/** "3 waiting for host approval · Review ›" banner. */
export function ApprovalBanner({ count, onPress, text }: { count: number; onPress: () => void; text?: string }) {
  if (count <= 0) return null;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [h.banner, pressed && { opacity: 0.85 }]} accessibilityRole="button">
      <View style={h.bannerDot} />
      <Text style={h.bannerText} numberOfLines={1}>
        {text ?? `${count} waiting for host approval`}
      </Text>
      <Text style={h.bannerAction}>Review ›</Text>
    </Pressable>
  );
}

export function StatusTabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: string }[]; value: T; onChange: (k: T) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20 }}>
      {tabs.map((t) => (
        <FilterChip key={t.key} label={t.label} active={t.key === value} onPress={() => onChange(t.key)} />
      ))}
    </ScrollView>
  );
}

/** One visitor row: photo/initials · name · "Visitor · meeting Neha · in 10:20" · status dot · chevron. */
export function VisitorRow({
  v,
  onPress,
  hostView,
  onApproval,
  approvalLoading,
  showDate,
  first,
}: {
  v: VisitorLog;
  onPress: () => void;
  hostView?: boolean;
  /** Inline Approve / Reject (web VMSAdminDashboard.tsx:598): pending, on-premise rows the caller may approve. */
  onApproval?: (st: ApprovalStatus) => void;
  approvalLoading?: boolean;
  showDate?: boolean;
  first?: boolean;
}) {
  const st = visitorStatus(v, hostView);
  const cat = categoryLabel(v.category);
  const when = showDate
    ? `${new Date(v.checkin_time).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} ${hm(v.checkin_time)}`
    : hm(v.checkin_time);
  let sub: string;
  if (st.key === 'pending') sub = `${cat} · waiting for ${v.whom_to_meet || 'host'}`;
  else if (st.key === 'out') sub = `${cat} · ${v.whom_to_meet || 'General'} · out ${hm(v.checkout_time) || '-'}`;
  else sub = `${cat} · ${hostView ? v.coming_from || 'meeting you' : `meeting ${v.whom_to_meet || 'General'}`} · in ${when}`;
  const showApproval = !!onApproval && v.status === 'checked_in' && (v.approval_status === 'pending' || (hostView && !v.approval_status)) && v.can_approve !== false && (hostView || !!v.can_approve);

  return (
    <View style={[r.wrap, !first && r.line]}>
      <Pressable onPress={onPress} style={({ pressed }) => [r.row, pressed && { backgroundColor: '#F7F9FA' }]} accessibilityRole="button" accessibilityLabel={`${v.name}, ${st.long}`}>
        <VisitorAvatar v={v} size={50} />
        <View style={{ flex: 1, marginLeft: 14 }}>
          <Text style={r.name} numberOfLines={1}>
            {v.name}
          </Text>
          <Text style={r.sub} numberOfLines={2}>
            {sub}
          </Text>
        </View>
        <View style={{ marginLeft: 8 }}>
          <StatusDot label={st.short} color={st.color} />
        </View>
        <ChevronRight size={18} color={OC.textSoft} style={{ marginLeft: 8 }} />
      </Pressable>
      {showApproval ? (
        <View style={{ paddingHorizontal: 16, paddingBottom: 14 }}>
          {/* approval.tsx reads the theme: keep it light inside the Ops design. */}
          <LightThemeScope>
            <ApproveRejectButtons loading={approvalLoading} onDecide={(s) => onApproval!(s)} />
          </LightThemeScope>
        </View>
      ) : null}
    </View>
  );
}

export function ListCard({ children }: { children: React.ReactNode }) {
  return <View style={r.card}>{children}</View>;
}

const h = StyleSheet.create({
  card: { backgroundColor: '#fff', borderRadius: 24, padding: 18, ...shadowCard },
  label: { fontFamily: OF.display, fontSize: 13, letterSpacing: 1.4, color: OC.textSoft, textTransform: 'uppercase' },
  topRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: 8 },
  big: { fontFamily: OF.display, fontSize: 44, lineHeight: 50, color: OC.text },
  unit: { fontFamily: OF.displayMedium, fontSize: 17, color: OC.textSoft },
  ctx: { fontFamily: OF.display, fontSize: 14, color: OC.textMuted },
  cols: { flexDirection: 'row', marginTop: 16 },
  sep: { width: 1, backgroundColor: OC.hairline, marginHorizontal: 12 },
  colValue: { fontFamily: OF.display, fontSize: 22, color: OC.text },
  colLabel: { fontFamily: OF.body, fontSize: 13, color: OC.textSoft, marginTop: 2 },
  banner: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: '#F9C9D3', paddingHorizontal: 16, height: 54 },
  bannerDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#E11D48', marginRight: 12 },
  bannerText: { flex: 1, fontFamily: OF.displayMedium, fontSize: 15, color: OC.text },
  bannerAction: { fontFamily: OF.display, fontSize: 15, color: '#E11D48', marginLeft: 8 },
});

const r = StyleSheet.create({
  card: { backgroundColor: '#fff', borderRadius: 24, overflow: 'hidden', ...shadowCard },
  wrap: {},
  line: { borderTopWidth: 1, borderTopColor: OC.hairline },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14 },
  name: { fontFamily: OF.display, fontSize: 16, color: OC.text },
  sub: { fontFamily: OF.body, fontSize: 13, lineHeight: 18, color: OC.textSoft, marginTop: 2 },
});
