/**
 * Header "menu" button for HR menu-level screens (directory, reconciliation, org tree, notes, analytics, admin).
 * Opens the org navigation drawer and, while the screen is focused, hides the floating menu button
 * (components/hr/nav/OrgDrawerHost) so it never covers the screen's own content (Discard bar, last rows).
 *
 *   <HRHeaderMenuButton />
 */
import React from 'react';
import { useTheme } from '@/context';
import IconButton from '@/components/ui/IconButton';
import { useOrgDrawer, useOrgDrawerHeaderMenu } from '@/components/hr/nav/OrgDrawerHost';

export default function HRHeaderMenuButton() {
  const { colors } = useTheme();
  const { open } = useOrgDrawer();
  useOrgDrawerHeaderMenu();
  return <IconButton icon="menu" accessibilityLabel="Open menu" onPress={open} color={colors.textPrimary} />;
}

/** Back with no history (deep link / cold start) lands on the HR list instead of doing nothing. */
export function hrBackOrHome(router: { canGoBack: () => boolean; back: () => void; replace: (href: never) => void }) {
  if (router.canGoBack()) router.back();
  else router.replace('/hr' as never);
}
