/**
 * Small connection pill under the status bar (owner 2026-11-20: the dark "Slow Network Detected"
 * strap dropped over the header and looked broken). One light pill, one message at a time:
 *   slow    → a thin moving line under the status bar, no text (owner 2026-11-24: the "Slow connection ·
 *             loading…" pill looked unprofessional); hides after 4 s or when the request finishes
 *   offline → "You're offline · showing saved data" (stays until back online)
 *   error   → "Having trouble connecting"      (hides after 4 s; only after repeated failures, utils/networkToast)
 * Look (owner 2026-12-14: "it's moving, it doesn't look good"): a steady navy pill that fades in and out in
 * place, no slide or spring.
 *   online  → "Back online"                    (hides after 2.5 s)
 *   updated → "Updated just now"               (hides after 1.6 s; after a pull to refresh, hooks/usePullToRefresh)
 * Fed by utils/networkToast (same calls as before), so every caller gets the new look.
 */
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, { FadeIn, FadeOut, useSharedValue, useAnimatedStyle, withRepeat, withTiming, Easing, cancelAnimation } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Check, CloudOff, Wifi, WifiOff } from 'lucide-react-native';
import { OC, OF, OR } from '@/components/ops/theme';

export type NetworkPillKind = 'slow' | 'offline' | 'error' | 'online' | 'updated';
type Msg = { kind: NetworkPillKind; text: string; id: number };

let listener: ((m: Msg | null) => void) | null = null;
let seq = 0;
let current: NetworkPillKind | null = null;

/** Show (or replace) the pill. Offline wins over slow/error until "online" arrives. */
export function showNetworkPill(kind: NetworkPillKind, text?: string) {
  if (current === 'offline' && (kind === 'slow' || kind === 'error' || kind === 'updated')) return;
  // A connection message on screen wins over the small "updated" note.
  if (kind === 'updated' && (current === 'error' || current === 'online')) return;
  current = kind;
  const fallback: Record<NetworkPillKind, string> = {
    slow: 'Slow connection · loading…',
    offline: "You're offline · showing saved data",
    error: 'Having trouble connecting',
    online: 'Back online',
    updated: 'Updated just now',
  };
  listener?.({ kind, text: text || fallback[kind], id: ++seq });
}

const HIDE_MS: Record<NetworkPillKind, number | null> = { slow: 4000, error: 4000, online: 2500, offline: null, updated: 2000 };

export default function NetworkPill() {
  const insets = useSafeAreaInsets();
  const [msg, setMsg] = useState<Msg | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    listener = (m) => {
      if (timer.current) clearTimeout(timer.current);
      setMsg(m);
      const ms = m ? HIDE_MS[m.kind] : null;
      if (m && ms) {
        timer.current = setTimeout(() => {
          setMsg(null);
          current = null;
        }, ms);
      }
    };
    return () => {
      listener = null;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  if (!msg) return null;
  if (msg.kind === 'slow') return <LoadingLine top={insets.top} key={msg.id} />;
  const iconColor = msg.kind === 'online' || msg.kind === 'updated' ? '#86EFAC' : OC.secondaryLight;
  const Icon = msg.kind === 'updated' ? Check : msg.kind === 'online' ? Wifi : msg.kind === 'offline' ? WifiOff : CloudOff;

  return (
    <View pointerEvents="none" style={[s.host, { top: insets.top + 6 }]}>
      <Animated.View key={msg.id} entering={FadeIn.duration(220)} exiting={FadeOut.duration(220)} style={s.pill}>
        <View style={s.icon}>
          <Icon size={13} color={iconColor} strokeWidth={2.4} />
        </View>
        <Text style={s.text} numberOfLines={1}>
          {msg.text}
        </Text>
      </Animated.View>
    </View>
  );
}

/** Slow request: a slim brand-coloured segment sliding along a hairline track under the status bar. */
function LoadingLine({ top }: { top: number }) {
  const { width } = useWindowDimensions();
  const x = useSharedValue(-0.35);
  useEffect(() => {
    x.value = withRepeat(withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.cubic) }), -1, false);
    return () => cancelAnimation(x);
  }, [x]);
  const seg = useAnimatedStyle(() => ({ transform: [{ translateX: x.value * width }] }));
  return (
    <Animated.View
      pointerEvents="none"
      entering={FadeIn.duration(150)}
      exiting={FadeOut.duration(200)}
      style={[s.track, { top }]}
      accessibilityLabel="Loading"
      accessibilityRole="progressbar"
    >
      <Animated.View style={[s.segment, { width: width * 0.35 }, seg]} />
    </Animated.View>
  );
}

const s = StyleSheet.create({
  track: { position: 'absolute', left: 0, right: 0, height: 3, overflow: 'hidden', backgroundColor: 'rgba(112,143,150,0.15)', zIndex: 9999, elevation: 30 },
  segment: { height: 3, borderRadius: 2, backgroundColor: OC.primary },
  host: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 9999, elevation: 30 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    maxWidth: '88%',
    paddingLeft: 5,
    paddingRight: 14,
    height: 34,
    borderRadius: OR.pill,
    backgroundColor: OC.navy,
    // Light edge so the pill still reads on the navy dashboard header.
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.28)',
    shadowColor: '#0F172A',
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  icon: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.1)' },
  text: { flexShrink: 1, fontFamily: OF.body, fontSize: 13, color: '#fff' },
});
