/**
 * PressableScale — Pressable with subtle press feedback (scale + opacity) that
 * runs on the UI thread, an optional haptic, a disabled state, and a generous
 * default hitSlop (8).
 *
 * Props: all PressableProps, plus
 *   haptic?: 'tap' | 'select' | 'success' | 'warning' | 'error' | false  (default 'tap')
 *   scaleTo?: number          pressed scale (default 0.97; use ~0.99 for big cards)
 *   pressedOpacity?: number   pressed opacity (default 0.85)
 *   style?: StyleProp<ViewStyle>   (static style only — not the ({pressed}) => style form)
 *
 * Disabled: no feedback, no haptic, opacity 0.5, accessibilityState.disabled.
 *
 * Usage:
 *   import PressableScale from '@/components/ui/PressableScale';
 *   <PressableScale onPress={openTicket} style={styles.card}>...</PressableScale>
 *   <PressableScale haptic="select" onPress={() => setTab('open')}>...</PressableScale>
 *   <PressableScale disabled={saving} onPress={save}>...</PressableScale>
 */
import React from 'react';
import { Pressable, PressableProps, StyleProp, ViewStyle, GestureResponderEvent } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withSpring, withTiming } from 'react-native-reanimated';
import { fire, HapticKind } from '@/lib/haptics';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export interface PressableScaleProps extends Omit<PressableProps, 'style'> {
  style?: StyleProp<ViewStyle>;
  haptic?: HapticKind | false;
  scaleTo?: number;
  pressedOpacity?: number;
  /** Fade to 0.5 when disabled (default true). Tap passes false: callers style their own disabled look. */
  dimDisabled?: boolean;
  children?: React.ReactNode;
}

const SPRING = { damping: 20, stiffness: 320, mass: 0.6 };

export function PressableScale({
  style,
  haptic = 'tap',
  scaleTo = 0.97,
  pressedOpacity = 0.85,
  dimDisabled = true,
  disabled,
  hitSlop = 8,
  onPressIn,
  onPressOut,
  onPress,
  accessibilityRole = 'button',
  accessibilityState,
  children,
  ...rest
}: PressableScaleProps) {
  const pressed = useSharedValue(0);
  const baseOpacity = disabled && dimDisabled ? 0.5 : 1;

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 - (1 - scaleTo) * pressed.value }],
    opacity: baseOpacity * (1 - (1 - pressedOpacity) * pressed.value),
  }));

  const handlePressIn = (e: GestureResponderEvent) => {
    pressed.value = withTiming(1, { duration: 90 });
    onPressIn?.(e);
  };
  const handlePressOut = (e: GestureResponderEvent) => {
    pressed.value = withSpring(0, SPRING);
    onPressOut?.(e);
  };
  const handlePress = (e: GestureResponderEvent) => {
    if (haptic) fire(haptic);
    onPress?.(e);
  };

  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      hitSlop={hitSlop}
      accessibilityRole={accessibilityRole}
      accessibilityState={{ ...accessibilityState, disabled: !!disabled }}
      onPressIn={disabled ? undefined : handlePressIn}
      onPressOut={disabled ? undefined : handlePressOut}
      onPress={disabled ? undefined : handlePress}
      style={[style, animatedStyle]}
    >
      {children}
    </AnimatedPressable>
  );
}

export default PressableScale;
