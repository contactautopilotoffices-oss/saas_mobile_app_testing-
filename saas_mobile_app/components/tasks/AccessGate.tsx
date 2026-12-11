/**
 * Lock screen (TM2, web ProcurementTasksTab LockScreen): Task Manager is not available — department off, no kickoff,
 * no employee profile — with the server's own message.
 */
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { FadeInView } from '@/components/ui/FadeInView';
import { useTaskTheme } from './theme';

const HINTS: Record<string, string> = {
  no_profile: 'Ask HR to link your account to your employee profile.',
  no_department: 'Ask HR to put you in a department.',
  department_off: 'It opens as soon as it is switched on for your team.',
  not_onboarded: 'It opens as soon as your kickoff is done.',
  settings_unreadable: 'Please try again in a little while.',
};

export default function AccessGate({ reason, message }: { reason?: string | null; message?: string | null }) {
  const t = useTaskTheme();
  const s = t.hue('indigo');
  return (
    <FadeInView index={0} style={styles.wrap}>
      <View style={[styles.card, { backgroundColor: t.colors.surface, borderColor: t.colors.border }]}>
        <View style={[styles.icon, { backgroundColor: s.bg, borderColor: s.border }]}>
          <Ionicons name="lock-closed-outline" size={26} color={s.text} />
        </View>
        <Text style={[styles.title, { color: t.colors.textPrimary }]}>Task Manager is not available yet</Text>
        {message ? <Text style={[styles.msg, { color: t.colors.textSecondary }]}>{message}</Text> : null}
        <Text style={[styles.hint, { color: t.colors.textTertiary }]}>
          {(reason && HINTS[reason]) || 'This opens as soon as it is switched on for your team and your kickoff is done.'}
        </Text>
      </View>
    </FadeInView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 20, paddingTop: 32 },
  card: { borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, padding: 24, alignItems: 'center', gap: 10 },
  icon: { width: 56, height: 56, borderRadius: 18, borderWidth: 1, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  title: { fontFamily: 'Urbanist-Bold', fontSize: 17, textAlign: 'center' },
  msg: { fontFamily: 'Urbanist-Regular', fontSize: 14, lineHeight: 20, textAlign: 'center' },
  hint: { fontFamily: 'Urbanist-Regular', fontSize: 13, textAlign: 'center' },
});
