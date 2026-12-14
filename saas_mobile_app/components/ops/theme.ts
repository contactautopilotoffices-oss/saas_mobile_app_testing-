/**
 * Ops design tokens — taken 1:1 from the Figma file "Autopilot FMS · Mobile App",
 * page "1 · Foundations and System" (00_01 Colors, 00_02 Typography, 00_04 Cards and chips,
 * 00_05 Navigation). Colours come from saas_one/app/globals.css, so web and mobile match.
 */
import { Platform } from 'react-native';

export const OC = {
  // Brand
  primary: '#708F96',
  primaryLight: '#8AA5AC',
  primaryDark: '#5A737A',
  primarySoft: '#E6EEF0',
  // Web --secondary (bronze), saas_one/app/globals.css
  secondary: '#AA895F',
  secondaryLight: '#C4A479',
  secondaryDark: '#8F7350',
  secondarySoft: '#F5EEE4',
  // Surface and text
  // Rich deep slate-teal (#2E474F / #23383E -> #3A565F) anchored in web hue (#708F96 / #5A737A) for high contrast.
  navy: '#2E474F',
  bg: '#ECF1F3',
  bgTop: '#DFE8EB',
  card: '#FFFFFF',
  border: '#D5E0E5',
  hairline: '#DDE5EA',
  text: '#1A2332',
  textMuted: '#4B5969',
  textSoft: '#64748B',
  // Status
  success: '#10B981',
  warning: '#F59E0B',
  error: '#EF4444',
  // Accents used in widgets
  successText: '#047857',
  warningText: '#B45309',
  errorText: '#DC2626',
  approveText: '#BE123C',
  ppm: '#EA580C',
  // Hero (dark) card — deep slate-teal gradient (>7:1 contrast for crisp white/amber/coral text)
  heroFrom: '#23383E',
  heroTo: '#3A565F',
  heroMuted: 'rgba(255,255,255,0.88)',
  heroFaint: 'rgba(255,255,255,0.18)',
  heroYellow: '#FACC15',
  heroGreen: '#6EE7B7',
  heroPink: '#FECDD3',
  heroWhiteBar: '#E2E8F0',
} as const;

/** Tinted icon chips (00_04 KPI tile). */
export const TINT = {
  green: { bg: '#E7F8F1', fg: '#10B981' },
  slate: { bg: '#EEF2F4', fg: '#5A737A' },
  orange: { bg: '#FFF1E7', fg: '#EA580C' },
  purple: { bg: '#F1ECFE', fg: '#7C3AED' },
  blue: { bg: '#EAF1FE', fg: '#3B82F6' },
  amber: { bg: '#FEF6E4', fg: '#F59E0B' },
  red: { bg: '#FDECEC', fg: '#EF4444' },
} as const;
export type TintName = keyof typeof TINT;

/** Priority badges (00_01). */
export const PRIORITY_BADGE: Record<string, { bg: string; fg: string; border: string }> = {
  low: { bg: '#EFF6FF', fg: '#2563EB', border: '#BFDBFE' },
  medium: { bg: '#FFFBEB', fg: '#B45309', border: '#FDE68A' },
  high: { bg: '#FFF7ED', fg: '#C2410C', border: '#FED7AA' },
  critical: { bg: '#FEF2F2', fg: '#DC2626', border: '#FECACA' },
};

/** Status badges (00_01). */
export const STATUS_BADGE: Record<string, { bg: string; fg: string }> = {
  open: { bg: '#F1F5F9', fg: '#334155' },
  assigned: { bg: '#E0EAFF', fg: '#1D4ED8' },
  in_progress: { bg: '#FEF3C7', fg: '#B45309' },
  needs_review: { bg: '#EDE9FE', fg: '#6D28D9' },
  completed: { bg: '#D1FAE5', fg: '#047857' },
};

/** Typography (00_02): Poppins 600 for headings/numbers, Urbanist 600 for body. */
export const OF = {
  display: 'Poppins-SemiBold',
  displayMedium: 'Poppins-Medium',
  body: 'Urbanist-SemiBold',
  bodyRegular: 'Urbanist-Regular',
} as const;

export const OT = {
  hero: { fontFamily: OF.display, fontSize: 28, lineHeight: 34 },
  title: { fontFamily: OF.display, fontSize: 22, lineHeight: 27 },
  cardTitle: { fontFamily: OF.display, fontSize: 15, lineHeight: 20 },
  section: { fontFamily: OF.display, fontSize: 14, lineHeight: 19 },
  body: { fontFamily: OF.body, fontSize: 13, lineHeight: 18 },
  meta: { fontFamily: OF.body, fontSize: 11, lineHeight: 15 },
  badge: { fontFamily: OF.display, fontSize: 11, lineHeight: 14, letterSpacing: 0.3 },
} as const;

/** Spacing 4/8/12/16/24 and radius 8/12/16/20/999 (00_02). */
export const OS = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;
// Owner 2026-11-20: corners felt boxy; softer radii across the Ops kit.
export const OR = { sm: 10, md: 14, lg: 18, xl: 26, pill: 999 } as const;

export const shadowCard = Platform.select({
  ios: { shadowColor: '#1A2332', shadowOpacity: 0.08, shadowRadius: 14, shadowOffset: { width: 0, height: 4 } },
  android: { elevation: 3 },
  default: { boxShadow: '0 4px 14px rgba(26,35,50,0.08)' } as any,
});

export const shadowFloat = Platform.select({
  ios: { shadowColor: '#1A2332', shadowOpacity: 0.1, shadowRadius: 20, shadowOffset: { width: 0, height: 8 } },
  android: { elevation: 8 },
  default: { boxShadow: '0 8px 20px rgba(26,35,50,0.10)' } as any,
});

/** ₹ formatting used across the dashboard: ₹2.4L, ₹48,200, ₹1.2Cr. */
export function formatINR(value: number | null | undefined, opts: { compact?: boolean } = {}): string {
  const n = Number(value) || 0;
  const compact = opts.compact ?? true;
  if (compact) {
    const abs = Math.abs(n);
    // Lakh / crore with up to 2 decimals (₹1.65L, not ₹1.6L, which hid ~₹5,000 on the petty cash tile).
    if (abs >= 1e7) return `₹${trim(n / 1e7, 2)}Cr`;
    if (abs >= 1e5) return `₹${trim(n / 1e5, 2)}L`;
    if (abs >= 1e4) return `₹${trim(n / 1e3)}K`;
  }
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

function trim(x: number, decimals = 1) {
  const f = 10 ** decimals;
  return (Math.round(x * f) / f).toFixed(decimals).replace(/\.?0+$/, '');
}

export function pct(part: number, total: number): number {
  if (!total) return 0;
  return Math.round((part / total) * 100);
}

/** Bar/percent colour used in the hero tables (green ≥85, white ≥70, yellow ≥60, pink below). */
export function heroRateColor(rate: number): string {
  if (rate >= 85) return OC.heroGreen;
  if (rate >= 70) return OC.heroWhiteBar;
  if (rate >= 60) return OC.heroYellow;
  return OC.heroPink;
}
