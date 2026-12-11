/**
 * Tenant "glass" palette — light + dark.
 *
 * The tenant UI (dashboard, meeting-room booking, room cards) was designed as dark
 * glass: white text and white-alpha surfaces over a near-black / weather background.
 * These helpers keep the dark values EXACTLY as before (rgba(255,255,255,a)) and give
 * a light-glass equivalent (white translucent cards, slate ink, soft borders).
 *
 *   const g = useTenantGlass();
 *   const styles = useMemo(() => makeStyles(g), [g]);
 *   <Text style={{ color: g.ink(0.6) }} />          // dark: rgba(255,255,255,0.6)
 *   <View style={{ backgroundColor: g.glass(0.08), borderColor: g.line(0.12) }} />
 *   g.pick('#708F96', '#5A737A')                    // dark value, light value
 */
import { useMemo } from 'react';
import { useTheme } from '@/context/ThemeContext';

const INK_LIGHT = '15,23,42'; // slate-900

const round = (n: number) => Math.round(n * 100) / 100;

export type TenantGlass = ReturnType<typeof makeTenantGlass>;

export function makeTenantGlass(isDark: boolean) {
  const pick = <T,>(dark: T, light: T): T => (isDark ? dark : light);
  return {
    isDark,
    pick,
    /** Text / icon colour. Dark: white at alpha `a`. Light: slate ink, alpha boosted so body text stays >= 4.5:1. */
    ink: (a = 1): string => {
      if (isDark) return a >= 1 ? '#FFFFFF' : `rgba(255,255,255,${a})`;
      if (a >= 0.95) return '#0F172A';
      return `rgba(${INK_LIGHT},${round(Math.min(0.9, 0.3 + a * 0.9))})`;
    },
    /** Glass surface fill (cards, pills, inputs). Light: white translucent. */
    glass: (a: number): string =>
      isDark ? `rgba(255,255,255,${a})` : `rgba(255,255,255,${round(Math.min(0.96, 0.62 + a * 2.5))})`,
    /** Hairline border / divider. */
    line: (a: number): string =>
      isDark ? `rgba(255,255,255,${a})` : `rgba(${INK_LIGHT},${round(Math.min(0.16, 0.04 + a * 0.6))})`,
    /** Recessed well (dark used rgba(0,0,0,a)). */
    recess: (a: number): string =>
      isDark ? `rgba(0,0,0,${a})` : `rgba(${INK_LIGHT},${round(Math.min(0.06, 0.02 + a * 0.15))})`,
    /** Modal backdrop. */
    overlay: (a = 0.7): string => (isDark ? `rgba(0,0,0,${a})` : `rgba(${INK_LIGHT},${round(Math.min(0.45, a * 0.55))})`),
    /** Brand teal as text/icon: #708F96 is ~3.5:1 on white, so light uses the darker brand tone. */
    accent: isDark ? '#708F96' : '#5A737A',
    statusBar: (isDark ? 'light-content' : 'dark-content') as 'light-content' | 'dark-content',
    blurTint: (isDark ? 'dark' : 'light') as 'dark' | 'light',
    /** Soft shadow for light glass cards (none in dark). */
    shadow: isDark
      ? {}
      : {
          shadowColor: '#0F172A',
          shadowOpacity: 0.06,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 3 },
          elevation: 2,
        },
  };
}

export function useTenantGlass(): TenantGlass {
  const { isDark } = useTheme();
  return useMemo(() => makeTenantGlass(isDark), [isDark]);
}

/**
 * Status / accent colours that are fine on dark but too light for text on white
 * (amber, emerald, brand teal ... are ~2-3.5:1). In light mode return a darker
 * tone of the same hue (>= 4.5:1 on white); dark mode returns the colour unchanged.
 * Use for TEXT only; keep the original colour for tints like `${hex}26`.
 */
const LIGHT_TEXT_TONES: Record<string, string> = {
  '#708F96': '#5A737A',
  '#5A8A8F': '#4A7378',
  '#10B981': '#047857',
  '#34C759': '#15803D',
  '#22C55E': '#15803D',
  '#4ADE80': '#15803D',
  '#F59E0B': '#B45309',
  '#FF9F0A': '#B45309',
  '#FBBF24': '#B45309',
  '#FCD34D': '#B45309',
  '#D4A017': '#8A6A0B',
  '#B8956A': '#8A6A3F',
  '#EF4444': '#B91C1C',
  '#F43F5E': '#BE123C',
  '#FF3B30': '#C81E1E',
  '#F87171': '#B91C1C',
  '#FCA5A5': '#B91C1C',
  '#FF6B6B': '#B91C1C',
  '#3B82F6': '#1D4ED8',
  '#2997FF': '#1D4ED8',
  '#60A5FA': '#1D4ED8',
  '#8B5CF6': '#6D28D9',
  '#A78BFA': '#6D28D9',
  '#06B6D4': '#0E7490',
  '#94A3B8': '#475569',
  '#9CA3AF': '#4B5563',
  '#8B949E': '#57606A',
};

export function readableTone(hex: string, isDark: boolean): string {
  if (isDark || !hex) return hex;
  return LIGHT_TEXT_TONES[hex.toUpperCase()] ?? hex;
}
