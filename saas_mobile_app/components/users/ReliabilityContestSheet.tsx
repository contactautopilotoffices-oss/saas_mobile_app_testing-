// Port of web ReliabilityBadge StrikeRow's inline contest form
// (saas_one/frontend/components/dashboard/ReliabilityBadge.tsx): one free-text reason (10+ chars),
// "Submit for review" → POST /api/reliability/contests { event_id, reason }.
// Web offers it only on the viewer's own, not-overturned, not-yet-contested strike; the server
// enforces the same. Always mounted (AppSheet) so it animates out; it keeps the last strike while closing.
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, StyleSheet, ActivityIndicator } from 'react-native';
import AppSheet from '@/components/ui/AppSheet';
import PressableScale from '@/components/ui/PressableScale';
import { toast } from '@/lib/toast';
import { haptics } from '@/lib/haptics';
import { useTheme } from '@/context/ThemeContext';
import { submitReliabilityContest, type ReliabilityStrike } from '@/services/userService';

const MIN_REASON = 10;

interface Props {
  strike: ReliabilityStrike | null;
  onClose: () => void;
  /** Called after the contest is filed so the panel can reload (web `onFiled`). */
  onFiled: () => void;
}

export default function ReliabilityContestSheet({ strike, onClose, onFiled }: Props) {
  const { colors } = useTheme();
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  // Fresh form per strike (web clears the textarea on submit/cancel).
  useEffect(() => {
    if (strike) setReason('');
  }, [strike?.id]);

  const trimmed = reason.trim().length;
  const canSubmit = !!strike && !saving && trimmed >= MIN_REASON;

  const submit = async () => {
    if (!strike || savingRef.current || reason.trim().length < MIN_REASON) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const res = await submitReliabilityContest(strike.id, reason);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      // The row switches to "Under review"; a toast would die with this sheet's Android host.
      haptics.success();
      onClose();
      onFiled();
    } catch (e) {
      toast.fromError(e, "Couldn't file the contest.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <AppSheet
      visible={!!strike}
      onClose={onClose}
      dismissible={!saving}
      title="Contest strike"
      subtitle="A super admin reviews it"
      contentContainerStyle={styles.body}
      footer={
        <View style={styles.footer}>
          <PressableScale
            onPress={() => void submit()}
            disabled={!canSubmit}
            accessibilityRole="button"
            accessibilityLabel="Submit for review"
            accessibilityState={{ disabled: !canSubmit, busy: saving }}
            style={[styles.submit, { backgroundColor: colors.primaryFill, opacity: canSubmit ? 1 : 0.45 }]}
          >
            {saving ? <ActivityIndicator size="small" color="#FFFFFF" /> : null}
            <Text style={styles.submitText}>Submit for review</Text>
          </PressableScale>
        </View>
      }
    >
      {strike ? (
        <View style={[styles.strike, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.strikeNote, { color: colors.textPrimary }]}>{strike.note || 'Reliability strike'}</Text>
          <Text style={[styles.strikeDate, { color: colors.textSecondary }]}>
            {new Date(strike.created_at).toLocaleDateString()}
          </Text>
        </View>
      ) : null}

      <Text style={[styles.label, { color: colors.textSecondary }]}>Why this strike is wrong</Text>
      <TextInput
        value={reason}
        onChangeText={setReason}
        multiline
        editable={!saving}
        textAlignVertical="top"
        placeholder="What actually happened? Anything relevant — leave, a site outage, the task belonged to someone else."
        placeholderTextColor={colors.textTertiary}
        accessibilityLabel="Why this strike is wrong"
        style={[styles.input, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.textPrimary }]}
      />
      {trimmed > 0 && trimmed < MIN_REASON ? (
        <Text style={[styles.hint, { color: colors.textSecondary }]}>
          A sentence or two, please — at least {MIN_REASON} characters.
        </Text>
      ) : null}

      <Text style={[styles.help, { color: colors.textTertiary }]}>
        If a strike is wrong — you were on leave, the site had no power, or the task was never yours — contest it.
        A super admin reviews it, and an overturned strike stops counting against your score.
      </Text>
    </AppSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 16 },
  strike: { padding: 12, borderRadius: 12, borderWidth: 1, marginBottom: 16 },
  strikeNote: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  strikeDate: { fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 4 },
  label: { fontFamily: 'Urbanist-Bold', fontSize: 12, marginBottom: 8 },
  input: { minHeight: 110, borderWidth: 1, borderRadius: 12, padding: 12, fontFamily: 'Urbanist-Regular', fontSize: 14 },
  hint: { fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 6 },
  help: { fontFamily: 'Urbanist-Regular', fontSize: 11, lineHeight: 16, marginTop: 14 },
  footer: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 8 },
  submit: {
    minHeight: 48,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  submitText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 15 },
});
