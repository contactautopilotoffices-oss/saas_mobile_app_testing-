/**
 * RouteLoading — the one "still deciding where to go" screen.
 *
 * Owner 2026-11-24: no pink placeholder after sign-in, and no spinners — skeletons only. Shows the shape
 * of a home (header, stats strip, rows) on the plain app background, so the hand-over to the real home
 * looks like the content simply filling in. Used on app start, the property route, the property access
 * check and the dashboard (it replaced the old WeatherBackground gradient + lovable skeleton).
 */
import React from 'react';
import { View, StyleSheet, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { OC } from '@/components/ops/theme';
import { useTheme } from '@/context/ThemeContext';
import Skeleton, { useSkeletonColors } from './Skeleton';
import { LoadingState } from './StateViews';

export default function RouteLoading({ children }: { children?: React.ReactNode }) {
  const { isDark } = useTheme();
  const { card } = useSkeletonColors();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const rows = Math.max(2, Math.min(5, Math.floor((height - 420) / 90)));

  return (
    <View style={[s.root, { backgroundColor: isDark ? '#0F1419' : OC.bg }]} accessibilityLabel="Loading" accessibilityRole="progressbar">
      {/* Header: greeting + big line */}
      <View style={[s.header, { paddingTop: insets.top + 16, backgroundColor: card }]}>
        <View style={s.row}>
          <Skeleton width={48} height={48} borderRadius={24} />
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Skeleton height={12} width="35%" />
            <Skeleton height={18} width="55%" style={{ marginTop: 8 }} />
          </View>
          <Skeleton width={42} height={42} borderRadius={21} />
        </View>
        <Skeleton height={14} width="30%" style={{ marginTop: 24 }} />
        <Skeleton height={34} width="75%" style={{ marginTop: 10 }} />
      </View>

      {/* Stats strip */}
      <View style={[s.stats, { backgroundColor: card }]}>
        {[0, 1, 2].map((i) => (
          <View key={i} style={s.stat}>
            <Skeleton height={24} width={36} />
            <Skeleton height={10} width={56} style={{ marginTop: 8 }} />
          </View>
        ))}
      </View>

      <LoadingState variant="list" count={rows} style={{ paddingTop: 18 }} />
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  header: { paddingHorizontal: 20, paddingBottom: 52, borderBottomLeftRadius: 30, borderBottomRightRadius: 30 },
  row: { flexDirection: 'row', alignItems: 'center' },
  stats: { flexDirection: 'row', marginHorizontal: 20, marginTop: -32, borderRadius: 22, paddingVertical: 16 },
  stat: { flex: 1, alignItems: 'center' },
});
