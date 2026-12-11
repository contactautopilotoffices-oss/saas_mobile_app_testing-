/**
 * Figma 03 Meeting rooms · 01 "CREDITS THIS MONTH · 14h of 20h left · Request refill".
 * Data: meeting_room_credits (remaining_hours / monthly_hours / next_reset_at). Web TenantRoomBooking colours:
 * red at 0, amber below a quarter; "Request refill" shows below half the quota (same rule as before).
 */
import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { format } from 'date-fns';
import type { MeetingRoomCredit } from '@/services/meetingRoomService';
import { OBar } from '@/components/ops/primitives';
import { ChevronRight } from 'lucide-react-native';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { hoursLabel } from './slotRules';

export function CreditsCard({ credit, onRefill, onUsage }: { credit: MeetingRoomCredit; onRefill: () => void; onUsage?: () => void }) {
  const remaining = Number(credit.remaining_hours) || 0;
  const monthly = Number(credit.monthly_hours) || 0;
  const pct = monthly > 0 ? (remaining / monthly) * 100 : 0;
  const tone = remaining <= 0 ? OC.errorText : remaining < monthly * 0.25 ? '#D97706' : OC.navy;
  let reset = '';
  try {
    reset = credit.next_reset_at ? format(new Date(credit.next_reset_at), 'd MMM') : '';
  } catch {
    reset = '';
  }
  return (
    <Pressable
      style={({ pressed }) => [s.card, pressed && onUsage ? { opacity: 0.94 } : null]}
      onPress={onUsage}
      disabled={!onUsage}
      accessibilityRole={onUsage ? 'button' : undefined}
      accessibilityLabel={onUsage ? 'See how your credits are used' : undefined}
    >
      <View style={s.top}>
        <Text style={s.label}>CREDITS THIS MONTH</Text>
        {remaining < monthly * 0.5 ? (
          <Pressable onPress={onRefill} hitSlop={8} accessibilityRole="button">
            <Text style={s.refill}>Request refill</Text>
          </Pressable>
        ) : null}
      </View>
      <View style={s.row}>
        <Text style={[s.big, { color: remaining <= 0 ? OC.errorText : OC.text }]}>{hoursLabel(remaining)}</Text>
        <Text style={s.of}> of {hoursLabel(monthly)} left</Text>
      </View>
      <OBar value={pct} color={tone} track="#EEF1F3" height={8} style={{ marginTop: 14 }} />
      <View style={s.foot}>
        {reset ? <Text style={[s.reset, { marginTop: 0, flex: 1 }]}>{remaining <= 0 ? 'No credits left · ' : ''}Resets {reset}</Text> : <View style={{ flex: 1 }} />}
        {onUsage ? (
          <View style={s.usage}>
            <Text style={s.usageText}>See usage</Text>
            <ChevronRight size={16} color={OC.primaryDark} />
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: '#fff', borderRadius: 24, padding: 18, ...shadowCard },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { fontFamily: OF.display, fontSize: 13, letterSpacing: 1.4, color: OC.textSoft },
  refill: { fontFamily: OF.display, fontSize: 15, color: OC.primaryDark },
  row: { flexDirection: 'row', alignItems: 'baseline', marginTop: 8 },
  big: { fontFamily: OF.display, fontSize: 40, lineHeight: 46 },
  of: { fontFamily: OF.displayMedium, fontSize: 16, color: OC.textSoft },
  reset: { fontFamily: OF.body, fontSize: 13, color: OC.textSoft, marginTop: 8 },
  foot: { flexDirection: 'row', alignItems: 'center', marginTop: 10 },
  usage: { flexDirection: 'row', alignItems: 'center', gap: 2, backgroundColor: '#EEF2F4', borderRadius: 999, paddingLeft: 12, paddingRight: 8, height: 32 },
  usageText: { fontFamily: OF.display, fontSize: 13, color: OC.primaryDark },
});
