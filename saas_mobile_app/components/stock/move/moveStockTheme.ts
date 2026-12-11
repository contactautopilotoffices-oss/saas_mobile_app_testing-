/**
 * Colour tokens for the Move Stock flow (scanner + review), light AND dark.
 *
 * Built from the app theme (useTheme().colors) where the app has a matching colour,
 * with the indigo accent, IN green and OUT orange of the Move Stock mock-up. The
 * light set reproduces the mock-up as drawn; the dark set is the same layout on
 * the app's dark surfaces. Nothing here reads the device scheme: ThemeContext
 * decides (it currently forces dark), so light works as soon as it is switched on.
 *
 * `cameraText` / `cameraScrim` sit on top of the live camera image, which is dark in
 * both themes, so they are the same in light and dark on purpose.
 */
import { useMemo } from 'react';
import { useTheme } from '@/context';

export interface MoveStockTokens {
  isDark: boolean;
  background: string;
  surface: string;
  card: string;
  border: string;
  divider: string;
  text: string;
  subtext: string;
  muted: string;
  accent: string;
  accentSoft: string;
  accentBorder: string;
  onAccent: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  inColor: string;
  outColor: string;
  onDirection: string;
  overlay: string;
  segmentBg: string;
  segmentActive: string;
  inputBg: string;
  thumbBg: string;
  handle: string;
  placeholder: string;
  cameraBg: string;
  cameraScrim: string;
  cameraText: string;
  shadow: string;
}

export function useMoveStockTokens(): MoveStockTokens {
  const { colors, isDark } = useTheme();
  return useMemo<MoveStockTokens>(() => {
    if (isDark) {
      return {
        isDark,
        background: colors.background,
        surface: colors.surface,
        card: colors.surface,
        border: 'rgba(255,255,255,0.08)',
        divider: 'rgba(255,255,255,0.06)',
        text: colors.textPrimary,
        subtext: colors.textSecondary,
        muted: 'rgba(230,235,238,0.45)',
        accent: '#7C7CFF',
        accentSoft: 'rgba(124,124,255,0.16)',
        accentBorder: 'rgba(124,124,255,0.35)',
        onAccent: '#FFFFFF',
        success: '#34D399',
        successSoft: 'rgba(52,211,153,0.14)',
        warning: '#FBBF24',
        warningSoft: 'rgba(251,191,36,0.14)',
        danger: '#F87171',
        dangerSoft: 'rgba(248,113,113,0.14)',
        inColor: '#16A34A',
        outColor: '#EA6A12',
        onDirection: '#FFFFFF',
        overlay: 'rgba(0,0,0,0.6)',
        segmentBg: 'rgba(255,255,255,0.05)',
        segmentActive: 'rgba(255,255,255,0.10)',
        inputBg: 'rgba(255,255,255,0.04)',
        thumbBg: 'rgba(255,255,255,0.06)',
        handle: 'rgba(255,255,255,0.22)',
        placeholder: 'rgba(230,235,238,0.38)',
        cameraBg: '#000000',
        cameraScrim: 'rgba(0,0,0,0.55)',
        cameraText: '#FFFFFF',
        shadow: '#000000',
      };
    }
    return {
      isDark,
      background: colors.background,
      surface: colors.surface,
      card: '#FFFFFF',
      border: '#E5E7EF',
      divider: '#EEF0F5',
      text: colors.textPrimary,
      subtext: colors.textSecondary,
      muted: '#6B7280', // was #9CA3AF: meta text needs >= 4.5:1 on white
      accent: '#4F46E5',
      accentSoft: 'rgba(79,70,229,0.10)',
      accentBorder: 'rgba(79,70,229,0.28)',
      onAccent: '#FFFFFF',
      success: '#15803D',
      successSoft: 'rgba(22,163,74,0.10)',
      warning: '#B45309',
      warningSoft: 'rgba(217,119,6,0.12)',
      danger: '#DC2626',
      dangerSoft: 'rgba(220,38,38,0.10)',
      inColor: '#16A34A',
      outColor: '#F97316',
      onDirection: '#FFFFFF',
      overlay: 'rgba(15,23,42,0.45)',
      segmentBg: '#F1F2F7',
      segmentActive: '#FFFFFF',
      inputBg: '#FFFFFF',
      thumbBg: '#F3F4F8',
      handle: 'rgba(15,23,42,0.18)',
      placeholder: '#9CA3AF',
      cameraBg: '#000000',
      cameraScrim: 'rgba(0,0,0,0.55)',
      cameraText: '#FFFFFF',
      shadow: '#0F172A',
    };
  }, [colors, isDark]);
}
