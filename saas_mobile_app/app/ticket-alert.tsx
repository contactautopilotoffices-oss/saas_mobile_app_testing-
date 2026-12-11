/**
 * "Ticket assigned to you" full-screen alert (Figma "10 Ticket assigned alerts": 02 rings, 04 +1 more, 06 reassign,
 * 07 reassigned, 09 assigned while away). Look in dark teal (owner: never black). Tickets are auto-assigned, so
 * the only actions are View ticket and Reassign; "Silence ringing" stops the sound but keeps the alert.
 *
 * Preview mode (from Ticket alert settings) uses a sample ticket and never calls the server.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Stack, router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { Bell, BellOff, ChevronRight, UsersRound } from 'lucide-react-native';
import Tap from '@/components/ui/Tap';
import { OC, OF, OR } from '@/components/ops/theme';
import { toast } from '@/lib/toast';
import { haptics } from '@/lib/haptics';
import { alertQueue, dropFromQueue, markOpened, onAlertQueue, setAlertScreenOpen, type QueuedAlert } from '@/lib/liveTickets/assigned';
import { ReassignSheet, ReassignedView, Ripples, TicketCard, ago, s, t12, useRinging } from '@/components/liveTickets/AlertParts';

/* ---------------------------------------------------------------- screen */

export default function TicketAlertScreen() {
  const insets = useSafeAreaInsets();
  const [queue, setQueue] = useState<QueuedAlert[]>(alertQueue());
  const [ringing, setRinging] = useState(true);
  const [sheet, setSheet] = useState(false);
  const [done, setDone] = useState<{ name: string } | null>(null);

  useEffect(() => {
    setAlertScreenOpen(true);
    void activateKeepAwakeAsync('ticket-alert').catch(() => null);
    const off = onAlertQueue(setQueue);
    return () => {
      off();
      setAlertScreenOpen(false);
      deactivateKeepAwake('ticket-alert');
    };
  }, []);

  const current = queue[0];
  const preview = !!current?.preview;
  useRinging(ringing && !!current && !done, current?.ticket);

  // Queue emptied (all opened / reassigned): close.
  useEffect(() => {
    if (!current && !done) {
      const t = setTimeout(() => (router.canGoBack() ? router.back() : router.replace('/')), 50);
      return () => clearTimeout(t);
    }
  }, [current, done]);

  if (!current && !done) return <View style={{ flex: 1, backgroundColor: OC.heroFrom }} />;

  const view = () => {
    if (!current) return;
    haptics.tap();
    setRinging(false);
    if (preview) {
      dropFromQueue(current.ticket.id);
      toast.info('Preview', 'Nothing was opened or sent.');
      return;
    }
    const t = current.ticket;
    void markOpened(t.id);
    router.replace(`/property/${t.property_id}/tickets/${t.id}` as any);
  };

  const missedCount = queue.filter((a) => a.reason === 'missed').length;
  const header = missedCount > 1 ? `${missedCount} tickets were assigned while you were away` : 'Ticket assigned to you';

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ headerShown: false, animation: 'fade', gestureEnabled: false }} />
      <LinearGradient colors={['#123B42', '#1D4E56', '#2F6B73']} style={StyleSheet.absoluteFill} />
      <ScrollView contentContainerStyle={{ flexGrow: 1, paddingTop: insets.top + 18, paddingBottom: insets.bottom + 18, paddingHorizontal: 20 }} bounces={false}>
        {done ? (
          <ReassignedView name={done.name} left={queue.length} onNext={() => setDone(null)} onFinish={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
        ) : current ? (
          <>
            <Text style={s.when}>
              {new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })} · {t12(new Date().toISOString())}
              {preview ? ' · Preview' : ''}
            </Text>
            <View style={s.bellWrap}>
              {ringing ? <Ripples /> : null}
              <View style={s.bell}>{ringing ? <Bell size={38} color={OC.heroFrom} strokeWidth={2.2} /> : <BellOff size={36} color={OC.heroFrom} />}</View>
            </View>
            <Text style={s.h1}>{header}</Text>
            <Text style={s.h2}>
              {[ringing ? 'Ringing' : 'Silenced', current.ticket.ticket_number ? String(current.ticket.ticket_number) : null, current.ticket.created_at ? `raised ${ago(current.ticket.created_at)}` : null].filter(Boolean).join(' · ')}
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
              <Tap
                onPress={() => {
                  haptics.tap();
                  setSheet(true);
                }}
                style={[s.btn, s.btnGhost, { flex: 0.85 }]}
                accessibilityLabel="Reassign"
              >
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
            dropFromQueue(current.ticket.id);
            setDone({ name });
          }}
        />
      ) : null}
    </View>
  );
}

