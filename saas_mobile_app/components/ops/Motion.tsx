/**
 * Motion kit (owner 2026-11-20: "numbers like a speedometer, bars that grow, animations for
 * closed / approved / reassigned / material / vendor tag").
 *
 *   <CountUpText text="₹2.4L" style={…} />   numbers roll up from 0 (keeps ₹, %, commas, decimals)
 *   <GrowBar>…bar…</GrowBar>                 a bar (or segment row) grows left to right
 *   <AnimatedRing … />                       progress ring that sweeps to its value
 *   showSuccess({ title, sub, kind })        full-screen tick burst after an action (SuccessHost)
 *
 * All run on the UI thread except CountUpText (a short JS tween, ~25 frames) and respect the
 * phone's "Reduce motion" setting.
 */
import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Modal, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  ZoomIn,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { sounds } from '@/lib/sounds';
import { Check, PackageCheck, Store, UserRoundCheck, CircleCheckBig, ShieldCheck } from 'lucide-react-native';
import { haptics } from '@/lib/haptics';
import { OC, OF } from './theme';

let reduceMotion = false;
AccessibilityInfo.isReduceMotionEnabled?.().then((v) => (reduceMotion = !!v)).catch(() => {});

/* ------------------------------------------------------------- count up */

const NUM = /-?\d[\d,]*(\.\d+)?/;

// Start-up audit 2026-11-22: every count-up re-renders ~45 times; dozens of them ran under the splash
// (invisible) and kept the JS thread busy ~3 s. Until the splash is gone numbers show their value at once.
let motionReady = false;
export function markMotionReady() {
  motionReady = true;
}

export function CountUpText({ text, style, duration = 750, numberOfLines }: { text: string | number; style?: StyleProp<TextStyle>; duration?: number; numberOfLines?: number }) {
  const str = String(text ?? '');
  const m = str.match(NUM);
  const [shown, setShown] = useState(m && !reduceMotion && motionReady ? str.replace(NUM, '0') : str);
  const last = useRef<number>(0);

  useEffect(() => {
    if (!m || reduceMotion) {
      setShown(str);
      return;
    }
    const raw = m[0];
    const target = Number(raw.replace(/,/g, ''));
    if (!isFinite(target)) {
      setShown(str);
      return;
    }
    if (!motionReady || target === last.current) {
      // Under the splash, or the same number again after a refresh: no animation, no per-frame renders.
      last.current = target;
      setShown(str);
      return;
    }
    const decimals = (raw.split('.')[1] ?? '').length;
    const commas = raw.includes(',');
    const from = last.current;
    const t0 = Date.now();
    let raf = 0;
    const fmt = (n: number) => {
      const fixed = n.toFixed(decimals);
      if (!commas) return fixed;
      const [i, d] = fixed.split('.');
      return Number(i).toLocaleString('en-IN') + (d ? `.${d}` : '');
    };
    const tick = () => {
      const p = Math.min(1, (Date.now() - t0) / duration);
      const e = 1 - Math.pow(1 - p, 3); // ease-out cubic
      setShown(str.replace(NUM, fmt(from + (target - from) * e)));
      if (p < 1) raf = requestAnimationFrame(tick);
      else last.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [str]);

  return (
    <Text style={style} numberOfLines={numberOfLines} accessibilityLabel={str}>
      {shown}
    </Text>
  );
}

/* ------------------------------------------------------------- grow bar */

/** Wrap any bar / segment row: it is revealed left to right on mount and when `k` changes. */
export function GrowBar({ children, style, delay = 120, k }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; delay?: number; k?: string | number }) {
  const p = useSharedValue(reduceMotion ? 1 : 0);
  useEffect(() => {
    if (reduceMotion) return;
    p.value = 0;
    p.value = withDelay(delay, withTiming(1, { duration: 800, easing: Easing.out(Easing.cubic) }));
  }, [k, delay, p]);
  const a = useAnimatedStyle(() => ({ width: `${p.value * 100}%` }));
  return (
    <View style={[{ overflow: 'hidden' }, style]}>
      <Animated.View style={[{ overflow: 'hidden' }, a]}>
        <View style={{ width: '100%' }}>{children}</View>
      </Animated.View>
    </View>
  );
}

/** A simple bar whose fill grows to `value` (0..100). */
export function AnimatedBar({ value, color = OC.primary, track = OC.hairline, height = 8, style }: { value: number; color?: string; track?: string; height?: number; style?: StyleProp<ViewStyle> }) {
  const v = Math.max(0, Math.min(100, value || 0));
  const p = useSharedValue(reduceMotion ? v : 0);
  useEffect(() => {
    p.value = reduceMotion ? v : withDelay(120, withTiming(v, { duration: 850, easing: Easing.out(Easing.cubic) }));
  }, [v, p]);
  const a = useAnimatedStyle(() => ({ width: `${p.value}%` }));
  return (
    <View style={[{ height, backgroundColor: track, borderRadius: height, overflow: 'hidden' }, style]}>
      <Animated.View style={[{ height: '100%', backgroundColor: color, borderRadius: height }, a]} />
    </View>
  );
}

/* ------------------------------------------------------------- ring */

const ACircle = Animated.createAnimatedComponent(Circle);

/** Progress ring that sweeps from 0 to `value` (0..100), like a gauge. */
export function AnimatedRing({ size, stroke, value, color = OC.primary, track = '#E6EEF0', children }: { size: number; stroke: number; value: number; color?: string; track?: string; children?: React.ReactNode }) {
  const r = (size - stroke) / 2;
  const C = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value || 0));
  const p = useSharedValue(reduceMotion ? v : 0);
  useEffect(() => {
    p.value = reduceMotion ? v : withDelay(150, withTiming(v, { duration: 1000, easing: Easing.out(Easing.cubic) }));
  }, [v, p]);
  const props = useAnimatedProps(() => ({ strokeDasharray: [(p.value / 100) * C, C] as any }));
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={track} strokeWidth={stroke} fill="none" />
        <ACircle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={stroke} fill="none" strokeLinecap="round" animatedProps={props} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </Svg>
      {children}
    </View>
  );
}

/* ------------------------------------------------------------- success burst */

export type SuccessKind = 'closed' | 'approved' | 'reassigned' | 'material' | 'vendor' | 'done';
type SuccessMsg = { id: number; kind: SuccessKind; title: string; sub?: string };

const ICON: Record<SuccessKind, any> = {
  closed: CircleCheckBig,
  approved: ShieldCheck,
  reassigned: UserRoundCheck,
  material: PackageCheck,
  vendor: Store,
  done: Check,
};
const TONE: Record<SuccessKind, string> = {
  closed: '#10B981',
  approved: '#10B981',
  reassigned: '#1D4E56',
  material: '#7C3AED',
  vendor: '#D97706',
  done: '#1D4E56',
};

let pushSuccess: ((m: SuccessMsg) => void) | null = null;
let sseq = 0;

/** Show the success burst (falls back silently when the host is not mounted). */
export function showSuccess(opts: { kind?: SuccessKind; title: string; sub?: string }) {
  haptics.success();
  sounds.success();
  pushSuccess?.({ id: ++sseq, kind: opts.kind ?? 'done', title: opts.title, sub: opts.sub });
}

export function SuccessHost() {
  const [msg, setMsg] = useState<SuccessMsg | null>(null);
  useEffect(() => {
    pushSuccess = (m) => setMsg(m);
    return () => {
      pushSuccess = null;
    };
  }, []);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 900);
    return () => clearTimeout(t);
  }, [msg]);
  if (!msg) return null;
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={() => setMsg(null)}>
      <Animated.View entering={FadeIn.duration(120)} exiting={FadeOut.duration(180)} style={st.backdrop} pointerEvents="none">
        <Burst key={msg.id} msg={msg} />
      </Animated.View>
    </Modal>
  );
}

function Burst({ msg }: { msg: SuccessMsg }) {
  const Icon = ICON[msg.kind];
  const tone = TONE[msg.kind];
  const ring = useSharedValue(0);
  const tick = useSharedValue(0);
  useEffect(() => {
    ring.value = withTiming(1, { duration: 560, easing: Easing.out(Easing.cubic) });
    tick.value = withDelay(60, withSequence(withSpring(1.15, { damping: 9, stiffness: 220 }), withSpring(1, { damping: 12 })));
  }, [ring, tick]);
  const ringStyle = useAnimatedStyle(() => ({ transform: [{ scale: 0.6 + ring.value * 0.9 }], opacity: 0.55 * (1 - ring.value) }));
  const tickStyle = useAnimatedStyle(() => ({ transform: [{ scale: tick.value }] }));
  return (
    <Animated.View entering={ZoomIn.duration(200)} style={st.card}>
      <View style={{ width: 96, height: 96, alignItems: 'center', justifyContent: 'center' }}>
        <Animated.View style={[st.ring, { borderColor: tone }, ringStyle]} />
        <Animated.View style={[st.disc, { backgroundColor: tone }, tickStyle]}>
          <Icon size={38} color="#fff" strokeWidth={2.4} />
        </Animated.View>
      </View>
      <Text style={st.title}>{msg.title}</Text>
      {msg.sub ? <Text style={st.sub}>{msg.sub}</Text> : null}
    </Animated.View>
  );
}

/* ------------------------------------------------------------- stagger */

/** How many rows animate in; rows below the first screen appear without motion (and when cells recycle). */
const STAGGER_ROWS = 8;
/** Rows already shown in this app session, so a refresh or tab return does not replay the entrance. */
const seenRows = new Set<string>();

/**
 * Bring list rows in one after another (UX plan rule 3): fade + 8 px rise, 220 ms, 35 ms apart, first 8 rows only.
 * `id` makes it play once per row per session (rule 18: frequent screens stay calm).
 */
export function StaggerIn({ index, id, children, style }: { index: number; id?: string; children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  // Decided once on mount; the same element type is always rendered so children never remount.
  const play = useRef<boolean | null>(null);
  if (play.current === null) {
    // Not under the splash: rows mounted there are already in place when the home appears.
    play.current = motionReady && !reduceMotion && index < STAGGER_ROWS && !(id && seenRows.has(id));
    if (id) seenRows.add(id);
  }
  return (
    <Animated.View
      style={style}
      entering={play.current ? FadeInDown.duration(220).delay(index * 35).withInitialValues({ opacity: 0, transform: [{ translateY: 8 }] }) : undefined}
    >
      {children}
    </Animated.View>
  );
}

/** Small looping pulse (e.g. a "live" dot). */
export function Pulse({ size = 10, color = OC.success }: { size?: number; color?: string }) {
  const v = useSharedValue(0);
  useEffect(() => {
    v.value = withRepeat(withTiming(1, { duration: 1200 }), -1, false);
  }, [v]);
  const a = useAnimatedStyle(() => ({ transform: [{ scale: 1 + v.value * 1.4 }], opacity: 0.5 * (1 - v.value) }));
  return (
    <View style={{ width: size, height: size }}>
      <Animated.View style={[StyleSheet.absoluteFill, { borderRadius: size, backgroundColor: color }, a]} />
      <View style={[StyleSheet.absoluteFill, { borderRadius: size, backgroundColor: color }]} />
    </View>
  );
}

const st = StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(13,48,54,0.18)' },
  card: { alignItems: 'center', backgroundColor: '#fff', borderRadius: 28, paddingVertical: 26, paddingHorizontal: 30, minWidth: 220, maxWidth: 300, shadowColor: '#0F172A', shadowOpacity: 0.18, shadowRadius: 24, shadowOffset: { width: 0, height: 10 }, elevation: 16 },
  ring: { position: 'absolute', width: 96, height: 96, borderRadius: 48, borderWidth: 6 },
  disc: { width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: OF.display, fontSize: 17, color: OC.text, marginTop: 14, textAlign: 'center' },
  sub: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginTop: 4, textAlign: 'center' },
});
