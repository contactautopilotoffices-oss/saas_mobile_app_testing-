/**
 * Tap — drop-in for <Pressable> with squash-and-spring press feedback (UX plan Phase A, rules 4 + 6:
 * every tap answers at once). Shrinks to `scaleTo` on press-in (90 ms) and springs back on release,
 * on the UI thread.
 *
 * Differences from PressableScale:
 *  - no haptic by default (things used many times a day stay quiet; pass haptic="tap" for key actions)
 *  - accepts the Pressable `style={({ pressed }) => …}` form (called with pressed: false; the scale is the feedback)
 *  - does not fade when disabled (callers already style their busy / disabled state)
 *
 * Use scaleTo ≈ 0.985 for big cards, the default 0.96 for buttons and chips.
 */
import React from 'react';
import type { PressableProps, StyleProp, ViewStyle } from 'react-native';
import { PressableScale } from './PressableScale';
import type { HapticKind } from '@/lib/haptics';

type Props = Omit<PressableProps, 'style'> & {
  style?: StyleProp<ViewStyle> | ((s: { pressed: boolean; hovered?: boolean }) => StyleProp<ViewStyle>);
  haptic?: HapticKind | false;
  scaleTo?: number;
  children?: React.ReactNode;
};

export default function Tap({ style, haptic = false, scaleTo = 0.96, hitSlop, children, ...rest }: Props) {
  const st = typeof style === 'function' ? style({ pressed: false, hovered: false }) : style;
  return (
    <PressableScale {...rest} hitSlop={hitSlop ?? 0} haptic={haptic} scaleTo={scaleTo} pressedOpacity={0.92} dimDisabled={false} style={st}>
      {children as any}
    </PressableScale>
  );
}
