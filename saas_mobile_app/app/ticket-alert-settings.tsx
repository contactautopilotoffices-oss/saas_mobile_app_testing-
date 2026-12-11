/**
 * Ticket alert settings (Figma "08 Live ticket alerts" 15 + "10 Ticket assigned alerts" 10), mobile Ops look.
 * Saved on this phone. Preview ring uses a sample ticket (never touches the server).
 */
import React, { useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Stack, router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AlarmClock, BatteryCharging, Bell, BellRing, ShieldAlert, ChevronLeft, ChevronRight, Coffee, Eye, Lock, MessageCircle, Moon, Music2, Radio, RefreshCw, TriangleAlert, Vibrate } from 'lucide-react-native';
import Tap from '@/components/ui/Tap';
import { Segmented } from '@/components/ops/primitives';
import { OC, OF, OR, shadowCard, TINT } from '@/components/ops/theme';
import { useAuth } from '@/hooks/useAuth';
import { useAlertSettings, type WatchMode } from '@/lib/liveTickets/settings';
import { ringFor } from '@/lib/liveTickets/assigned';
import { notifeeMod, CH, ensureChannels } from '@/lib/liveTickets/notifee';
import { syncLiveTickets } from '@/lib/liveTickets/sync';
import { isInternalTicketRole } from '@/components/tickets/ticketAccess';
import { endBreak, isAdminMembership } from '@/components/liveTickets/LiveTicketsHost';

function Row({ icon: Icon, title, sub, value, onChange, right, onPress, disabled, tint = TINT.slate }: { icon: any; title: string; sub?: string; value?: boolean; onChange?: (v: boolean) => void; right?: React.ReactNode; onPress?: () => void; disabled?: boolean; tint?: { bg: string; fg: string } }) {
  const body = (
    <View style={[st.row, disabled && { opacity: 0.5 }]}>
      <View style={[st.ico, { backgroundColor: tint.bg }]}>
        <Icon size={19} color={tint.fg} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={st.rowTitle}>{title}</Text>
        {sub ? <Text style={st.rowSub}>{sub}</Text> : null}
      </View>
      {onChange ? (
        <Switch value={!!value} onValueChange={onChange} disabled={disabled} trackColor={{ true: OC.navy, false: '#CBD5E1' }} thumbColor="#fff" />
      ) : (
        right ?? (onPress ? <ChevronRight size={18} color={OC.textSoft} /> : null)
      )}
    </View>
  );
  return onPress && !disabled ? (
    <Tap scaleTo={0.99} onPress={onPress}>
      {body}
    </Tap>
  ) : (
    body
  );
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  const kids = React.Children.toArray(children).filter(Boolean);
  return (
    <>
      <Text style={st.group}>{label}</Text>
      <View style={st.card}>
        {kids.map((k, i) => (
          <View key={i} style={i ? st.sep : null}>
            {k}
          </View>
        ))}
      </View>
    </>
  );
}

export default function TicketAlertSettings() {
  const insets = useSafeAreaInsets();
  const { user, membership } = useAuth() as any;
  const [s, set] = useAlertSettings();
  const [battery, setBattery] = useState<boolean | null>(null);
  const live = !!notifeeMod();
  const staff = isInternalTicketRole(membership?.org_role) || (membership?.properties ?? []).some((p: any) => isInternalTicketRole(p.role));
  const propertyIds: string[] = (membership?.properties ?? []).map((p: any) => p.id).filter(Boolean);

  useEffect(() => {
    const m = notifeeMod();
    if (!m || Platform.OS !== 'android') return;
    m.default.isBatteryOptimizationEnabled().then(setBattery).catch(() => setBattery(null));
  }, []);

  const resync = () => setTimeout(() => void syncLiveTickets(user?.id, propertyIds, true), 50);

  const preview = () => {
    const now = Date.now();
    void ringFor(
      {
        id: `preview-${now}`,
        property_id: propertyIds[0] ?? '',
        title: 'Water leaking near pantry sink',
        status: 'assigned',
        priority: 'critical',
        ticket_number: 'TKT-PREVIEW',
        floor_number: 4,
        location: 'Pantry B',
        created_at: new Date(now - 60_000).toISOString(),
        assigned_at: new Date(now - 30_000).toISOString(),
        sla_deadline: new Date(now + 2 * 3600_000).toISOString(),
        creator: { full_name: 'Neha Joshi' },
      },
      { preview: true },
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: OC.bg }}>
      <Stack.Screen options={{ headerShown: false }} />
      <ScrollView contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: insets.bottom + 40, paddingHorizontal: 16 }}>
        <Tap onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={st.back} accessibilityLabel="Back">
          <ChevronLeft size={22} color={OC.text} />
        </Tap>
        <Text style={st.eyebrow}>SETTINGS</Text>
        <Text style={st.h1}>Ticket alerts</Text>

        <Tap onPress={preview} style={st.preview} accessibilityLabel="Preview the ringing alert">
          <BellRing size={20} color="#fff" />
          <View style={{ flex: 1 }}>
            <Text style={st.previewTitle}>Preview the ring</Text>
            <Text style={st.previewSub}>Sample ticket · nothing is sent</Text>
          </View>
          <ChevronRight size={18} color="#fff" />
        </Tap>

        {s.paused ? (
          <View style={st.paused}>
            <Coffee size={18} color={OC.warningText} />
            <Text style={st.pausedText}>
              On break{s.pausedAt ? ` since ${new Date(s.pausedAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase()}` : ''}: new ticket alerts are paused.
            </Text>
            <Tap onPress={() => { void endBreak(); resync(); }} style={st.endBreak} accessibilityLabel="End break">
              <Text style={st.endBreakText}>End break</Text>
            </Tap>
          </View>
        ) : null}

        {staff ? (
          <Group label="WHEN A TICKET IS ASSIGNED TO ME">
            <Row icon={Bell} title="Ring when a ticket is assigned" sub="Full screen with sound, wakes the screen" value={s.ring} onChange={(v) => set({ ring: v })} />
            <Row icon={RefreshCw} title="Keep ringing until I open it" sub="Rings again every 1 min, for 10 min" value={s.keepRinging} onChange={(v) => set({ keepRinging: v })} disabled={!s.ring} />
            <Row icon={TriangleAlert} title="Ring in silent mode" sub="Critical and High only" value={s.ringSilent} onChange={(v) => set({ ringSilent: v })} disabled={!s.ring} />
            <Row icon={Moon} title="Show on always-on display" sub="Small ticket chip; the full card shows when the screen wakes" value={s.aod} onChange={(v) => set({ aod: v })} />
            <Row icon={AlarmClock} title="Warn me before the SLA runs out" sub="Full screen 15 min before, with Need material and Complete" value={s.slaWarning} onChange={(v) => { set({ slaWarning: v }); resync(); }} />
            <Row icon={Coffee} title="On break" sub="Pause the ringing; tickets wait as quiet notifications" value={s.paused} onChange={(v) => { set({ paused: v, pausedAt: v ? new Date().toISOString() : null }); resync(); }} tint={TINT.amber} />
          </Group>
        ) : null}

        <Group label="LIVE TRACKER">
          <Row icon={Lock} title="Live tracker on lock screen" sub={staff ? 'Your running tickets and the ones you raised, with the SLA bar' : 'Your tickets: who has it, working, fixed'} value={s.tracker} onChange={(v) => { set({ tracker: v }); resync(); }} disabled={!live} />
        </Group>

        {staff ? (
          <>
            <Text style={st.group}>OTHER TICKETS AT MY PROPERTY</Text>
            <View style={[st.card, { padding: 14 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 }}>
                <View style={[st.ico, { backgroundColor: TINT.blue.bg }]}>
                  <Eye size={19} color={TINT.blue.fg} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={st.rowTitle}>Live alerts for other tickets</Text>
                  <Text style={st.rowSub}>For admins who want to follow tickets live. No ringing.</Text>
                </View>
              </View>
              <Segmented<WatchMode>
                options={[
                  { key: 'off', label: 'Off' },
                  { key: 'critical', label: 'Critical only' },
                  { key: 'all', label: 'All' },
                ]}
                value={s.watch}
                onChange={(v) => {
                  set({ watch: v });
                  resync();
                }}
              />
            </View>
          </>
        ) : null}

        {isAdminMembership(membership) ? (
          <Group label="FOR ADMINS">
            <Row icon={ShieldAlert} title="SLA breached alerts" sub="When a running ticket at your property passes its SLA, with Call and Reassign" value={s.breachAlerts} onChange={(v) => { set({ breachAlerts: v }); resync(); }} tint={TINT.red} />
          </Group>
        ) : null}

        <Group label="SOUND">
          <Row icon={Music2} title="Ringtone" sub="Autopilot bell" right={<Text style={st.value}>Default</Text>} />
          <Row icon={Vibrate} title="Vibrate" sub="Long pattern" value={s.vibrate} onChange={(v) => set({ vibrate: v })} />
        </Group>

        {Platform.OS === 'android' && live ? (
          <Group label="PHONE SETTINGS">
            {battery ? (
              <Row icon={BatteryCharging} title="Allow alerts when the app is closed" sub="Battery saver can stop the ring on this phone. Tap to allow." onPress={() => notifeeMod()?.default.openBatteryOptimizationSettings()} tint={TINT.red} />
            ) : null}
            <Row
              icon={Radio}
              title="Ring sound and pop-up"
              sub="Phone settings for the ringing alert"
              onPress={async () => {
                await ensureChannels();
                notifeeMod()?.default.openNotificationSettings(CH.ring);
              }}
            />
          </Group>
        ) : null}

        <Group label="BACKUP">
          <Row icon={MessageCircle} title="If not opened in 10 min" sub="Tell my Property Admin and send me a WhatsApp. Coming soon: needs a server rule." disabled value={false} onChange={() => null} />
        </Group>

        {!live ? <Text style={st.note}>Live tracker and ringing need the latest app build. Ask your admin to update the app.</Text> : null}
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  back: { width: 44, height: 44, borderRadius: 22, backgroundColor: OC.card, alignItems: 'center', justifyContent: 'center', ...shadowCard },
  eyebrow: { fontFamily: OF.display, fontSize: 12, letterSpacing: 1, color: OC.textMuted, marginTop: 18 },
  h1: { fontFamily: OF.display, fontSize: 28, color: OC.text, marginTop: 2 },
  preview: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: OC.navy, borderRadius: OR.lg, padding: 16, marginTop: 16 },
  previewTitle: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
  previewSub: { fontFamily: OF.body, fontSize: 12, color: 'rgba(255,255,255,0.75)', marginTop: 2 },
  paused: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: TINT.amber.bg, borderRadius: OR.md, padding: 12, marginTop: 12 },
  pausedText: { flex: 1, fontFamily: OF.body, fontSize: 13, color: OC.warningText },
  endBreak: { height: 34, paddingHorizontal: 14, borderRadius: OR.pill, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center' },
  endBreakText: { fontFamily: OF.display, fontSize: 13, color: '#fff' },
  group: { fontFamily: OF.display, fontSize: 12, letterSpacing: 0.8, color: OC.textMuted, marginTop: 22, marginBottom: 8, marginLeft: 4 },
  card: { backgroundColor: OC.card, borderRadius: OR.lg, ...shadowCard },
  sep: { borderTopWidth: 1, borderTopColor: OC.hairline },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 13 },
  ico: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  rowSub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 },
  value: { fontFamily: OF.display, fontSize: 14, color: OC.textMuted },
  note: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, textAlign: 'center', marginTop: 18 },
});
