/**
 * Client (tenant) bottom nav: Dashboard · Requests · Rooms · Community.
 * Owner 2026-12-08: same look as the ops super admin bar (components/ops/OpsBottomNav), UI only, so the tabs and
 * routes are unchanged: dark navy floating bar, light icons, a white pill behind the active tab, and the page-coloured
 * backdrop under it so rows never show through the phone's button strip.
 */
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams, usePathname } from 'expo-router';
import { LayoutGrid, Ticket, DoorOpen, MessagesSquare } from 'lucide-react-native';
import { OC, OF, shadowFloat } from '@/components/ops/theme';
import Tap from '@/components/ui/Tap';

type NavId = 'home' | 'tickets' | 'rooms' | 'communities';

const navItems: { id: NavId; label: string; Icon: any }[] = [
  { id: 'home', label: 'Dashboard', Icon: LayoutGrid },
  { id: 'tickets', label: 'Requests', Icon: Ticket },
  { id: 'rooms', label: 'Rooms', Icon: DoorOpen },
  { id: 'communities', label: 'Community', Icon: MessagesSquare },
];

/** Icons and labels of the tabs that are not selected, on the dark bar (same as OpsBottomNav). */
const NAV_IDLE = 'rgba(255,255,255,0.82)';

export default function TenantBottomNav() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const { propertyId } = useLocalSearchParams<{ propertyId: string }>();

  const activeId: NavId = (() => {
    if (!pathname) return 'home';
    const parts = pathname.split('/').filter(Boolean);
    const last = parts[parts.length - 1] ?? '';
    if (last === 'requests') return 'tickets';
    if (last === 'rooms') return 'rooms';
    if (last === 'communities') return 'communities';
    return 'home';
  })();

  const handlePress = (id: NavId) => {
    if (!propertyId) return;
    switch (id) {
      case 'home':
        router.navigate(`/property/${propertyId}/tenant` as any);
        break;
      case 'tickets':
        router.navigate(`/property/${propertyId}/tenant/requests` as any);
        break;
      case 'rooms':
        router.navigate(`/property/${propertyId}/rooms` as any);
        break;
      case 'communities':
        router.navigate(`/property/${propertyId}/tenant/communities` as any);
        break;
    }
  };

  // Same rule as GlobalBottomNav: full-screen forms own the bottom of the screen for their Save button, and a
  // ticket's own page owns its bottom bar / chat composer. Without this the tenant bar sat over the ticket's
  // attachments and chat box.
  if (/\/(new|create|edit|add-[a-z-]+)\/?$/.test(pathname ?? '')) return null;
  if (/\/tickets\/(?!index\/?$)[^/]+\/?$/.test(pathname ?? '')) return null;

  return (
    <>
      <View pointerEvents="none" style={[s.backdrop, { height: insets.bottom + 26 }]} />
      <View pointerEvents="box-none" style={[s.wrap, { bottom: Math.max(insets.bottom, 10) + 6 }]}>
        <View style={s.bar}>
          {navItems.map(({ id, label, Icon }) => {
            const on = activeId === id;
            return (
              <Tap
                key={id}
                onPress={() => handlePress(id)}
                style={s.item}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                accessibilityLabel={label}
              >
                {/* A fresh white pill is mounted for the active tab (toggling backgroundColor drops borderRadius on Android Fabric). */}
                <View style={s.pill}>
                  {on ? <View pointerEvents="none" style={s.activePill} /> : null}
                  <View style={s.iconWrap}>
                    <Icon size={20} color={on ? OC.navy : NAV_IDLE} strokeWidth={on ? 2.3 : 1.9} />
                  </View>
                  <Text style={[s.label, on ? s.labelOn : null]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85} maxFontSizeMultiplier={1.15}>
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
  wrap: { position: 'absolute', left: 14, right: 14, zIndex: 1000, elevation: 24 },
  backdrop: { position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 999, elevation: 23, backgroundColor: OC.bg },
  bar: { flexDirection: 'row', backgroundColor: OC.navy, borderRadius: 32, paddingVertical: 6, paddingHorizontal: 6, ...shadowFloat },
  item: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  pill: { width: '100%', paddingVertical: 6, paddingHorizontal: 2, alignItems: 'center', justifyContent: 'center' },
  activePill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: '#FFFFFF', borderRadius: 26 },
  iconWrap: { width: 28, height: 24, alignItems: 'center', justifyContent: 'center' },
  label: { fontFamily: OF.body, fontSize: 11, color: NAV_IDLE, marginTop: 2 },
  labelOn: { color: OC.navy, fontFamily: OF.display },
});
