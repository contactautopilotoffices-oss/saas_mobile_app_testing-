/** Five-step order tracker (Figma 12): filled dots for steps done, a ring on the current one. */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { OC, OF } from '@/components/ops/theme';
import { MR_STEPS } from './mrShared';

export default function MrTracker({ step, labels = false, off = false }: { step: number; labels?: boolean; off?: boolean }) {
  return (
    <View>
      <View style={s.row}>
        {MR_STEPS.map((_, i) => {
          // The last step (Delivered) is finished, not "in progress": fill it.
          const finished = step >= MR_STEPS.length - 1;
          const done = !off && (i < step || (finished && i === step));
          const cur = !off && i === step && !finished;
          return (
            <React.Fragment key={i}>
              {i > 0 ? <View style={[s.line, !off && i <= step && s.lineOn]} /> : null}
              <View style={[s.dot, done && s.dotDone, cur && s.dotCur, off && s.dotOff]} />
            </React.Fragment>
          );
        })}
      </View>
      {labels ? (
        <View style={s.labels}>
          {MR_STEPS.map((l, i) => (
            <Text key={l} style={[s.label, !off && i <= step && s.labelOn]} numberOfLines={1}>
              {l}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14 },
  line: { flex: 1, height: 2.5, borderRadius: 2, backgroundColor: OC.hairline },
  lineOn: { backgroundColor: OC.primary },
  dot: { width: 22, height: 22, borderRadius: 11, borderWidth: 2.5, borderColor: '#E2E8F0', backgroundColor: '#fff' },
  dotDone: { backgroundColor: OC.primary, borderColor: OC.primary },
  dotCur: { borderColor: OC.navy, borderWidth: 4 },
  dotOff: { borderColor: '#FBCFD4' },
  labels: { flexDirection: 'row', marginTop: 8 },
  label: { flex: 1, textAlign: 'center', fontFamily: OF.body, fontSize: 12, color: OC.textSoft },
  labelOn: { color: OC.text },
});
