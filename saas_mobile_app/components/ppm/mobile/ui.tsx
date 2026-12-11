/**
 * Small shared building blocks for the PPM mobile panels
 * (reports, compliance, audit, vendors, AMC, import).
 */

import React from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
  type TextInputProps,
} from 'react-native';
import { Colors } from '@/constants/Colors';
import { LoadingState } from '@/components/ui/StateViews';

export type PPMColors = typeof Colors.light;

/** IST calendar day (YYYY-MM-DD). The business runs on IST. */
export function todayISTStr(): string {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

export function formatDateIN(date?: string | null): string {
  if (!date) return '-';
  const d = String(date).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return '-';
  return new Date(d + 'T12:00:00').toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export const isIsoDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));

/** Green >= 80, amber >= 50, red below — web compliance colour bands. */
export function complianceColor(pct: number): string {
  return pct >= 80 ? '#10B981' : pct >= 50 ? '#F59E0B' : '#F43F5E';
}

export const STATUS_PALETTE = {
  done: '#10B981',
  pending: '#F59E0B',
  postponed: '#F43F5E',
  skipped: '#94A3B8',
};

export function Card({
  colors,
  children,
  style,
}: {
  colors: PPMColors;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[s.card, { backgroundColor: colors.card, borderColor: colors.border }, style]}>{children}</View>
  );
}

export function SectionTitle({ colors, children }: { colors: PPMColors; children: React.ReactNode }) {
  return <Text style={[s.sectionTitle, { color: colors.textSecondary }]}>{children}</Text>;
}

export function Kpi({
  colors,
  label,
  value,
  sub,
  tint,
}: {
  colors: PPMColors;
  label: string;
  value: string | number;
  sub?: string;
  tint?: string;
}) {
  return (
    <View style={[s.kpi, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <Text style={[s.kpiLabel, { color: tint || colors.textTertiary }]} numberOfLines={1}>
        {label}
      </Text>
      <Text style={[s.kpiValue, { color: tint || colors.text }]}>{value}</Text>
      {sub ? (
        <Text style={[s.kpiSub, { color: colors.textTertiary }]} numberOfLines={2}>
          {sub}
        </Text>
      ) : null}
    </View>
  );
}

export function KpiRow({ children }: { children: React.ReactNode }) {
  return <View style={s.kpiRow}>{children}</View>;
}

export function FieldLabel({ colors, children }: { colors: PPMColors; children: React.ReactNode }) {
  return <Text style={[s.fieldLabel, { color: colors.textSecondary }]}>{children}</Text>;
}

export function Field({ colors, style, ...props }: TextInputProps & { colors: PPMColors }) {
  return (
    <TextInput
      placeholderTextColor={colors.textTertiary}
      {...props}
      style={[
        s.input,
        { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text },
        props.multiline ? s.textArea : null,
        style,
      ]}
    />
  );
}

export function Chip({
  colors,
  label,
  active,
  onPress,
  tint,
}: {
  colors: PPMColors;
  label: string;
  active?: boolean;
  onPress?: () => void;
  tint?: string;
}) {
  const c = tint || colors.primary;
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={!onPress}
      style={[
        s.chip,
        { borderColor: active ? c : colors.border, backgroundColor: active ? c + '22' : 'transparent' },
      ]}
    >
      <Text style={[s.chipText, { color: active ? c : colors.textSecondary }]}>{label}</Text>
    </TouchableOpacity>
  );
}

export function Button({
  colors,
  label,
  onPress,
  loading,
  disabled,
  variant = 'primary',
  icon,
  style,
}: {
  colors: PPMColors;
  label: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  variant?: 'primary' | 'outline' | 'danger' | 'success';
  icon?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const bg =
    variant === 'primary' ? colors.primaryFill : variant === 'success' ? colors.success : variant === 'danger' ? colors.errorBg : 'transparent';
  const fg = variant === 'outline' ? colors.primary : variant === 'danger' ? colors.error : '#FFFFFF';
  const border = variant === 'outline' ? colors.primary + '55' : variant === 'danger' ? colors.errorBorder : bg;
  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled || loading}
      activeOpacity={0.8}
      style={[s.btn, { backgroundColor: bg, borderColor: border, opacity: disabled ? 0.5 : 1 }, style]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={fg} />
      ) : (
        <>
          {icon}
          <Text style={[s.btnText, { color: fg }]}>{label}</Text>
        </>
      )}
    </TouchableOpacity>
  );
}

/** Horizontal progress bar (0-100). */
export function ProgressBar({ colors, pct, color }: { colors: PPMColors; pct: number; color: string }) {
  return (
    <View style={[s.track, { backgroundColor: colors.border }]}>
      <View style={[s.fill, { width: `${Math.max(0, Math.min(100, pct))}%`, backgroundColor: color }]} />
    </View>
  );
}

/**
 * Done / pending bars per month (web "Monthly Trend" bar chart), drawn with
 * plain views so no chart dependency is needed.
 */
export function MonthlyBars({
  colors,
  rows,
}: {
  colors: PPMColors;
  rows: { label: string; done: number; pending: number }[];
}) {
  const max = Math.max(1, ...rows.map((r) => Math.max(r.done, r.pending)));
  return (
    <View>
      <View style={s.barsWrap}>
        {rows.map((r) => (
          <View key={r.label} style={s.barCol}>
            <View style={s.barPair}>
              <View style={[s.bar, { height: `${(r.done / max) * 100}%`, backgroundColor: STATUS_PALETTE.done }]} />
              <View style={[s.bar, { height: `${(r.pending / max) * 100}%`, backgroundColor: STATUS_PALETTE.pending }]} />
            </View>
            <Text style={[s.barLabel, { color: colors.textTertiary }]} numberOfLines={1}>
              {r.label}
            </Text>
          </View>
        ))}
      </View>
      <View style={s.legend}>
        <LegendDot colors={colors} color={STATUS_PALETTE.done} label="Done" />
        <LegendDot colors={colors} color={STATUS_PALETTE.pending} label="Pending" />
      </View>
    </View>
  );
}

export function LegendDot({ colors, color, label }: { colors: PPMColors; color: string; label: string }) {
  return (
    <View style={s.legendItem}>
      <View style={[s.dot, { backgroundColor: color }]} />
      <Text style={[s.legendText, { color: colors.textSecondary }]}>{label}</Text>
    </View>
  );
}

export function EmptyState({ colors, icon, title, sub }: { colors: PPMColors; icon?: React.ReactNode; title: string; sub?: string }) {
  return (
    <View style={s.empty}>
      {icon}
      <Text style={[s.emptyTitle, { color: colors.textSecondary }]}>{title}</Text>
      {sub ? <Text style={[s.emptySub, { color: colors.textTertiary }]}>{sub}</Text> : null}
    </View>
  );
}

// Skeleton cards instead of a spinner for a panel's first load (themed, light + dark)
export function Loading(_props: { colors: PPMColors }) {
  return <LoadingState variant="cards" count={3} />;
}

export const panelStyles = StyleSheet.create({
  scroll: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 120, gap: 14 },
});

const s = StyleSheet.create({
  card: { borderRadius: 16, borderWidth: 1, padding: 14 },
  sectionTitle: {
    fontSize: 11,
    fontFamily: 'Urbanist-Bold',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 10,
  },
  kpiRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  kpi: { flexGrow: 1, flexBasis: '45%', borderRadius: 14, borderWidth: 1, padding: 12 },
  kpiLabel: { fontSize: 10, fontFamily: 'Urbanist-Bold', textTransform: 'uppercase', letterSpacing: 0.6 },
  kpiValue: { fontSize: 24, fontFamily: 'Poppins-SemiBold', marginTop: 2 },
  kpiSub: { fontSize: 11, fontFamily: 'Urbanist-Medium' },
  fieldLabel: {
    fontSize: 11,
    fontFamily: 'Urbanist-Bold',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 6,
    marginTop: 12,
  },
  input: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    fontFamily: 'Urbanist-Regular',
  },
  textArea: { minHeight: 80, textAlignVertical: 'top' },
  chip: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 12, paddingVertical: 6 },
  chipText: { fontSize: 12, fontFamily: 'Urbanist-Bold' },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 11,
    paddingHorizontal: 14,
  },
  btnText: { fontSize: 13, fontFamily: 'Urbanist-Bold' },
  track: { height: 6, borderRadius: 3, overflow: 'hidden', flex: 1 },
  fill: { height: '100%', borderRadius: 3 },
  barsWrap: { flexDirection: 'row', alignItems: 'flex-end', height: 140, gap: 4 },
  barCol: { flex: 1, alignItems: 'center', height: '100%' },
  barPair: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', gap: 2, width: '100%', justifyContent: 'center' },
  bar: { width: 6, borderTopLeftRadius: 3, borderTopRightRadius: 3, minHeight: 0 },
  barLabel: { fontSize: 10, fontFamily: 'Urbanist-Bold', marginTop: 4 },
  legend: { flexDirection: 'row', gap: 14, marginTop: 10, justifyContent: 'center', flexWrap: 'wrap' },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { fontSize: 11, fontFamily: 'Urbanist-Bold' },
  empty: { alignItems: 'center', justifyContent: 'center', paddingVertical: 48, gap: 8 },
  emptyTitle: { fontSize: 14, fontFamily: 'Urbanist-Bold', textAlign: 'center' },
  emptySub: { fontSize: 12, fontFamily: 'Urbanist-Medium', textAlign: 'center' },
});
