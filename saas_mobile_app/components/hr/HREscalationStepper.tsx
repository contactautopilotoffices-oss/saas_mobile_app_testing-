/**
 * Vertical escalation stepper (web DM escalation flow): one row per level with its owner, current level highlighted.
 *
 *   <HREscalationStepper flow={t.escalation_flow} currentLevel={t.current_level} />
 */
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import type { HREscalationStep } from '@/services/hrService';

export default function HREscalationStepper({ flow, currentLevel }: { flow: HREscalationStep[]; currentLevel: number }) {
  const { colors } = useTheme();
  if (!flow?.length) return null;
  return (
    <View>
      {flow.map((step, idx) => {
        const done = step.level < currentLevel;
        const current = step.level === currentLevel;
        const dotColor = current ? colors.primaryFill : done ? colors.success : colors.border;
        const last = idx === flow.length - 1;
        return (
          <View key={step.level} style={styles.row} accessibilityLabel={`Level ${step.level}: ${step.assignee}${current ? ', current level' : ''}`}>
            <View style={styles.rail}>
              <View style={[styles.dot, { backgroundColor: dotColor, borderColor: current ? colors.primary : dotColor }]}>
                {done ? (
                  <Ionicons name="checkmark" size={11} color="#FFFFFF" />
                ) : (
                  <Text style={[styles.dotText, { color: current ? '#FFFFFF' : colors.textSecondary }]}>{step.level}</Text>
                )}
              </View>
              {!last ? <View style={[styles.line, { backgroundColor: done ? colors.success : colors.border }]} /> : null}
            </View>
            <View style={[styles.body, last && { paddingBottom: 0 }]}>
              <Text style={[styles.level, { color: current ? colors.primary : colors.textSecondary }]}>
                {step.label || `Level ${step.level}`}
                {current ? ' · Current' : ''}
              </Text>
              <Text style={[styles.assignee, { color: colors.textPrimary, fontWeight: current ? '700' : '500' }]} numberOfLines={2}>
                {step.assignee}
              </Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 10 },
  rail: { alignItems: 'center', width: 22 },
  dot: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  dotText: { fontFamily: 'Urbanist-Bold', fontSize: 11 },
  line: { width: 2, flex: 1, minHeight: 14 },
  body: { flex: 1, paddingBottom: 14 },
  level: { fontFamily: 'Urbanist-Bold', fontSize: 11, textTransform: 'uppercase' },
  assignee: { fontFamily: 'Urbanist-Regular', fontSize: 14, marginTop: 1 },
});
