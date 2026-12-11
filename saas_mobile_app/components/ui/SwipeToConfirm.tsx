/**
 * "Swipe to check in" — the attendance-app control (owner 2026-11-23: MST home should feel like a mobile
 * app). A deliberate swipe instead of a tap, so check-in / check-out never happens by accident.
 * Drag the knob to the end (≥ 85 %) to confirm; let go earlier and it springs back.
 */
import React, { useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, LayoutChangeEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useSharedValue, useAnimatedStyle, withSpring, withTiming, runOnJS, interpolate, Extrapolation } from 'react-native-reanimated';
import { ChevronsRight } from 'lucide-react-native';
import { haptics } from '@/lib/haptics';

const KNOB = 48;
const PAD = 4;

export default function SwipeToConfirm({
  label,
  onConfirm,
  busy = false,
  disabled = false,
  trackColor = 'rgba(255,255,255,0.18)',
  knobColor = '#FFFFFF',
  iconColor = '#1D4E56',
  textColor = '#FFFFFF',
}: {
  label: string;
  onConfirm: () => void;
  busy?: boolean;
  disabled?: boolean;
  trackColor?: string;
  knobColor?: string;
  iconColor?: string;
  textColor?: string;
}) {
  const [width, setWidth] = useState(0);
  const x = useSharedValue(0);
  const max = Math.max(0, width - KNOB - PAD * 2);

  const done = () => {
    haptics.success();
    onConfirm();
  };

  const pan = Gesture.Pan()
    .enabled(!disabled && !busy && max > 0)
    .activeOffsetX([-8, 8])
    .onChange((e) => {
      x.value = Math.min(max, Math.max(0, x.value + e.changeX));
    })
    .onEnd(() => {
      if (x.value >= max * 0.85) {
        x.value = withTiming(max, { duration: 120 });
        runOnJS(done)();
        x.value = withTiming(0, { duration: 450 });
      } else {
        x.value = withSpring(0, { damping: 18, stiffness: 220 });
      }
    });

  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const fill = useAnimatedStyle(() => ({ width: x.value + KNOB + PAD }));
  const text = useAnimatedStyle(() => ({ opacity: interpolate(x.value, [0, max * 0.6 || 1], [1, 0], Extrapolation.CLAMP) }));

  return (
    <View
      style={[s.track, { backgroundColor: trackColor, opacity: disabled ? 0.6 : 1 }]}
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityHint="Swipe right to confirm"
      accessibilityActions={[{ name: 'activate', label }]}
      onAccessibilityAction={(e) => e.nativeEvent.actionName === 'activate' && !busy && !disabled && done()}
    >
      <Animated.View style={[s.fill, fill]} />
      <Animated.Text style={[s.label, { color: textColor }, text]} numberOfLines={1}>
        {busy ? 'Saving…' : label}
      </Animated.Text>
      <GestureDetector gesture={pan}>
        <Animated.View style={[s.knob, { backgroundColor: knobColor }, knob]}>
          {busy ? <ActivityIndicator size="small" color={iconColor} /> : <ChevronsRight size={24} color={iconColor} />}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const s = StyleSheet.create({
  track: { height: KNOB + PAD * 2, borderRadius: (KNOB + PAD * 2) / 2, justifyContent: 'center', overflow: 'hidden' },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: (KNOB + PAD * 2) / 2, backgroundColor: 'rgba(255,255,255,0.16)' },
  label: { position: 'absolute', left: KNOB + PAD * 2, right: 16, textAlign: 'center', fontFamily: 'Urbanist-Bold', fontSize: 16 },
  knob: { position: 'absolute', left: PAD, width: KNOB, height: KNOB, borderRadius: KNOB / 2, alignItems: 'center', justifyContent: 'center' },
});
