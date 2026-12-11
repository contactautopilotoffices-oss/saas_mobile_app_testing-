/**
 * Property strip under the header for a property admin (Figma 03_01 look).
 * Audit 2026-11-20: the old card spent ~120px on a name and a code. Now it is a slim strip
 * (name + code) with a live status pill on the right — number + context + tap to act —
 * and Switch only when the user has more than one property.
 */
import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Building2, ChevronDown, ChevronRight } from 'lucide-react-native';
import { OC, OF, OR, TINT, shadowCard } from './theme';

export type PropertyStatus = { label: string; tone: 'good' | 'warn' | 'bad' };

const TONE = { good: TINT.green, warn: TINT.amber, bad: TINT.red } as const;
const TONE_TEXT = { good: OC.successText, warn: OC.warningText, bad: OC.errorText } as const;

export default function PropertyBar({
  name,
  details,
  canSwitch,
  onSwitch,
  status,
  onStatus,
}: {
  name: string;
  details?: string | null;
  canSwitch: boolean;
  onSwitch: () => void;
  status?: PropertyStatus | null;
  onStatus?: () => void;
}) {
  return (
    <View style={s.card}>
      <Pressable
        onPress={canSwitch ? onSwitch : undefined}
        style={s.left}
        accessibilityRole={canSwitch ? 'button' : undefined}
        accessibilityLabel={canSwitch ? `Switch property, current ${name}` : name}
      >
        <View style={s.icon}>
          <Building2 size={17} color="#fff" />
        </View>
        <View style={{ flex: 1, marginLeft: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Text style={s.name} numberOfLines={1}>
              {name}
            </Text>
            {canSwitch ? <ChevronDown size={15} color={OC.textMuted} /> : null}
          </View>
          {details ? (
            <Text style={s.details} numberOfLines={1}>
              {details}
            </Text>
          ) : null}
        </View>
      </Pressable>
      {status ? (
        <Pressable
          onPress={onStatus}
          disabled={!onStatus}
          style={[s.status, { backgroundColor: TONE[status.tone].bg }]}
          accessibilityRole="button"
          accessibilityLabel={`${status.label}, open tickets`}
          hitSlop={6}
        >
          <View style={[s.dot, { backgroundColor: TONE[status.tone].fg }]} />
          <Text style={[s.statusText, { color: TONE_TEXT[status.tone] }]} numberOfLines={1}>
            {status.label}
          </Text>
          {onStatus ? <ChevronRight size={14} color={TONE_TEXT[status.tone]} /> : null}
        </Pressable>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: OR.pill, paddingVertical: 8, paddingLeft: 8, paddingRight: 8, ...shadowCard },
  left: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  icon: { width: 36, height: 36, borderRadius: 18, backgroundColor: OC.primary, alignItems: 'center', justifyContent: 'center' },
  name: { fontFamily: OF.display, fontSize: 15, color: OC.text, flexShrink: 1 },
  details: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 0 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: OR.pill, paddingHorizontal: 10, height: 32, marginLeft: 8 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  statusText: { fontFamily: OF.display, fontSize: 12 },
});
