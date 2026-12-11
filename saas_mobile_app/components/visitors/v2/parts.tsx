/**
 * Visitors v2 building blocks (Figma "02 Visitors", screens 01–06), light Ops design.
 * Status rules come from web VMSAdminDashboard (row badge) and TenantVisitorManagement; see components/vms/mobile/approval.
 */
import React from 'react';
import { View, Text, Pressable, StyleSheet, TextInput, TextInputProps, ActivityIndicator } from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { ChevronLeft } from 'lucide-react-native';
import type { VisitorLog } from '@/services/vmsService';
import { Initials } from '@/components/ops/DetailParts';
import { OC, OF, shadowCard } from '@/components/ops/theme';

export type VisitorStatusKey = 'in' | 'pending' | 'rejected' | 'out';

/** Web admin order: Checked out > Pending approval > Rejected > On premise. Missing approval_status = approved (admin view). */
export function visitorStatus(v: Pick<VisitorLog, 'status' | 'approval_status' | 'checkout_time'>, hostView = false) {
  if (v.status === 'checked_out' || (hostView && !!v.checkout_time)) return { key: 'out' as VisitorStatusKey, short: 'Out', long: 'Checked out', color: OC.textSoft };
  const a = v.approval_status || (hostView ? 'pending' : 'approved');
  if (a === 'pending') return { key: 'pending' as VisitorStatusKey, short: 'Approval', long: 'Waiting for approval', color: '#D97706' };
  if (a === 'rejected') return { key: 'rejected' as VisitorStatusKey, short: 'Rejected', long: 'Rejected', color: OC.errorText };
  return { key: 'in' as VisitorStatusKey, short: 'In', long: 'On premise', color: '#059669' };
}

export const CATEGORY_LABEL: Record<string, string> = { visitor: 'Visitor', vendor: 'Vendor', other: 'Other', delivery: 'Delivery' };
export const categoryLabel = (c?: string | null) => CATEGORY_LABEL[String(c || '').toLowerCase()] ?? (c ? c[0].toUpperCase() + c.slice(1) : 'Visitor');

export function hm(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s?(am|pm)$/i, (m) => ` ${m.trim().toUpperCase()}`);
}

export function duration(checkin: string, checkout: string | null): string {
  const ms = (checkout ? new Date(checkout) : new Date()).getTime() - new Date(checkin).getTime();
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return h > 0 ? `${h}h ${m}m` : `${Math.max(0, m)}m`;
}

/** Photo when the visitor has one, else initials on the Ops slate. */
export function VisitorAvatar({ v, size = 46 }: { v: Pick<VisitorLog, 'name' | 'photo_url'>; size?: number }) {
  if (v.photo_url) {
    return (
      <ExpoImage
        source={{ uri: v.photo_url }}
        style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#DCE4E7' }}
        contentFit="cover"
        cachePolicy="memory-disk"
        transition={150}
      />
    );
  }
  return <Initials name={v.name || 'Visitor'} size={size} />;
}

export function StatusDot({ label, color }: { label: string; color: string }) {
  return (
    <View style={p.dotRow}>
      <View style={[p.dot, { backgroundColor: color }]} />
      <Text style={[p.dotText, { color }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/** Eyebrow + large title page head (Figma 01 / 03 / 04). */
export function PageHead({
  eyebrow,
  title,
  sub,
  onBack,
  right,
}: {
  eyebrow?: string;
  title: string;
  sub?: string;
  onBack?: () => void;
  right?: React.ReactNode;
}) {
  return (
    <View style={{ marginBottom: 16 }}>
      {onBack ? (
        <Pressable onPress={onBack} style={[p.round, { marginBottom: 14 }]} accessibilityRole="button" accessibilityLabel="Back">
          <ChevronLeft size={22} color={OC.text} />
        </Pressable>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'flex-end' }}>
        <View style={{ flex: 1 }}>
          {eyebrow ? (
            <Text style={p.eyebrow} numberOfLines={1}>
              {eyebrow}
            </Text>
          ) : null}
          <Text style={p.title} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
            {title}
          </Text>
        </View>
        {right ? <View style={{ flexDirection: 'row', gap: 10, marginLeft: 10 }}>{right}</View> : null}
      </View>
      {sub ? <Text style={p.sub}>{sub}</Text> : null}
    </View>
  );
}

export function RoundButton({
  icon: Icon,
  onPress,
  label,
  dark,
  size = 52,
}: {
  icon: React.ComponentType<{ size?: number; color?: string }>;
  onPress: () => void;
  label: string;
  dark?: boolean;
  size?: number;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [p.round, { width: size, height: size, borderRadius: size / 2 }, dark && { backgroundColor: OC.navy }, pressed && { opacity: 0.85 }]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Icon size={22} color={dark ? '#fff' : OC.text} />
    </Pressable>
  );
}

/** Label-over-value field inside a white card (Figma 04, 03 sheet). */
export function Field({ label, last, children }: { label: string; last?: boolean; children: React.ReactNode }) {
  return (
    <View style={[p.field, !last && p.fieldLine]}>
      <Text style={p.fieldLabel}>{label}</Text>
      {children}
    </View>
  );
}

export function FieldInput(props: TextInputProps) {
  return <TextInput placeholderTextColor={OC.textSoft} {...props} style={[p.fieldInput, props.style]} />;
}

/** Full-width navy primary button (Figma "Confirm", "Check out"). */
export function PrimaryButton({ label, onPress, disabled, loading, icon: Icon, tone = 'navy', style }: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  icon?: React.ComponentType<{ size?: number; color?: string }>;
  tone?: 'navy' | 'ghost' | 'danger' | 'success';
  style?: any;
}) {
  const bg = tone === 'navy' ? OC.navy : tone === 'success' ? '#059669' : tone === 'danger' ? '#FDECEC' : '#EEF2F4';
  const fg = tone === 'navy' || tone === 'success' ? '#fff' : tone === 'danger' ? OC.errorText : OC.text;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [p.btn, { backgroundColor: bg }, (disabled || loading) && { opacity: 0.55 }, pressed && { opacity: 0.85 }, style]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <>
          {Icon ? <Icon size={19} color={fg} /> : null}
          <Text style={[p.btnText, { color: fg }]} numberOfLines={1}>
            {label}
          </Text>
        </>
      )}
    </Pressable>
  );
}

export const p = StyleSheet.create({
  round: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadowCard },
  eyebrow: { fontFamily: OF.display, fontSize: 13, letterSpacing: 1.6, color: OC.textSoft, textTransform: 'uppercase', marginBottom: 4 },
  title: { fontFamily: OF.display, fontSize: 32, lineHeight: 40, color: OC.text },
  sub: { fontFamily: OF.body, fontSize: 15, color: OC.textSoft, marginTop: 8 },
  dotRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  dotText: { fontFamily: OF.display, fontSize: 14 },
  field: { paddingVertical: 12 },
  fieldLine: { borderBottomWidth: 1, borderBottomColor: OC.hairline },
  fieldLabel: { fontFamily: OF.bodyRegular, fontSize: 13, color: OC.textMuted, marginBottom: 4 },
  fieldInput: { fontFamily: OF.displayMedium, fontSize: 17, color: OC.text, paddingVertical: 2 },
  btn: { height: 56, borderRadius: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16 },
  btnText: { fontFamily: OF.display, fontSize: 16 },
});
