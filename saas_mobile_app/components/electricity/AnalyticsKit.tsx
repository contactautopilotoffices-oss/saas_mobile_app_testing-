/**
 * AnalyticsKit — shared theming + chart bits for the electricity and diesel
 * analytics screens (both were dark-only with hard-coded #E6EBEE / #94A3B8 text).
 *
 *   useAnalyticsPalette()  palette for the current theme (dark values = the old look)
 *   ANALYTICS_PALETTES     { dark, light } — build per-theme StyleSheets once at module level
 *   GrowBar                bar/fill that grows to `pct` on the UI thread (Reanimated)
 *
 * Usage:
 *   const P = useAnalyticsPalette();
 *   const styles = STYLES[P.mode];       // STYLES = { dark: makeStyles(ANALYTICS_PALETTES.dark), light: ... }
 *   <GrowBar pct={42} axis="width" style={[styles.fill, { backgroundColor: '#3B82F6' }]} />
 */
import React, { useEffect } from 'react';
import { StyleProp, ViewStyle } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withDelay, withTiming, Easing } from 'react-native-reanimated';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';

export interface AnalyticsPalette {
  mode: 'dark' | 'light';
  /** BlurView tint */
  tint: 'dark' | 'light';
  /** primary text */
  text: string;
  /** emphasised numbers / titles */
  strong: string;
  /** secondary text */
  soft: string;
  /** tertiary text, captions */
  mute: string;
  /** decorative icon on empty states */
  faint: string;
  /** bar tracks, toggle backgrounds */
  track: string;
  /** dividers, borders */
  line: string;
  /** very light row separators / chip fill */
  hairline: string;
  chipBorder: string;
  chipActive: string;
  glassBorder: string;
  glassGrad: readonly [string, string, string];
  headerGrad: readonly [string, string, string];
  /** full-screen background gradient */
  bg: readonly [string, string, string];
  periodActiveBg: string;
  periodActiveText: string;
}

const L = Colors.light;

export const ANALYTICS_PALETTES: { dark: AnalyticsPalette; light: AnalyticsPalette } = {
  dark: {
    mode: 'dark',
    tint: 'dark',
    text: '#E6EBEE',
    strong: '#FFFFFF',
    soft: '#94A3B8',
    mute: '#64748B',
    faint: '#334155',
    track: 'rgba(255,255,255,0.06)',
    line: 'rgba(255,255,255,0.08)',
    hairline: 'rgba(255,255,255,0.04)',
    chipBorder: 'rgba(255,255,255,0.1)',
    chipActive: 'rgba(255,255,255,0.12)',
    glassBorder: 'rgba(255,255,255,0.1)',
    glassGrad: ['rgba(255,255,255,0.1)', 'rgba(255,255,255,0.02)', 'rgba(0,0,0,0.15)'],
    headerGrad: ['rgba(255,255,255,0.06)', 'rgba(255,255,255,0.02)', 'rgba(0,0,0,0.1)'],
    bg: ['#090E17', '#13112E', '#090E17'],
    periodActiveBg: '#E6EBEE',
    periodActiveText: '#0F172A',
  },
  light: {
    mode: 'light',
    tint: 'light',
    text: L.textPrimary,
    strong: L.textPrimary,
    // Slightly deeper than textSecondary/textTertiary so captions stay >= 4.5:1 on the #F8FAFC page.
    soft: '#4B5563',
    mute: '#6B7280',
    faint: '#CBD5E1',
    track: 'rgba(15,23,42,0.06)',
    line: 'rgba(15,23,42,0.08)',
    hairline: 'rgba(15,23,42,0.04)',
    chipBorder: 'rgba(15,23,42,0.10)',
    chipActive: 'rgba(15,23,42,0.10)',
    glassBorder: L.border,
    glassGrad: ['rgba(255,255,255,0.9)', 'rgba(255,255,255,0.75)', 'rgba(241,245,249,0.8)'],
    headerGrad: ['rgba(255,255,255,0.6)', 'rgba(255,255,255,0.3)', 'rgba(241,245,249,0.4)'],
    bg: [L.background, L.background, L.background],
    periodActiveBg: L.textPrimary,
    periodActiveText: '#FFFFFF',
  },
};

export function useAnalyticsPalette(): AnalyticsPalette {
  const { isDark } = useTheme();
  return isDark ? ANALYTICS_PALETTES.dark : ANALYTICS_PALETTES.light;
}

export interface GrowBarProps {
  /** 0–100 */
  pct: number;
  /** which dimension grows (vertical bars: 'height', horizontal fills: 'width') */
  axis?: 'height' | 'width';
  /** floor so tiny values stay visible */
  minPct?: number;
  delay?: number;
  style?: StyleProp<ViewStyle>;
}

/** A bar that grows from 0 to `pct`% on mount and eases to new values on change. */
export function GrowBar({ pct, axis = 'height', minPct = 0, delay = 0, style }: GrowBarProps) {
  const target = Math.max(minPct, Math.min(100, Number.isFinite(pct) ? pct : 0));
  const v = useSharedValue(0);

  useEffect(() => {
    v.value = withDelay(delay, withTiming(target, { duration: 600, easing: Easing.out(Easing.cubic) }));
  }, [target, delay, v]);

  const animated = useAnimatedStyle(() => {
    const size = `${v.value}%` as `${number}%`;
    return axis === 'height' ? { height: size } : { width: size };
  });

  return <Animated.View style={[style, animated]} />;
}

export default GrowBar;
