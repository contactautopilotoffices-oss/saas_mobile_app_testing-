/**
 * Theme-aware Cassandra tokens.
 *
 * Dark returns the original constants/cassandra-theme values untouched; light swaps the
 * white-on-dark text/glass values for readable dark-on-light ones (>= 4.5:1 for body text).
 *
 *   const { Colors, Gradients, isDark } = useCassandraTheme();
 *   const styles = useMemo(() => makeStyles(Colors, isDark), [Colors, isDark]);
 */
import { useTheme } from '@/context/ThemeContext';
import { Colors as DarkColors, Gradients as DarkGradients } from '@/constants/cassandra-theme';

export type CassandraColors = typeof DarkColors;
export type CassandraGradients = typeof DarkGradients;

export const LightCassandraColors: CassandraColors = {
  ...DarkColors,
  // Backgrounds
  bgDeep: '#F8FAFC',
  bgSlate: '#EEF2F7',
  bgCard: 'rgba(0,0,0,0.04)',
  bgCardHover: 'rgba(0,0,0,0.07)',
  // Accents (darker so they read as text on white)
  violet: '#7C3AED',
  violetLight: '#6D28D9',
  indigo: '#4F46E5',
  cyan: '#0891B2',
  cyanGlow: 'rgba(8,145,178,0.20)',
  // Text
  textPrimary: '#1D1D1F',
  textSecondary: '#4B5563',
  textMuted: '#6B7280',
  textDisabled: '#9CA3AF',
  // Borders
  borderGlass: 'rgba(0,0,0,0.08)',
  borderGlassStrong: 'rgba(0,0,0,0.12)',
};

export const LightCassandraGradients: CassandraGradients = {
  ...DarkGradients,
  radialBg: ['#EEF2FF', '#F8FAFC'] as [string, string],
};

export function useCassandraTheme() {
  const { isDark } = useTheme();
  return {
    isDark,
    Colors: isDark ? DarkColors : LightCassandraColors,
    Gradients: isDark ? DarkGradients : LightCassandraGradients,
  };
}
