---
name: figma-use-motion
description: Animate Figma designs and React Native/Expo mobile UI components with editable keyframes, spring curves, micro-interactions, and timeline specifications. Translates design motion into React Native Reanimated / Moti code.
---

# Mobile Motion & Keyframe Animation (`figma-use-motion`)

Use this skill when designing, reviewing, or implementing animations, transitions, and micro-interactions for mobile screens (React Native / Expo / Reanimated).

---

## Core Capabilities
1. **Keyframe & Timeline Specification**: Define animation timing, delays, durations, and curves (springs vs easings).
2. **React Native Reanimated Translation**: Convert Figma prototype transitions directly into `react-native-reanimated` (v2/v3) or `moti` code.
3. **Interactive Motion Specs**: Produce developer-ready motion spec sheets outlining starting values, target values, interpolations, and trigger conditions.

---

## Motion Principles for Mobile

- **Entrance Animations**: Standard duration **200ms – 350ms**. Use subtle translation (e.g. `translateY: 16 -> 0`) paired with opacity (`0 -> 1`).
- **Exit Animations**: Standard duration **150ms – 250ms**. Faster than entrance to keep the UI snappy.
- **Micro-interactions (Buttons, Taps)**: **100ms – 150ms** with spring physics (damping: 15, stiffness: 150).
- **Stagger Delays**: Use 40ms – 80ms increments between list items or child elements to avoid visual clutter.

---

## React Native / Reanimated Code Patterns

### 1. Card / Modal Entrance Motion
```typescript
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withDelay,
  Easing,
} from 'react-native-reanimated';

export function AnimatedCard({ index, children }) {
  const opacity = useSharedValue(0);
  const translateY = useSharedValue(24);

  useEffect(() => {
    opacity.value = withDelay(index * 60, withTiming(1, { duration: 300, easing: Easing.out(Easing.cubic) }));
    translateY.value = withDelay(index * 60, withTiming(0, { duration: 350, easing: Easing.out(Easing.back(1.2)) }));
  }, [index]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translateY.value }],
  }));

  return <Animated.View style={animatedStyle}>{children}</Animated.View>;
}
```

### 2. Spring Pressable Interaction
```typescript
import { Pressable } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withSpring } from 'react-native-reanimated';

export function SpringPressable({ onPress, children, style }) {
  const scale = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <Pressable
      onPressIn={() => {
        scale.value = withSpring(0.96, { damping: 15, stiffness: 300 });
      }}
      onPressOut={() => {
        scale.value = withSpring(1, { damping: 12, stiffness: 200 });
      }}
      onPress={onPress}
    >
      <Animated.View style={[style, animatedStyle]}>{children}</Animated.View>
    </Pressable>
  );
}
```

---

## Motion Spec Sheet Format

When providing motion specs to developers or designers, format the output as follows:

| Element / Layer | Trigger | Property | From | To | Duration | Easing / Spring Config | Stagger / Delay |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `WalletCard` | Screen Mount | `translateY` | `30px` | `0px` | `400ms` | `Easing.out(Easing.cubic)` | `0ms` |
| `WalletCard` | Screen Mount | `opacity` | `0` | `1` | `280ms` | `Easing.linear` | `0ms` |
| `ActionButtons` | Screen Mount | `scale` | `0.9` | `1.0` | `300ms` | `spring(damping: 14)` | `120ms` |
| `TransactionRow`| Stagger List | `translateY` | `16px` | `0px` | `240ms` | `Easing.out(Easing.quad)` | `+50ms per item`|
