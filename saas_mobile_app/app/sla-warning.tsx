/**
 * "Almost late" warning (Figma "08 Live ticket alerts" 10), opened from the 15-minute reminder
 * (lib/liveTickets/reminders.ts). Countdown ring to the SLA, Need material / Complete task. Both open the ticket:
 * Need material opens the request form there, Complete task shows the ticket with its Complete button; nothing is
 * sent from this screen. Dark teal look (owner: never black).
 */
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AnimatedRing } from '@/components/ops/Motion';
import Tap from '@/components/ui/Tap';
import { OC, OF, OR } from '@/components/ops/theme';
import { fetchLiveTicket } from '@/lib/liveTickets/sync';
import { fmtDur, placeOf, type LiveTicket } from '@/lib/liveTickets/tracker';
import { startRing, stopRing } from '@/lib/liveTickets/ring';

const t12 = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase() : '');

export default function SlaWarning() {
  const insets = useSafeAreaInsets();
  const { ticketId, propertyId, due, title } = useLocalSearchParams<{ ticketId: string; propertyId: string; due?: string; title?: string }>();
  const [t, setT] = useState<LiveTicket | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (ticketId) fetchLiveTicket(String(ticketId)).then(setT).catch(() => null);
    const i = setInterval(() => setNow(Date.now()), 15_000);
    void startRing({ title: String(title ?? ''), priority: 'high' });
    const stop = setTimeout(() => void stopRing(), 20_000);
    return () => {
      clearInterval(i);
      clearTimeout(stop);
      void stopRing();
    };
  }, [ticketId, title]);

  const deadline = t?.sla_deadline || (due ? String(due) : null);
  const leftMin = deadline ? Math.round((new Date(deadline).getTime() - now) / 60000) : null;
  const name = t?.title || String(title ?? '') || 'Your ticket';
  const short = name.length > 30 ? `${name.slice(0, 28).trim()}…` : name;
  const pid = t?.property_id || String(propertyId ?? '');

  const go = (action?: 'material' | 'complete') => {
    void stopRing();
    if (!ticketId || !pid) return router.back();
    router.replace(`/property/${pid}/tickets/${ticketId}${action === 'material' ? '?action=material' : ''}` as any);
  };

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ headerShown: false, animation: 'fade' }} />
      <LinearGradient colors={['#123B42', '#1D4E56', '#2F6B73']} style={StyleSheet.absoluteFill} />
      <View style={{ flex: 1, paddingTop: insets.top + 40, paddingBottom: insets.bottom + 18, paddingHorizontal: 20 }}>
        <View style={{ alignItems: 'center', marginTop: 40 }}>
          <AnimatedRing size={220} stroke={16} value={leftMin == null ? 0 : Math.max(4, Math.min(100, (leftMin / 15) * 100))} color="#CFE0E3" track="rgba(255,255,255,0.14)">
            <Text style={st.big}>{leftMin == null ? '–' : leftMin <= 0 ? 'Late' : fmtDur(leftMin).replace(' min', 'm')}</Text>
            <Text style={st.ringSub}>{leftMin != null && leftMin <= 0 ? 'past the SLA' : 'left'}</Text>
          </AnimatedRing>
        </View>
        <Text style={st.h1}>{short} is almost late</Text>
        <Text style={st.h2}>
          {[deadline ? `Due ${t12(deadline)}` : null, t ? placeOf(t) || null : null].filter(Boolean).join(' · ')}
          {'\n'}Your Property Admin sees it as late after that.
        </Text>
        <View style={{ flex: 1 }} />
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <Tap onPress={() => go('material')} style={[st.btn, st.ghost]} accessibilityLabel="Need material">
            <Text style={[st.btnText, { color: '#fff' }]}>Need material</Text>
          </Tap>
          <Tap onPress={() => go('complete')} style={[st.btn, st.light]} accessibilityLabel="Open ticket to complete it">
            <Text style={[st.btnText, { color: OC.heroFrom }]}>Complete task</Text>
          </Tap>
        </View>
        <Pressable onPress={() => { void stopRing(); router.canGoBack() ? router.back() : router.replace('/'); }} style={{ alignSelf: 'center', paddingVertical: 14 }} accessibilityLabel="Dismiss">
          <Text style={st.dismiss}>Dismiss</Text>
        </Pressable>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  big: { fontFamily: OF.display, fontSize: 52, color: '#fff' },
  ringSub: { fontFamily: OF.body, fontSize: 14, color: 'rgba(255,255,255,0.7)', marginTop: -2 },
  h1: { fontFamily: OF.display, fontSize: 24, color: '#fff', textAlign: 'center', marginTop: 34 },
  h2: { fontFamily: OF.body, fontSize: 15, lineHeight: 21, color: 'rgba(255,255,255,0.72)', textAlign: 'center', marginTop: 8 },
  btn: { flex: 1, height: 58, borderRadius: OR.xl, alignItems: 'center', justifyContent: 'center' },
  ghost: { backgroundColor: 'rgba(255,255,255,0.16)' },
  light: { backgroundColor: '#fff' },
  btnText: { fontFamily: OF.display, fontSize: 16 },
  dismiss: { fontFamily: 'Urbanist-Bold', fontSize: 14, color: 'rgba(255,255,255,0.8)' },
});
