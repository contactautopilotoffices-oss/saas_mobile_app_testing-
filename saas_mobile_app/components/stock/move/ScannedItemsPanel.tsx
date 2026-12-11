/**
 * Bottom panel of the Move Stock scan screen: "Scanned Items (N)" + Clear All, the
 * item rows and "Review & Submit (N items) →". It slides up when the first item is
 * scanned and can be dragged between three snap points (header only / half / full)
 * with a Gesture Handler pan driving a Reanimated height on the UI thread.
 */
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { View, Text, StyleSheet, FlatList } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, { useSharedValue, useAnimatedStyle, withSpring, withTiming, runOnJS } from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import PressableScale from '@/components/ui/PressableScale';
import * as haptics from '@/lib/haptics';
import type { MoveStockTokens } from './moveStockTheme';
import ScannedItemRow from './ScannedItemRow';
import { plural, type Direction, type QueuedItem } from './moveStockTypes';

const SPRING = { damping: 24, stiffness: 240, mass: 0.8 };
/** handle + header + button + paddings, without the bottom safe area. */
const HEAD_AND_FOOTER = 156;

export type PanelSnap = 'min' | 'mid' | 'max';

interface Props {
  t: MoveStockTokens;
  items: QueuedItem[];
  direction: Direction;
  /** Height of the area the panel lives in (it never grows past it). */
  areaHeight: number;
  bottomPad: number;
  onChange: (id: string, changes: Partial<QueuedItem>) => void;
  onRemove: (item: QueuedItem) => void;
  onClearAll: () => void;
  onReview: () => void;
  /** Bumped by the parent to collapse the panel (e.g. when the manual search is focused). */
  collapseKey: number;
  /** Height the panel settles at (0 when hidden), for centring the camera frame. */
  onSettled?: (height: number) => void;
  disabled?: boolean;
}

export default function ScannedItemsPanel({
  t, items, direction, areaHeight, bottomPad, onChange, onRemove, onClearAll, onReview, collapseKey, onSettled, disabled,
}: Props) {
  const count = items.length;
  const minH = HEAD_AND_FOOTER + bottomPad;
  const maxH = Math.max(minH, areaHeight);
  const midH = Math.min(maxH, Math.max(minH + 120, Math.round(areaHeight * 0.5)));

  const height = useSharedValue(0);
  const startH = useSharedValue(0);
  const maxShared = useSharedValue(maxH);
  const snapRef = useRef<PanelSnap>('mid');
  const listRef = useRef<FlatList<QueuedItem>>(null);

  // Typing a quantity: open the panel fully and bring that row above the keyboard.
  const focusRow = (index: number) => {
    settle('max');
    setTimeout(() => {
      listRef.current?.scrollToIndex({ index, viewPosition: 0.2, animated: true });
    }, 320);
  };

  useEffect(() => {
    maxShared.value = maxH;
  }, [maxH, maxShared]);

  const heightFor = useCallback(
    (snap: PanelSnap) => (snap === 'min' ? minH : snap === 'max' ? maxH : midH),
    [minH, midH, maxH],
  );

  const settle = useCallback(
    (snap: PanelSnap) => {
      snapRef.current = snap;
      const h = heightFor(snap);
      height.value = withSpring(h, SPRING);
      onSettled?.(h);
    },
    [heightFor, height, onSettled],
  );

  // Slide in with the first item, out with the last; follow size changes.
  const shown = count > 0 && areaHeight > 0;
  const wasShown = useRef(false);
  useEffect(() => {
    if (shown && !wasShown.current) {
      wasShown.current = true;
      settle('mid');
    } else if (!shown && wasShown.current) {
      wasShown.current = false;
      height.value = withTiming(0, { duration: 220 });
      onSettled?.(0);
    } else if (shown) {
      height.value = withSpring(heightFor(snapRef.current), SPRING);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, minH, midH, maxH]);

  useEffect(() => {
    if (collapseKey > 0 && wasShown.current) settle('min');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collapseKey]);

  const settleFromGesture = useCallback(
    (h: number, velocityY: number) => {
      const points: [PanelSnap, number][] = [['min', minH], ['mid', midH], ['max', maxH]];
      let target: PanelSnap;
      if (velocityY < -700) target = h > midH ? 'max' : 'mid';
      else if (velocityY > 700) target = h < midH ? 'min' : 'mid';
      else target = points.reduce((best, p) => (Math.abs(p[1] - h) < Math.abs(heightFor(best) - h) ? p[0] : best), 'mid' as PanelSnap);
      if (target !== snapRef.current) haptics.select();
      settle(target);
    },
    [minH, midH, maxH, heightFor, settle],
  );

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([-6, 6])
        .onStart(() => {
          startH.value = height.value;
        })
        .onUpdate(e => {
          const next = startH.value - e.translationY;
          height.value = Math.max(minH * 0.85, Math.min(maxShared.value, next));
        })
        .onEnd(e => {
          runOnJS(settleFromGesture)(height.value, e.velocityY);
        }),
    [height, startH, maxShared, minH, settleFromGesture],
  );

  const panelStyle = useAnimatedStyle(() => ({
    height: Math.min(height.value, maxShared.value),
    opacity: height.value < 8 ? 0 : 1,
  }));

  const toggle = () => {
    haptics.select();
    settle(snapRef.current === 'max' ? 'mid' : 'max');
  };

  return (
    <Animated.View
      pointerEvents={shown ? 'auto' : 'none'}
      style={[styles.panel, { backgroundColor: t.surface, borderColor: t.border, shadowColor: t.shadow }, panelStyle]}
    >
      <GestureDetector gesture={pan}>
        <View collapsable={false}>
          <PressableScale haptic={false} scaleTo={1} pressedOpacity={1} onPress={toggle} accessibilityLabel="Resize scanned items" style={styles.handleArea}>
            <View style={[styles.handle, { backgroundColor: t.handle }]} />
          </PressableScale>
          <View style={styles.head}>
            <Text style={[styles.title, { color: t.text }]}>Scanned Items ({count})</Text>
            <PressableScale haptic="tap" disabled={disabled || count === 0} onPress={onClearAll} accessibilityLabel="Clear all scanned items" style={styles.clear}>
              <Text style={[styles.clearText, { color: t.accent }]}>Clear All</Text>
            </PressableScale>
          </View>
        </View>
      </GestureDetector>

      <FlatList
        ref={listRef}
        data={items}
        keyExtractor={i => i.id}
        renderItem={({ item, index }) => (
          <ScannedItemRow
            t={t}
            item={item}
            direction={direction}
            onChange={onChange}
            onRemove={onRemove}
            onQtyFocus={() => focusRow(index)}
            disabled={disabled}
            last={index === items.length - 1}
          />
        )}
        style={styles.list}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        onScrollToIndexFailed={info => {
          listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: true });
        }}
      />

      <View style={[styles.footer, { paddingBottom: bottomPad + 10, borderTopColor: t.divider, backgroundColor: t.surface }]}>
        <PressableScale
          disabled={disabled || count === 0}
          onPress={onReview}
          accessibilityLabel={`Review and submit ${plural(count, 'item')}`}
          style={[styles.cta, { backgroundColor: t.accent }]}
        >
          <Text style={[styles.ctaText, { color: t.onAccent }]} numberOfLines={1}>
            Review & Submit ({plural(count, 'item')})
          </Text>
          <Ionicons name="arrow-forward" size={20} color={t.onAccent} />
        </PressableScale>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  panel: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: 0,
    overflow: 'hidden',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.12,
    shadowRadius: 16,
    elevation: 16,
  },
  handleArea: { alignItems: 'center', paddingTop: 10, paddingBottom: 6 },
  handle: { width: 40, height: 5, borderRadius: 3 },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingBottom: 4,
  },
  title: { fontFamily: 'Urbanist-Bold', fontSize: 17 },
  clear: { paddingVertical: 8, paddingHorizontal: 4 },
  clearText: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  list: { flex: 1 },
  listContent: { paddingHorizontal: 18, paddingBottom: 8 },
  footer: { paddingHorizontal: 16, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
  cta: {
    height: 54,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 16,
  },
  ctaText: { fontFamily: 'Urbanist-Bold', fontSize: 16 },
});
