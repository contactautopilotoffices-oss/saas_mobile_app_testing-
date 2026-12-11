import React, { createContext, useContext, useState, useCallback, useEffect, useMemo } from 'react';
import { useColorScheme } from 'react-native';
import { mmkvAsyncStorage as AsyncStorage, mmkvStorage, isMMKVAvailable } from '@/utils/storage';
import { Colors } from '@/constants/Colors';

type Theme = 'light' | 'dark';
/** What the user picked in Settings → Appearance. 'system' follows the phone. */
export type ThemePreference = 'dark' | 'light' | 'system';

// ThemeContext colors extend the Colors.ts design system
// FIX: was using #708F96 (violet) instead of brand color #708F96 (teal)
type ThemeColors = {
  background: string;
  surface: string;
  surfaceElevated: string;
  border: string;
  primary: string;
  primaryDark: string;
  /** Teal for FILLS under white text (buttons, chips, badges, FABs). primary stays for teal text/icons. */
  primaryFill: string;
  secondary: string;
  textPrimary: string;
  textSecondary: string;
  textTertiary: string;
  textInverse: string;
  success: string;
  warning: string;
  error: string;
  info: string;
};

interface ThemeContextType {
  theme: Theme;
  toggleTheme: () => void;
  isDark: boolean;
  colors: ThemeColors;
  preference: ThemePreference;
  setPreference: (pref: ThemePreference) => void;
}

const lightColors: ThemeColors = {
  background: Colors.light.background,
  surface: Colors.light.surface,
  surfaceElevated: Colors.light.surfaceElevated ?? '#F8FAFC',
  border: Colors.light.border,
  // Brand teal darkened for light mode: #708F96 is ~3.5:1 on white, too faint for text. #5A7A81 is ~4.6:1.
  primary: '#5A7A81',
  primaryDark: Colors.light.primaryDark,
  primaryFill: Colors.light.primaryFill, // #4F6E75: ~5.5:1 with white text
  secondary: Colors.light.secondary,
  textPrimary: Colors.light.textPrimary,
  textSecondary: Colors.light.textSecondary,
  // Colors.light.textTertiary (#86868B) is ~3.5:1 on white; #6B7280 meets 4.5:1 for small labels.
  textTertiary: '#6B7280',
  textInverse: '#FFFFFF',
  success: Colors.light.success,
  warning: Colors.light.warning,
  error: Colors.light.error,
  info: Colors.light.info,
};

const darkColors: ThemeColors = {
  background: Colors.dark.background,
  surface: Colors.dark.surface,
  surfaceElevated: Colors.dark.surfaceElevated ?? '#1C2128',
  border: Colors.dark.border,
  primary: Colors.dark.primary,        // was #708F96 — fixed to brand #708F96
  primaryDark: Colors.dark.primaryDark,
  primaryFill: Colors.dark.primaryFill, // #4F6E75: ~5.5:1 with white text
  secondary: Colors.dark.secondary,
  textPrimary: Colors.dark.textPrimary,
  textSecondary: Colors.dark.textSecondary,
  textTertiary: Colors.dark.textTertiary ?? Colors.dark.textSecondary,
  textInverse: '#0D1117',
  success: Colors.dark.success,
  warning: Colors.dark.warning,
  error: Colors.dark.error,
  info: Colors.dark.info,
};

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

const THEME_KEY = '@autopilot_theme';

// Dark stays the default so nothing changes until the user picks another option.
const DEFAULT_PREFERENCE: ThemePreference = 'dark';

function isPreference(v: unknown): v is ThemePreference {
  return v === 'dark' || v === 'light' || v === 'system';
}

/** Read synchronously from MMKV when available so the first frame already has the right theme. */
function readStoredPreference(): ThemePreference | null {
  try {
    if (isMMKVAvailable) {
      const v = mmkvStorage.getString(THEME_KEY);
      return isPreference(v) ? v : null;
    }
  } catch {}
  return null;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>(
    () => readStoredPreference() ?? DEFAULT_PREFERENCE,
  );

  // AsyncStorage fallback (no MMKV, e.g. Expo Go): load once after mount.
  useEffect(() => {
    if (isMMKVAvailable) return;
    AsyncStorage.getItem(THEME_KEY)
      .then((v) => { if (isPreference(v)) setPreferenceState(v); })
      .catch(() => {});
  }, []);

  const setPreference = useCallback((pref: ThemePreference) => {
    setPreferenceState(pref);
    AsyncStorage.setItem(THEME_KEY, pref).catch(() => {});
  }, []);

  // Owner 2026-11-20: one light look across the app (the redesigned Ops screens are light-only and
  // mixing them with dark screens looked broken). The saved preference is kept, so turning dark
  // mode back on later is a one-line change: set APP_FORCE_LIGHT to false.
  const APP_FORCE_LIGHT = true;
  const theme: Theme = APP_FORCE_LIGHT
    ? 'light'
    : preference === 'system' ? (systemScheme === 'light' ? 'light' : 'dark') : preference;
  const isDark = theme === 'dark';

  const toggleTheme = useCallback(() => {
    setPreference(isDark ? 'light' : 'dark');
  }, [isDark, setPreference]);

  const value = useMemo(
    () => ({ theme, toggleTheme, isDark, colors: isDark ? darkColors : lightColors, preference, setPreference }),
    [theme, toggleTheme, isDark, preference, setPreference],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/**
 * Forces the light palette for a subtree without touching the user's saved preference. Used by the Ops screens
 * (light-only design) when they reuse shared components that read useTheme(), e.g. the HR discussion.
 */
export function LightThemeScope({ children }: { children: React.ReactNode }) {
  const parent = useContext(ThemeContext);
  const value = useMemo(
    () => (parent ? { ...parent, theme: 'light' as Theme, isDark: false, colors: lightColors } : undefined),
    [parent],
  );
  if (!value) return <>{children}</>;
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
}

export { lightColors, darkColors };
