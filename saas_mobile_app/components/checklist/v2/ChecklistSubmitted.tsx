/**
 * Checklist submitted (Figma pending/08-14). Web scores photos after the response (after() in
 * completions/[id] PATCH), so the AI score is not ready at this moment: this screen says it is
 * being checked and the run opens with the scores once they land.
 */
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';
import { Check, Sparkles } from 'lucide-react-native';
import { OC, OF, OR, TINT } from '@/components/ops/theme';
import Tap from '@/components/ui/Tap';

export interface SubmittedInfo {
  completion: any;
  title: string;
  slotLabel: string | null;
  isLate: boolean;
  at: Date;
  stepsDone: number;
  stepsTotal: number;
  photos: number;
  aiEnabled: boolean;
}

const time = (d: Date) => d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toLowerCase();

export default function ChecklistSubmitted({ info, onDone, onView }: { info: SubmittedInfo; onDone: () => void; onView: () => void }) {
  const insets = useSafeAreaInsets();
  const chip = info.isLate ? TINT.amber : TINT.green;
  return (
    <View style={[s.wrap, { paddingTop: insets.top }]}>
      <View style={s.body}>
        <Animated.View entering={ZoomIn.springify().damping(14)} style={s.halo}>
          <View style={s.circle}>
            <Check size={44} color="#fff" strokeWidth={3} />
          </View>
        </Animated.View>
        <Animated.Text entering={FadeIn.delay(150)} style={s.title}>Checklist submitted</Animated.Text>
        <Text style={s.meta} numberOfLines={2}>{[info.title, info.slotLabel].filter(Boolean).join(' · ')}</Text>
        <View style={[s.chip, { backgroundColor: chip.bg }]}>
          <Text style={[s.chipText, { color: info.isLate ? OC.warningText : OC.successText }]}>
            {info.isLate ? 'Late' : 'On time'} · {time(info.at)}
          </Text>
        </View>

        <Animated.View entering={FadeIn.delay(250)} style={s.stats}>
          <View style={s.stat}>
            <Text style={s.statNum}>{info.stepsDone}/{info.stepsTotal}</Text>
            <Text style={s.statLabel}>Steps done</Text>
          </View>
          <View style={[s.stat, s.divider]}>
            <Text style={s.statNum}>{info.photos}</Text>
            <Text style={s.statLabel}>Photos</Text>
          </View>
          <View style={[s.stat, s.divider]}>
            <Text style={[s.statNum, { fontSize: 15 }]}>{info.aiEnabled ? 'Checking' : '—'}</Text>
            <Text style={s.statLabel}>AI score</Text>
          </View>
        </Animated.View>
        {info.aiEnabled ? (
          <View style={s.note}>
            <Sparkles size={15} color={OC.primaryDark} />
            <Text style={s.noteText}>AI is checking the photos. Scores show in the run in about a minute.</Text>
          </View>
        ) : null}
      </View>
      <View style={[s.footer, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
        <Tap onPress={onDone} style={({ pressed }) => [s.ghost, pressed && { opacity: 0.8 }]}>
          <Text style={s.ghostText}>Done</Text>
        </Tap>
        <Tap onPress={onView} style={({ pressed }) => [s.primary, pressed && { opacity: 0.85 }]}>
          <Text style={s.primaryText}>View run</Text>
        </Tap>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: OC.bg },
  body: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  halo: { width: 140, height: 140, borderRadius: 70, backgroundColor: '#E1ECEE', alignItems: 'center', justifyContent: 'center' },
  circle: { width: 108, height: 108, borderRadius: 54, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: OF.display, fontSize: 24, color: OC.text, marginTop: 22 },
  meta: { fontFamily: OF.body, fontSize: 14, color: OC.textMuted, marginTop: 6, textAlign: 'center' },
  chip: { borderRadius: OR.pill, paddingHorizontal: 14, paddingVertical: 6, marginTop: 12 },
  chipText: { fontFamily: OF.display, fontSize: 13 },
  stats: { flexDirection: 'row', alignSelf: 'stretch', backgroundColor: '#fff', borderRadius: OR.xl, paddingVertical: 16, marginTop: 24 },
  stat: { flex: 1, paddingHorizontal: 14 },
  divider: { borderLeftWidth: 1, borderLeftColor: OC.hairline },
  statNum: { fontFamily: OF.display, fontSize: 20, color: OC.text },
  statLabel: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'stretch', backgroundColor: '#EEF3F4', borderRadius: 16, padding: 12, marginTop: 12 },
  noteText: { flex: 1, fontFamily: OF.body, fontSize: 13, color: OC.primaryDark },
  footer: { flexDirection: 'row', gap: 10, paddingHorizontal: 20, paddingTop: 12, backgroundColor: '#fff' },
  ghost: { flex: 1, height: 54, borderRadius: 18, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' },
  ghostText: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  primary: { flex: 1.4, height: 54, borderRadius: 18, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
});
