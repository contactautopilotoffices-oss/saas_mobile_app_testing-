/**
 * Sign-in loader — shown right after "Sign in" instead of replaying the brand splash (owner 2026-11-23:
 * "when clicking on sign in why splash screen comes, show another type of loading there").
 *
 * A calm, light screen: the mark in a white tile, "Welcome back, <name>", a sliding progress bar and a
 * step line that moves on with time (access → buildings → home). It stays until `done` (the next home has
 * its data, or the root layout's time limit) and then fades out, so there is never a blank screen between
 * the login and the home. Plain RN Animated on the native driver; no work on the JS thread while it runs.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View, AccessibilityInfo, Keyboard } from 'react-native';
import { AutopilotMark } from '@/components/brand/AutopilotMark';
import { OC, OF } from '@/components/ops/theme';

const STEPS = ['Checking your access…', 'Loading your buildings…', 'Opening your home…'];
const STEP_MS = 1300;
const TRACK_W = 168;
const BAR_W = 64;
/** Shown at least this long, so a cached home does not make it flash. */
const MIN_MS = 900;

export function SignInLoader({ name, done, onHidden }: { name: string | null; done: boolean; onHidden: () => void }) {
  const fade = useRef(new Animated.Value(0)).current;
  const slide = useRef(new Animated.Value(0)).current;
  const [step, setStep] = useState(0);
  const shownAt = useRef(Date.now()).current;

  // In: quick fade so the tap on "Sign in" feels answered at once.
  useEffect(() => {
    Animated.timing(fade, { toValue: 1, duration: 160, useNativeDriver: true }).start();
    const loop = Animated.loop(
      Animated.timing(slide, { toValue: 1, duration: 1100, easing: Easing.inOut(Easing.cubic), useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [fade, slide]);

  // Step text moves on with time, and stops on the last step.
  useEffect(() => {
    if (step >= STEPS.length - 1) return;
    const t = setTimeout(() => setStep((s) => s + 1), STEP_MS);
    return () => clearTimeout(t);
  }, [step]);

  useEffect(() => {
    Keyboard.dismiss(); // the password keyboard stayed open under the loader (2026-11-24)
    AccessibilityInfo.announceForAccessibility?.('Signing you in');
  }, []);

  // Out: fade away once the home is ready underneath.
  useEffect(() => {
    if (!done) return;
    const wait = Math.max(80, MIN_MS - (Date.now() - shownAt));
    const anim = Animated.timing(fade, { toValue: 0, duration: 260, delay: wait, useNativeDriver: true });
    anim.start(({ finished }) => {
      if (finished) onHidden();
    });
    return () => anim.stop();
  }, [done, fade, onHidden, shownAt]);

  const first = name ? name.split(/\s+/)[0] : null;
  const x = slide.interpolate({ inputRange: [0, 1], outputRange: [-BAR_W, TRACK_W] });

  return (
    <Animated.View style={[StyleSheet.absoluteFill, s.root, { opacity: fade }]} accessibilityViewIsModal accessibilityLabel="Signing you in">
      <View style={s.tile}>
        <AutopilotMark size={34} />
      </View>
      <Text style={s.title} numberOfLines={1}>
        {first ? `Welcome back, ${first}` : 'Welcome back'}
      </Text>
      <Text style={s.step}>{STEPS[step]}</Text>
      <View style={s.track}>
        <Animated.View style={[s.bar, { transform: [{ translateX: x }] }]} />
      </View>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  root: { backgroundColor: OC.bg, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, zIndex: 999, elevation: 999 },
  tile: {
    width: 72,
    height: 72,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0F2A2E',
    shadowOpacity: 0.1,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  title: { fontFamily: OF.display, fontSize: 22, color: OC.text, marginTop: 22 },
  step: { fontFamily: OF.body, fontSize: 14, color: OC.textMuted, marginTop: 6 },
  track: { width: TRACK_W, height: 4, borderRadius: 2, backgroundColor: '#DCE5E8', marginTop: 22, overflow: 'hidden' },
  bar: { width: BAR_W, height: 4, borderRadius: 2, backgroundColor: OC.navy },
});

export default SignInLoader;
