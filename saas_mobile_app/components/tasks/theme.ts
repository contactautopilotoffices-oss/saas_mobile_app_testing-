/**
 * Task Manager colour tokens for light AND dark. Every tasks screen takes colours from here (plus useTheme().colors),
 * never hard-coded whites/blacks, so both themes look right.
 *
 *   const t = useTaskTheme();
 *   <View style={{ backgroundColor: t.tone.warn.bg, borderColor: t.tone.warn.border }} />
 */
import { useMemo } from 'react';
import { useTheme } from '@/context';
import type { TaskStatus } from '@/services/taskManagerService';
import type { CardTone } from './format';

export interface ToneSet { bg: string; border: string; text: string; bar: string }

export type Hue = 'zinc' | 'indigo' | 'emerald' | 'amber' | 'rose' | 'sky' | 'violet' | 'teal' | 'orange';

const HUES: Record<Hue, { light: ToneSet; dark: ToneSet }> = {
  zinc: {
    light: { bg: 'rgba(113,113,122,0.10)', border: 'rgba(113,113,122,0.25)', text: '#3F3F46', bar: '#A1A1AA' },
    dark: { bg: 'rgba(161,161,170,0.14)', border: 'rgba(161,161,170,0.28)', text: '#D4D4D8', bar: '#71717A' },
  },
  indigo: {
    light: { bg: 'rgba(99,102,241,0.10)', border: 'rgba(99,102,241,0.30)', text: '#4338CA', bar: '#6366F1' },
    dark: { bg: 'rgba(129,140,248,0.16)', border: 'rgba(129,140,248,0.35)', text: '#A5B4FC', bar: '#818CF8' },
  },
  emerald: {
    light: { bg: 'rgba(16,185,129,0.10)', border: 'rgba(16,185,129,0.30)', text: '#047857', bar: '#10B981' },
    dark: { bg: 'rgba(52,211,153,0.15)', border: 'rgba(52,211,153,0.32)', text: '#6EE7B7', bar: '#34D399' },
  },
  amber: {
    light: { bg: 'rgba(245,158,11,0.11)', border: 'rgba(245,158,11,0.38)', text: '#92400E', bar: '#F59E0B' },
    dark: { bg: 'rgba(251,191,36,0.13)', border: 'rgba(251,191,36,0.32)', text: '#FCD34D', bar: '#FBBF24' },
  },
  rose: {
    light: { bg: 'rgba(244,63,94,0.09)', border: 'rgba(244,63,94,0.35)', text: '#BE123C', bar: '#F43F5E' },
    dark: { bg: 'rgba(251,113,133,0.14)', border: 'rgba(251,113,133,0.34)', text: '#FDA4AF', bar: '#FB7185' },
  },
  sky: {
    light: { bg: 'rgba(14,165,233,0.10)', border: 'rgba(14,165,233,0.32)', text: '#0369A1', bar: '#38BDF8' },
    dark: { bg: 'rgba(56,189,248,0.14)', border: 'rgba(56,189,248,0.32)', text: '#7DD3FC', bar: '#38BDF8' },
  },
  violet: {
    light: { bg: 'rgba(139,92,246,0.10)', border: 'rgba(139,92,246,0.32)', text: '#6D28D9', bar: '#A78BFA' },
    dark: { bg: 'rgba(167,139,250,0.15)', border: 'rgba(167,139,250,0.34)', text: '#C4B5FD', bar: '#A78BFA' },
  },
  teal: {
    light: { bg: 'rgba(20,184,166,0.10)', border: 'rgba(20,184,166,0.30)', text: '#0F766E', bar: '#14B8A6' },
    dark: { bg: 'rgba(45,212,191,0.14)', border: 'rgba(45,212,191,0.30)', text: '#5EEAD4', bar: '#2DD4BF' },
  },
  orange: {
    light: { bg: 'rgba(249,115,22,0.10)', border: 'rgba(249,115,22,0.32)', text: '#C2410C', bar: '#F97316' },
    dark: { bg: 'rgba(251,146,60,0.14)', border: 'rgba(251,146,60,0.32)', text: '#FDBA74', bar: '#FB923C' },
  },
};

export const STATUS_HUE: Record<TaskStatus, Hue> = { pending: 'zinc', in_progress: 'indigo', completed: 'emerald' };
const CARD_HUE: Record<Exclude<CardTone, 'plain'>, Hue> = { late: 'rose', warn: 'amber', handover: 'sky', given: 'violet' };

export function useTaskTheme() {
  const { colors, isDark } = useTheme();
  return useMemo(() => {
    const hue = (h: Hue): ToneSet => (isDark ? HUES[h].dark : HUES[h].light);
    const card = (tone: CardTone): { bg: string; border: string; bar: string | null } => {
      if (tone === 'plain') return { bg: colors.surface, border: colors.border, bar: null };
      const s = hue(CARD_HUE[tone]);
      return { bg: s.bg, border: s.border, bar: s.bar };
    };
    return {
      isDark,
      colors,
      hue,
      card,
      status: (s: TaskStatus) => hue(STATUS_HUE[s]),
      /** Main action colour (indigo, like web's buttons). */
      accent: isDark ? '#818CF8' : '#4F46E5',
      accentText: '#FFFFFF',
      success: isDark ? '#34D399' : '#059669',
      danger: isDark ? '#FB7185' : '#E11D48',
      /** Subtle fills for inputs, segmented controls, note bubbles. */
      fill: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)',
      fillStrong: isDark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.08)',
      inputBg: isDark ? 'rgba(255,255,255,0.04)' : '#FFFFFF',
      overlayText: isDark ? colors.textPrimary : colors.textPrimary,
    };
  }, [colors, isDark]);
}

export type TaskTheme = ReturnType<typeof useTaskTheme>;
