/**
 * Standard loading / not found / no access / offline / error states for the Ops screens
 * (audit 2026-11-20: 50 screens showed only a spinner, and most detail screens showed a blank
 * or endless spinner for a deleted record or a refused request).
 *
 *   <OpsSkeleton variant="detail" />           shape of the content while it loads
 *   <OpsState kind={stateKind(error)} onRetry={refetch} onBack={router.back} />
 */
import React, { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming, Easing } from 'react-native-reanimated';
import { CloudOff, FileQuestion, Inbox, Lock, RotateCw, SearchX, WifiOff } from 'lucide-react-native';
import { OC, OF, OR, TINT } from './theme';
import Tap from '@/components/ui/Tap';
import ShimmerBlock from '@/components/ui/Skeleton';

/* ------------------------------------------------------------------ skeleton */


// Every bar is the shared shimmer block (components/ui/Skeleton), so all client pages load the same way.
function Bar({ w = '100%', h = 12, r = 6, style }: { w?: any; h?: number; r?: number; style?: StyleProp<ViewStyle> }) {
  return <ShimmerBlock width={w} height={h} borderRadius={r} style={style} />;
}

export function OpsSkeleton({ variant = 'list', count = 4, style }: { variant?: 'list' | 'detail' | 'cards' | 'tiles' | 'bookings' | 'refills' | 'rooms' | 'slots'; count?: number; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ gap: 12 }, style]} accessibilityLabel="Loading" accessibilityRole="progressbar">
      {/* Owner 2026-12-14 "use proper skeletons": the next four mirror the real cards, so loading looks like the page. */}
      {variant === 'bookings' ? (
        <>
          <Bar w={90} h={14} r={7} style={{ marginTop: 4 }} />
          {Array.from({ length: count }, (_, i) => (
            <View key={i} style={[st.card, { padding: 0, overflow: 'hidden' }]}>
              <View style={{ flexDirection: 'row', gap: 14, padding: 16 }}>
                <Bar w={56} h={64} r={14} />
                <View style={{ flex: 1, gap: 9 }}>
                  <Bar w={110} h={20} r={10} />
                  <Bar w="55%" h={16} />
                  <Bar w="40%" h={12} />
                </View>
              </View>
              <Bar w="70%" h={11} style={{ marginHorizontal: 16, marginBottom: 14 }} />
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderTopWidth: 1, borderTopColor: '#EEF2F4', padding: 14 }}>
                <Bar w="38%" h={11} />
                <Bar w={84} h={32} r={16} />
              </View>
            </View>
          ))}
        </>
      ) : variant === 'refills' ? (
        Array.from({ length: count }, (_, i) => (
          <View key={i} style={[st.card, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
            <Bar w={44} h={44} r={14} />
            <View style={{ flex: 1, gap: 8 }}>
              <Bar w="50%" h={14} />
              <Bar w="70%" h={11} />
            </View>
            <Bar w={72} h={26} r={13} />
          </View>
        ))
      ) : variant === 'rooms' ? (
        Array.from({ length: count }, (_, i) => (
          <View key={i} style={[st.card, { padding: 0, overflow: 'hidden' }]}>
            <Bar w="100%" h={150} r={0} />
            <View style={{ padding: 16, gap: 9 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Bar w="45%" h={18} />
                <Bar w={64} h={14} />
              </View>
              <Bar w="75%" h={11} />
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                {[0, 1, 2, 3].map((k) => (
                  <Bar key={k} w={56} h={30} r={15} />
                ))}
              </View>
            </View>
          </View>
        ))
      ) : variant === 'slots' ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {Array.from({ length: count }, (_, i) => (
            <View key={i} style={{ width: '23%', height: 58, borderRadius: 16, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              <Bar w="55%" h={14} />
              <Bar w="30%" h={9} />
            </View>
          ))}
        </View>
      ) : variant === 'detail' ? (
        <>
          <View style={st.card}>
            <Bar w="40%" h={10} />
            <Bar w="75%" h={22} style={{ marginTop: 12 }} />
            <Bar w="55%" h={12} style={{ marginTop: 10 }} />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
              <Bar w={80} h={30} r={15} />
              <Bar w={110} h={30} r={15} />
            </View>
          </View>
          {[0, 1, 2].map((i) => (
            <View key={i} style={[st.card, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
              <Bar w={44} h={44} r={14} />
              <View style={{ flex: 1, gap: 8 }}>
                <Bar w="60%" h={13} />
                <Bar w="40%" h={10} />
              </View>
            </View>
          ))}
        </>
      ) : variant === 'tiles' ? (
        // The Ops home's tiles while their numbers load (owner 2026-11-24: "No wallets yet" / "0 overdue" on a slow
        // connection looked broken): one wide tile, two rows of half tiles, one wide tile.
        <>
          <View style={[st.card, { height: 128 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Bar w={48} h={48} r={16} />
              <View style={{ flex: 1, gap: 8 }}>
                <Bar w="45%" h={12} />
                <Bar w="30%" h={22} />
              </View>
            </View>
            <Bar w="100%" h={8} style={{ marginTop: 18 }} />
          </View>
          {[0, 1].map((row) => (
            <View key={row} style={{ flexDirection: 'row', gap: 12 }}>
              {[0, 1].map((i) => (
                <View key={i} style={[st.card, { flex: 1, height: 176 }]}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Bar w={32} h={32} r={10} />
                    <Bar w="55%" h={12} />
                  </View>
                  <Bar w="45%" h={26} style={{ marginTop: 18 }} />
                  <Bar w="70%" h={10} style={{ marginTop: 10 }} />
                  <Bar w="100%" h={6} style={{ marginTop: 18 }} />
                  <Bar w="60%" h={10} style={{ marginTop: 14 }} />
                </View>
              ))}
            </View>
          ))}
          <View style={[st.card, { height: 104 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Bar w={48} h={48} r={16} />
              <View style={{ flex: 1, gap: 8 }}>
                <Bar w="40%" h={12} />
                <Bar w="25%" h={20} />
              </View>
            </View>
          </View>
        </>
      ) : variant === 'cards' ? (
        <>
          <View style={[st.card, { height: 150 }]}>
            <Bar w="35%" h={10} />
            <Bar w="25%" h={28} style={{ marginTop: 14 }} />
            <Bar w="100%" h={8} style={{ marginTop: 20 }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            {[0, 1].map((i) => (
              <View key={i} style={[st.card, { flex: 1, height: 120 }]}>
                <Bar w={30} h={30} r={10} />
                <Bar w="70%" h={12} style={{ marginTop: 14 }} />
                <Bar w="45%" h={18} style={{ marginTop: 8 }} />
              </View>
            ))}
          </View>
        </>
      ) : (
        Array.from({ length: count }, (_, i) => (
          <View key={i} style={st.card}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Bar w={70} h={22} r={11} />
              <Bar w={54} h={22} r={11} />
            </View>
            <Bar w="85%" h={15} style={{ marginTop: 12 }} />
            <Bar w="45%" h={11} style={{ marginTop: 8 }} />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14 }}>
              <Bar w={24} h={24} r={12} />
              <Bar w="30%" h={11} />
            </View>
          </View>
        ))
      )}
    </View>
  );
}

/* ------------------------------------------------------------------ states */

export type StateKind = 'not_found' | 'no_access' | 'offline' | 'error';

/** Map an error (ServerApiError, "Server error 403: …", network failure) to a state. */
export function stateKind(err: unknown, status?: number | null): StateKind {
  const code = status ?? (err as any)?.statusCode ?? (err as any)?.status ?? Number(String((err as any)?.code ?? '').match(/^\d{3}$/)?.[0] ?? NaN);
  const msg = String((err as any)?.message ?? err ?? '').toLowerCase();
  if (code === 404 || /\b404\b|not found/.test(msg)) return 'not_found';
  if (code === 403 || /\b403\b|forbidden|no access|not allowed/.test(msg)) return 'no_access';
  if (/network|fetch failed|timeout|aborted|offline|slow/.test(msg)) return 'offline';
  return 'error';
}

const COPY: Record<StateKind, { icon: any; tone: { bg: string; fg: string }; title: string; sub: string }> = {
  not_found: { icon: FileQuestion, tone: TINT.slate, title: 'Not found', sub: 'This item was removed or the link is wrong.' },
  no_access: { icon: Lock, tone: TINT.amber, title: "You don't have access", sub: 'Ask your admin if you need to see this.' },
  offline: { icon: WifiOff, tone: TINT.blue, title: "You're offline", sub: 'Check your connection. It reloads when you are back online.' },
  error: { icon: CloudOff, tone: TINT.red, title: "Couldn't load this", sub: 'Something went wrong on our side. Try again.' },
};

export function OpsState({
  kind,
  title,
  sub,
  onRetry,
  onBack,
  onHome,
  style,
}: {
  kind: StateKind;
  title?: string;
  sub?: string;
  onRetry?: () => void;
  onBack?: () => void;
  /** Primary "Go to Home" (used by the not-found page). */
  onHome?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const c = COPY[kind];
  const Icon = c.icon;
  const canRetry = !!onRetry && (kind === 'offline' || kind === 'error');
  return (
    <View style={[st.state, style]} accessibilityRole="alert">
      <View style={[st.iconWrap, { backgroundColor: c.tone.bg }]}>
        <Icon size={26} color={c.tone.fg} strokeWidth={2} />
      </View>
      <Text style={st.title}>{title ?? c.title}</Text>
      <Text style={st.sub}>{sub ?? c.sub}</Text>
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 18 }}>
        {onBack ? (
          <Tap onPress={onBack} style={({ pressed }) => [st.btn, st.ghost, pressed && { opacity: 0.8 }]} accessibilityRole="button">
            <Text style={[st.btnText, { color: OC.text }]}>Go back</Text>
          </Tap>
        ) : null}
        {canRetry ? (
          <Tap onPress={onRetry} style={({ pressed }) => [st.btn, pressed && { opacity: 0.85 }]} accessibilityRole="button">
            <RotateCw size={15} color="#fff" />
            <Text style={st.btnText}>Try again</Text>
          </Tap>
        ) : null}
        {onHome ? (
          <Tap onPress={onHome} style={({ pressed }) => [st.btn, pressed && { opacity: 0.85 }]} accessibilityRole="button">
            <Text style={st.btnText}>Go to Home</Text>
          </Tap>
        ) : null}
      </View>
    </View>
  );
}

/* ------------------------------------------------------------------ empty */

/**
 * Empty list (audit 2026-11-20): icon + title + one hint + one action, the same everywhere.
 * With `query` / `filtered` it becomes "No results for 'x'" with Clear.
 */
export function OpsEmpty({
  icon: Icon = Inbox,
  title,
  sub,
  action,
  query,
  filtered,
  onClear,
  style,
}: {
  icon?: any;
  title: string;
  sub?: string;
  action?: { label: string; onPress: () => void };
  query?: string;
  filtered?: boolean;
  onClear?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const q = (query ?? '').trim();
  const searching = !!q || !!filtered;
  const T = searching ? SearchX : Icon;
  return (
    <View style={[st.state, style]}>
      <View style={[st.iconWrap, { backgroundColor: TINT.slate.bg }]}>
        <T size={26} color={TINT.slate.fg} strokeWidth={2} />
      </View>
      <Text style={st.title}>{searching ? (q ? `No results for "${q}"` : 'Nothing matches these filters') : title}</Text>
      <Text style={st.sub}>{searching ? 'Try another word, or clear the search and filters.' : sub}</Text>
      {searching && onClear ? (
        <Tap onPress={onClear} style={({ pressed }) => [st.btn, st.ghost, { marginTop: 18 }, pressed && { opacity: 0.8 }]} accessibilityRole="button">
          <Text style={[st.btnText, { color: OC.text }]}>Clear search and filters</Text>
        </Tap>
      ) : !searching && action ? (
        <Tap onPress={action.onPress} style={({ pressed }) => [st.btn, { marginTop: 18 }, pressed && { opacity: 0.85 }]} accessibilityRole="button">
          <Text style={st.btnText}>{action.label}</Text>
        </Tap>
      ) : null}
    </View>
  );
}

const st = StyleSheet.create({
  card: { backgroundColor: '#fff', borderRadius: OR.xl, padding: 16 },
  state: { alignItems: 'center', paddingVertical: 48, paddingHorizontal: 24 },
  iconWrap: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: OF.display, fontSize: 17, color: OC.text, marginTop: 14, textAlign: 'center' },
  sub: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginTop: 6, textAlign: 'center', lineHeight: 19 },
  btn: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 44, paddingHorizontal: 18, borderRadius: 14, backgroundColor: OC.navy },
  ghost: { backgroundColor: '#E9EEF0' },
  btnText: { fontFamily: OF.display, fontSize: 14, color: '#fff' },
});
