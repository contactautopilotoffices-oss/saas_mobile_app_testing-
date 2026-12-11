/**
 * LiveVoice ID — "My voice" (web frontend/components/task-manager/voice/VoiceSetup.tsx, owner 2026-11-02), for EVERY
 * signed-in person. Read three short sentences → the voice server turns them into a voiceprint → only the voiceprint is
 * saved. The recordings stay on this phone until Save, are sent once, and are never stored. Then the Meeting Assistant
 * can show the person's name next to what they said instead of "Speaker 2".
 *
 * Not the Cassandra voice enrollment (app/(auth)/voice-enrollment.tsx): that one is for the voice assistant.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Alert, Switch } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Audio } from 'expo-av';
import * as FileSystem from 'expo-file-system/legacy';
import { useTheme } from '@/context';
import { haptics } from '@/lib/haptics';
import { toast } from '@/lib/toast';
import IconButton from '@/components/ui/IconButton';
import { ErrorState, LoadingState } from '@/components/ui/StateViews';
import {
  CLIP_PROBLEM_TEXT,
  voiceProfileService,
  type ClipProblem,
  type VoiceInfo,
  type VoiceServerState,
} from '@/services/voiceProfileService';

/** Text independent: the model learns how a voice SOUNDS, so one setup works in every language (web SENTENCES). */
const SENTENCES: ReadonlyArray<{ text: string; free?: boolean }> = [
  { text: "Good morning everyone, let us review today's tasks and the pending purchase orders." },
  { text: 'Kal tak teen quotes le aao, aur vendor se delivery date confirm kar lena.' },
  {
    text: 'Now speak for about 5 seconds in the language you use most in meetings (Hindi, Marathi, Gujarati, Tamil, Bengali or any other). Say anything, for example what you worked on today.',
    free: true,
  },
];
const MAX_CLIP_MS = 9_000;
const MIN_CLIP_MS = 2_500;

const SERVER_LOOK: Record<VoiceServerState, { dot: string; label: string; help: string }> = {
  online: { dot: '#10B981', label: 'Voice server online', help: 'Ready to recognise voices.' },
  waking: { dot: '#F59E0B', label: 'Voice server waking up', help: 'It was asleep. It is usually ready in 1 to 2 minutes.' },
  offline: { dot: '#EF4444', label: 'Voice server offline', help: 'It could not be reached. Ask the admin to check it.' },
  not_configured: { dot: '#9CA3AF', label: 'Voice server not set up', help: 'The admin still needs to connect it.' },
};

/** Same microphone settings as the meeting recorder, so the voiceprint matches how meetings sound. */
const CLIP_OPTIONS: Audio.RecordingOptions = {
  isMeteringEnabled: true,
  android: {
    extension: '.m4a',
    outputFormat: Audio.AndroidOutputFormat.MPEG_4,
    audioEncoder: Audio.AndroidAudioEncoder.AAC,
    sampleRate: 44100,
    numberOfChannels: 1,
    bitRate: 48000,
  },
  ios: {
    extension: '.m4a',
    audioQuality: Audio.IOSAudioQuality.MEDIUM,
    sampleRate: 44100,
    numberOfChannels: 1,
    bitRate: 48000,
    outputFormat: Audio.IOSOutputFormat.MPEG4AAC,
  },
  web: { mimeType: 'audio/webm', bitsPerSecond: 48000 },
};

interface Clip {
  uri: string;
  ms: number;
}

export default function VoiceSetupScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  // Last voice profile from the query cache: a revisit shows it at once while it refreshes (2026-11-24).
  const qc = useQueryClient();
  const voiceKey = ['meetings', 'voice-profile'];
  const [info, setInfoState] = useState<VoiceInfo | null>(() => (qc.getQueryData(voiceKey) as VoiceInfo | undefined) ?? null);
  const setInfo = useCallback((v: VoiceInfo | null) => {
    setInfoState(v);
    if (v) qc.setQueryData(voiceKey, v);
  }, [qc]);
  const [loading, setLoading] = useState(() => !qc.getQueryData(voiceKey));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [consent, setConsent] = useState(false);
  const [clips, setClips] = useState<Array<Clip | null>>([null, null, null]);
  const [problems, setProblems] = useState<ClipProblem[]>([null, null, null]);
  const [recordingIdx, setRecordingIdx] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'warn' | 'error'; text: string } | null>(null);
  const rec = useRef<{ recording: Audio.Recording; started: number; timer: ReturnType<typeof setTimeout>; tick: ReturnType<typeof setInterval>; idx: number } | null>(null);
  const sound = useRef<Audio.Sound | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setInfo(await voiceProfileService.get());
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Could not load voice settings');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const stop = useCallback(async () => {
    const r = rec.current;
    if (!r) return;
    rec.current = null;
    clearTimeout(r.timer);
    clearInterval(r.tick);
    const ms = Date.now() - r.started;
    try {
      await r.recording.stopAndUnloadAsync();
    } catch {
      /* already stopped */
    }
    const uri = r.recording.getURI();
    setRecordingIdx(null);
    setElapsed(0);
    if (!uri || ms < MIN_CLIP_MS) {
      setProblems((p) => p.map((x, i) => (i === r.idx ? 'too_short' : x)));
      return;
    }
    setClips((prev) => prev.map((c, i) => (i === r.idx ? { uri, ms } : c)));
    setProblems((p) => p.map((x, i) => (i === r.idx ? null : x)));
  }, []);

  // Free the microphone and the player when leaving
  useEffect(
    () => () => {
      const r = rec.current;
      if (r) {
        clearTimeout(r.timer);
        clearInterval(r.tick);
        void r.recording.stopAndUnloadAsync().catch(() => undefined);
      }
      void sound.current?.unloadAsync().catch(() => undefined);
    },
    []
  );

  const record = async (idx: number) => {
    if (recordingIdx !== null) return;
    setMessage(null);
    const permission = await Audio.requestPermissionsAsync();
    if (!permission.granted) {
      setMessage({ tone: 'error', text: 'Microphone access was blocked. Allow the microphone for this app and try again.' });
      return;
    }
    try {
      await Audio.setAudioModeAsync({ allowsRecordingIOS: true, playsInSilentModeIOS: true });
      const recording = new Audio.Recording();
      await recording.prepareToRecordAsync(CLIP_OPTIONS);
      await recording.startAsync();
      haptics.tap();
      const started = Date.now();
      rec.current = {
        recording,
        started,
        idx,
        timer: setTimeout(() => void stop(), MAX_CLIP_MS),
        tick: setInterval(() => setElapsed(Date.now() - started), 250),
      };
      setRecordingIdx(idx);
    } catch {
      setMessage({ tone: 'error', text: 'Could not start the microphone. Please try again.' });
    }
  };

  const listen = async (clip: Clip) => {
    try {
      await sound.current?.unloadAsync().catch(() => undefined);
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false, playsInSilentModeIOS: true });
      const { sound: s } = await Audio.Sound.createAsync({ uri: clip.uri }, { shouldPlay: true });
      sound.current = s;
    } catch {
      toast.error('Could not play the recording.');
    }
  };

  const resetClips = () => {
    clips.forEach((c) => c && void FileSystem.deleteAsync(c.uri, { idempotent: true }).catch(() => undefined));
    setClips([null, null, null]);
    setProblems([null, null, null]);
  };

  const save = async () => {
    if (!info || clips.some((c) => !c) || !consent || busy) return;
    setBusy('save');
    setMessage(null);
    try {
      const encoded = await Promise.all(
        clips.map((c) => FileSystem.readAsStringAsync(c!.uri, { encoding: FileSystem.EncodingType.Base64 }))
      );
      const r = await voiceProfileService.save(encoded, info.consentVersion);
      if (!r.ok) {
        if (r.clips) setProblems(r.clips.map((c) => c?.problem ?? null));
        setMessage({ tone: r.status === 503 ? 'warn' : 'error', text: r.error || 'Your voice could not be set up. Please try again.' });
        if (r.status === 503) void refresh();
        return;
      }
      setInfo({ ...info, me: r.me });
      setEditing(false);
      resetClips();
      haptics.success();
      setMessage({ tone: 'ok', text: 'Voice profile saved. Your recordings were not kept.' });
    } catch {
      setMessage({ tone: 'error', text: 'Could not reach the server. Please check the connection and try again.' });
    } finally {
      setBusy(null);
    }
  };

  const remove = () => {
    if (!info) return;
    Alert.alert('Delete your voice profile?', 'Meetings will show you as "Speaker N" again until you set it up again.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          setBusy('delete');
          setMessage(null);
          try {
            const me = await voiceProfileService.remove();
            setInfo({ ...info, me });
            setMessage({ tone: 'ok', text: 'Your voice profile was deleted.' });
          } catch (e) {
            setMessage({ tone: 'error', text: e instanceof Error ? e.message : 'Could not delete. Please try again.' });
          } finally {
            setBusy(null);
          }
        },
      },
    ]);
  };

  const header = (
    <View style={styles.header}>
      <IconButton icon="arrow-back" accessibilityLabel="Back" onPress={() => router.back()} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.kicker, { color: colors.textTertiary }]}>MEETING ASSISTANT</Text>
        <Text style={[styles.title, { color: colors.textPrimary }]}>My voice</Text>
      </View>
    </View>
  );

  if (loading && !info) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
        {header}
        <LoadingState />
      </SafeAreaView>
    );
  }
  if (loadError && !info) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
        {header}
        <ErrorState error={loadError} onRetry={() => void refresh()} />
      </SafeAreaView>
    );
  }
  if (!info) return null;

  const recording = recordingIdx !== null;
  const allRecorded = clips.every(Boolean);
  const showForm = editing || !info.me.enrolled;
  const look = SERVER_LOOK[info.server.state];
  const updated = info.me.updatedAt
    ? new Date(info.me.updatedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : null;
  const card = [styles.card, { backgroundColor: colors.surface, borderColor: colors.border }];

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
      {header}
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.lead, { color: colors.textSecondary }]}>
          Set up your voice once, and the Meeting Assistant can show your name next to what you said, instead of "Speaker 2".
        </Text>

        <View style={[card, styles.rowCenter]}>
          <View style={[styles.dot, { backgroundColor: look.dot }]} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>{look.label}</Text>
            <Text style={[styles.small, { color: colors.textSecondary }]}>{look.help}</Text>
          </View>
          <TouchableOpacity onPress={() => void refresh()} disabled={loading} accessibilityLabel="Check again">
            {loading ? <ActivityIndicator color={colors.primary} /> : <Text style={[styles.link, { color: colors.primary }]}>Check again</Text>}
          </TouchableOpacity>
        </View>

        {info.setupMissing && (
          <View style={[card, { borderColor: '#F59E0B' }]}>
            <Text style={[styles.small, { color: colors.textPrimary }]}>
              Voice setup is not ready yet: the admin needs to apply the latest database update.
            </Text>
          </View>
        )}

        {info.me.enrolled && !editing && (
          <View style={[card, { borderColor: '#10B981' }]}>
            <View style={styles.rowCenter}>
              <Ionicons name="checkmark-circle" size={22} color="#10B981" />
              <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Your voice is set up</Text>
            </View>
            <Text style={[styles.small, { color: colors.textSecondary }]}>
              {updated ? `Saved on ${updated}. ` : ''}
              {info.meetingVoiceOn
                ? 'Meetings started by your department use it.'
                : 'Your department has not switched voice recognition on yet; it will be used once they do.'}
            </Text>
            <View style={[styles.rowCenter, { marginTop: 4 }]}>
              <TouchableOpacity
                onPress={() => {
                  setEditing(true);
                  setMessage(null);
                }}
                style={[styles.outlineBtn, { borderColor: colors.border }]}
              >
                <Ionicons name="refresh" size={14} color={colors.textPrimary} />
                <Text style={[styles.outlineText, { color: colors.textPrimary }]}>Record again</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={remove} disabled={busy !== null} style={[styles.outlineBtn, { borderColor: '#FCA5A5' }]}>
                {busy === 'delete' ? <ActivityIndicator color="#EF4444" /> : <Ionicons name="trash-outline" size={14} color="#EF4444" />}
                <Text style={[styles.outlineText, { color: '#EF4444' }]}>Delete</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {showForm && !info.setupMissing && (
          <>
            <View style={card}>
              <View style={[styles.rowCenter, { justifyContent: 'space-between' }]}>
                <View style={[styles.rowCenter, { flex: 1 }]}>
                  <Ionicons name="shield-checkmark-outline" size={16} color={colors.primary} />
                  <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>How your voice is used</Text>
                </View>
                <Switch value={consent} onValueChange={setConsent} trackColor={{ true: colors.primary, false: colors.border }} accessibilityLabel="I agree" />
              </View>
              <Text style={[styles.small, { color: colors.textSecondary }]}>
                Your three recordings are turned into a voiceprint: a list of numbers that describes how your voice sounds. The
                recordings themselves are not kept, and the voiceprint cannot be played back.
              </Text>
              <Text style={[styles.small, { color: colors.textSecondary }]}>
                It is used only to show your name next to what you said in Meeting Assistant meetings you are picked for, when your
                department has this switched on. To compare voices, meeting audio is sent to our own voice server and then deleted.
              </Text>
              <Text style={[styles.small, { color: colors.textSecondary }]}>
                You can delete your voiceprint here at any time. Switch on to agree to your voice being used this way.
              </Text>
            </View>

            {SENTENCES.map((sentence, i) => {
              const clip = clips[i];
              const problem = problems[i];
              const isRec = recordingIdx === i;
              return (
                <View key={i} style={[card, isRec && { borderColor: '#EF4444' }]}>
                  <Text style={[styles.kicker, { color: colors.textTertiary }]}>
                    RECORDING {i + 1} OF 3{sentence.free ? ': YOUR OWN LANGUAGE' : ''}
                  </Text>
                  <Text style={[sentence.free ? styles.small : styles.sentence, { color: colors.textPrimary }]}>
                    {sentence.free ? sentence.text : `“${sentence.text}”`}
                  </Text>
                  <View style={styles.rowCenter}>
                    {isRec ? (
                      <TouchableOpacity onPress={() => void stop()} style={[styles.recBtn, { backgroundColor: '#DC2626' }]}>
                        <Ionicons name="stop" size={14} color="#FFFFFF" />
                        <Text style={styles.recText}>Stop ({Math.max(0, Math.ceil((MAX_CLIP_MS - elapsed) / 1000))}s)</Text>
                      </TouchableOpacity>
                    ) : (
                      <TouchableOpacity
                        onPress={() => void record(i)}
                        disabled={!consent || recording || busy !== null}
                        style={[styles.recBtn, { backgroundColor: colors.primaryFill, opacity: !consent || recording || busy ? 0.4 : 1 }]}
                      >
                        <Ionicons name="mic" size={14} color="#FFFFFF" />
                        <Text style={styles.recText}>{clip ? 'Record again' : 'Record'}</Text>
                      </TouchableOpacity>
                    )}
                    {clip && !isRec && (
                      <TouchableOpacity onPress={() => void listen(clip)} style={[styles.outlineBtn, { borderColor: colors.border }]}>
                        <Ionicons name="play" size={14} color={colors.textPrimary} />
                        <Text style={[styles.outlineText, { color: colors.textPrimary }]}>Listen</Text>
                      </TouchableOpacity>
                    )}
                    {clip && !isRec && !problem && <Ionicons name="checkmark-circle" size={18} color="#10B981" accessibilityLabel="Recorded" />}
                  </View>
                  {problem && (
                    <Text style={[styles.small, { color: '#B45309' }]}>{CLIP_PROBLEM_TEXT[problem]} Please record it again.</Text>
                  )}
                </View>
              );
            })}

            <Text style={[styles.small, { color: colors.textSecondary }]}>
              Record in a quiet place, in your normal speaking voice, with the phone where it usually is in meetings. Your voice is
              recognised in any language you speak; the words do not matter.
            </Text>

            <TouchableOpacity
              onPress={() => void save()}
              disabled={!consent || !allRecorded || recording || busy !== null}
              style={[styles.saveBtn, { backgroundColor: colors.primaryFill, opacity: !consent || !allRecorded || recording || busy ? 0.4 : 1 }]}
            >
              {busy === 'save' ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.saveText}>Save my voice</Text>}
            </TouchableOpacity>
            {info.me.enrolled && (
              <TouchableOpacity
                onPress={() => {
                  void stop();
                  setEditing(false);
                  resetClips();
                }}
                style={styles.cancelBtn}
              >
                <Text style={[styles.link, { color: colors.textSecondary }]}>Cancel</Text>
              </TouchableOpacity>
            )}
          </>
        )}

        {message && (
          <View
            style={[
              card,
              { borderColor: message.tone === 'ok' ? '#10B981' : message.tone === 'warn' ? '#F59E0B' : '#EF4444' },
            ]}
          >
            <Text style={[styles.small, { color: colors.textPrimary }]}>{message.text}</Text>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8 },
  kicker: { fontFamily: 'Urbanist-Bold', fontSize: 10, letterSpacing: 1 },
  title: { fontFamily: 'Poppins-SemiBold', fontSize: 22 },
  content: { padding: 16, gap: 12, paddingBottom: 48 },
  lead: { fontFamily: 'Urbanist-Regular', fontSize: 14, lineHeight: 20 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 8 },
  rowCenter: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  dot: { width: 10, height: 10, borderRadius: 5 },
  cardTitle: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  small: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 19 },
  sentence: { fontFamily: 'Urbanist-SemiBold', fontSize: 16, lineHeight: 22 },
  link: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  recBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 38, borderRadius: 10, paddingHorizontal: 14 },
  recText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 13 },
  outlineBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 38, borderRadius: 10, paddingHorizontal: 12, borderWidth: 1 },
  outlineText: { fontFamily: 'Urbanist-SemiBold', fontSize: 13 },
  saveBtn: { height: 50, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  saveText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 15 },
  cancelBtn: { alignSelf: 'center', padding: 8 },
});
