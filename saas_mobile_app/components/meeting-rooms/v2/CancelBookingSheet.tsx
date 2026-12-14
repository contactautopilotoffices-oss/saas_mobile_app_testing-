/**
 * Cancel booking confirmation (owner 2026-12-14: "change UI and color for cancel booking modal box").
 * Replaces the plain system Alert: brand card with the booking summary, what happens to the credits,
 * and two clear buttons (Keep booking is the safe default, cancel is red and shows progress).
 */
import React, { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';
import { CalendarX2, Clock, MapPin } from 'lucide-react-native';
import { OC, OF } from '@/components/ops/theme';

export type CancelTarget = {
  room: string;
  location?: string | null;
  day: string;
  range: string;
  /** e.g. "1h will be refunded to your credits". Omit to hide. */
  creditNote?: string | null;
};

const RED = '#C2410C';
const RED_SOFT = '#FDEDE4';

export function CancelBookingSheet({
  target,
  onKeep,
  onConfirm,
}: {
  target: CancelTarget | null;
  onKeep: () => void;
  /** Runs the cancel; the box stays open with a spinner until it settles, then closes. */
  onConfirm: () => Promise<unknown> | void;
}) {
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
    }
  };
  // Close a moment after the tap ends, so the same tap doesn't fall through to the screen behind.
  const keep = () => {
    if (!busy) setTimeout(onKeep, 160);
  };

  return (
    <Modal visible={!!target} transparent animationType="fade" onRequestClose={keep} statusBarTranslucent>
      <Pressable style={s.backdrop} onPress={keep} accessibilityRole="button" accessibilityLabel="Keep booking">
        {target ? (
          <Animated.View entering={ZoomIn.duration(220)} style={s.card} onStartShouldSetResponder={() => true}>
            <View style={s.iconRing}>
              <View style={s.iconDot}>
                <CalendarX2 size={26} color="#fff" />
              </View>
            </View>
            <Text style={s.title}>Cancel this booking?</Text>
            <Text style={s.sub}>The room will open up for others to book.</Text>

            <Animated.View entering={FadeIn.delay(80)} style={s.summary}>
              <Text style={s.label}>ROOM</Text>
              <Text style={s.room} numberOfLines={1}>{target.room}</Text>
              {target.location ? (
                <View style={s.row}>
                  <MapPin size={13} color={OC.secondaryLight} />
                  <Text style={s.rowText} numberOfLines={1}>{target.location}</Text>
                </View>
              ) : null}
              <View style={s.row}>
                <Clock size={13} color={OC.secondaryLight} />
                <Text style={s.rowText}>{target.day} · {target.range}</Text>
              </View>
            </Animated.View>

            {target.creditNote ? (
              <View style={s.note}>
                <Text style={s.noteText}>{target.creditNote}</Text>
              </View>
            ) : null}

            <View style={s.btns}>
              <Pressable onPress={keep} disabled={busy} style={({ pressed }) => [s.btn, s.keep, pressed && { opacity: 0.8 }]} accessibilityRole="button">
                <Text style={[s.btnText, { color: OC.navy }]}>Keep booking</Text>
              </Pressable>
              <Pressable onPress={confirm} disabled={busy} style={({ pressed }) => [s.btn, s.cancel, (pressed || busy) && { opacity: 0.85 }]} accessibilityRole="button">
                {busy ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.btnText}>Yes, cancel</Text>}
              </Pressable>
            </View>
          </Animated.View>
        ) : null}
      </Pressable>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(16,24,28,0.55)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 22 },
  card: { alignSelf: 'stretch', backgroundColor: '#fff', borderRadius: 28, padding: 22, alignItems: 'center', borderTopWidth: 3, borderTopColor: OC.secondary },
  iconRing: { width: 78, height: 78, borderRadius: 39, backgroundColor: RED_SOFT, alignItems: 'center', justifyContent: 'center' },
  iconDot: { width: 56, height: 56, borderRadius: 28, backgroundColor: RED, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: OF.display, fontSize: 21, color: OC.text, marginTop: 14 },
  sub: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginTop: 4, textAlign: 'center' },
  summary: { alignSelf: 'stretch', backgroundColor: OC.navy, borderRadius: 18, padding: 16, marginTop: 18 },
  label: { fontFamily: OF.body, fontSize: 11, letterSpacing: 1, color: OC.secondaryLight },
  room: { fontFamily: OF.display, fontSize: 19, color: '#fff', marginTop: 2, marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  rowText: { flex: 1, fontFamily: OF.body, fontSize: 13, color: 'rgba(255,255,255,0.85)' },
  note: { alignSelf: 'stretch', backgroundColor: OC.secondarySoft, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, marginTop: 10 },
  noteText: { fontFamily: OF.body, fontSize: 13, color: OC.secondaryDark, textAlign: 'center' },
  btns: { flexDirection: 'row', gap: 10, alignSelf: 'stretch', marginTop: 20 },
  btn: { flex: 1, minHeight: 52, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  keep: { backgroundColor: '#fff', borderWidth: 1.5, borderColor: OC.navy },
  cancel: { backgroundColor: RED },
  btnText: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
});

