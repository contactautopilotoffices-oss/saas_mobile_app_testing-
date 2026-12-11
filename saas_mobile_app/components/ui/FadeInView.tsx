/**
 * FadeInView — list-row entering animation that can never leave a row blank.
 *
 * Only the first `maxAnimated` rows (default 6) animate, with a staggered delay
 * capped at `maxDelay` ms. Every later row (anything mounted while scrolling,
 * recycled FlashList cells, pagination) renders instantly. Uses Reanimated
 * layout animations, so it runs on the UI thread.
 *
 * Props: index (row index, required), children, style?, maxAnimated? (6),
 *        step? (40 ms per row), maxDelay? (200 ms), disabled?
 *
 * Usage:
 *   import FadeInView, { rowEntering } from '@/components/ui/FadeInView';
 *   renderItem={({ item, index }) => (
 *     <FadeInView index={index}><TicketRow ticket={item} /></FadeInView>
 *   )}
 *   // or on an existing Animated.View:
 *   <Animated.View entering={rowEntering(index)}>...</Animated.View>
 *
 * Replace hand-rolled `delay: index * 100` entering animations with this.
 */
import React from 'react';
import { StyleProp, ViewStyle } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';

export const ROW_ANIMATION_LIMIT = 6;

/** Entering animation for row `index`, or undefined (no animation) past the limit. */
export function rowEntering(
  index: number,
  { maxAnimated = ROW_ANIMATION_LIMIT, step = 40, maxDelay = 200 }: { maxAnimated?: number; step?: number; maxDelay?: number } = {}
) {
  if (!(index >= 0) || index >= maxAnimated) return undefined;
  return FadeInDown.duration(260)
    .delay(Math.min(index * step, maxDelay))
    .withInitialValues({ opacity: 0, transform: [{ translateY: 8 }] });
}

export interface FadeInViewProps {
  index: number;
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  maxAnimated?: number;
  step?: number;
  maxDelay?: number;
  disabled?: boolean;
}

export function FadeInView({ index, children, style, maxAnimated, step, maxDelay, disabled }: FadeInViewProps) {
  const entering = disabled ? undefined : rowEntering(index, { maxAnimated, step, maxDelay });
  return (
    <Animated.View entering={entering} style={style}>
      {children}
    </Animated.View>
  );
}

export default FadeInView;
