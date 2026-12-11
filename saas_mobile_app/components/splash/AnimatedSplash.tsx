/**
 * AnimatedSplash - Premium Animated Splash Screen
 *
 * Shows the Autopilot logo centered, zooms it in, then fades away
 * to reveal the app underneath. During the splash, auth state is resolved
 * and the user's dashboard is prefetched in the background for a smooth,
 * professional cold-start experience.
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import Svg, { Polygon } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import * as SplashScreen from 'expo-splash-screen';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withSpring,
  withDelay,
  useAnimatedProps,
  FadeIn,
  FadeInDown,
  Easing,
  runOnJS,
} from 'react-native-reanimated';
import { useAuth } from '@/hooks/useAuth';
import { useDashboardStore } from '@/stores/dashboardStore';
import { perfMark } from '@/lib/perf';
import { AutopilotMark, MARK_PIECES, MARK_VIEWBOX } from '@/components/brand/AutopilotMark';
import { prefetchHome } from '@/services/prefetchService';

// Ink splash (owner 2026-11-22, concept 2): the A is drawn and filled by ~1.0 s, the name and lines by ~1.5 s.
// Speed work 2026-11-23: the same ink sequence, about a third quicker (was 1550 ms; quote fully in at ~1.1 s).
const MIN_DISPLAY_MS = 1050;
const HOLD_DURATION = 80;   // Short hold time for smooth handoff
const EXIT_DURATION = 250;  // Snappy fade-out duration
const SCALE_INITIAL = 1.0;
const GROW_SCALE = 1.03;    // Barely grows while the ink draws (calm, premium)
const EXIT_SCALE = 1.25;    // Scale out when finishing
const EXIT_TRANSLATE_Y = 0; // Keep centered

let reduceMotion = false;
AccessibilityInfo.isReduceMotionEnabled?.().then((v) => (reduceMotion = !!v)).catch(() => {});

interface AnimatedSplashProps {
  onAnimationComplete: () => void;
  startupComplete: boolean;
}

export function AnimatedSplash({ onAnimationComplete, startupComplete }: AnimatedSplashProps) {
  const { user, isLoading: isAuthLoading, membership, isMembershipLoading } = useAuth();

  const phaseRef = useRef('mounting');
  const startupRef = useRef(false);
  const [phase, setPhase] = useState<'mounting' | 'holding' | 'animating' | 'prefetching' | 'exiting' | 'done'>('mounting');
  phaseRef.current = phase;
  startupRef.current = startupComplete;
  const splashStartTime = useRef(Date.now());
  perfMark('splash mounted');
  const hasCompletedRef = useRef(false);
  const hasPrefetchedRef = useRef(false);

  // Animation values
  const scale = useSharedValue(SCALE_INITIAL);
  const opacity = useSharedValue(1);
  const translateY = useSharedValue(0);

  // Sync handoff: Hide native splash precisely when we render our first frame
  const onLayout = useCallback(() => {
    if (phase !== 'mounting') return;
    
    // requestAnimationFrame ensures we wait until the UI thread actually paints
    requestAnimationFrame(() => {
      SplashScreen.hideAsync().catch(() => {});
      setPhase('holding');
    });
  }, [phase]);

  // Stage 1 -> Stage 2: Hold then begin subtle premium scale/fade
  useEffect(() => {
    if (phase === 'holding') {
      const timer = setTimeout(() => {
        // The exit may already be scheduled (UI-thread delay); never override its animations.
        if (hasCompletedRef.current) return;
        setPhase('animating');
        
        // Stage 2: Smooth spring scale
        scale.value = withSpring(GROW_SCALE, {
          damping: 20,
          stiffness: 90,
          mass: 1,
        });

        // Stage 3: Very subtle opacity drop
        opacity.value = withTiming(0.98, { duration: 800 });

      }, HOLD_DURATION);
      return () => clearTimeout(timer);
    }
  }, [phase, scale, opacity]);

  // Start-up audit 2026-11-22: the exit is scheduled on the UI thread (withDelay), so a busy JS thread
  // (the home rendering fresh data) can no longer hold the splash up past its minimum time.
  const runExitAnimation = useCallback((delayMs = 0) => {
    if (hasCompletedRef.current) return;
    hasCompletedRef.current = true;
    perfMark('splash exit scheduled', `in ${delayMs}ms`);
    setPhase('exiting');

    // Stage 4: Zoom out and crossfade
    scale.value = withDelay(delayMs, withTiming(EXIT_SCALE, {
      duration: EXIT_DURATION,
      easing: Easing.in(Easing.ease),
    }));

    translateY.value = withDelay(delayMs, withTiming(EXIT_TRANSLATE_Y, {
      duration: EXIT_DURATION,
      easing: Easing.out(Easing.ease),
    }));

    opacity.value = withDelay(delayMs, withTiming(0, {
      duration: EXIT_DURATION,
      easing: Easing.out(Easing.ease),
    }, (finished) => {
      if (finished) {
        runOnJS(onAnimationComplete)();
      }
    }));

    // Haptic feedback as we exit to the home
    setTimeout(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}), delayMs);
  }, [onAnimationComplete, opacity, scale, translateY]);

  // Background prefetch
  useEffect(() => {
    if (hasPrefetchedRef.current) return;
    if (isAuthLoading || (isMembershipLoading && !membership)) return;
    if (!user || !membership?.properties?.length) return;

    hasPrefetchedRef.current = true;
    const propertyId = useDashboardStore.getState().selectedPropertyId || membership.properties[0].id;
    if (!propertyId) return;

    // Prefetch the home this person will actually see (admins: the Figma Ops home, not the old dashboard).
    Promise.allSettled([
      prefetchHome(membership, propertyId),
    ]).then(() => {
      console.log('[AnimatedSplash] Background prefetch complete');
    });
  }, [isAuthLoading, isMembershipLoading, user, membership]);

  // Trigger exit
  useEffect(() => {
    if (phase === 'exiting' || phase === 'done' || phase === 'mounting') return;

    if (!startupComplete) return;
    if (isAuthLoading || (isMembershipLoading && !membership)) return;

    const elapsed = Date.now() - splashStartTime.current;
    runExitAnimation(Math.max(0, MIN_DISPLAY_MS - elapsed));
  }, [startupComplete, isAuthLoading, isMembershipLoading, membership, phase, runExitAnimation]);

  // Safety fallback — ensure splash exits cleanly after max 3.2s even on slow network
  useEffect(() => {
    const maxTimer = setTimeout(() => {
      if (!hasCompletedRef.current) {
        hasCompletedRef.current = true;
        perfMark('splash safety timeout', `phase=${phaseRef.current} startup=${startupRef.current}`);
        opacity.value = withTiming(0, { duration: 300 }, () => {
          runOnJS(onAnimationComplete)();
        });
      }
    }, 6000); // outlasts the root's 4.5 s wait for the home's data
    return () => clearTimeout(maxTimer);
  }, [onAnimationComplete, opacity]);

  const containerStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  const logoStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }, { translateY: translateY.value }] as [{ scale: number }, { translateY: number }],
  }));

  return (
    <Animated.View style={[styles.container, containerStyle]} pointerEvents="none" onLayout={onLayout}>
      <SplashPhoto />
      <Animated.View style={[styles.logoContainer, logoStyle]}>
        <InkMark size={132} />
        <Animated.View entering={reduceMotion ? undefined : FadeInDown.duration(300).delay(560)} style={styles.wordRow}>
          <AMark size={22} />
          <Text style={styles.word}>UTOPILOT</Text>
        </Animated.View>
        <Animated.Text entering={reduceMotion ? undefined : FadeIn.duration(300).delay(700)} style={styles.tagline}>
          Every building, running
        </Animated.Text>
        <Animated.Text entering={reduceMotion ? undefined : FadeIn.duration(300).delay(800)} style={styles.quote}>
          Facilities management, on autopilot
        </Animated.Text>
      </Animated.View>
    </Animated.View>
  );
}

/* ---------------------------------------------------------------- the three-triangle A */

// Mark geometry is shared with the sign-in screen (components/brand/AutopilotMark).
const PIECES = MARK_PIECES;
const VIEWBOX = MARK_VIEWBOX;
// Teal night splash (owner 2026-11-23): white ink on the night photo of our tower.
const INK = '#FFFFFF';
const NIGHT = '#0B2A30';
const SPLASH_PHOTO = require('../../assets/images/login_night_tower.jpg');

const APolygon = Animated.createAnimatedComponent(Polygon);

/** Small solid mark used as the first letter of AUTOPILOT. */
function AMark({ size }: { size: number }) {
  return <AutopilotMark size={size} color={INK} />;
}

function InkPiece({ points, len, delay }: { points: string; len: number; delay: number }) {
  const draw = useSharedValue(reduceMotion ? 1 : 0);
  const fill = useSharedValue(reduceMotion ? 1 : 0);
  useEffect(() => {
    if (reduceMotion) return;
    draw.value = withDelay(delay, withTiming(1, { duration: 400, easing: Easing.out(Easing.cubic) }));
    fill.value = withDelay(440, withTiming(1, { duration: 200, easing: Easing.out(Easing.quad) }));
  }, [delay, draw, fill]);
  const props = useAnimatedProps(() => ({
    strokeDashoffset: len * (1 - draw.value),
    fillOpacity: fill.value,
  }));
  return <APolygon points={points} stroke={INK} strokeWidth={16} strokeLinejoin="round" fill={INK} strokeDasharray={[len, len]} animatedProps={props} />;
}

/** Concept 2 "Ink": the mark is drawn like a plan in black lines, then filled solid. */
function InkMark({ size }: { size: number }) {
  return (
    <Svg width={size * 0.83} height={size} viewBox={VIEWBOX}>
      {PIECES.map((p, i) => (
        <InkPiece key={i} points={p.points} len={p.len} delay={i * 70} />
      ))}
    </Svg>
  );
}

/** Our tower at night behind the logo, slowly drifting closer, shaded so the white mark reads. */
function SplashPhoto() {
  const z = useSharedValue(1.02);
  useEffect(() => {
    if (!reduceMotion) z.value = withTiming(1.1, { duration: 2600, easing: Easing.out(Easing.quad) });
  }, [z]);
  const st = useAnimatedStyle(() => ({ transform: [{ scale: z.value }] }));
  return (
    <View style={StyleSheet.absoluteFill}>
      <Animated.Image source={SPLASH_PHOTO} fadeDuration={0} style={[StyleSheet.absoluteFill, { width: '100%', height: '100%', resizeMode: 'cover' }, st]} />
      <LinearGradient colors={['rgba(11,42,48,0.84)', 'rgba(11,42,48,0.66)', 'rgba(11,42,48,0.94)']} locations={[0, 0.5, 1]} style={StyleSheet.absoluteFill} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFill,
    backgroundColor: NIGHT,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 9999,
  },
  logoContainer: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  wordRow: { flexDirection: 'row', alignItems: 'flex-end', marginTop: 26, gap: 2 },
  word: { fontFamily: 'Poppins-SemiBold', fontSize: 22, lineHeight: 24, letterSpacing: 4.2, color: INK },
  tagline: { fontFamily: 'Urbanist-SemiBold', fontSize: 16, color: '#FFFFFF', marginTop: 16, letterSpacing: 0.3 },
  quote: { fontFamily: 'Urbanist-Regular', fontSize: 13, color: 'rgba(255,255,255,0.72)', marginTop: 6, letterSpacing: 0.3 },
});

export default AnimatedSplash;
