/** Building blocks shared by the drill-down screens (Figma 02_09 – 02_22). */
import React, { useEffect, useMemo, useState } from 'react';
import { CountUpText, GrowBar } from './Motion';
import { View, Text, Pressable, StyleSheet, LayoutChangeEvent, Linking } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Path, Line, Circle, Defs, LinearGradient as SvgGrad, Stop } from 'react-native-svg';
import { ChevronDown, ChevronRight, Check, Phone } from 'lucide-react-native';
import { OC, OF, OR, TINT, TintName, formatINR, shadowCard } from './theme';
import { OBar } from './primitives';
import type { SeriesPoint, ApprovalItem } from './detailTypes';
import Tap from '@/components/ui/Tap';

// ── Dark summary card ─────────────────────────────────────────────────────────
export function DarkCard({ label, chip, onChip, children }: { label: string; chip?: string; onChip?: () => void; children: React.ReactNode }) {
  return (
    <LinearGradient colors={[OC.heroFrom, OC.heroTo]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={d.dark}>
      <View style={d.ringOuter} pointerEvents="none" />
      <View style={d.ringInner} pointerEvents="none" />
      <View style={d.darkTop}>
        <Text style={d.darkLabel}>{label}</Text>
        {chip ? (
          <Tap onPress={onChip} disabled={!onChip} style={d.chip} hitSlop={6}>
            <Text style={d.chipText}>{chip}</Text>
            <ChevronDown size={13} color="#fff" />
          </Tap>
        ) : null}
      </View>
      {children}
    </LinearGradient>
  );
}

export function BigNumber({ value, unit }: { value: string; unit?: string }) {
  return (
    <View style={d.bigRow}>
      <CountUpText style={d.big} text={value} />
      {unit ? <Text style={d.bigUnit}>{unit}</Text> : null}
    </View>
  );
}

/** "₹7.2L last month   ₹42K saving   1 spike" — value coloured, words muted. */
export function DarkStats({ items }: { items: ({ value: string; label: string; color?: string } | null | false)[] }) {
  const list = items.filter(Boolean) as { value: string; label: string; color?: string }[];
  if (!list.length) return null;
  return (
    <Text style={d.stats}>
      {list.map((x, i) => (
        <Text key={i}>
          <Text style={{ color: x.color ?? '#fff', fontFamily: OF.display }}>{x.value}</Text>
          <Text style={{ color: OC.heroMuted }}> {x.label}</Text>
          {i < list.length - 1 ? '    ' : ''}
        </Text>
      ))}
    </Text>
  );
}

/** Coloured segment bar + labelled counts under it (Resolved / Working / Open / Critical). */
export function DarkBreakdown({ parts }: { parts: { label: string; value: number; color: string }[] }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  return (
    <View style={{ marginTop: 14 }}>
      <View style={{ flexDirection: 'row', height: 8, gap: 4 }}>
        {total === 0 ? <View style={{ flex: 1, borderRadius: 4, backgroundColor: OC.heroFaint }} /> : null}
        {parts
          .filter((p) => p.value > 0)
          .map((p) => (
            <View key={p.label} style={{ flex: Math.max(p.value / Math.max(total, 1), 0.025), backgroundColor: p.color, borderRadius: 4 }} />
          ))}
      </View>
      <DarkCols cols={parts.map((p) => ({ label: p.label, value: String(p.value), color: p.color }))} />
    </View>
  );
}

export function DarkCols({ cols }: { cols: { label: string; value: string; color?: string }[] }) {
  return (
    <View style={{ flexDirection: 'row', marginTop: 12 }}>
      {cols.map((c) => (
        <View key={c.label} style={{ flex: 1 }}>
          <Text style={d.colLabel}>{c.label}</Text>
          <Text style={[d.colValue, { color: c.color ?? '#fff' }]}>{c.value}</Text>
        </View>
      ))}
    </View>
  );
}

/** Translucent boxes for Running / Standby / Fault (02_11). */
export function DarkBoxes({ boxes }: { boxes: { label: string; value: string; color?: string }[] }) {
  return (
    <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
      {boxes.map((b) => (
        <View key={b.label} style={d.box}>
          <Text style={d.colLabel}>{b.label}</Text>
          <Text style={[d.colValue, { color: b.color ?? '#fff', fontSize: 18 }]}>{b.value}</Text>
        </View>
      ))}
    </View>
  );
}

// ── Area chart (02_10 / 02_11 / 02_12) ───────────────────────────────────────
export function AreaChart({
  points,
  color = OC.heroYellow,
  height = 120,
  ticks,
}: {
  points: SeriesPoint[];
  color?: string;
  height?: number;
  ticks?: string[]; // x labels to show; defaults to every label
}) {
  const [w, setW] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width);
  const pad = 8;
  const { line, area, coords } = useMemo(() => {
    if (!w || points.length === 0) return { line: '', area: '', coords: [] as { x: number; y: number }[] };
    const max = Math.max(...points.map((p) => p.value), 1);
    const min = Math.min(...points.map((p) => p.value), 0);
    const span = Math.max(max - min, 1);
    const step = points.length > 1 ? (w - pad * 2) / (points.length - 1) : 0;
    const c = points.map((p, i) => ({ x: pad + i * step, y: 10 + (1 - (p.value - min) / span) * (height - 20) }));
    const l = c.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const a = `${l} L${c[c.length - 1].x.toFixed(1)},${height} L${c[0].x.toFixed(1)},${height} Z`;
    return { line: l, area: a, coords: c };
  }, [w, points, height]);
  const peak = coords.length ? coords.reduce((best, p, i) => (points[i].value >= points[best].value ? i : best), 0) : -1;
  const labels = ticks ?? points.map((p) => p.label);
  return (
    <View onLayout={onLayout} style={{ marginTop: 16 }}>
      {w > 0 && points.length > 0 ? (
        <Svg width={w} height={height}>
          <Defs>
            <SvgGrad id="opsArea" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={color} stopOpacity={0.35} />
              <Stop offset="1" stopColor={color} stopOpacity={0} />
            </SvgGrad>
          </Defs>
          {[0.15, 0.5, 0.85].map((f) => (
            <Line key={f} x1={0} x2={w} y1={height * f} y2={height * f} stroke="rgba(255,255,255,0.10)" strokeDasharray="4 6" />
          ))}
          <Path d={area} fill="url(#opsArea)" />
          <Path d={line} stroke={color} strokeWidth={2.5} fill="none" strokeLinejoin="round" />
          {peak >= 0 ? <Circle cx={coords[peak].x} cy={coords[peak].y} r={6} fill="#fff" stroke={color} strokeWidth={3} /> : null}
        </Svg>
      ) : (
        <View style={{ height }} />
      )}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8, paddingHorizontal: 2 }}>
        {labels.map((l, i) => (
          <Text key={`${l}-${i}`} style={d.axis}>
            {l}
          </Text>
        ))}
      </View>
    </View>
  );
}

// ── White list groups ─────────────────────────────────────────────────────────
export function Group({ children }: { children: React.ReactNode }) {
  const kids = React.Children.toArray(children).filter(Boolean);
  return (
    <View style={d.group}>
      {kids.map((k, i) => (
        <View key={i} style={i > 0 ? d.sep : null}>
          {k}
        </View>
      ))}
    </View>
  );
}

export function SectionHead({ title, right, onRight }: { title: string; right?: string; onRight?: () => void }) {
  return (
    <View style={d.secRow}>
      <Text style={d.secTitle}>{title}</Text>
      {right ? (
        <Tap onPress={onRight} disabled={!onRight} hitSlop={8}>
          <Text style={d.secRight}>{right}</Text>
        </Tap>
      ) : null}
    </View>
  );
}

export function Initials({ name, size = 40, color = OC.primaryDark }: { name: string; size?: number; color?: string }) {
  const ini = name
    .split(/[\s,]+/)
    .filter((w) => /[A-Za-z0-9]/.test(w[0] ?? ''))
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ fontFamily: OF.display, color: '#fff', fontSize: size * 0.33 }}>{ini || '•'}</Text>
    </View>
  );
}

/** Property row: initials · name/sub · coloured value over a bar · chevron (02_10, 02_14, 02_17 …). */
export function PropertyRow({
  name,
  sub,
  value,
  valueColor = OC.text,
  bar,
  barColor,
  onPress,
}: {
  name: string;
  sub: string;
  value?: string;
  valueColor?: string;
  bar?: number;
  barColor?: string;
  onPress?: () => void;
}) {
  return (
    <Tap scaleTo={0.985} onPress={onPress} disabled={!onPress} style={({ pressed }) => [d.row, pressed && { opacity: 0.7 }]}>
      <Initials name={name} />
      <View style={{ flex: 1, marginLeft: 12 }}>
        <Text style={d.rowTitle} numberOfLines={1}>
          {name}
        </Text>
        <Text style={d.rowSub} numberOfLines={2}>
          {sub}
        </Text>
      </View>
      {value != null ? (
        <View style={{ width: 92, alignItems: 'flex-end' }}>
          <Text style={[d.rowValue, { color: valueColor }]}>{value}</Text>
          {bar != null ? <OBar value={bar} color={barColor ?? valueColor} height={6} style={{ width: 80, marginTop: 6 }} /> : null}
        </View>
      ) : null}
      {onPress ? <ChevronRight size={18} color={OC.textSoft} style={{ marginLeft: 8 }} /> : null}
    </Tap>
  );
}

/** Icon row with a pill on the right (DG sets, PPM tasks, missed checklists). */
export function IconRow({
  icon: Icon,
  tint,
  title,
  sub,
  pill,
  onPress,
  right,
}: {
  icon: any;
  tint: TintName;
  title: string;
  sub: string;
  pill?: { label: string; bg: string; fg: string; border?: string } | null;
  onPress?: () => void;
  right?: React.ReactNode;
}) {
  return (
    <Tap scaleTo={0.985} onPress={onPress} disabled={!onPress} style={({ pressed }) => [d.row, pressed && { opacity: 0.7 }]}>
      <View style={[d.iconBox, { backgroundColor: TINT[tint].bg }]}>
        <Icon size={19} color={TINT[tint].fg} />
      </View>
      <View style={{ flex: 1, marginLeft: 12 }}>
        <Text style={d.rowTitle} numberOfLines={2}>
          {title}
        </Text>
        <Text style={d.rowSub} numberOfLines={2}>
          {sub}
        </Text>
      </View>
      {pill ? (
        <View style={[d.pill, { backgroundColor: pill.bg, borderColor: pill.border ?? pill.bg }]}>
          <Text style={[d.pillText, { color: pill.fg }]}>{pill.label}</Text>
        </View>
      ) : null}
      {right}
      {onPress ? <ChevronRight size={18} color={OC.textSoft} style={{ marginLeft: 8 }} /> : null}
    </Tap>
  );
}

/** White single-row alert card with a text action (02_10 Spike, 02_11 Low diesel, 02_16 HVAC). */
export function AlertCard({ icon: Icon, tint, title, sub, action, onAction }: { icon: any; tint: TintName; title: string; sub: string; action?: string; onAction?: () => void }) {
  return (
    <View style={[d.group, d.row]}>
      <View style={[d.iconBox, { backgroundColor: TINT[tint].bg }]}>
        <Icon size={19} color={TINT[tint].fg} />
      </View>
      <View style={{ flex: 1, marginLeft: 12 }}>
        <Text style={d.rowTitle} numberOfLines={1}>
          {title}
        </Text>
        <Text style={d.rowSub} numberOfLines={2}>
          {sub}
        </Text>
      </View>
      {action ? (
        <Tap onPress={onAction} hitSlop={8}>
          <Text style={d.action}>{action}</Text>
        </Tap>
      ) : null}
    </View>
  );
}

export function CallButton({ phone }: { phone: string | null }) {
  if (!phone) return null;
  return (
    <Tap onPress={() => Linking.openURL(`tel:${phone}`)} style={d.call} accessibilityLabel="Call">
      <Phone size={17} color={OC.text} />
    </Tap>
  );
}

// ── Approvals ────────────────────────────────────────────────────────────────
const KIND_ICON: Record<ApprovalItem['kind'], TintName> = { po: 'slate', petty_cash: 'purple', material: 'orange', requisition: 'blue' };

export function ApprovalCard({
  item,
  icon,
  layout = 'inbox',
  busy,
  onApprove,
  onReject,
  onOpen,
  approveLabel,
}: {
  item: ApprovalItem;
  icon: any;
  layout?: 'inbox' | 'po';
  busy?: boolean;
  onApprove: () => void;
  onReject: () => void;
  /** Tap the card to open the request itself (owner 2026-11-24: "check each request properly"). */
  onOpen?: () => void;
  approveLabel?: string;
}) {
  const Icon = icon;
  const Wrap: any = onOpen ? Tap : View;
  return (
    <Wrap
      onPress={onOpen}
      style={[d.group, { padding: 16 }]}
      accessibilityRole={onOpen ? 'button' : undefined}
      accessibilityLabel={onOpen ? `Open ${KIND_NAME[item.kind]} ${item.propertyName ?? ''} ${item.ref}` : undefined}
    >
      {layout === 'po' ? (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={d.rowSub}>{[item.ref, item.propertyName].filter(Boolean).join(' · ')}</Text>
            <View style={[d.pill, { backgroundColor: '#EDE9FE', borderColor: '#EDE9FE' }]}>
              <Text style={[d.pillText, { color: '#6D28D9' }]}>NEEDS APPROVAL</Text>
            </View>
          </View>
          <Text style={[d.rowTitle, { fontSize: 16, marginTop: 8 }]} numberOfLines={2}>
            {item.title}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }}>
            <Text style={d.rowSub} numberOfLines={1}>
              {item.party ?? ''}
            </Text>
            <Text style={d.amount}>{item.amount != null ? formatINR(item.amount, { compact: false }) : ''}</Text>
          </View>
        </>
      ) : (
        <>
          {/* Kind + age, then what it is, where, from whom; nothing squeezed onto one line. */}
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View style={[d.iconBox, { width: 34, height: 34, borderRadius: 11, backgroundColor: TINT[KIND_ICON[item.kind]].bg }]}>
              {Icon ? <Icon size={17} color={item.kind === 'po' ? OC.primaryDark : TINT[KIND_ICON[item.kind]].fg} /> : null}
            </View>
            <Text style={[d.kindLabel, { color: TINT[KIND_ICON[item.kind]].fg }]} numberOfLines={1}>
              {KIND_NAME[item.kind].toUpperCase()}
            </Text>
            <Text style={d.rowSub}>{ageLabel(item.createdAt)}</Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginTop: 10, gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Text style={[d.rowTitle, { fontSize: 16, lineHeight: 21 }]} numberOfLines={2}>
                {item.kind === 'requisition' ? item.propertyName || item.title : item.title}
              </Text>
              <Text style={[d.rowSub, { marginTop: 3 }]} numberOfLines={1}>
                {item.kind === 'requisition'
                  ? [item.title, item.ref.replace(/^REQ\s*/, '')].filter(Boolean).join(' · ')
                  : [item.kind === 'petty_cash' ? null : item.ref, item.propertyName].filter(Boolean).join(' · ')}
              </Text>
            </View>
            <Text style={[d.amount, { fontSize: 17 }]}>{item.amount != null ? formatINR(item.amount, { compact: false }) : ''}</Text>
          </View>
          {item.party || item.meta ? (
            <View style={{ marginTop: 8, gap: 2 }}>
              {item.party ? (
                <Text style={d.rowSub} numberOfLines={1}>
                  {item.kind === 'petty_cash' ? 'Requested by ' : item.kind === 'requisition' ? 'From ' : ''}
                  <Text style={{ color: OC.text }}>{item.party}</Text>
                </Text>
              ) : null}
              {item.meta ? (
                <Text style={d.rowSub} numberOfLines={1}>
                  {item.meta}
                </Text>
              ) : null}
            </View>
          ) : null}
        </>
      )}
      {item.canAct ? (
        <View style={{ flexDirection: 'row', gap: 12, marginTop: 14 }}>
          <Tap onPress={onReject} disabled={busy} style={[d.btn, d.btnGhost, busy && { opacity: 0.5 }]}>
            <Text style={[d.btnText, { color: OC.text }]}>Reject</Text>
          </Tap>
          <Tap onPress={onApprove} disabled={busy} style={[d.btn, d.btnDark, busy && { opacity: 0.5 }]}>
            <Text style={[d.btnText, { color: '#fff' }]}>{approveLabel || 'Approve'}</Text>
          </Tap>
        </View>
      ) : null}
    </Wrap>
  );
}

const KIND_NAME: Record<ApprovalItem['kind'], string> = { po: 'Purchase order', petty_cash: 'Petty cash', material: 'Material request', requisition: 'Monthly requisition' };

/** "Today", "1 day", "12 days" since the item started waiting. */
function ageLabel(iso: string | null | undefined) {
  if (!iso) return '';
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return days <= 0 ? 'Today' : days === 1 ? '1 day' : `${days} days`;
}

/** Green success banner at the top (02_22, 00_05 toast). Hides itself after 3.5 s. */
export function SuccessBanner({ message, onDone }: { message: string | null; onDone: () => void }) {
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(onDone, 3500);
    return () => clearTimeout(t);
  }, [message, onDone]);
  if (!message) return null;
  return (
    <View style={d.toast}>
      <Check size={18} color={OC.successText} />
      <Text style={d.toastText} numberOfLines={2}>
        {message}
      </Text>
    </View>
  );
}

// ── Tanks (02_12) ─────────────────────────────────────────────────────────────
export function Tank({ pct, label }: { pct: number; label: string }) {
  const low = pct < 40;
  const fill = Math.max(4, Math.min(100, pct));
  return (
    <View style={{ alignItems: 'center', flex: 1 }}>
      <View style={d.tank}>
        <LinearGradient
          colors={low ? ['#F87171', '#EF4444'] : ['#7BA7F7', '#3B82F6']}
          style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: `${fill}%` }}
        />
        <Text style={d.tankPct}>{Math.round(pct)}%</Text>
      </View>
      <Text style={d.tankLabel} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/** Colour for a completion / resolution % (green ≥90, slate ≥70, amber ≥60, red below). */
export function rateColor(p: number) {
  if (p >= 90) return OC.success;
  if (p >= 70) return OC.primary;
  if (p >= 60) return OC.warning;
  return OC.error;
}

export const lateTone = (days: number) =>
  days >= 4 ? { bg: '#FEF2F2', fg: '#DC2626', border: '#FECACA', tint: 'red' as TintName }
  : days >= 2 ? { bg: '#FFF7ED', fg: '#C2410C', border: '#FED7AA', tint: 'red' as TintName }
  : { bg: '#FEFCE8', fg: '#A16207', border: '#FDE68A', tint: 'orange' as TintName };

const d = StyleSheet.create({
  kindLabel: { flex: 1, marginLeft: 10, fontFamily: OF.display, fontSize: 11, letterSpacing: 0.6 },
  dark: { borderRadius: 28, padding: 18, overflow: 'hidden' },
  ringOuter: { position: 'absolute', right: -50, top: -50, width: 220, height: 220, borderRadius: 110, borderWidth: 26, borderColor: 'rgba(255,255,255,0.06)' },
  ringInner: { position: 'absolute', right: -6, top: -6, width: 132, height: 132, borderRadius: 66, backgroundColor: 'rgba(0,0,0,0.18)' },
  darkTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  darkLabel: { fontFamily: OF.body, fontSize: 13, color: OC.heroMuted },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(255,255,255,0.18)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)', borderRadius: OR.pill, paddingHorizontal: 11, paddingVertical: 5 },
  chipText: { fontFamily: OF.displayMedium, fontSize: 12, color: '#fff' },
  bigRow: { flexDirection: 'row', alignItems: 'flex-end', marginTop: 12 },
  big: { fontFamily: OF.display, fontSize: 34, lineHeight: 40, color: '#fff' },
  bigUnit: { fontFamily: OF.body, fontSize: 14, color: OC.heroMuted, marginLeft: 8, marginBottom: 7 },
  stats: { fontFamily: OF.body, fontSize: 13, marginTop: 8 },
  colLabel: { fontFamily: OF.body, fontSize: 12, color: OC.heroMuted },
  colValue: { fontFamily: OF.display, fontSize: 20, marginTop: 2 },
  box: { flex: 1, backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 14, padding: 12 },
  axis: { fontFamily: OF.body, fontSize: 11, color: OC.heroMuted },
  group: { backgroundColor: '#fff', borderRadius: 22, borderWidth: 1, borderColor: '#DCE5E9', ...shadowCard },
  sep: { borderTopWidth: 1, borderTopColor: OC.hairline, marginHorizontal: 14 },
  secRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: -4 },
  secTitle: { fontFamily: OF.display, fontSize: 16, color: OC.text },
  secRight: { fontFamily: OF.body, fontSize: 13, color: OC.primaryDark },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 13 },
  rowTitle: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  rowSub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 },
  rowValue: { fontFamily: OF.display, fontSize: 15 },
  iconBox: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  pill: { borderRadius: OR.pill, paddingHorizontal: 10, paddingVertical: 4, borderWidth: 1, marginLeft: 8 },
  pillText: { fontFamily: OF.display, fontSize: 11, letterSpacing: 0.4 },
  action: { fontFamily: OF.body, fontSize: 13, color: OC.primaryDark, marginLeft: 8 },
  call: { width: 38, height: 38, borderRadius: 19, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadowCard },
  amount: { fontFamily: OF.display, fontSize: 16, color: OC.text, marginLeft: 8 },
  btn: { flex: 1, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  btnGhost: { borderWidth: 1, borderColor: OC.border, backgroundColor: '#fff' },
  btnDark: { backgroundColor: OC.navy },
  btnText: { fontFamily: OF.display, fontSize: 14 },
  toast: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#E9FBF2', borderRadius: 18, paddingHorizontal: 16, paddingVertical: 13, marginBottom: 14, ...shadowCard },
  toastText: { flex: 1, fontFamily: OF.display, fontSize: 13, color: OC.successText },
  tank: { width: 64, height: 76, borderRadius: 14, borderWidth: 2, borderColor: '#DCE3E8', overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  tankPct: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  tankLabel: { fontFamily: OF.body, fontSize: 12, color: OC.text, marginTop: 8 },
});
