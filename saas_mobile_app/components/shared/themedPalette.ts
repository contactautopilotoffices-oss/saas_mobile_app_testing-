/**
 * themedPalette — small helpers for screens that were written dark-only.
 *
 * Dark mode returns the exact original literal, so dark looks unchanged.
 * Light mode returns a readable counterpart (text >= 4.5:1 on white).
 *
 *   const tp = useThemedPalette();
 *   <Ionicons color={tp.text} />                     // '#FFFFFF' | '#1D1D1F'
 *   <Text style={{ color: tp.ink(0.6) }} />          // rgba(255,255,255,0.6) | '#4B5563'
 *   backgroundColor: tp.fill(0.08)                   // rgba(255,255,255,0.08) | slate tint
 *   borderColor: tp.line(0.15)
 *   backgroundColor: tp.dk('#121212', '#FFFFFF')     // explicit pair
 *   <SafeBlurView tint={tp.blurTint} />  <StatusBar barStyle={tp.barStyle} />
 *
 * For a StyleSheet: `const makeStyles = (tp: ThemedPalette) => StyleSheet.create({...})`
 * and `const useStyles = createThemedStyles(makeStyles)`; call `useStyles()` in each component.
 */
import { useTheme } from '@/context/ThemeContext';

const LIGHT_INK = '#1D1D1F';

function build(isDark: boolean, colors: ReturnType<typeof useTheme>['colors']) {
  const white = (a: number) => `rgba(255,255,255,${a})`;
  return {
    isDark,
    c: colors,
    /** Pick the dark literal or the light one. */
    dk: <T,>(dark: T, light: T): T => (isDark ? dark : light),
    /** Primary text / icon colour (was '#FFFFFF'). */
    text: isDark ? '#FFFFFF' : LIGHT_INK,
    /** Translucent-white text in dark → solid readable grey in light. */
    ink: (a: number) => {
      if (isDark) return white(a);
      if (a >= 0.85) return LIGHT_INK;
      if (a >= 0.6) return '#4B5563';
      return '#6B7280';
    },
    /** Decorative icon / placeholder (3:1 is enough). */
    icon: (a: number) => {
      if (isDark) return white(a);
      if (a >= 0.85) return LIGHT_INK;
      if (a >= 0.5) return '#4B5563';
      if (a >= 0.3) return '#6B7280';
      return '#9CA3AF';
    },
    /** Translucent-white fill → light slate tint. */
    fill: (a: number) =>
      isDark ? white(a) : `rgba(15,23,42,${Math.min(0.12, Math.max(0.04, +(a * 0.6).toFixed(3)))})`,
    /** Translucent-white hairline → light slate hairline. */
    line: (a: number) =>
      isDark ? white(a) : `rgba(15,23,42,${Math.min(0.16, Math.max(0.08, +(a * 0.7).toFixed(3)))})`,
    /** Card / sheet surface. */
    surface: (dark: string) => (isDark ? dark : '#FFFFFF'),
    /** Raised element inside a card (inputs, wells, chips). */
    raised: (dark: string) => (isDark ? dark : '#F1F5F9'),
    /** Screen background. */
    screen: (dark: string) => (isDark ? dark : colors.background),
    /** Pastel accent text tuned for dark → deeper tone readable on white. */
    accent: (dark: string) => (isDark ? dark : ACCENT_LIGHT[dark.toUpperCase()] ?? dark),
    blurTint: (isDark ? 'dark' : 'light') as 'dark' | 'light',
    barStyle: (isDark ? 'light-content' : 'dark-content') as 'light-content' | 'dark-content',
    placeholder: isDark ? 'rgba(255,255,255,0.4)' : '#9CA3AF',
  };
}

/** Dark-mode pastel → light-mode readable equivalent. */
const ACCENT_LIGHT: Record<string, string> = {
  '#FCA5A5': '#DC2626', '#F87171': '#DC2626', '#FECACA': '#B91C1C', '#EF4444': '#DC2626',
  '#2DD4BF': '#0F766E', '#5EEAD4': '#0F766E', '#14B8A6': '#0F766E',
  '#FCD34D': '#B45309', '#FDE68A': '#B45309', '#FBBF24': '#B45309', '#F59E0B': '#B45309', '#FDBA74': '#C2410C', '#FB923C': '#C2410C',
  '#A5B4FC': '#4F46E5', '#818CF8': '#4F46E5', '#C4B5FD': '#6D28D9', '#A78BFA': '#6D28D9',
  '#34D399': '#047857', '#6EE7B7': '#047857', '#4ADE80': '#15803D', '#86EFAC': '#15803D', '#10B981': '#047857', '#22C55E': '#15803D',
  '#60A5FA': '#2563EB', '#93C5FD': '#1D4ED8', '#7DD3FC': '#0369A1', '#38BDF8': '#0369A1', '#67E8F9': '#0E7490',
  '#F9A8D4': '#BE185D', '#F472B6': '#BE185D',
  '#94A3B8': '#64748B', '#9CA3AF': '#6B7280', '#A1A1AA': '#71717A', '#CBD5E1': '#475569', '#D1D5DB': '#4B5563',
  '#E2E8F0': '#334155', '#E5E7EB': '#374151', '#F1F5F9': '#1D1D1F', '#E6EBEE': '#1D1D1F', '#8AA5AC': '#5A737A',
};

export type ThemedPalette = ReturnType<typeof build>;

const PALETTES = new Map<string, ThemedPalette>();

export function useThemedPalette(): ThemedPalette {
  const { isDark, colors } = useTheme();
  const key = isDark ? 'dark' : 'light';
  let p = PALETTES.get(key);
  if (!p || p.c !== colors) {
    p = build(isDark, colors);
    PALETTES.set(key, p);
  }
  return p;
}

/** Turn a `(tp) => StyleSheet.create(...)` factory into a hook (one sheet per theme). */
export function createThemedStyles<S>(factory: (tp: ThemedPalette) => S) {
  const cache = new Map<ThemedPalette, S>();
  return function useThemedStyles(): S {
    const tp = useThemedPalette();
    let s = cache.get(tp);
    if (!s) {
      s = factory(tp);
      cache.set(tp, s);
    }
    return s;
  };
}
