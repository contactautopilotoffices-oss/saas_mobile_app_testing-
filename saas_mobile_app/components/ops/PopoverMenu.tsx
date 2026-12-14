/**
 * Anchored popover menu (owner 2026-11-20: "options like the Gmail ⋮ menu").
 * A frosted panel that grows out of the button that opened it, rows with icon + label,
 * groups split by hairlines, destructive actions in red at the end.
 *
 *   const menu = usePopoverAnchor();
 *   <Pressable ref={menu.ref} onPress={menu.open}>…</Pressable>
 *   <PopoverMenu {...menu.props} sections={[[{ key, label, icon, onPress }], [{ …, danger: true }]]} />
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, { FadeIn, FadeOut, Keyframe } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import SafeBlurView from '@/components/ui/SafeBlurView';
import { haptics } from '@/lib/haptics';
import { OC, OF } from './theme';

export type PopoverItem = {
  key: string;
  label: string;
  icon?: any;
  onPress: () => void;
  danger?: boolean;
  /** Small trailing text, e.g. a count. */
  meta?: string;
};
export type Rect = { x: number; y: number; width: number; height: number };

const MENU_W = 264;
const ROW_H = 50;

const growDown = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.86 }, { translateY: -8 }] },
  100: { opacity: 1, transform: [{ scale: 1 }, { translateY: 0 }] },
}).duration(190);
const growUp = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.86 }, { translateY: 8 }] },
  100: { opacity: 1, transform: [{ scale: 1 }, { translateY: 0 }] },
}).duration(190);

/** Measures the trigger so the menu opens next to it. */
export function usePopoverAnchor() {
  const ref = useRef<any>(null);
  const [anchor, setAnchor] = useState<Rect | null>(null);
  const open = useCallback(() => {
    haptics.tap();
    ref.current?.measureInWindow((x, y, width, height) => setAnchor({ x, y, width, height }));
  }, []);
  const close = useCallback(() => setAnchor(null), []);
  return { ref, open, close, props: { anchor, onClose: close } };
}

export default function PopoverMenu({
  anchor,
  onClose,
  sections,
}: {
  anchor: Rect | null;
  onClose: () => void;
  sections: PopoverItem[][];
}) {
  const { width: W, height: H } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const groups = sections.filter((g) => g.length > 0);
  const open = !!anchor && groups.length > 0;
  // Owner 2026-12-14: Back with the menu open closed the whole ticket page. While the menu is open it takes
  // the back button first (BackHandler calls the newest listener first), so a screen's own back handler
  // (useModuleBack, sidebars) never runs underneath it.
  useEffect(() => {
    if (!open) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [open, onClose]);
  if (!anchor || groups.length === 0) return null;

  const below = anchor.y + anchor.height / 2 < H / 2;
  // Open toward the middle of the screen: right-side triggers align right, left-side triggers align left.
  const onLeft = anchor.x + anchor.width / 2 < W / 2;
  const side = onLeft ? { left: Math.min(Math.max(12, anchor.x), W - MENU_W - 12) } : { right: Math.max(12, W - (anchor.x + anchor.width)) };
  const maxH = below ? H - (anchor.y + anchor.height + 8) - insets.bottom - 16 : anchor.y - 8 - insets.top - 8;
  const pos = below ? { top: anchor.y + anchor.height + 8 } : { bottom: H - anchor.y + 8 };

  const run = (fn: () => void) => {
    haptics.select();
    onClose();
    // Let the menu fade before a sheet / modal opens from the action.
    setTimeout(fn, 180);
  };

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
      <Animated.View entering={FadeIn.duration(140)} exiting={FadeOut.duration(120)} style={StyleSheet.absoluteFill}>
        <Pressable style={[StyleSheet.absoluteFill, s.backdrop]} onPress={onClose} accessibilityLabel="Close menu" />
      </Animated.View>
      <Animated.View
        entering={below ? growDown : growUp}
        exiting={FadeOut.duration(120)}
        style={[s.wrap, pos, side, { maxHeight: Math.max(160, maxH), transformOrigin: `${below ? 'top' : 'bottom'} ${onLeft ? 'left' : 'right'}` } as any]}
      >
        {/* Real blur on iOS; Android's blur shows artifacts through the panel, so it gets a solid frosted white. */}
        {Platform.OS === 'ios' ? <SafeBlurView intensity={60} tint="light" style={StyleSheet.absoluteFill} /> : null}
        <View style={[StyleSheet.absoluteFill, Platform.OS === 'ios' ? s.glass : s.solid]} />
        <ScrollView bounces={false} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingVertical: 6 }}>
          {groups.map((g, gi) => (
            <View key={gi}>
              {gi > 0 ? <View style={s.divider} /> : null}
              {g.map((it) => {
                const Icon = it.icon;
                const color = it.danger ? OC.errorText : OC.text;
                return (
                  <Pressable
                    key={it.key}
                    onPress={() => run(it.onPress)}
                    style={({ pressed }) => [s.row, pressed && s.rowPressed]}
                    accessibilityRole="menuitem"
                    accessibilityLabel={it.label}
                  >
                    {Icon ? <Icon size={20} color={color} strokeWidth={1.9} /> : <View style={{ width: 20 }} />}
                    <Text style={[s.label, { color }]} numberOfLines={1}>
                      {it.label}
                    </Text>
                    {it.meta ? <Text style={s.meta}>{it.meta}</Text> : null}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </ScrollView>
      </Animated.View>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { backgroundColor: 'rgba(13,48,54,0.20)' },
  wrap: {
    position: 'absolute',
    width: MENU_W,
    borderRadius: 26,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.9)',
    shadowColor: '#0F172A',
    shadowOpacity: 0.22,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 14 },
    elevation: 18,
  },
  glass: { backgroundColor: 'rgba(255,255,255,0.86)' },
  solid: { backgroundColor: '#FBFCFD' },
  row: { height: ROW_H, flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 20, marginHorizontal: 6, borderRadius: 16 },
  rowPressed: { backgroundColor: 'rgba(26,35,50,0.07)' },
  label: { flex: 1, fontFamily: OF.body, fontSize: 16 },
  meta: { fontFamily: OF.display, fontSize: 12, color: OC.textMuted },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(15,23,42,0.14)', marginVertical: 6, marginHorizontal: 22 },
});
