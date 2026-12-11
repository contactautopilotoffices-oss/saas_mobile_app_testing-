/**
 * Floating bottom nav (00_05): icon + label, items by role (owner 2026-11-23: "nav bar as per role;
 * scanner is not needed"):
 *  - property admin:          Home · Tickets · Approvals · Checklists · More
 *  - org / ops super admin:   Home · Tickets · Properties · Approvals · More
 * Scan stays on the field roles' bar (components/shared/GlobalBottomNav) and inside Checklists.
 * Dark teal bar with light icons and a white pill on the active tab (the white bar blended into the page).
 */
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { House, Ticket, Building2, Menu, ClipboardCheck, ListChecks } from 'lucide-react-native';
import { OC, OF, shadowFloat } from './theme';
import Tap from '@/components/ui/Tap';
import { useAuth } from '@/hooks/useAuth';
import { isPropertyAdminHome } from '@/hooks/useOpsDashboard';

export type OpsTab = 'home' | 'tickets' | 'scan' | 'properties' | 'more' | 'approvals' | 'checklists';

type Item = { key: OpsTab; label: string; Icon: any };
const HOME: Item = { key: 'home', label: 'Home', Icon: House };
const TICKETS: Item = { key: 'tickets', label: 'Tickets', Icon: Ticket };
const APPROVALS: Item = { key: 'approvals', label: 'Approvals', Icon: ClipboardCheck };
const CHECKLISTS: Item = { key: 'checklists', label: 'Checklists', Icon: ListChecks };
const PROPERTIES: Item = { key: 'properties', label: 'Properties', Icon: Building2 };
const MORE: Item = { key: 'more', label: 'More', Icon: Menu };

export const OPS_NAV_HEIGHT = 74;
/** Icons and labels of the tabs that are not selected, on the dark bar. */
const NAV_IDLE = 'rgba(255,255,255,0.82)';

/** The bar's items for the signed-in person. */
export function useOpsNavItems(): Item[] {
  const { membership } = useAuth();
  return isPropertyAdminHome(membership) ? [HOME, TICKETS, APPROVALS, CHECKLISTS, MORE] : [HOME, TICKETS, PROPERTIES, APPROVALS, MORE];
}

/** Approvals waiting, from whatever approvals list is already cached (no request of its own). */
function useCachedApprovalsCount(): number {
  const qc = useQueryClient();
  const entries = qc.getQueriesData({ queryKey: ['ops', 'detail', 'approvals'] }) as [unknown, any][];
  for (const [, d] of entries) {
    const n = Array.isArray(d?.items) ? d.items.length : null;
    if (n != null) return n;
  }
  return 0;
}

export default function OpsBottomNav({ active, onPress, approvalsCount }: { active: OpsTab; onPress: (t: OpsTab) => void; approvalsCount?: number }) {
  const insets = useSafeAreaInsets();
  const items = useOpsNavItems();
  const cached = useCachedApprovalsCount();
  const waiting = approvalsCount ?? cached;
  return (
    <>
    {/* Same backdrop as GlobalBottomNav: keeps rows from showing in the phone's button strip. */}
    <View pointerEvents="none" style={[s.backdrop, { height: insets.bottom + 26 }]} />
    <View pointerEvents="box-none" style={[s.wrap, { bottom: Math.max(insets.bottom, 10) + 6 }]}>
      <View style={s.bar}>
        {items.map(({ key, label, Icon }) => {
          const on = key === active;
          const badge = key === 'approvals' && waiting > 0 ? (waiting > 99 ? '99+' : String(waiting)) : null;
          return (
            <Tap
              key={key}
              onPress={() => onPress(key)}
              style={s.item}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={badge ? `${label}, ${waiting} waiting` : label}
            >
              {/* Mount a fresh white pill when active rather than toggling backgroundColor transparent -> #FFFFFF,
                  which drops borderRadius on Android Fabric and turns switched tabs into sharp squares. */}
              <View style={s.pill}>
                {on ? <View pointerEvents="none" style={s.activePill} /> : null}
                <View style={s.iconWrap}>
                  <Icon size={20} color={on ? OC.navy : NAV_IDLE} strokeWidth={on ? 2.3 : 1.9} />
                  {badge ? (
                    <View style={[s.badge, on && { borderColor: '#FFFFFF' }]}>
                      <Text style={s.badgeText}>{badge}</Text>
                    </View>
                  ) : null}
                </View>
                <Text style={[s.label, on ? s.labelOn : null]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>
                  {label}
                </Text>
              </View>
            </Tap>
          );
        })}
      </View>
    </View>
    </>
  );
}

const s = StyleSheet.create({
  // zIndex + elevation: on Android elevated cards in the page drew over the bar (it vanished on the ticket list).
  wrap: { position: 'absolute', left: 14, right: 14, zIndex: 100, elevation: 24 },
  backdrop: { position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 99, elevation: 23, backgroundColor: OC.bg },
  bar: { flexDirection: 'row', backgroundColor: OC.navy, borderRadius: 32, paddingVertical: 6, paddingHorizontal: 6, ...shadowFloat },
  item: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  pill: { width: '100%', paddingVertical: 6, paddingHorizontal: 2, alignItems: 'center', justifyContent: 'center' },
  activePill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: '#FFFFFF', borderRadius: 26 },
  iconWrap: { width: 28, height: 24, alignItems: 'center', justifyContent: 'center', overflow: 'visible' },
  badge: {
    position: 'absolute',
    top: -5,
    right: -10,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: '#EF4444',
    borderWidth: 1.5,
    borderColor: OC.navy,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontFamily: 'Urbanist-Bold', fontSize: 10, color: '#FFFFFF' },
  label: { fontFamily: OF.body, fontSize: 11, color: NAV_IDLE, marginTop: 2 },
  labelOn: { color: OC.navy, fontFamily: OF.display },
});
