/**
 * Navigation drawer for the org-wide (top-level) stacks: /hr, /tasks, /meetings, /book-room.
 *
 * These stacks live outside /property/[propertyId], whose dashboards are where GlobalNavigationDrawer is
 * normally mounted. HR users usually hold no property membership and land on /hr (app/index.tsx), so
 * without this they had no menu at all. Wrap a top-level layout's <Stack> in <OrgDrawerHost>:
 *
 *   return <OrgDrawerHost><Stack screenOptions={screenOptions} /></OrgDrawerHost>;
 *
 * Floating menu button: shown only to HR users (hasHrNavRole — HR ORGANIZATION role) on the stack's
 * menu-level screens (HR OPERATIONS destinations — not detail / create screens, which keep their back button).
 * Other roles keep the screens exactly as before (no floating button); the drawer itself stays mounted for
 * everyone so useOrgDrawer().open() works from any screen's own header.
 *
 * Screen API (all no-ops outside an OrgDrawerHost):
 *  - useOrgDrawer().open()                  open the drawer, e.g. from a header menu button.
 *  - useOrgDrawerHeaderMenu(enabled = true) the screen renders its OWN menu button (calling open()); while the
 *                                           screen is focused and `enabled`, the floating button is hidden so it
 *                                           never covers the screen's content (e.g. Admin Config's Discard / Save
 *                                           bar, the last list cards).
 *  - useOrgDrawerUnsavedChanges(dirty, msg) the screen has unsaved edits; Sign Out from the drawer asks
 *                                           "Discard unsaved changes?" first. (Drawer navigation uses replace for
 *                                           HR destinations, which already fires the screen's own beforeRemove
 *                                           guard, so this hook is only needed for Sign Out.)
 *  - ORG_DRAWER_FAB_CLEARANCE               bottom padding a screen that keeps the floating button should add to
 *                                           its scroll content so the last item can scroll clear of the button.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/context';
import { useAuth } from '@/hooks/useAuth';
import GlobalNavigationDrawer from '@/components/shared/GlobalNavigationDrawer';
import { hasHrNavRole, isHrMenuLevelPath } from '@/utils/roleNavFilter';

const FAB_SIZE = 48;
const FAB_GAP = 20;
/** Scroll-content bottom padding (plus the safe-area inset) that keeps the last item clear of the floating button. */
export const ORG_DRAWER_FAB_CLEARANCE = FAB_SIZE + FAB_GAP + 16;

type UnsavedEntry = { dirty: boolean; message?: string };

type OrgDrawerContextValue = {
  open: () => void;
  /** Internal: a focused screen shows its own menu button (see useOrgDrawerHeaderMenu). */
  setHeaderMenu: (token: object, active: boolean) => void;
  /** Internal: a mounted screen reports unsaved changes (see useOrgDrawerUnsavedChanges). */
  setUnsaved: (token: object, entry: UnsavedEntry | null) => void;
};
const OrgDrawerContext = createContext<OrgDrawerContextValue | null>(null);

/** Open the org navigation drawer from inside a wrapped stack. No-op outside one. */
export function useOrgDrawer(): { open: () => void } {
  const ctx = useContext(OrgDrawerContext);
  return useMemo(() => ({ open: ctx?.open ?? (() => {}) }), [ctx]);
}

/**
 * Call from a menu-level screen that renders its own header menu button (wired to useOrgDrawer().open()).
 * While the screen is focused and `enabled` is true, the floating menu button is hidden.
 * Example (app/hr/index.tsx shows "menu" only when it cannot go back): useOrgDrawerHeaderMenu(!router.canGoBack()).
 */
export function useOrgDrawerHeaderMenu(enabled: boolean = true): void {
  const ctx = useContext(OrgDrawerContext);
  const token = useRef({}).current;
  const setHeaderMenu = ctx?.setHeaderMenu;
  useFocusEffect(
    useCallback(() => {
      if (!setHeaderMenu) return undefined;
      setHeaderMenu(token, enabled);
      return () => setHeaderMenu(token, false);
    }, [setHeaderMenu, token, enabled]),
  );
}

/** Report unsaved edits so Sign Out from the drawer asks before discarding them. */
export function useOrgDrawerUnsavedChanges(dirty: boolean, message?: string): void {
  const ctx = useContext(OrgDrawerContext);
  const token = useRef({}).current;
  const setUnsaved = ctx?.setUnsaved;
  useEffect(() => {
    if (!setUnsaved) return undefined;
    setUnsaved(token, { dirty, message });
    return () => setUnsaved(token, null);
  }, [setUnsaved, token, dirty, message]);
}

/** @deprecated use isHrMenuLevelPath from utils/roleNavFilter. */
export const isMenuLevelPath = isHrMenuLevelPath;

export default function OrgDrawerHost({ children }: { children: React.ReactNode }) {
  const [visible, setVisible] = useState(false);
  const [headerMenuTokens, setHeaderMenuTokens] = useState<ReadonlySet<object>>(() => new Set());
  const unsavedRef = useRef<Map<object, UnsavedEntry>>(new Map());
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { membership } = useAuth();

  const open = useCallback(() => setVisible(true), []);
  const setHeaderMenu = useCallback((token: object, active: boolean) => {
    setHeaderMenuTokens((prev) => {
      if (prev.has(token) === active) return prev;
      const next = new Set(prev);
      if (active) next.add(token);
      else next.delete(token);
      return next;
    });
  }, []);
  const setUnsaved = useCallback((token: object, entry: UnsavedEntry | null) => {
    if (entry) unsavedRef.current.set(token, entry);
    else unsavedRef.current.delete(token);
  }, []);
  const value = useMemo(() => ({ open, setHeaderMenu, setUnsaved }), [open, setHeaderMenu, setUnsaved]);

  /** Resolves true when it is fine to leave (nothing unsaved, or the user chose Discard). */
  const confirmLeave = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        const dirty = [...unsavedRef.current.values()].find((e) => e.dirty);
        if (!dirty) {
          resolve(true);
          return;
        }
        Alert.alert(
          'Discard unsaved changes?',
          dirty.message || 'You have changes that are not saved.',
          [
            { text: 'Keep editing', style: 'cancel', onPress: () => resolve(false) },
            { text: 'Discard', style: 'destructive', onPress: () => resolve(true) },
          ],
          { cancelable: true, onDismiss: () => resolve(false) },
        );
      }),
    [],
  );

  // HR ORGANIZATION role only (same rule as the /hr landing and the drawer's HR menu).
  const isHrUser = hasHrNavRole(membership);
  const showButton = isHrUser && isHrMenuLevelPath(pathname) && headerMenuTokens.size === 0;

  return (
    <OrgDrawerContext.Provider value={value}>
      <View style={styles.fill}>
        {children}
        {showButton && (
          <TouchableOpacity
            onPress={open}
            accessibilityRole="button"
            accessibilityLabel="Open navigation menu"
            hitSlop={8}
            style={[
              styles.menuBtn,
              {
                bottom: insets.bottom + FAB_GAP,
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.border,
              },
            ]}
          >
            <Ionicons name="menu" size={22} color={colors.textPrimary} />
          </TouchableOpacity>
        )}
      </View>
      {/* No propertyId: the drawer resolves the user's org-level menu (HR OPERATIONS for HR roles). */}
      <GlobalNavigationDrawer visible={visible} onClose={() => setVisible(false)} confirmLeave={confirmLeave} />
    </OrgDrawerContext.Provider>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  menuBtn: {
    position: 'absolute',
    left: 16,
    width: FAB_SIZE,
    height: FAB_SIZE,
    borderRadius: FAB_SIZE / 2,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
});
