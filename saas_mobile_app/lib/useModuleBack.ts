/**
 * Back from a module's main screen (ticket list, checklists, material requests, stock …).
 *
 * Owner 2026-11-20: "coming back from tickets, Back opened checklists". The property Stack can
 * hold an older module screen under the current one (a notification / deep link pushed one
 * module on top of another, or a module was opened from inside another module's root). Back from a
 * module's main screen must not walk into that other module:
 *  - the screen below is the main screen of a DIFFERENT module → go Home
 *    (ops / property-admin home = /super-admin; others = the property dashboard if it is in the
 *    stack, else the screen before the property);
 *  - otherwise normal Back; with nothing to go back to → Home.
 * Detail screens (a ticket, a request) keep normal Back, so "ticket → its material requests → Back"
 * still returns to the ticket.
 *
 * Used for the on-screen back arrow and the Android back key (registered while the screen is
 * focused; screens that handle Back themselves, e.g. a running checklist, register later and win).
 */
import { useCallback } from 'react';
import { BackHandler } from 'react-native';
import { useFocusEffect, useNavigation, useRouter } from 'expo-router';
import { useAuth } from '@/hooks/useAuth';
import { isOpsHomeRole, isPropertyAdminHome } from '@/hooks/useOpsDashboard';

const HOME_ROUTES = ['index', 'dashboard/index', 'security/index'];
const isModuleRoot = (n?: string) => !!n && (n === 'index' || n.endsWith('/index') || !n.includes('/'));
const moduleOf = (n: string) => n.split('/')[0];

export function useModuleBack({ hardwareBack = true }: { hardwareBack?: boolean } = {}) {
  const router = useRouter();
  const navigation = useNavigation<any>();
  const { membership } = useAuth();
  const opsHome = isOpsHomeRole(membership) || isPropertyAdminHome(membership);

  const goHome = useCallback(() => {
    if (opsHome) {
      if (router.canDismiss()) router.dismissTo('/super-admin' as any);
      else router.replace('/super-admin' as any);
      return;
    }
    const st = navigation?.getState?.();
    const homeIdx = st?.routes?.findIndex((r: any) => HOME_ROUTES.includes(r.name)) ?? -1;
    if (st && homeIdx >= 0 && homeIdx < st.index) router.dismiss(st.index - homeIdx);
    else if (navigation?.getParent?.()?.canGoBack?.()) navigation.getParent().goBack();
    else router.back();
  }, [opsHome, router, navigation]);

  const back = useCallback(() => {
    const st = navigation?.getState?.();
    const cur = st?.routes?.[st.index]?.name as string | undefined;
    const prev = st?.routes?.[st.index - 1]?.name as string | undefined;
    if (cur && prev && isModuleRoot(cur) && isModuleRoot(prev) && moduleOf(cur) !== moduleOf(prev) && !HOME_ROUTES.includes(prev)) {
      goHome();
      return;
    }
    if (router.canGoBack()) router.back();
    else goHome();
  }, [navigation, router, goHome]);

  // A screen embedded in another (e.g. the ticket list inside the Ops home) must not take the back button.
  useFocusEffect(
    useCallback(() => {
      if (!hardwareBack) return undefined;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        back();
        return true;
      });
      return () => sub.remove();
    }, [back, hardwareBack]),
  );

  return back;
}
