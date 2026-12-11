'use client';

import React, { useState, useMemo, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Image,
  Modal,
  Pressable,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '@/hooks/useAuth';
import SignOutModal from '../ui/SignOutModal';
import FeedbackSheet from '@/components/feedback/FeedbackSheet';
import AnimatedLogo from '@/components/shared/AnimatedLogo';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  runOnJS,
  Easing,
} from 'react-native-reanimated';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';

import { useThemedPalette, createThemedStyles, type ThemedPalette } from '@/components/shared/themedPalette';
import { useShowTasksEntry } from '@/components/tasks/TasksEntryButton';
import { isCreditFreeBookingRole } from '@/services/meetingRoomService';
import {
  isRouteAllowedForRole,
  isHrNavRole,
  hasHrNavRole,
  isHrMenuLevelPath,
  HR_WORKSPACE_ROUTES,
  isTechRole,
  isItRole,
  isDesignRole,
} from '@/utils/roleNavFilter';
import { goToLogin } from '@/lib/goToLogin';
const DRAWER_WIDTH = 288;

interface GlobalNavigationDrawerProps {
  visible: boolean;
  onClose: () => void;
  /**
   * The open property. Omit on top-level (org-wide) screens such as /hr, /tasks, /meetings, /book-room
   * (components/hr/nav/OrgDrawerHost): relative property items then use the user's first property, and are
   * hidden when the user has none.
   */
  propertyId?: string;
  /**
   * Asked before Sign Out; resolve false to stay (e.g. the user has unsaved edits and chose "Keep editing").
   * OrgDrawerHost passes one backed by useOrgDrawerUnsavedChanges().
   */
  confirmLeave?: () => Promise<boolean>;
}

interface MenuItem {
  label: string;
  route: string;
  icon: string;
  color?: string;
}

interface MenuSection {
  title: string;
  badge?: { text: string; color: string };
  items: MenuItem[];
  color?: string;
}

export default function GlobalNavigationDrawer({ visible, onClose, propertyId, confirmLeave }: GlobalNavigationDrawerProps) {
  const tp = useThemedPalette();
  const styles = useStyles();
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { signOut, membership } = useAuth();
  const [showSignOut, setShowSignOut] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);

  // Animation
  const translateX = useSharedValue(-DRAWER_WIDTH);
  const backdropOpacity = useSharedValue(0);

  useEffect(() => {
    if (visible) {
      translateX.value = withTiming(0, { duration: 280, easing: Easing.out(Easing.cubic) });
      backdropOpacity.value = withTiming(0.5, { duration: 280 });
    } else {
      translateX.value = withTiming(-DRAWER_WIDTH, { duration: 220, easing: Easing.in(Easing.cubic) });
      backdropOpacity.value = withTiming(0, { duration: 220 });
    }
  }, [visible]);

  const closeDrawer = () => {
    translateX.value = withTiming(-DRAWER_WIDTH, { duration: 220, easing: Easing.in(Easing.cubic) });
    backdropOpacity.value = withTiming(0, { duration: 220 });
    setTimeout(onClose, 230);
  };

  // Swipe gesture to close
  const panGesture = Gesture.Pan()
    .activeOffsetX([-10, 10])
    .onUpdate((e) => {
      // Only allow swiping left (negative translationX)
      if (e.translationX < 0) {
        translateX.value = Math.max(e.translationX, -DRAWER_WIDTH);
        backdropOpacity.value = Math.max(0, 0.5 * (1 + e.translationX / DRAWER_WIDTH));
      }
    })
    .onEnd((e) => {
      // Close if swiped more than 1/3 or velocity is fast enough
      if (e.translationX < -DRAWER_WIDTH / 3 || e.velocityX < -500) {
        translateX.value = withTiming(-DRAWER_WIDTH, { duration: 180 });
        backdropOpacity.value = withTiming(0, { duration: 180 });
        runOnJS(onClose)();
      } else {
        // Snap back open
        translateX.value = withTiming(0, { duration: 180 });
        backdropOpacity.value = withTiming(0.5, { duration: 180 });
      }
    });

  const drawerStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));

  // Property that relative routes resolve against: the open one, else the user's first (top-level screens).
  const hereProperty = propertyId ? membership?.properties?.find((p: any) => p.id === propertyId) : undefined;
  const targetPropertyId: string | undefined = propertyId || membership?.properties?.[0]?.id;

  // Get user role from membership
  const userRole = useMemo(() => {
    // Role at the open property (falls back to the first property / org role), same order as the layout guard.
    const role = hereProperty?.role || membership?.properties?.[0]?.role || membership?.org_role || 'tenant';
    return role.toLowerCase();
  }, [membership, hereProperty]);

  // HR OPERATIONS menu (web DashboardSidebar.tsx:83-97) only for an HR ORGANIZATION role (hasHrNavRole): the HR
  // server grants HR authority from organization memberships only, so a property-level HR role must not get a menu
  // of screens that answer 403. Inside a property where the user holds a different (non-HR) role they keep that
  // property's menu (plus the injected "HR & Grievance" item).
  const isHrMenu =
    hasHrNavRole(membership) && (!hereProperty || !hereProperty.role || isHrNavRole(hereProperty.role));
  const hasProperties = (membership?.properties?.length ?? 0) > 0;

  const navigateTo = (route: string) => {
    closeDrawer();
    // Absolute routes (e.g. the org-wide /tasks) are not under the property.
    const href = route.startsWith('/') ? route : `/property/${targetPropertyId}/${route}`;
    const destPath = href.split('?')[0];
    setTimeout(() => {
      // Already there (and no params to apply): just close.
      if (href === destPath && destPath === pathname) return;
      // Top-level HR destinations from the org drawer (no open property): don't grow the stack on every menu tap.
      // dismissTo pops back to the destination when it is already in history, else replaces the current screen;
      // either way the leaving screen's own beforeRemove guard (e.g. HR Admin Config unsaved edits) still runs.
      if (!propertyId && isHrMenuLevelPath(destPath)) {
        router.dismissTo(href as any);
        return;
      }
      // Property screens / other modules (Properties, Petty Cash) keep history so Back returns here.
      router.push(href as any);
    }, 250);
  };

  // Web FeedbackModal ("Send Feedback & Issue"), offered to every role: close the drawer, then open the sheet
  // once the drawer modal has gone (two modals at once misbehave on iOS).
  const openFeedback = () => {
    closeDrawer();
    setTimeout(() => setShowFeedback(true), 320);
  };

  // Sign Out: unsaved-changes guard first (OrgDrawerHost), then the usual confirm modal.
  const requestSignOut = async () => {
    if (confirmLeave && !(await confirmLeave())) return;
    setShowSignOut(true);
  };

  // Define menu sections based on role - matching web app
  const menuSections = useMemo((): MenuSection[] => {
    // HR (hr, hr_head, hr_manager, hr_ops): web DashboardSidebar.tsx "HR OPERATIONS" (:83-97 items; :202 + :444
    // Petty Cash & Book Meeting Room appended for HR roles), then "SYSTEM & PERSONAL" (:519-600: no "My
    // Grievances" for HR; Settings, Profile). Web shows every item to all four roles: no per-item gate, and
    // CapabilityWrapper is skipped for HR roles (:430). Each item is web's /{org}/hr-tickets?tab=<tab> page.
    // Left out: "Assessments" (tab=assessments, ProctorHub): there is no mobile screen for it.
    if (isHrMenu) {
      const personal: MenuItem[] = [];
      // Users who also hold properties can still switch into one (property selection lists them).
      if (hasProperties) {
        const props = (membership?.properties ?? []).map((p: any) => ({ id: p.id, role: p.role }));
        personal.push({
          label: 'Properties',
          // from=hr: property selection otherwise sends HR users straight back to /hr
          route: `/(auth)/property-selection?from=hr&properties=${encodeURIComponent(JSON.stringify(props))}`,
          icon: 'business-outline',
        });
        // Settings / Profile only exist under a property on mobile; without one they are left out.
        personal.push({ label: 'Settings', route: 'settings', icon: 'settings-outline' });
        personal.push({ label: 'Profile', route: 'profile', icon: 'person-outline' });
      }
      const sections: MenuSection[] = [
        {
          title: 'HR OPERATIONS',
          badge: { text: 'HR', color: '#AA895F' },
          items: [
            { label: 'Requests & Grievances', route: HR_WORKSPACE_ROUTES.requests, icon: 'ticket-outline' },
            { label: 'Notes Tracker', route: HR_WORKSPACE_ROUTES.notes, icon: 'document-text-outline' },
            { label: 'Org Reporting Tree', route: HR_WORKSPACE_ROUTES.orgTree, icon: 'git-network-outline' },
            { label: 'Employee Directory', route: HR_WORKSPACE_ROUTES.directory, icon: 'people-outline' },
            { label: 'Identity Reconciliation', route: HR_WORKSPACE_ROUTES.reconciliation, icon: 'person-circle-outline' },
            { label: 'Admin Config', route: HR_WORKSPACE_ROUTES.admin, icon: 'settings-outline' },
            { label: 'Analytics', route: HR_WORKSPACE_ROUTES.analytics, icon: 'bar-chart-outline' },
            { label: 'Task Manager', route: HR_WORKSPACE_ROUTES.tasks, icon: 'clipboard-outline' },
            // Web tab=meeting_assistant = the HR team's own space (HRTicketsContent.tsx:112)
            { label: 'Meeting Assistant', route: HR_WORKSPACE_ROUTES.meetings, icon: 'mic-outline' },
            // Web PettyCashNavLink (server gate pettyCashCaps); this drawer already shows it to every role.
            { label: 'Petty Cash', route: '/petty-cash', icon: 'wallet-outline' },
            // HR roles are always credit-free bookers (web creditFreeRoles.ts HR_BOOKING_ROLES)
            { label: 'Book Meeting Room', route: HR_WORKSPACE_ROUTES.bookRoom, icon: 'calendar-outline' },
          ],
        },
      ];
      if (personal.length > 0) sections.push({ title: 'SYSTEM & PERSONAL', items: personal });
      return sections;
    }

    // TECH - matches TechDashboard.tsx
    if (isTechRole(userRole)) {
      return [
        {
          title: 'CORE OPERATIONS',
          badge: { text: 'TECH', color: '#06B6D4' },
          items: [
            { label: 'Tech Dashboard', route: 'dashboard', icon: 'grid-outline' },
            { label: 'Requests', route: 'tickets', icon: 'ticket-outline' },
          ],
        },
        {
          title: 'TECH OPERATIONS',
          items: [
            { label: 'Task Manager', route: '/tasks', icon: 'clipboard-outline' },
            { label: 'Meeting Assistant', route: '/meetings', icon: 'mic-outline' },
            { label: 'Asset Register', route: 'assets', icon: 'hardware-chip-outline' },
          ],
        },
        {
          title: 'UTILITIES & MAINTENANCE',
          items: [
            { label: 'Water Logger', route: 'water', icon: 'water-outline' },
            { label: 'Diesel Logger', route: 'diesel', icon: 'flame-outline' },
            { label: 'Electricity', route: 'electricity', icon: 'flash-outline' },
            { label: 'PPM', route: 'ppm', icon: 'calendar-clear-outline' },
            { label: 'Checklists', route: 'checklist', icon: 'clipboard-outline' },
            { label: 'Visitors', route: 'visitors', icon: 'people-outline' },
          ],
        },
        {
          title: 'SYSTEM',
          items: [
            { label: 'Settings', route: 'settings', icon: 'settings-outline' },
            { label: 'Profile', route: 'profile', icon: 'person-outline' },
          ],
        },
      ];
    }

    // IT - matches DepartmentConsole.tsx for IT
    if (isItRole(userRole)) {
      return [
        {
          title: 'IT OPERATIONS',
          badge: { text: 'IT', color: '#3B82F6' },
          items: [
            { label: 'IT Console', route: 'dashboard', icon: 'grid-outline' },
            { label: 'Asset Management', route: 'assets', icon: 'hardware-chip-outline' },
            { label: 'Requests & Support', route: 'tickets', icon: 'ticket-outline' },
          ],
        },
        {
          title: 'COLLABORATION',
          items: [
            { label: 'Book Meeting Room', route: '/book-room', icon: 'calendar-outline' },
            { label: 'Task Manager', route: '/tasks', icon: 'clipboard-outline' },
            { label: 'Grievances & HR', route: '/hr', icon: 'shield-checkmark-outline' },
          ],
        },
        {
          title: 'SYSTEM',
          items: [
            { label: 'Settings', route: 'settings', icon: 'settings-outline' },
            { label: 'Profile', route: 'profile', icon: 'person-outline' },
          ],
        },
      ];
    }

    // DESIGN - matches DepartmentConsole.tsx for Design
    if (isDesignRole(userRole)) {
      return [
        {
          title: 'DESIGN CONSOLE',
          badge: { text: 'DESIGN', color: '#EC4899' },
          items: [
            { label: 'Design Console', route: 'dashboard', icon: 'grid-outline' },
            { label: 'Book Meeting Room', route: '/book-room', icon: 'calendar-outline' },
            { label: 'Requests', route: 'tickets', icon: 'ticket-outline' },
          ],
        },
        {
          title: 'CREATIVE & OPS',
          items: [
            { label: 'Meeting Assistant', route: '/meetings', icon: 'mic-outline' },
            { label: 'Task Manager', route: '/tasks', icon: 'clipboard-outline' },
            { label: 'Grievances & HR', route: '/hr', icon: 'shield-checkmark-outline' },
          ],
        },
        {
          title: 'SYSTEM',
          items: [
            { label: 'Settings', route: 'settings', icon: 'settings-outline' },
            { label: 'Profile', route: 'profile', icon: 'person-outline' },
          ],
        },
      ];
    }

    // TENANT - matches TenantDashboard.tsx
    if (userRole === 'tenant') {
      return [
        {
          title: 'CORE',
          badge: { text: 'CLIENT', color: '#10B981' },
          items: [
            { label: 'Dashboard', route: 'dashboard', icon: 'grid-outline' },
            { label: 'My Requests', route: 'tenant/requests', icon: 'ticket-outline' },
            { label: 'Visitor Management', route: 'visitors', icon: 'people-outline' },
            { label: 'Meeting Rooms', route: 'rooms', icon: 'calendar-outline' },
          ],
        },
        {
          title: 'ACCOUNT',
          items: [
            { label: 'Settings', route: 'settings', icon: 'settings-outline' },
            { label: 'Profile', route: 'profile', icon: 'person-outline' },
          ],
        },
      ];
    }

    // STAFF - matches StaffDashboard.tsx
    if (userRole === 'staff' || userRole === 'maintenance_staff' || userRole === 'mst') {
      return [
        {
          title: userRole === 'staff' ? 'STAFF PORTAL' : 'MAINTENANCE PORTAL',
          items: [
            { label: 'Overview', route: 'dashboard', icon: 'grid-outline' },
            { label: 'Requests', route: 'tickets', icon: 'ticket-outline' },
            { label: 'Visitors', route: 'visitors', icon: 'people-outline' },
            { label: 'Diesel Logger', route: 'diesel', icon: 'flame-outline' },
            { label: 'Electricity Logger', route: 'electricity', icon: 'flash-outline' },
            { label: 'Water Logger', route: 'water', icon: 'water-outline' },
            { label: 'Checklists', route: 'checklist', icon: 'clipboard-outline' },
            // Web 4960b80f: MST and Staff dashboards have a PPM Calendar tab.
            { label: 'PPM Calendar', route: 'ppm', icon: 'calendar-outline' },
            { label: 'Asset Register', route: 'assets', icon: 'hardware-chip-outline' },
            { label: 'Gamification Info', route: 'gamification', icon: 'star-outline' },
          ],
        },
        {
          title: 'ACCOUNT',
          items: [
            { label: 'Settings', route: 'settings', icon: 'settings-outline' },
            { label: 'Profile', route: 'profile', icon: 'person-outline' },
          ],
        },
      ];
    }

    // PROPERTY ADMIN - matches PropertyAdminDashboard.tsx
    if (userRole === 'property_admin' || userRole === 'org_admin' || userRole === 'org_super_admin') {
      return [
        {
          title: 'CORE',
          badge: { text: 'ADMIN', color: '#3B82F6' },
          items: [
            { label: 'Dashboard', route: 'dashboard', icon: 'grid-outline' },
            { label: 'Requests', route: 'tickets', icon: 'ticket-outline' },
            { label: 'Reports', route: 'reports', icon: 'stats-chart-outline' },
          ],
        },
        {
          title: 'MANAGEMENT',
          items: [
            { label: 'User Directory', route: 'users', icon: 'people-outline' },
            { label: 'Visitors', route: 'visitors', icon: 'walk-outline' },
            { label: 'Meeting Rooms', route: 'rooms', icon: 'calendar-outline' },
            { label: 'Diesel Logger', route: 'diesel', icon: 'flame-outline' },
            { label: 'Electricity', route: 'electricity', icon: 'flash-outline' },
            { label: 'Water', route: 'water', icon: 'water-outline' },
            { label: 'Cafeteria', route: 'cafeteria', icon: 'fast-food-outline' },
            { label: 'Stock', route: 'stock', icon: 'cube-outline' },
            { label: 'Procurement', route: 'procurement', icon: 'cart-outline' },
            // Web OrgAdminDashboard: the PO Approvals tab is for the org super admin only (org role, not property role).
            ...(String(membership?.org_role || '').toLowerCase().includes('org_super_admin')
              ? [{ label: 'PO Approvals', route: '/po-approvals', icon: 'checkmark-done-outline' }]
              : []),
            { label: 'Checklists', route: 'checklist', icon: 'clipboard-outline' },
            { label: 'Asset Register', route: 'assets', icon: 'hardware-chip-outline' },
            { label: 'PPM', route: 'ppm', icon: 'calendar-clear-outline' },
            { label: 'Escalation', route: 'escalation', icon: 'git-branch-outline' },
          ],
        },
        {
          title: 'SYSTEM',
          items: [
            { label: 'Settings', route: 'settings', icon: 'settings-outline' },
            { label: 'Profile', route: 'profile', icon: 'person-outline' },
          ],
        },
      ];
    }

    // SECURITY - matches SecurityDashboard.tsx
    if (userRole === 'security' || userRole === 'security_guard') {
      return [
        {
          title: 'SECURITY',
          badge: { text: 'SECURITY', color: '#3B82F6' },
          items: [
            { label: 'Overview', route: 'security', icon: 'shield-outline', color: '#3B82F6' },
            { label: 'Requests', route: 'tickets', icon: 'ticket-outline' },
            { label: 'Check In / Out', route: 'visitors', icon: 'log-in-outline', color: '#10B981' },
            { label: 'Visitor Registry', route: 'visitors', icon: 'people-outline' },
            { label: 'Diesel Logger', route: 'diesel', icon: 'flame-outline' },
            { label: 'Water', route: 'water', icon: 'water-outline' },
            { label: 'Checklists', route: 'checklist', icon: 'clipboard-outline' },
          ],
        },
        {
          title: 'SYSTEM',
          items: [
            { label: 'Settings', route: 'settings', icon: 'settings-outline' },
            { label: 'Profile', route: 'profile', icon: 'person-outline' },
          ],
        },
      ];
    }

    // SUPER TENANT - matches SuperTenantDashboard.tsx
    if (userRole === 'super_tenant') {
      return [
        {
          title: 'CORE',
          badge: { text: 'SUPER CLIENT', color: '#8B5CF6' },
          items: [
            { label: 'Dashboard', route: 'dashboard', icon: 'grid-outline' },
            { label: 'My Requests', route: 'tenant/requests', icon: 'ticket-outline' },
          ],
        },
        {
          title: 'SERVICES',
          items: [
            { label: 'Visitor Management', route: 'visitors', icon: 'people-outline' },
            { label: 'Meeting Rooms', route: 'rooms', icon: 'calendar-outline' },
          ],
        },
        {
          title: 'ACCOUNT',
          items: [
            { label: 'Settings', route: 'settings', icon: 'settings-outline' },
            { label: 'Profile', route: 'profile', icon: 'person-outline' },
          ],
        },
      ];
    }

    // MASTER ADMIN
    if (userRole === 'master_admin') {
      return [
        {
          title: 'ADMIN',
          badge: { text: 'MASTER ADMIN', color: '#EF4444' },
          items: [
            { label: 'Dashboard', route: 'dashboard', icon: 'grid-outline' },
            { label: 'All Requests', route: 'tickets', icon: 'ticket-outline' },
          ],
        },
        {
          title: 'MANAGEMENT',
          items: [
            { label: 'User Directory', route: 'users', icon: 'people-outline' },
            { label: 'Visitors', route: 'visitors', icon: 'walk-outline' },
            { label: 'Diesel Logger', route: 'diesel', icon: 'flame-outline', color: '#F97316' },
            { label: 'Electricity', route: 'electricity', icon: 'flash-outline' },
            { label: 'Water', route: 'water', icon: 'water-outline' },
            { label: 'Cafeteria', route: 'cafeteria', icon: 'fast-food-outline' },
            { label: 'Stock', route: 'stock', icon: 'cube-outline' },
            { label: 'Procurement', route: 'procurement', icon: 'cart-outline' },
            { label: 'Asset Register', route: 'assets', icon: 'hardware-chip-outline' },
            { label: 'Escalation', route: 'escalation', icon: 'git-branch-outline' },
          ],
        },
        {
          title: 'SYSTEM',
          items: [
            { label: 'Settings', route: 'settings', icon: 'settings-outline' },
            { label: 'Profile', route: 'profile', icon: 'person-outline' },
          ],
        },
      ];
    }

    // DEFAULT - Fallback for unknown roles
    return [
      {
        title: 'NAVIGATION',
        items: [
          { label: 'Dashboard', route: 'dashboard', icon: 'grid-outline' },
          { label: 'Requests', route: 'tickets', icon: 'ticket-outline' },
          { label: 'Visitors', route: 'visitors', icon: 'walk-outline' },
          { label: 'Settings', route: 'settings', icon: 'settings-outline' },
        ],
      },
    ];
  }, [userRole, isHrMenu, hasProperties, membership]);

  // Task Manager & HR: inject org-wide items
  const showTasks = useShowTasksEntry();
  const withTasks = useMemo((): MenuSection[] => {
    // The HR menu already lists its org-wide items in web's order.
    if (menuSections.length === 0 || isHrMenu) return menuSections;
    const [first, ...rest] = menuSections;
    const items = [...first.items];
    const at = items.findIndex((i) => i.route === 'tickets' || i.route === 'tenant/requests');
    let injectIndex = at === -1 ? Math.min(1, items.length) : at + 1;

    if (showTasks && !items.some((i) => i.route === '/tasks')) {
      items.splice(injectIndex, 0, { label: 'Tasks', route: '/tasks', icon: 'checkbox-outline' });
      injectIndex += 1;
    }

    if (!items.some((i) => i.route === '/hr')) {
      items.splice(injectIndex, 0, { label: 'HR & Grievance', route: '/hr', icon: 'shield-checkmark-outline' });
      injectIndex += 1;
    }

    if (!items.some((i) => i.route === '/meetings')) {
      items.splice(injectIndex, 0, { label: 'Meeting Assistant', route: '/meetings', icon: 'mic-outline' });
      injectIndex += 1;
    }

    if (!items.some((i) => i.route === '/petty-cash')) {
      items.splice(injectIndex, 0, { label: 'Petty Cash Wallet', route: '/petty-cash', icon: 'wallet-outline' });
    }

    return [{ ...first, items }, ...rest];
  }, [menuSections, showTasks, isHrMenu]);

  // HR and CRM teams book meeting rooms across the org's properties, without credits (web DashboardSidebar
  // "Book Meeting Room": same role test on the user's role or org role). Goes in the last (system) section.
  const showBookRoom = isCreditFreeBookingRole(userRole) || isCreditFreeBookingRole(membership?.org_role);
  const sections = useMemo((): MenuSection[] => {
    let base = withTasks;
    if (showBookRoom && base.length > 0 && !base.some((s) => s.items.some((i) => i.route === '/book-room'))) {
      const lastIndex = base.length - 1;
      const last = base[lastIndex];
      const items = [{ label: 'Book Meeting Room', route: '/book-room', icon: 'calendar-outline' }, ...last.items];
      base = [...base.slice(0, lastIndex), { ...last, items }];
    }
    // Hide screens the property layout guard would bounce for this role (utils/roleNavFilter), and
    // property screens when there is no property to open them in (top-level screens, no membership).
    return base
      .map((s) => ({
        ...s,
        items: s.items.filter((i) =>
          i.route.startsWith('/') ? true : !!targetPropertyId && isRouteAllowedForRole(i.route, userRole),
        ),
      }))
      .filter((s) => s.items.length > 0);
  }, [withTasks, showBookRoom, userRole, targetPropertyId]);

  // Lives outside the drawer so it stays mounted after the drawer closes.
  const feedbackSheet = (
    <FeedbackSheet visible={showFeedback} onClose={() => setShowFeedback(false)} propertyId={targetPropertyId} />
  );

  if (!visible) return feedbackSheet;

  return (
    <>
      <Modal visible={visible} transparent animationType="none" onRequestClose={closeDrawer} statusBarTranslucent>
        <GestureHandlerRootView style={{ flex: 1 }}>
          <View style={styles.container}>
            {/* Backdrop - tap to close */}
            <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#000' }, backdropStyle]}>
              <Pressable style={StyleSheet.absoluteFill} onPress={closeDrawer} />
            </Animated.View>

            {/* Drawer Panel with swipe gesture */}
            <GestureDetector gesture={panGesture}>
              <Animated.View style={[styles.drawerPanel, { paddingTop: insets.top + 16 }, drawerStyle]}>
                {/* Header */}
                <View style={styles.drawerHeader}>
                  <View style={styles.drawerLogoContainer}>
                    <AnimatedLogo size="lg" />
                  </View>
                  <TouchableOpacity onPress={closeDrawer} style={styles.drawerCloseBtn}>
                    <Ionicons name="close" size={24} color={tp.text} />
                  </TouchableOpacity>
                </View>

                <ScrollView showsVerticalScrollIndicator={false}>
                  {sections.map((section, sectionIndex) => (
                    <View key={section.title} style={sectionIndex > 0 ? styles.sectionContainer : undefined}>
                      {/* Section Header */}
                      <View style={styles.sectionHeader}>
                        {section.badge && (
                          <View style={[styles.roleBadge, { backgroundColor: section.badge.color + '20' }]}>
                            <Text style={[styles.roleBadgeText, { color: section.badge.color }]}>
                              {section.badge.text}
                            </Text>
                          </View>
                        )}
                        <Text style={[styles.sectionTitle, section.color && { color: section.color }]}>
                          {section.title}
                        </Text>
                      </View>

                      {/* Section Items */}
                      {section.items.map((item) => (
                        <TouchableOpacity
                          key={item.route + item.label}
                          style={styles.menuItem}
                          onPress={() => navigateTo(item.route)}
                        >
                          <View style={styles.menuItemContent}>
                            <Ionicons
                              name={item.icon as any}
                              size={20}
                              color={item.color || tp.icon(0.6)}
                            />
                            <Text style={[styles.menuItemLabel, item.color && { color: item.color }]}>
                              {item.label}
                            </Text>
                          </View>
                          <Ionicons name="chevron-forward" size={16} color={tp.icon(0.3)} />
                        </TouchableOpacity>
                      ))}
                    </View>
                  ))}

                  {/* Report a bug (every role) */}
                  <TouchableOpacity style={[styles.menuItem, styles.feedbackItem]} onPress={openFeedback}>
                    <View style={styles.menuItemContent}>
                      <Ionicons name="bug-outline" size={20} color={tp.icon(0.6)} />
                      <Text style={styles.menuItemLabel}>Report a bug</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={tp.icon(0.3)} />
                  </TouchableOpacity>

                  {/* Sign Out */}
                  <TouchableOpacity
                    style={styles.signOutBtn}
                    onPress={requestSignOut}
                  >
                    <Ionicons name="log-out-outline" size={20} color="#EF4444" />
                    <Text style={styles.signOutText}>Sign Out</Text>
                  </TouchableOpacity>
                </ScrollView>
              </Animated.View>
            </GestureDetector>
          </View>
        </GestureHandlerRootView>
      </Modal>

      {feedbackSheet}

      <SignOutModal
        visible={showSignOut}
        onClose={() => setShowSignOut(false)}
        onSignOut={async () => {
          setShowSignOut(false);
          onClose();
          // Same flow as Settings (app/property/[propertyId]/settings handleSignOut) and the property sidebar.
          try {
            await signOut();
          } finally {
            goToLogin();
          }
        }}
      />
    </>
  );
}

const makeStyles = (tp: ThemedPalette) => StyleSheet.create({
  container: { flex: 1, flexDirection: 'row' },
  drawerPanel: {
    width: DRAWER_WIDTH,
    height: '100%',
    backgroundColor: tp.surface('#0B0B0F'),
    borderRightWidth: 1,
    borderRightColor: tp.line(0.08),
    paddingHorizontal: 14,
  },
  drawerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 24,
    marginTop: 8,
    paddingTop: 16,
    paddingBottom: 12,
  },
  drawerLogoContainer: {
    flex: 1,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  drawerLogo: {
    width: 130,
    height: 36,
    resizeMode: 'contain',
    // Bright appearance on dark background
    shadowColor: '#FFFFFF',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.2,
    shadowRadius: 10,
    elevation: 4,
  },
  drawerCloseBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: tp.fill(0.05),
    justifyContent: 'center',
    alignItems: 'center'
  },
  sectionContainer: { marginTop: 24 },
  sectionHeader: { marginBottom: 8, paddingHorizontal: 8 },
  roleBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    alignSelf: 'flex-start',
    marginBottom: 8
  },
  roleBadgeText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    letterSpacing: 1.5
  },
  sectionTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    color: tp.ink(0.35),
    letterSpacing: 1.5
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 8,
    borderRadius: 12,
    marginBottom: 2,
  },
  menuItemContent: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  menuItemLabel: { fontFamily: 'Urbanist-Medium', fontSize: 15, color: tp.text },
  feedbackItem: { marginTop: 24 },
  signOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 32,
    marginBottom: 40,
    paddingVertical: 14,
    paddingHorizontal: 8,
    borderTopWidth: 1,
    borderTopColor: tp.line(0.1),
  },
  signOutText: { color: '#EF4444', fontFamily: 'Urbanist-SemiBold', fontSize: 15 },
});
const useStyles = createThemedStyles(makeStyles);
