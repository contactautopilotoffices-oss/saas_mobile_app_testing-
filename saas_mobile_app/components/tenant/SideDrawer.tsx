/**
 * Tenant sidebar that follows the finger (owner 2026-12-14: "make sidebar UI better, it should move with
 * finger sliding movement").
 *
 *  - Opens from the menu button, or by swiping in from the left screen edge (<SideDrawerEdge/> on the page).
 *  - While the finger moves, the panel and the dimmed backdrop track it 1:1; on release it settles open or
 *    closed from the position and the flick speed. Drag it left (anywhere on the panel) or tap the
 *    backdrop to close; Android back closes too.
 *  - Look: navy header with the person's initials, name and building; links grouped by section with icon
 *    tiles; the current page highlighted; Sign out and the app version at the bottom.
 *
 * Built on a transparent Modal so it covers the bottom bar; one shared value (`x`, 0 = closed, W = open)
 * drives both the edge swipe on the page and the panel inside the Modal.
 */
import React, { useCallback, useMemo, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronRight, LogOut, X } from 'lucide-react-native';
import { OC, OF } from '@/components/ops/theme';
import { haptics } from '@/lib/haptics';

export type DrawerItem = { label: string; route: string; icon: any; section: string };

const SETTLE = { duration: 240, easing: Easing.out(Easing.cubic) };

export function useSideDrawer() {
  const { width } = useWindowDimensions();
  const W = Math.min(330, Math.round(width * 0.84));
  const x = useSharedValue(0);
  const [visible, setVisible] = useState(false);

  const open = useCallback(() => {
    setVisible(true);
    x.value = withTiming(W, SETTLE);
  }, [W, x]);

  const hide = useCallback(() => setVisible(false), []);
  const close = useCallback(
    (after?: () => void) => {
      x.value = withTiming(0, SETTLE, (done) => {
        if (done) {
          runOnJS(hide)();
          if (after) runOnJS(after)();
        }
      });
    },
    [hide, x],
  );

  // Swipe in from the left edge of the page.
  const edge = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX(8)
        .failOffsetY([-14, 14])
        .onStart(() => {
          runOnJS(setVisible)(true);
        })
        .onUpdate((e) => {
          x.value = Math.max(0, Math.min(W, e.translationX));
        })
        .onEnd((e) => {
          const openIt = e.velocityX > 500 || (e.velocityX > -300 && x.value > W * 0.35);
          if (openIt) x.value = withTiming(W, SETTLE);
          else
            x.value = withTiming(0, SETTLE, (done) => {
              if (done) runOnJS(setVisible)(false);
            });
        }),
    [W, x],
  );

  return { W, x, visible, open, close, edge };
}

/** Invisible strip on the page's left edge that pulls the sidebar out with the finger. */
export function SideDrawerEdge({ gesture }: { gesture: ReturnType<typeof Gesture.Pan> }) {
  return (
    <GestureDetector gesture={gesture}>
      <View style={st.edge} collapsable={false} />
    </GestureDetector>
  );
}

export function SideDrawer({
  drawer,
  items,
  activeRoute,
  name,
  initials,
  place,
  version,
  onNavigate,
  onSignOut,
}: {
  drawer: ReturnType<typeof useSideDrawer>;
  items: DrawerItem[];
  activeRoute: string;
  name: string;
  initials: string;
  place: string;
  version?: string;
  onNavigate: (item: DrawerItem) => void;
  onSignOut: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { W, x, visible, close } = drawer;
  const startX = useSharedValue(0);
  // A drag that starts on a link must not end as a tap on it (seen on the phone 2026-12-14).
  const lastDrag = React.useRef(0);
  const markDrag = useCallback(() => {
    lastDrag.current = Date.now();
  }, []);

  // Drag the open panel (or the backdrop) left to close; it follows the finger.
  const drag = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-10, 10])
        .failOffsetY([-14, 14])
        .onStart(() => {
          startX.value = x.value;
          runOnJS(markDrag)();
        })
        .onUpdate((e) => {
          x.value = Math.max(0, Math.min(W, startX.value + e.translationX));
        })
        .onEnd((e) => {
          runOnJS(markDrag)();
          const shut = e.velocityX < -500 || (e.velocityX < 300 && x.value < W * 0.6);
          if (shut) runOnJS(close)();
          else x.value = withTiming(W, SETTLE);
        }),
    [W, close, markDrag, startX, x],
  );

  const panelStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.value - W }] }));
  const backdropStyle = useAnimatedStyle(() => ({
    opacity: interpolate(x.value, [0, W], [0, 1], Extrapolation.CLAMP),
  }));

  const sections = useMemo(() => {
    const out: { title: string; items: DrawerItem[] }[] = [];
    for (const it of items) {
      const last = out[out.length - 1];
      if (last && last.title === it.section) last.items.push(it);
      else out.push({ title: it.section, items: [it] });
    }
    return out;
  }, [items]);

  const pick = (it: DrawerItem) => {
    if (Date.now() - lastDrag.current < 400) return;
    haptics.select();
    close(() => onNavigate(it));
  };

  return (
    <Modal visible={visible} transparent animationType="none" statusBarTranslucent onRequestClose={() => close()}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <GestureDetector gesture={drag}>
          <View style={{ flex: 1 }}>
            <Animated.View style={[StyleSheet.absoluteFill, st.backdrop, backdropStyle]}>
              <Pressable style={{ flex: 1 }} onPress={() => { if (Date.now() - lastDrag.current >= 400) close(); }} accessibilityRole="button" accessibilityLabel="Close menu" />
            </Animated.View>

            <Animated.View style={[st.panel, { width: W }, panelStyle]}>
              <View style={[st.head, { paddingTop: insets.top + 16 }]}>
                <View style={st.headRow}>
                  <View style={st.avatar}>
                    <Text style={st.avatarText}>{initials}</Text>
                  </View>
                  <Pressable onPress={() => close()} style={st.closeBtn} accessibilityRole="button" accessibilityLabel="Close menu" hitSlop={8}>
                    <X size={18} color="#fff" />
                  </Pressable>
                </View>
                <Text style={st.name} numberOfLines={1}>{name}</Text>
                <Text style={st.place} numberOfLines={1}>{place}</Text>
              </View>

              <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 14, paddingTop: 14, paddingBottom: 8 }} showsVerticalScrollIndicator={false}>
                {sections.map((sec) => (
                  <View key={sec.title} style={{ marginBottom: 10 }}>
                    <Text style={st.section}>{sec.title}</Text>
                    {sec.items.map((it) => {
                      const Icon = it.icon;
                      const on = it.route === activeRoute;
                      return (
                        <Pressable
                          key={it.label}
                          onPress={() => pick(it)}
                          style={({ pressed }) => [st.item, on && st.itemOn, pressed && !on && st.itemPressed]}
                          accessibilityRole="button"
                          accessibilityState={{ selected: on }}
                        >
                          <View style={[st.tile, on && st.tileOn]}>
                            <Icon size={18} color={on ? '#fff' : OC.primaryDark} />
                          </View>
                          <Text style={[st.label, on && st.labelOn]}>{it.label}</Text>
                          {on ? <View style={st.dot} /> : <ChevronRight size={16} color="#B8C4C8" />}
                        </Pressable>
                      );
                    })}
                  </View>
                ))}
              </ScrollView>

              <View style={[st.foot, { paddingBottom: Math.max(insets.bottom, 14) + 6 }]}>
                <Pressable
                  onPress={() => close(onSignOut)}
                  style={({ pressed }) => [st.signOut, pressed && { opacity: 0.8 }]}
                  accessibilityRole="button"
                >
                  <LogOut size={18} color={OC.errorText} />
                  <Text style={st.signOutText}>Sign out</Text>
                </Pressable>
                {version ? <Text style={st.version}>Autopilot {version}</Text> : null}
              </View>
            </Animated.View>
          </View>
        </GestureDetector>
      </GestureHandlerRootView>
    </Modal>
  );
}

const st = StyleSheet.create({
  edge: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 22, zIndex: 50 },
  backdrop: { backgroundColor: 'rgba(12,22,26,0.5)' },
  panel: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: OC.bg,
    borderTopRightRadius: 26,
    borderBottomRightRadius: 26,
    overflow: 'hidden',
    ...Platform.select({ android: { elevation: 24 }, default: { shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 24, shadowOffset: { width: 6, height: 0 } } }),
  },
  head: { backgroundColor: OC.navy, paddingHorizontal: 20, paddingBottom: 20, borderBottomWidth: 2, borderBottomColor: OC.secondary },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  avatar: { width: 54, height: 54, borderRadius: 27, backgroundColor: 'rgba(255,255,255,0.1)', borderWidth: 2, borderColor: OC.secondaryLight, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: OF.display, fontSize: 18, color: '#fff' },
  closeBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  name: { fontFamily: OF.display, fontSize: 19, color: '#fff' },
  place: { fontFamily: OF.body, fontSize: 13, color: OC.secondaryLight, marginTop: 2 },
  section: { fontFamily: OF.body, fontSize: 11, letterSpacing: 1.1, color: OC.secondaryDark, marginLeft: 8, marginBottom: 6, marginTop: 4, textTransform: 'uppercase' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, paddingHorizontal: 8, borderRadius: 16, marginBottom: 2 },
  itemOn: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#E3EAEC' },
  itemPressed: { backgroundColor: 'rgba(112,143,150,0.1)' },
  tile: { width: 38, height: 38, borderRadius: 12, backgroundColor: '#E6EEF0', alignItems: 'center', justifyContent: 'center' },
  tileOn: { backgroundColor: OC.navy },
  label: { flex: 1, fontFamily: OF.body, fontSize: 15, color: OC.text },
  labelOn: { fontFamily: OF.display, color: OC.navy },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: OC.secondary, marginRight: 4 },
  foot: { paddingHorizontal: 14, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#E3EAEC' },
  signOut: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 48, borderRadius: 16, backgroundColor: '#FDECEC' },
  signOutText: { fontFamily: OF.display, fontSize: 15, color: OC.errorText },
  version: { fontFamily: OF.body, fontSize: 11, color: OC.textMuted, textAlign: 'center', marginTop: 8 },
});

