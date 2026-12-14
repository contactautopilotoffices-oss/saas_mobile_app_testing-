/**
 * Ops UI primitives — cards, chips, bars and badges from Figma 00_03 / 00_04 / 00_05.
 */
import React from 'react';
import { GrowBar, AnimatedBar } from './Motion';
import { View, Text, Pressable, StyleSheet, ViewStyle, StyleProp, TextStyle } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import Animated, { FadeInDown, useSharedValue, useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { Float } from '@/components/ui/motion';
import { haptics } from '@/lib/haptics';
import { OC, OF, OR, OT, TINT, TintName, shadowCard, PRIORITY_BADGE, STATUS_BADGE } from './theme';
import Tap from '@/components/ui/Tap';
import ShimmerBlock from '@/components/ui/Skeleton';

type IconType = React.ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;

export function OCard({
  children,
  style,
  onPress,
  testID,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  testID?: string;
}) {
  if (onPress) {
    return (
      <Tap
        testID={testID}
        onPress={onPress}
        style={({ pressed }) => [s.card, style, pressed && { opacity: 0.85, transform: [{ scale: 0.99 }] }]}
      >
        {children}
      </Tap>
    );
  }
  return (
    <View testID={testID} style={[s.card, style]}>
      {children}
    </View>
  );
}

export function IconChip({
  icon: Icon,
  tint = 'slate',
  size = 32,
  iconSize,
  radius = 10,
}: {
  icon: IconType;
  tint?: TintName;
  size?: number;
  iconSize?: number;
  radius?: number;
}) {
  const t = TINT[tint];
  return (
    <View style={{ width: size, height: size, borderRadius: Math.max(radius, Math.round(size * 0.36)), backgroundColor: t.bg, alignItems: 'center', justifyContent: 'center' }}>
      <Icon size={iconSize ?? Math.round(size * 0.5)} color={t.fg} strokeWidth={2} />
    </View>
  );
}

/** Thin rounded progress bar. Segments let one bar show done / pending / missed. */
export function OBar({
  value,
  color = OC.success,
  track = OC.hairline,
  height = 6,
  segments,
  style,
}: {
  value?: number; // 0..100
  color?: string;
  track?: string;
  height?: number;
  segments?: { value: number; color: string }[]; // values in 0..100, drawn left to right with 3px gaps
  style?: StyleProp<ViewStyle>;
}) {
  if (segments && segments.length) {
    const visible = segments.filter((x) => x.value > 0);
    return (
      <GrowBar style={style} k={visible.map((x) => Math.round(x.value)).join('-')}>
        <View style={{ flexDirection: 'row', height, gap: 3 }}>
          {visible.map((seg, i) => (
            <View key={i} style={{ flex: Math.max(seg.value, 1.5), backgroundColor: seg.color, borderRadius: height }} />
          ))}
          {visible.length === 0 && <View style={{ flex: 1, backgroundColor: track, borderRadius: height }} />}
        </View>
      </GrowBar>
    );
  }
  return <AnimatedBar value={value ?? 0} color={color} track={track} height={height} style={style} />;
}

/** Property filter chip (00_04): navy pill when active, white bordered pill otherwise. */
export function FilterChip({
  label,
  active,
  onPress,
  icon: Icon,
  leading,
}: {
  label: string;
  active?: boolean;
  onPress?: () => void;
  icon?: IconType;
  leading?: React.ReactNode;
}) {
  return (
    <Tap onPress={onPress} style={[s.chip, active ? s.chipActive : s.chipIdle]} accessibilityRole="button" accessibilityState={{ selected: !!active }}>
      {leading ?? (Icon ? <Icon size={14} color={active ? '#fff' : OC.text} strokeWidth={2} /> : null)}
      <Text style={[s.chipText, { color: active ? '#fff' : OC.text }]} numberOfLines={1}>
        {label}
      </Text>
    </Tap>
  );
}

/**
 * Segmented control (00_04: Today · This month · All time). The white pill slides to the chosen option with a
 * spring (reanimated) and the label colours cross-fade; a selection haptic fires on change.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { key: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  const [w, setW] = React.useState(0);
  const index = Math.max(0, options.findIndex((o) => o.key === value));
  const itemW = w > 0 ? (w - 8) / Math.max(1, options.length) : 0;
  const x = useSharedValue(index * itemW);
  React.useEffect(() => {
    x.value = withSpring(index * itemW, { damping: 18, stiffness: 220, mass: 0.7 });
  }, [index, itemW, x]);
  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  return (
    <View style={s.seg} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
      {itemW > 0 ? <Animated.View pointerEvents="none" style={[s.segThumb, { width: itemW }, thumb]} /> : null}
      {options.map((o) => {
        const active = o.key === value;
        return (
          <Tap
            key={o.key}
            onPress={() => {
              if (!active) haptics.select();
              onChange(o.key);
            }}
            style={s.segItem}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
          >
            <Text style={[s.segText, active && { color: OC.text, fontFamily: OF.display, fontWeight: undefined }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
              {o.label}
            </Text>
          </Tap>
        );
      })}
    </View>
  );
}

export function Badge({ label, kind, style }: { label: string; kind: string; style?: StyleProp<ViewStyle> }) {
  const key = String(kind || '').toLowerCase().replace(/\s+/g, '_');
  const p = PRIORITY_BADGE[key];
  const st = STATUS_BADGE[key];
  const bg = p?.bg ?? st?.bg ?? '#F1F5F9';
  const fg = p?.fg ?? st?.fg ?? '#334155';
  return (
    <View style={[{ backgroundColor: bg, borderRadius: OR.pill, paddingHorizontal: 9, paddingVertical: 3, borderWidth: p ? 1 : 0, borderColor: p?.border }, style]}>
      <Text style={[OT.badge, { color: fg, textTransform: 'uppercase' }]}>{label}</Text>
    </View>
  );
}

/** Tag pill (00_04 "TAG"). */
export function Tag({ label, color = OC.successText, bg = '#D1FAE5' }: { label: string; color?: string; bg?: string }) {
  return (
    <View style={{ backgroundColor: bg, borderRadius: OR.pill, paddingHorizontal: 10, paddingVertical: 4 }}>
      <Text style={[OT.badge, { color }]}>{label}</Text>
    </View>
  );
}

/** List row (00_04): icon chip, title + sub line, optional tag, chevron. */
export function ListRow({
  icon,
  tint = 'slate',
  title,
  sub,
  right,
  onPress,
}: {
  icon: IconType;
  tint?: TintName;
  title: string;
  sub?: string;
  right?: React.ReactNode;
  onPress?: () => void;
}) {
  return (
    <OCard onPress={onPress} style={s.listRow}>
      <IconChip icon={icon} tint={tint} size={36} />
      <View style={{ flex: 1, marginLeft: 12 }}>
        <Text style={[OT.cardTitle, { fontSize: 14, color: OC.text }]} numberOfLines={1}>
          {title}
        </Text>
        {sub ? (
          <Text style={[OT.meta, { color: OC.textMuted, marginTop: 2 }]} numberOfLines={1}>
            {sub}
          </Text>
        ) : null}
      </View>
      {right}
      {onPress ? <ChevronRight size={18} color={OC.textSoft} style={{ marginLeft: 8 }} /> : null}
    </OCard>
  );
}

export function SectionTitle({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return (
    <View style={s.sectionRow}>
      <Text style={[OT.section, { color: OC.text }]}>{title}</Text>
      {action ? (
        <Tap onPress={onAction} hitSlop={8}>
          <Text style={[OT.body, { color: OC.primaryDark }]}>{action}</Text>
        </Tap>
      ) : null}
    </View>
  );
}

export function Muted({ children, style, numberOfLines }: { children: React.ReactNode; style?: StyleProp<TextStyle>; numberOfLines?: number }) {
  return (
    <Text style={[OT.meta, { color: OC.textMuted }, style]} numberOfLines={numberOfLines}>
      {children}
    </Text>
  );
}

/** Dashed-style hairline used inside KPI tiles above the action row. */
export function Hairline({ style }: { style?: StyleProp<ViewStyle> }) {
  return <View style={[{ height: 0, borderTopWidth: 1, borderStyle: 'dashed', borderColor: '#D5DEE4', marginVertical: 10 }, style]} />;
}

/** Skeleton block (00_05). */
export function SkeletonBar({ width = '100%', height = 10, style }: { width?: any; height?: number; style?: StyleProp<ViewStyle> }) {
  // Same shimmer block as every other client page (owner 2026-12-14: one constant skeleton look).
  return <ShimmerBlock width={width} height={height} borderRadius={height} style={style} />;
}

export function EmptyState({ icon: Icon, title, sub }: { icon: IconType; title: string; sub?: string }) {
  return (
    <Animated.View entering={FadeInDown.duration(320)} style={{ alignItems: 'center', paddingVertical: 40, paddingHorizontal: 24 }}>
      <Float>
        <IconChip icon={Icon} tint="slate" size={52} radius={16} />
      </Float>
      <Text style={[OT.cardTitle, { color: OC.text, marginTop: 14, textAlign: 'center' }]}>{title}</Text>
      {sub ? <Muted style={{ marginTop: 4, textAlign: 'center', fontSize: 12 }}>{sub}</Muted> : null}
    </Animated.View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: OC.card, borderRadius: OR.xl, borderWidth: 1, borderColor: '#DCE5E9', ...shadowCard },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 36, paddingHorizontal: 15, borderRadius: OR.pill, marginRight: 8 },
  chipActive: { backgroundColor: OC.navy },
  chipIdle: { backgroundColor: OC.card, borderWidth: 1, borderColor: OC.border },
  chipText: { fontFamily: OF.body, fontSize: 14 },
  seg: { flexDirection: 'row', backgroundColor: '#E3EAEE', borderRadius: 20, padding: 4 },
  segItem: { flex: 1, alignItems: 'center', justifyContent: 'center', height: 38, borderRadius: 16, paddingHorizontal: 4 },
  segItemActive: { backgroundColor: OC.card, ...shadowCard },
  segThumb: { position: 'absolute', top: 4, left: 4, bottom: 4, borderRadius: 16, backgroundColor: OC.card, ...shadowCard },
  segText: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  listRow: { flexDirection: 'row', alignItems: 'center', padding: 14 },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
});
