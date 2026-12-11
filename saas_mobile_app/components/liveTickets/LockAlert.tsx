/**
 * Lock-screen "ticket assigned to you" alert (Figma "10 Ticket assigned alerts" 02 / 04 / 06 / 07 / 08).
 * Rendered by the native AlertActivity (registered as "ticket_alert" in index.js), which is the only screen
 * allowed over the lock screen. Data comes from the push (lib/liveTickets/headless.ts → lock queue), so it
 * works when the app was closed.
 *
 *  View ticket → opens the ticket in the main app (Android asks to unlock first), closes this screen.
 *  Reassign    → the same reassign sheet as in the app, without opening the app (Figma 06).
 *  Silence     → stops the sound and vibration; the alert stays until opened.
 */
import React, { useEffect, useState } from 'react';
import { BackHandler, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { Bell, BellOff, ChevronRight, UsersRound } from 'lucide-react-native';
import Tap from '@/components/ui/Tap';
import { OC } from '@/components/ops/theme';
import { ReassignSheet, ReassignedView, Ripples, TicketCard, ago, s, t12, useRinging } from './AlertParts';
import { markOpened, type QueuedAlert } from '@/lib/liveTickets/assigned';
import { readLockQueue, removeFromLockQueue } from '@/lib/liveTickets/lockQueue';
import { loadAlertSettings } from '@/lib/liveTickets/settings';
import { notifeeMod } from '@/lib/liveTickets/notifee';

function close() {
  BackHandler.exitApp(); // finishes AlertActivity only (its own task)
}

function Inner() {
  const insets = useSafeAreaInsets();
  const [queue, setQueue] = useState<QueuedAlert[] | null>(null);
  const [ringing, setRinging] = useState(true);
  const [sheet, setSheet] = useState(false);
  const [done, setDone] = useState<{ name: string } | null>(null);

  useEffect(() => {
    void (async () => {
      await loadAlertSettings();
      const q = await readLockQueue();
      setQueue(q.map((ticket) => ({ ticket, reason: 'new' as const })));
      // The full-screen notification rang until now; from here this screen rings (media bell in silent mode).
      const m = notifeeMod();
      if (m) {
        for (const t of q) await m.default.cancelNotification(`tkt-assigned-${t.id}`).catch(() => null);
        const init = await m.default.getInitialNotification().catch(() => null);
        if (init?.pressAction?.id === 'reassign') setSheet(true);
      }
    })();
  }, []);

  const current = queue?.[0];
  useRinging(ringing && !!current && !done, current?.ticket);

  useEffect(() => {
    if (queue && !current && !done) close();
  }, [queue, current, done]);

  if (!queue || (!current && !done)) return <View style={{ flex: 1, backgroundColor: OC.heroFrom }} />;

  const next = async (id: string) => {
    await removeFromLockQueue(id);
    setQueue((q) => (q ?? []).filter((a) => a.ticket.id !== id));
  };

  const view = async () => {
    if (!current) return;
    setRinging(false);
    const t = current.ticket;
    await markOpened(t.id);
    await removeFromLockQueue(t.id);
    await Linking.openURL(`autopilot://property/${t.property_id}/tickets/${t.id}`).catch(() => null);
    close();
  };

  return (
    <View style={{ flex: 1 }}>
      <LinearGradient colors={['#123B42', '#1D4E56', '#2F6B73']} style={StyleSheet.absoluteFill} />
      <ScrollView contentContainerStyle={{ flexGrow: 1, paddingTop: insets.top + 18, paddingBottom: insets.bottom + 18, paddingHorizontal: 20 }} bounces={false}>
        {done ? (
          <ReassignedView name={done.name} left={queue.length} onNext={() => setDone(null)} onFinish={close} />
        ) : current ? (
          <>
            <Text style={s.when}>
              {new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })} · {t12(new Date().toISOString())}
            </Text>
            <View style={s.bellWrap}>
              {ringing ? <Ripples /> : null}
              <View style={s.bell}>{ringing ? <Bell size={38} color={OC.heroFrom} strokeWidth={2.2} /> : <BellOff size={36} color={OC.heroFrom} />}</View>
            </View>
            <Text style={s.h1}>{queue.length > 1 ? `${queue.length} tickets assigned to you` : 'Ticket assigned to you'}</Text>
            <Text style={s.h2}>
              {[ringing ? 'Ringing' : 'Silenced', current.ticket.ticket_number ? String(current.ticket.ticket_number) : null, current.ticket.created_at ? `raised ${ago(current.ticket.created_at)}` : null]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            <View style={{ marginTop: 22 }}>
              {queue.length > 1 ? (
                <View style={s.stackBehind}>
                  <Text style={s.stackText}>+{queue.length - 1} more</Text>
                </View>
              ) : null}
              <Animated.View key={current.ticket.id} entering={FadeInDown.duration(260)}>
                <TicketCard a={current} />
              </Animated.View>
            </View>
            <View style={{ flex: 1, minHeight: 24 }} />
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <Tap onPress={() => setSheet(true)} style={[s.btn, s.btnGhost, { flex: 0.85 }]} accessibilityLabel="Reassign">
                <UsersRound size={19} color="#fff" />
                <Text style={[s.btnText, { color: '#fff' }]}>Reassign</Text>
              </Tap>
              <Tap onPress={view} style={[s.btn, s.btnLight, { flex: 1.15 }]} accessibilityLabel="View ticket">
                <Text style={[s.btnText, { color: OC.heroFrom }]}>View ticket</Text>
                <ChevronRight size={19} color={OC.heroFrom} />
              </Tap>
            </View>
            {ringing ? (
              <Pressable onPress={() => setRinging(false)} style={s.silence} hitSlop={8} accessibilityLabel="Silence ringing">
                <BellOff size={16} color="rgba(255,255,255,0.8)" />
                <Text style={s.silenceText}>Silence ringing</Text>
              </Pressable>
            ) : (
              <Text style={[s.silenceText, { textAlign: 'center', marginTop: 16, opacity: 0.7 }]}>It rings again in a minute until you open it</Text>
            )}
          </>
        ) : null}
      </ScrollView>
      {sheet && current ? (
        <ReassignSheet
          a={current}
          onClose={() => setSheet(false)}
          onDone={(name) => {
            setSheet(false);
            setRinging(false);
            void next(current.ticket.id);
            setDone({ name });
          }}
        />
      ) : null}
    </View>
  );
}

export default function LockAlert() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <Inner />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
