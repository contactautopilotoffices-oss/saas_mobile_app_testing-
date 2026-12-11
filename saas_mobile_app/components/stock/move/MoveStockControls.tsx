/**
 * Move Stock header + the source switch (Camera / Photo / Manual) and the
 * Stock IN / Stock OUT toggle, as in the Move Stock mock-up.
 */
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import PressableScale from '@/components/ui/PressableScale';
import IconButton from '@/components/ui/IconButton';
import type { MoveStockTokens } from './moveStockTheme';
import type { Direction, ScanSource } from './moveStockTypes';

// ─── Header ──────────────────────────────────────────────────────────────────

interface HeaderProps {
  t: MoveStockTokens;
  topInset: number;
  title: string;
  subtitle: string;
  onBack: () => void;
  onClose: () => void;
  backLabel: string;
}

export function MoveStockHeader({ t, topInset, title, subtitle, onBack, onClose, backLabel }: HeaderProps) {
  return (
    <View style={[styles.header, { paddingTop: topInset + 6, backgroundColor: t.surface, borderBottomColor: t.divider }]}>
      <IconButton
        icon="chevron-back"
        accessibilityLabel={backLabel}
        size={22}
        color={t.text}
        onPress={onBack}
      />
      <View style={styles.headerText}>
        <Text style={[styles.title, { color: t.text }]} numberOfLines={1}>{title}</Text>
        <Text style={[styles.subtitle, { color: t.subtext }]} numberOfLines={1}>{subtitle}</Text>
      </View>
      <IconButton
        icon="close"
        variant="tinted"
        accessibilityLabel="Close Move Stock"
        size={20}
        color={t.text}
        onPress={onClose}
      />
    </View>
  );
}

// ─── Source switch ───────────────────────────────────────────────────────────

const SOURCES: { key: ScanSource; icon: keyof typeof Ionicons.glyphMap; label: string }[] = [
  { key: 'camera', icon: 'camera', label: 'Camera' },
  { key: 'photo', icon: 'image-outline', label: 'Photo' },
  { key: 'manual', icon: 'keypad-outline', label: 'Manual' },
];

interface SourceSwitchProps {
  t: MoveStockTokens;
  value: ScanSource;
  onChange: (source: ScanSource) => void;
  /** Hides Photo when image decoding is not available. */
  photoAvailable: boolean;
  /** Nothing selected (review screen). */
  inactive?: boolean;
  compact?: boolean;
}

export function SourceSwitch({ t, value, onChange, photoAvailable, inactive, compact }: SourceSwitchProps) {
  const sources = photoAvailable ? SOURCES : SOURCES.filter(s => s.key !== 'photo');
  return (
    <View
      style={[styles.segment, { backgroundColor: t.segmentBg, borderColor: t.border }]}
      accessibilityRole="tablist"
    >
      {sources.map(s => {
        const active = !inactive && value === s.key;
        return (
          <PressableScale
            key={s.key}
            haptic="select"
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`${s.label} source`}
            onPress={() => onChange(s.key)}
            style={[
              styles.segmentItem,
              compact && styles.segmentItemCompact,
              active && [styles.segmentItemActive, { backgroundColor: t.segmentActive, shadowColor: t.shadow, borderColor: t.border }],
            ]}
          >
            <Ionicons name={s.icon} size={compact ? 18 : 20} color={active ? t.accent : t.subtext} />
            <Text
              style={[styles.segmentLabel, { color: active ? t.accent : t.subtext }, active && styles.segmentLabelActive]}
              numberOfLines={1}
            >
              {s.label}
            </Text>
          </PressableScale>
        );
      })}
    </View>
  );
}

// ─── Stock IN / OUT toggle ───────────────────────────────────────────────────

interface DirectionToggleProps {
  t: MoveStockTokens;
  value: Direction;
  onChange: (direction: Direction) => void;
  compact?: boolean;
}

export function DirectionToggle({ t, value, onChange, compact }: DirectionToggleProps) {
  return (
    <View
      style={[styles.direction, { backgroundColor: t.card, borderColor: t.border }]}
      accessibilityRole="radiogroup"
      accessibilityLabel="Movement direction"
    >
      {(['IN', 'OUT'] as const).map(d => {
        const active = value === d;
        const fill = d === 'IN' ? t.inColor : t.outColor;
        return (
          <PressableScale
            key={d}
            haptic="select"
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            accessibilityLabel={d === 'IN' ? 'Stock in' : 'Stock out'}
            onPress={() => onChange(d)}
            style={[styles.directionItem, compact && styles.directionItemCompact, active && { backgroundColor: fill }]}
          >
            <Text style={[styles.directionSmall, { color: active ? t.onDirection : t.subtext }]}>Stock</Text>
            <Text style={[styles.directionBig, { color: active ? t.onDirection : t.text }]}>{d}</Text>
          </PressableScale>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingBottom: 10,
    gap: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerText: { flex: 1, minWidth: 0, paddingHorizontal: 4 },
  title: { fontFamily: 'Poppins-SemiBold', fontSize: 20, letterSpacing: -0.3 },
  subtitle: { fontFamily: 'Urbanist-Medium', fontSize: 13, marginTop: 2 },

  segment: {
    flex: 1,
    flexDirection: 'row',
    borderRadius: 16,
    padding: 4,
    gap: 2,
    borderWidth: StyleSheet.hairlineWidth,
  },
  segmentItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 12,
    gap: 3,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
  },
  segmentItemCompact: { paddingVertical: 6 },
  segmentItemActive: {
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  segmentLabel: { fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
  segmentLabelActive: { fontFamily: 'Urbanist-Bold' },

  direction: {
    flexDirection: 'row',
    borderRadius: 16,
    padding: 3,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 2,
  },
  directionItem: {
    minWidth: 58,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderRadius: 13,
    paddingVertical: 6,
  },
  directionItemCompact: { minWidth: 50, paddingHorizontal: 6 },
  directionSmall: { fontFamily: 'Urbanist-SemiBold', fontSize: 11 },
  directionBig: { fontFamily: 'Urbanist-Bold', fontSize: 14, letterSpacing: 0.3 },
});
