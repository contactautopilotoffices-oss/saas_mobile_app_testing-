/**
 * Meeting Assistant — the review screen's top panel (web MeetingReview header, owner 2026-11-13 + LiveVoice ID):
 *   - still recording → "Continue recording" (the person who started it) — same meeting, the clock carries on
 *   - failed → the reason and "Try again" when the server allows it
 *   - the recording itself: pieces that never arrived, finished automatically
 *   - voice naming: how many voices were named, or why not
 *   - who is present, changeable at any time; on a ready meeting "Rewrite notes" after people changed
 *   - share the notes as PDF or Word (optionally with the transcript)
 */
import React, { useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, Alert, Switch } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useTheme } from '@/context';
import { toast } from '@/lib/toast';
import AttendeesSheet, { type AttendeesValue } from './AttendeesSheet';
import { shareNotesPdf, shareNotesWord } from './exportNotes';
import {
  meetingAssistantService,
  type MeetingDetailResponse,
  type MeetingSpace,
} from '@/services/meetingAssistantService';

/** Readable reason for a meeting whose voices were not named (web SKIP_REASON_TEXT). */
export const SKIP_REASON_TEXT: Record<string, string> = {
  no_speaker_labels: 'the speech service did not separate the voices',
  server_not_configured: 'the voice server is not set up',
  not_set_up: 'voice recognition is not set up in the database yet',
  switched_off: 'voice recognition is OFF for your department',
  nobody_picked: 'nobody was picked as present',
  nobody_enrolled: 'none of the people present have set up their voice',
  server_waking: 'the voice server did not wake up in time',
  server_offline: 'the voice server could not be reached',
  server_unavailable: 'the voice server could not be reached',
  timed_out: 'the voice server took too long',
  audio_gone: 'the recording was no longer available',
  recordings_mismatch: 'the recording pieces did not match the transcript',
  links_failed: 'the recording could not be shared with the voice server',
};

export default function MeetingStatusPanel({
  data,
  space,
  onChanged,
}: {
  data: MeetingDetailResponse;
  space: MeetingSpace;
  onChanged: () => Promise<unknown>;
}) {
  const { colors } = useTheme();
  const router = useRouter();
  const m = data.meeting;
  const [editPeople, setEditPeople] = useState(false);
  const [canRewrite, setCanRewrite] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [withTranscript, setWithTranscript] = useState(false);
  const busyRef = useRef(false);

  const run = async (key: string, fn: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'That did not work. Please try again.');
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const savePeople = async (v: AttendeesValue) => {
    try {
      const r = await meetingAssistantService.updateAttendees(m.id, v, space);
      setEditPeople(false);
      setCanRewrite(r.canRewrite);
      toast.success('People saved', r.canRewrite ? 'Press "Rewrite notes" to include them in the notes.' : undefined);
      await onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save the people.');
    }
  };

  const rewrite = () =>
    Alert.alert('Rewrite the notes?', 'The summary and the draft tasks are written again with the people now present. Tasks already sent stay.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Rewrite',
        onPress: () =>
          void run('rewrite', async () => {
            await meetingAssistantService.rewriteNotes(m.id, space);
            setCanRewrite(false);
            await onChanged();
          }),
      },
    ]);

  const exportAs = (kind: 'pdf' | 'word') =>
    void run(kind, async () => {
      const input = [{ meeting: m, tasks: data.tasks, includeTranscript: withTranscript }];
      if (kind === 'pdf') await shareNotesPdf(input);
      else await shareNotesWord(input);
    });

  const card = [styles.card, { backgroundColor: colors.surface, borderColor: colors.border }];
  const people = [...m.attendees.map((a) => a.name), ...m.extraNames];
  const rec = m.recording;
  const voice = m.voice;

  return (
    <View style={{ gap: 10 }}>
      {m.status === 'recording' && (
        <View style={card}>
          <View style={styles.row}>
            <Ionicons name="mic" size={16} color="#F59E0B" />
            <Text style={[styles.title, { color: colors.textPrimary }]}>Still recording</Text>
          </View>
          <Text style={[styles.body, { color: colors.textSecondary }]}>
            {m.mine
              ? 'This meeting has not been finished. Carry on recording, or finish it from the recorder.'
              : 'The person who started this meeting has not finished recording yet.'}
            {rec?.elapsedSeconds ? ` ${Math.round(rec.elapsedSeconds / 60)} min recorded so far.` : ''}
          </Text>
          {m.mine && (
            <TouchableOpacity
              onPress={() =>
                router.push({ pathname: '/meetings/record', params: { id: m.id, title: m.title, space } } as any)
              }
              style={[styles.primaryBtn, { backgroundColor: colors.primaryFill }]}
            >
              <Ionicons name="mic-outline" size={16} color="#FFFFFF" />
              <Text style={styles.primaryText}>Continue recording</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {m.status === 'failed' && (
        <View style={card}>
          <View style={styles.row}>
            <Ionicons name="alert-circle" size={16} color="#EF4444" />
            <Text style={[styles.title, { color: colors.textPrimary }]}>This meeting could not be processed</Text>
          </View>
          {!!m.error && <Text style={[styles.body, { color: colors.textSecondary }]}>{m.error}</Text>}
          {m.canRetry && (
            <TouchableOpacity
              onPress={() => void run('retry', async () => {
                await meetingAssistantService.retry(m.id, space);
                await onChanged();
              })}
              disabled={busy === 'retry'}
              style={[styles.primaryBtn, { backgroundColor: colors.primaryFill }]}
            >
              {busy === 'retry' ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryText}>Try again</Text>}
            </TouchableOpacity>
          )}
        </View>
      )}

      {rec && (rec.missingPieces > 0 || rec.autoFinished) && (
        <View style={card}>
          <View style={styles.row}>
            <Ionicons name="warning-outline" size={16} color="#F59E0B" />
            <Text style={[styles.title, { color: colors.textPrimary }]}>About the recording</Text>
          </View>
          {rec.missingPieces > 0 && (
            <Text style={[styles.body, { color: colors.textSecondary }]}>
              About {Math.max(1, Math.round(rec.missingSeconds / 60))} minute(s) of audio never reached the server, so the notes may miss that part.
            </Text>
          )}
          {rec.autoFinished && (
            <Text style={[styles.body, { color: colors.textSecondary }]}>
              Nobody pressed Finish, so the audio that arrived was processed automatically.
            </Text>
          )}
        </View>
      )}

      {voice && (
        <View style={card}>
          <View style={styles.row}>
            <Ionicons name="people-circle-outline" size={16} color={colors.primary} />
            <Text style={[styles.title, { color: colors.textPrimary }]}>Speakers</Text>
          </View>
          <Text style={[styles.body, { color: colors.textSecondary }]}>
            {voice.state === 'pending'
              ? 'Recognising who spoke…'
              : voice.state === 'done'
              ? `${voice.matched} of ${voice.voices} voice${voice.voices === 1 ? '' : 's'} named from the voices people set up.`
              : `Speakers are shown as "Speaker 1", "Speaker 2": ${SKIP_REASON_TEXT[voice.reason ?? ''] ?? 'voices were not compared'}.`}
          </Text>
          <TouchableOpacity onPress={() => router.push('/meetings/voice' as any)} style={styles.linkBtn}>
            <Text style={[styles.linkText, { color: colors.primary }]}>Set up my voice</Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={card}>
        <View style={[styles.row, { justifyContent: 'space-between' }]}>
          <View style={styles.row}>
            <Ionicons name="people-outline" size={16} color={colors.primary} />
            <Text style={[styles.title, { color: colors.textPrimary }]}>Present ({people.length})</Text>
          </View>
          {m.status !== 'discarded' && (
            <TouchableOpacity onPress={() => setEditPeople(true)} accessibilityLabel="Change who is present">
              <Text style={[styles.linkText, { color: colors.primary }]}>Change</Text>
            </TouchableOpacity>
          )}
        </View>
        <Text style={[styles.body, { color: colors.textSecondary }]}>{people.length ? people.join(', ') : 'Nobody picked yet.'}</Text>
        {canRewrite && m.status === 'ready' && (
          <TouchableOpacity
            onPress={rewrite}
            disabled={busy === 'rewrite'}
            style={[styles.primaryBtn, { backgroundColor: colors.primaryFill }]}
          >
            {busy === 'rewrite' ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <>
                <Ionicons name="refresh" size={16} color="#FFFFFF" />
                <Text style={styles.primaryText}>Rewrite notes</Text>
              </>
            )}
          </TouchableOpacity>
        )}
      </View>

      {m.status === 'ready' && (
        <View style={card}>
          <View style={[styles.row, { justifyContent: 'space-between' }]}>
            <View style={styles.row}>
              <Ionicons name="download-outline" size={16} color={colors.primary} />
              <Text style={[styles.title, { color: colors.textPrimary }]}>Download notes</Text>
            </View>
            <View style={styles.row}>
              <Text style={[styles.small, { color: colors.textSecondary }]}>Transcript</Text>
              <Switch value={withTranscript} onValueChange={setWithTranscript} trackColor={{ true: colors.primary, false: colors.border }} />
            </View>
          </View>
          <View style={[styles.row, { gap: 8 }]}>
            <TouchableOpacity onPress={() => exportAs('pdf')} disabled={!!busy} style={[styles.outlineBtn, { borderColor: colors.border }]}>
              {busy === 'pdf' ? <ActivityIndicator color={colors.primary} /> : <Text style={[styles.outlineText, { color: colors.textPrimary }]}>PDF</Text>}
            </TouchableOpacity>
            <TouchableOpacity onPress={() => exportAs('word')} disabled={!!busy} style={[styles.outlineBtn, { borderColor: colors.border }]}>
              {busy === 'word' ? <ActivityIndicator color={colors.primary} /> : <Text style={[styles.outlineText, { color: colors.textPrimary }]}>Word</Text>}
            </TouchableOpacity>
          </View>
        </View>
      )}

      <AttendeesSheet
        visible={editPeople}
        onClose={() => setEditPeople(false)}
        people={data.people}
        initial={{ attendeeIds: m.attendees.map((a) => a.id), extraNames: m.extraNames }}
        onSave={savePeople}
        note={m.status === 'ready' ? 'After saving, "Rewrite notes" writes the notes again with these people.' : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  body: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 19 },
  small: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  primaryBtn: { flexDirection: 'row', gap: 6, height: 42, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  primaryText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 14 },
  outlineBtn: { flex: 1, height: 40, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  outlineText: { fontFamily: 'Urbanist-SemiBold', fontSize: 14 },
  linkBtn: { alignSelf: 'flex-start', paddingVertical: 2 },
  linkText: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
});
