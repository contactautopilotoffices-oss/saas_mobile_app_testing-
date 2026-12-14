/**
 * Skeleton — the ONE themed skeleton block. Shimmer runs on the UI thread
 * (Reanimated shared values; no JS timers, no re-render on layout).
 *
 * Works in light and dark: colours come from the in-app theme. `isDark` is
 * still accepted to force a palette (e.g. a skeleton drawn over a dark hero
 * image while the app is in light mode).
 *
 * Props: width ('100%'), height (20), borderRadius (8), style, isDark?
 *
 * Usage:
 *   import Skeleton from '@/components/ui/Skeleton';      // default export
 *   (no named `Skeleton` export: ui/index re-exports web-compat's Skeleton)
 *   <Skeleton height={16} width="60%" />
 *   <Skeleton width={44} height={44} borderRadius={22} />
 * Whole-screen placeholders: components/ui/SkeletonLoader or StateViews' LoadingState.
 */
import React, { useEffect } from 'react';
import { View, StyleSheet, ViewStyle, DimensionValue, LayoutChangeEvent, StyleProp } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withTiming,
  Easing,
  cancelAnimation,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme } from '@/context';

export interface SkeletonProps {
  width?: DimensionValue;
  height?: DimensionValue;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
  /** Force a palette; defaults to the in-app theme. */
  isDark?: boolean;
}

/** Skeleton palette for the current theme (also used by SkeletonLoader card backgrounds). */
export function useSkeletonColors(forceDark?: boolean) {
  const { isDark: themeDark } = useTheme();
  const dark = forceDark ?? themeDark;
  return dark
    ? { base: 'rgba(255,255,255,0.07)', highlight: 'rgba(255,255,255,0.10)', card: 'rgba(255,255,255,0.03)' }
    // Owner 2026-12-14: one skeleton look on every client page, a soft slate-teal block with a white shimmer.
    : { base: '#E3EAEC', highlight: 'rgba(255,255,255,0.75)', card: '#FFFFFF' };
}

function Skeleton({ width = '100%', height = 20, borderRadius = 8, style, isDark }: SkeletonProps) {
  const { base, highlight } = useSkeletonColors(isDark);
  const progress = useSharedValue(0);
  const layoutWidth = useSharedValue(0);

  useEffect(() => {
    progress.value = withRepeat(withTiming(1, { duration: 1200, easing: Easing.inOut(Easing.ease) }), -1, false);
    return () => cancelAnimation(progress);
  }, [progress]);

  const shimmerStyle = useAnimatedStyle(() => {
    const w = layoutWidth.value || 300;
    return {
      opacity: layoutWidth.value > 0 ? 1 : 0,
      transform: [{ translateX: -w + progress.value * 2 * w }],
    };
  });

  const onLayout = (e: LayoutChangeEvent) => {
    layoutWidth.value = e.nativeEvent.layout.width;
  };

  return (
    <View
      style={[{ width, height, borderRadius, backgroundColor: base, overflow: 'hidden' }, style]}
      onLayout={onLayout}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.View style={[StyleSheet.absoluteFill, shimmerStyle]} pointerEvents="none">
        <LinearGradient
          colors={['transparent', highlight, 'transparent']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
    </View>
  );
}

export default Skeleton;
