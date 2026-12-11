/**
 * Meeting Assistant — records an in-room meeting on ONE phone (web MeetingRecorder.tsx).
 *
 * Parity 2026-11-17 with web's robust recording (owner 2026-11-13):
 *   - Crash-safe: the phone records short files (a new one every ROTATE_MS). Each finished file is MOVED to the phone's
 *     safety folder first (lib/meetings/pieceStore.ts) and only then uploaded (lib/meetings/uploader.ts). Closing the
 *     app, a crash or an hour without signal loses at most the file being recorded; the rest goes up the next time the
 *     Meeting Assistant is opened.
 *   - Every half minute the phone tells the server what it recorded (`heartbeat`), so Finish can tell when audio is
 *     missing (409 PIECES_MISSING) instead of making notes from a recording with holes; "Finish without it" forces.
 *   - "Continue recording" (from the meeting screen) opens this screen again on the same meeting: the clock carries on
 *     from the time recorded before, in a new recording number.
 *   - "People" adds or removes who is present during the meeting (`update_attendees`).
 *   - If the microphone is taken away (a call, another app, the app sent to the background), the screen says so and
 *     recording continues in a new file when the app is back.
 *
 * Mobile difference: the phone writes .m4a files, which cannot be cut into byte pieces of one file like the browser's
 * webm stream. Each file is therefore its own recording number ("segment", piece 0) — the server reads it as one file.
 * The speech service takes at most 20 recordings per meeting, so files are rotated only up to ROTATE_SEGMENT_LIMIT; the
 * last file then runs until Finish.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Alert, ActivityIndicator, Animated, AppState } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Audio } from 'expo-av';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useQueryClient } from '@tanstack/react-query';
import { useTheme } from '@/context';
import { haptics } from '@/lib/haptics';
import { toast } from '@/lib/toast';
import IconButton from '@/components/ui/IconButton';
import AttendeesSheet, { type AttendeesValue } from '@/components/meetings/AttendeesSheet';
import {
  isCallFailure,
  isMeetingSpace,
  meetingAssistantService,
  meetingCall,
  meetingPath,
  type MeetingPerson,
  type MeetingSpace,
} from '@/services/meetingAssistantService';
import { forgetMeeting, pendingPieces, rememberMeeting, savePiece, storeAvailable } from '@/lib/meetings/pieceStore';
import { getUploader, type UploadProgress } from '@/lib/meetings/uploader';

/** A new file (and recording number) every 6 minutes while recording. */
const ROTATE_MS = 6 * 60 * 1000;
/** The speech service reads at most 20 recordings per meeting; keep two for "Continue recording". */
const ROTATE_SEGMENT_LIMIT = 18;
/** Web: Sarvam takes up to 2 hours per recording; stop a little before. */
const MAX_RECORD_MS = 115 * 60 * 1000;
const HEARTBEAT_MS = 30_000;
const CALL_TIMEOUT_MS = 20_000;
const OFFER_LATER_AFTER_MS = 20_000;
const MIME = 'audio/mp4';

type Phase = 'starting' | 'recording' | 'paused' | 'mic_lost' | 'finishing' | 'missing' | 'resetting' | 'error';

const RECORDING_OPTIONS: Audio.RecordingOptions = {
  isMeteringEnabled: true,
  android: {
    extension: '.m4a',
    outputFormat: Audio.AndroidOutputFormat.MPEG_4,
    audioEncoder: Audio.AndroidAudioEncoder.AAC,
    sampleRate: 44100,
    numberOfChannels: 1,
    bitRate: 24000,
  },
  ios: {
    extension: '.m4a',
    audioQuality: Audio.IOSAudioQuality.MEDIUM,
    sampleRate: 44100,
    numberOfChannels: 1,
    bitRate: 24000,
    outputFormat: Audio.IOSOutputFormat.MPEG4AAC,
  },
  web: { mimeType: 'audio/webm', bitsPerSecond: 24000 },
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function clockTime(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return h
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function MeetingRecordScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ id: string; title: string; space?: string }>();

  const meetingId = params.id as string;
  const meetingTitle = params.title || 'Meeting';
  const space: MeetingSpace = isMeetingSpace(params.space) ? params.space : 'tech';
  const path = meetingPath(meetingId, space);
  const uploader = useRef(getUploader(meetingId, space)).current;

  const [phase, setPhase] = useState<Phase>('starting');
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [recorded, setRecorded] = useState(0);
  const [up, setUp] = useState<UploadProgress>(() => uploader.progress());
  const [storeOk, setStoreOk] = useState<boolean | null>(null);
  const [missing, setMissing] = useState<{ missing: number; missingSeconds: number } | null>(null);
  const [offerLater, setOfferLater] = useState(false);
  const [earlier, setEarlier] = useState<{ seconds: number; segments: number } | null>(null);
  const [people, setPeople] = useState<MeetingPerson[]>([]);
  const [attendees, setAttendees] = useState<AttendeesValue | null>(null);
  const [editPeople, setEditPeople] = useState(false);

  const recordingRef = useRef<Audio.Recording | null>(null);
  const phaseRef = useRef<Phase>('starting');
  const segment = useRef(0);
  const lastSegment = useRef(-1);
  const recordedBySeg = useRef(new Map<number, number>());
  const pendingSaves = useRef(0);
  const runStart = useRef<number | null>(null);
  const banked = useRef(0);
  const segStartedAt = useRef<number | null>(null);
  const segBanked = useRef(0);
  const busy = useRef(false);
  const discarding = useRef(false);
  const leaving = useRef(false);
  const started = useRef(false);
  const earlierAdded = useRef(false);
  const notRecordingTicks = useRef(0);
  const meterAnim = useRef(new Animated.Value(0.1)).current;

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const elapsedMs = () => banked.current + (runStart.current ? Date.now() - runStart.current : 0);
  const bankTime = () => {
    if (runStart.current) {
      banked.current += Date.now() - runStart.current;
      runStart.current = null;
    }
    if (segStartedAt.current) {
      segBanked.current += Date.now() - segStartedAt.current;
      segStartedAt.current = null;
    }
  };

  const failed = useCallback((message: string) => {
    setError(message);
    setPhase('error');
  }, []);

  // ── the uploader (shared with the list's recovery banner) ──
  useEffect(() => {
    void storeAvailable().then(setStoreOk);
    void rememberMeeting({ meetingId, space, title: meetingTitle });
    const off = uploader.subscribe(setUp);
    uploader.kick(); // pieces an earlier visit left on the phone go first
    activateKeepAwakeAsync().catch(() => {});
    return () => {
      off();
      deactivateKeepAwake().catch(() => {});
    };
  }, [meetingId, space, meetingTitle, uploader]);

  // ── who is present, and after "Continue recording" how much was recorded before (quiet on failure) ──
  useEffect(() => {
    let live = true;
    void meetingAssistantService
      .get(meetingId, space)
      .then((r) => {
        if (!live) return;
        setPeople(r.people || []);
        setAttendees({ attendeeIds: r.meeting.attendees.map((a) => a.id), extraNames: r.meeting.extraNames });
        const before = r.meeting.recording;
        if (before && before.elapsedSeconds > 0 && !earlierAdded.current) {
          earlierAdded.current = true;
          banked.current += before.elapsedSeconds * 1000;
          setEarlier({ seconds: before.elapsedSeconds, segments: before.segments });
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [meetingId, space]);

  /** The phone's report: files recorded per recording and the time on the clock. Never blocks. */
  const heartbeat = useCallback(async () => {
    if (discarding.current) return;
    const segments: Record<string, { recorded: number }> = {};
    for (const [seg, n] of recordedBySeg.current) segments[String(seg)] = { recorded: n };
    await meetingCall(
      path,
      { action: 'heartbeat', segments, elapsedSeconds: Math.floor(elapsedMs() / 1000), pieceSeconds: ROTATE_MS / 1000 },
      { timeoutMs: CALL_TIMEOUT_MS }
    );
  }, [path]);

  /** A finished file: moved to the phone's safety folder, then handed to the uploader. */
  const keepPiece = useCallback(
    async (uri: string, seg: number) => {
      recordedBySeg.current.set(seg, 1);
      setRecorded((n) => n + 1);
      pendingSaves.current++;
      try {
        const saved = await savePiece({ meetingId, space, segment: seg, seq: 0, mime: MIME, fromUri: uri });
        if (!saved) {
          setStoreOk(false);
          return;
        }
        if (!discarding.current) uploader.add(saved);
      } finally {
        pendingSaves.current--;
      }
    },
    [meetingId, space, uploader]
  );

  /** Stops the file being recorded and keeps it (unless the recording is being thrown away). */
  const closeFile = useCallback(
    async (keep: boolean) => {
      const rec = recordingRef.current;
      recordingRef.current = null;
      if (!rec) return;
      bankTime();
      let uri: string | null = null;
      try {
        await rec.stopAndUnloadAsync();
      } catch {
        /* already stopped (interrupted): the file is still there */
      }
      try {
        uri = rec.getURI();
      } catch {
        uri = null;
      }
      if (keep && uri && !discarding.current) await keepPiece(uri, segment.current);
    },
    [keepPiece]
  );

  /** The next recording number: the server's, never below what this phone has used or still holds. */
  const nextSegment = useCallback(async (): Promise<number | null> => {
    const onPhone = await pendingPieces(meetingId);
    const minSegment = Math.max(lastSegment.current, ...onPhone.map((p) => p.segment)) + 1;
    const r = await meetingCall<{ segment: number }>(path, { action: 'start_segment', minSegment }, { timeoutMs: CALL_TIMEOUT_MS });
    if (!isCallFailure(r)) return Math.max(r.segment, minSegment);
    if (r.code === 'FINISHED') {
      void forgetMeeting(meetingId);
      router.replace({ pathname: '/meetings/[id]', params: { id: meetingId, space } } as any);
      return null;
    }
    // No signal: carry on with the phone's own next number (the server takes the higher one later)
    if (r.code === 'OFFLINE') return minSegment;
    failed(r.error);
    return null;
  }, [failed, meetingId, path, router, space]);

  /** Opens the microphone into a new recording number. */
  const openMic = useCallback(async () => {
    const seg = await nextSegment();
    if (seg === null) return;
    segment.current = seg;
    lastSegment.current = seg;
    if (!recordedBySeg.current.has(seg)) recordedBySeg.current.set(seg, 0);
    void heartbeat();
    try {
      const recording = new Audio.Recording();
      await recording.prepareToRecordAsync(RECORDING_OPTIONS);
      recording.setProgressUpdateInterval(250);
      recording.setOnRecordingStatusUpdate((status) => {
        if (status.isRecording && status.metering !== undefined) {
          const normalized = Math.max(0.1, (status.metering + 160) / 160);
          Animated.timing(meterAnim, { toValue: normalized, duration: 80, useNativeDriver: true }).start();
        }
      });
      await recording.startAsync();
      recordingRef.current = recording;
      runStart.current = Date.now();
      segStartedAt.current = Date.now();
      segBanked.current = 0;
      notRecordingTicks.current = 0;
      setPhase('recording');
    } catch (err) {
      failed(err instanceof Error ? `Could not start the microphone: ${err.message}` : 'Could not start the microphone.');
    }
  }, [failed, heartbeat, meterAnim, nextSegment]);

  const start = useCallback(async () => {
    setPhase('starting');
    const permission = await Audio.requestPermissionsAsync();
    if (!permission.granted) {
      failed('Microphone access was blocked. Allow the microphone for this app in Settings and try again.');
      return;
    }
    await Audio.setAudioModeAsync({ allowsRecordingIOS: true, playsInSilentModeIOS: true }).catch(() => undefined);
    await openMic();
  }, [failed, openMic]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void start();
    return () => {
      // Leaving: the file being recorded is kept and uploaded in the background
      if (recordingRef.current && !discarding.current) void closeFile(true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** A new file every ROTATE_MS, so a crash loses at most that long. */
  const rotate = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      await closeFile(true);
      if (phaseRef.current !== 'recording') return;
      await openMic();
    } finally {
      busy.current = false;
    }
  }, [closeFile, openMic]);

  /** The microphone stopped by itself (call, other app, background): keep what we have, resume when we can. */
  const micLost = useCallback(async () => {
    if (busy.current || discarding.current) return;
    busy.current = true;
    try {
      await closeFile(true);
      setPhase('mic_lost');
    } finally {
      busy.current = false;
    }
  }, [closeFile]);

  // ── the clock, rotation, and noticing a microphone that stopped ──
  useEffect(() => {
    const t = setInterval(() => {
      setElapsed(Math.floor(elapsedMs() / 1000));
      const rec = recordingRef.current;
      if (phaseRef.current !== 'recording' || !rec || busy.current) return;
      const segMs = segBanked.current + (segStartedAt.current ? Date.now() - segStartedAt.current : 0);
      if (elapsedMs() >= MAX_RECORD_MS) {
        void finishRef.current?.(false);
        return;
      }
      if (segMs >= ROTATE_MS && segment.current + 1 < ROTATE_SEGMENT_LIMIT) {
        void rotate();
        return;
      }
      void rec
        .getStatusAsync()
        .then((s) => {
          notRecordingTicks.current = s.isRecording ? 0 : notRecordingTicks.current + 1;
          if (notRecordingTicks.current >= 3) void micLost();
        })
        .catch(() => {
          notRecordingTicks.current += 1;
          if (notRecordingTicks.current >= 3) void micLost();
        });
    }, 1000);
    return () => clearInterval(t);
  }, [micLost, rotate]);

  // ── back from the background after the microphone was lost: carry on in a new file ──
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && phaseRef.current === 'mic_lost') void openMic();
    });
    return () => sub.remove();
  }, [openMic]);

  // ── heartbeat every half minute ──
  useEffect(() => {
    const t = setInterval(() => {
      if (['recording', 'paused', 'mic_lost', 'finishing', 'missing'].includes(phaseRef.current)) void heartbeat();
    }, HEARTBEAT_MS);
    return () => clearInterval(t);
  }, [heartbeat]);

  // ── while finishing: if nothing gets through for a while, offer to leave (the files stay on the phone) ──
  useEffect(() => {
    if (phase !== 'finishing') return;
    const t = setInterval(() => {
      const p = uploader.progress();
      setOfferLater(
        p.pending > 0 &&
          (p.state === 'offline' || (p.failingSince !== null && Date.now() - p.failingSince > OFFER_LATER_AFTER_MS))
      );
    }, 1000);
    return () => clearInterval(t);
  }, [phase, uploader]);

  const goToMeeting = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['meetings'] });
    router.replace({ pathname: '/meetings/[id]', params: { id: meetingId, space } } as any);
  }, [meetingId, queryClient, router, space]);

  /** Recording done: wait for the files to go up, then tell the server (web finish()). */
  const finish = useCallback(
    async (force = false) => {
      setPhase('finishing');
      setOfferLater(false);
      leaving.current = false;
      await closeFile(true);
      while (pendingSaves.current > 0) await sleep(50);
      await heartbeat();
      uploader.kick();
      await uploader.wait();
      if (leaving.current || discarding.current) return;
      const r = await meetingCall(path, { action: 'finish', ...(force ? { force: true } : {}) }, { timeoutMs: CALL_TIMEOUT_MS });
      if (isCallFailure(r)) {
        if (r.code === 'PIECES_MISSING') {
          setMissing({ missing: Number(r.details?.missing ?? 0), missingSeconds: Number(r.details?.missingSeconds ?? 0) });
          setPhase('missing');
          return;
        }
        if (r.code === 'FINISHED') {
          void forgetMeeting(meetingId);
          await goToMeeting();
          return;
        }
        failed(r.error);
        return;
      }
      void forgetMeeting(meetingId);
      haptics.success();
      await goToMeeting();
    },
    [closeFile, failed, goToMeeting, heartbeat, meetingId, path, uploader]
  );
  const finishRef = useRef<typeof finish | null>(null);
  finishRef.current = finish;

  const togglePause = async () => {
    const rec = recordingRef.current;
    if (!rec || busy.current) return;
    haptics.tap();
    try {
      if (phase === 'paused') {
        await rec.startAsync();
        runStart.current = Date.now();
        segStartedAt.current = Date.now();
        notRecordingTicks.current = 0;
        setPhase('recording');
      } else {
        await rec.pauseAsync();
        bankTime();
        setPhase('paused');
      }
    } catch {
      toast.error('Could not pause the recording.');
    }
  };

  /** Throw away what was recorded on this phone (Start over / Delete meeting). */
  const halt = useCallback(async () => {
    discarding.current = true;
    const rec = recordingRef.current;
    recordingRef.current = null;
    if (rec) await rec.stopAndUnloadAsync().catch(() => undefined);
    await uploader.clear();
    recordedBySeg.current = new Map();
    setRecorded(0);
    runStart.current = null;
    banked.current = 0;
    segStartedAt.current = null;
  }, [uploader]);

  const handleFinish = () => {
    haptics.tap();
    Alert.alert('Finish recording?', 'The recording is turned into text, then the notes and draft tasks are written.', [
      { text: 'Keep recording', style: 'cancel' },
      { text: 'Finish', onPress: () => void finish(false) },
    ]);
  };

  const handleStartOver = () => {
    haptics.tap();
    Alert.alert(
      'Start over?',
      'This deletes everything recorded so far and starts a fresh recording. The meeting name and people stay.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Start over',
          style: 'destructive',
          onPress: async () => {
            setPhase('resetting');
            await halt();
            const r = await meetingCall(path, { action: 'reset_recording' }, { timeoutMs: CALL_TIMEOUT_MS });
            if (isCallFailure(r)) {
              failed(r.error);
              return;
            }
            discarding.current = false;
            lastSegment.current = -1;
            earlierAdded.current = true;
            setEarlier(null);
            setElapsed(0);
            await openMic();
          },
        },
      ]
    );
  };

  const handleDelete = () => {
    Alert.alert('Delete this meeting?', 'The recording, transcript and notes are deleted. This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          setPhase('resetting');
          await halt();
          const r = await meetingCall(path, { action: 'discard' }, { timeoutMs: CALL_TIMEOUT_MS });
          if (isCallFailure(r)) {
            failed(r.error);
            return;
          }
          await queryClient.invalidateQueries({ queryKey: ['meetings'] });
          router.back();
        },
      },
    ]);
  };

  const handleLeave = () => {
    if (phase === 'error' || phase === 'missing') {
      router.back();
      return;
    }
    Alert.alert(
      'Leave the recording?',
      'Recording stops. What was recorded stays on this phone and keeps uploading; open the meeting and press "Continue recording" or "Finish" later.',
      [
        { text: 'Stay', style: 'cancel' },
        {
          text: 'Leave',
          onPress: async () => {
            leaving.current = true;
            await closeFile(true);
            await heartbeat();
            router.back();
          },
        },
      ]
    );
  };

  const savePeople = async (v: AttendeesValue) => {
    try {
      const r = await meetingAssistantService.updateAttendees(meetingId, v, space);
      setAttendees({ attendeeIds: r.attendees.map((a) => a.id), extraNames: r.extraNames });
      setEditPeople(false);
      toast.success('People saved', 'The notes will include them.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save the people.');
    }
  };

  const live = phase === 'recording' || phase === 'paused';
  const accent = phase === 'paused' || phase === 'mic_lost' ? '#F59E0B' : '#EF4444';
  const peopleCount = attendees ? attendees.attendeeIds.length + attendees.extraNames.length : null;
  const statusText =
    phase === 'starting'
      ? 'Starting the microphone…'
      : phase === 'paused'
      ? 'Paused'
      : phase === 'mic_lost'
      ? 'The microphone stopped (a call or another app). Recording continues when you resume.'
      : phase === 'finishing'
      ? 'Saving the last pieces…'
      : phase === 'resetting'
      ? 'Deleting the recording…'
      : 'Recording in the room';

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]} edges={['top', 'bottom', 'left', 'right']}>
      <View style={styles.header}>
        <IconButton icon="close" accessibilityLabel="Leave recording" onPress={handleLeave} />
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]} numberOfLines={1}>
          {meetingTitle}
        </Text>
        <TouchableOpacity
          onPress={() => setEditPeople(true)}
          disabled={!attendees}
          style={[styles.peopleBtn, { borderColor: colors.border }]}
          accessibilityLabel="Who is present"
        >
          <Ionicons name="person-add-outline" size={16} color={colors.textPrimary} />
          {peopleCount !== null && <Text style={[styles.peopleText, { color: colors.textPrimary }]}>{peopleCount}</Text>}
        </TouchableOpacity>
      </View>

      <View style={styles.centerContainer}>
        {phase === 'error' ? (
          <View style={styles.messageBox}>
            <Ionicons name="alert-circle" size={40} color="#EF4444" />
            <Text style={[styles.messageTitle, { color: colors.textPrimary }]}>Something went wrong</Text>
            <Text style={[styles.messageBody, { color: colors.textSecondary }]}>{error}</Text>
            <TouchableOpacity
              onPress={() => {
                setError(null);
                if (recordedBySeg.current.size) void finish(false);
                else void start();
              }}
              style={[styles.primaryBtn, { backgroundColor: colors.primaryFill }]}
            >
              <Text style={styles.primaryBtnText}>Try again</Text>
            </TouchableOpacity>
          </View>
        ) : phase === 'missing' ? (
          <View style={styles.messageBox}>
            <Ionicons name="cloud-offline-outline" size={40} color="#F59E0B" />
            <Text style={[styles.messageTitle, { color: colors.textPrimary }]}>Part of the recording is missing</Text>
            <Text style={[styles.messageBody, { color: colors.textSecondary }]}>
              About {Math.max(1, Math.round((missing?.missingSeconds ?? 0) / 60))} minute(s) of the recording has not reached the
              server, and it is not on this phone either. Finish without it, or wait if another phone may still send it.
            </Text>
            <TouchableOpacity onPress={() => void finish(true)} style={[styles.primaryBtn, { backgroundColor: colors.primaryFill }]}>
              <Text style={styles.primaryBtnText}>Finish without it</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => router.back()} style={styles.linkBtn}>
              <Text style={[styles.linkText, { color: colors.primary }]}>Wait</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <Animated.View
              style={[
                styles.micCircle,
                {
                  transform: [{ scale: phase === 'recording' ? Animated.add(1, Animated.multiply(meterAnim, 0.45)) : 1 }],
                  backgroundColor: phase === 'recording' ? 'rgba(239, 68, 68, 0.2)' : 'rgba(245, 158, 11, 0.2)',
                },
              ]}
            >
              <View style={[styles.micInnerCircle, { backgroundColor: accent }]}>
                {phase === 'finishing' || phase === 'starting' || phase === 'resetting' ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Ionicons name={phase === 'paused' ? 'pause' : phase === 'mic_lost' ? 'mic-off' : 'mic'} size={40} color="#FFFFFF" />
                )}
              </View>
            </Animated.View>

            <Text style={[styles.timerText, { color: colors.textPrimary }]}>{clockTime(elapsed)}</Text>
            <Text style={[styles.statusLabel, { color: colors.textSecondary }]}>{statusText}</Text>
            {earlier && (
              <Text style={[styles.smallNote, { color: colors.textSecondary }]}>
                Continuing: {clockTime(earlier.seconds)} was recorded before.
              </Text>
            )}

            <View style={[styles.statsRow, { borderColor: colors.border }]}>
              <Text style={[styles.statText, { color: colors.textSecondary }]}>
                Saved <Text style={{ fontFamily: 'Urbanist-Bold', color: colors.textPrimary }}>{recorded}</Text>
              </Text>
              <Text style={[styles.statText, { color: colors.textSecondary }]}>
                Uploaded <Text style={{ fontFamily: 'Urbanist-Bold', color: colors.textPrimary }}>{up.uploaded}</Text>
              </Text>
              <Text style={[styles.statText, { color: colors.textSecondary }]}>
                Waiting <Text style={{ fontFamily: 'Urbanist-Bold', color: colors.textPrimary }}>{up.pending}</Text>
              </Text>
            </View>
            {(up.state === 'offline' || up.state === 'retrying') && up.pending > 0 && (
              <Text style={[styles.smallNote, { color: '#B45309' }]}>
                {up.state === 'offline' ? 'No signal. ' : 'Upload is retrying. '}The recording is safe on this phone and will upload by itself.
              </Text>
            )}
            {storeOk === false && (
              <Text style={[styles.smallNote, { color: '#B91C1C' }]}>
                This phone could not keep a safety copy. Keep the app open until the upload finishes.
              </Text>
            )}
            {phase === 'mic_lost' && (
              <TouchableOpacity onPress={() => void openMic()} style={[styles.primaryBtn, { backgroundColor: colors.primaryFill }]}>
                <Text style={styles.primaryBtnText}>Resume recording</Text>
              </TouchableOpacity>
            )}
            {phase === 'finishing' && offerLater && (
              <TouchableOpacity
                onPress={() => {
                  leaving.current = true;
                  router.back();
                }}
                style={styles.linkBtn}
              >
                <Text style={[styles.linkText, { color: colors.primary }]}>Finish later (the recording stays on this phone)</Text>
              </TouchableOpacity>
            )}
          </>
        )}
      </View>

      {(live || phase === 'mic_lost') && (
        <View style={styles.controlsRow}>
          <TouchableOpacity onPress={handleStartOver} style={styles.secondaryBtn} accessibilityLabel="Start over">
            <Ionicons name="reload-outline" size={22} color={colors.textSecondary} />
            <Text style={[styles.secondaryBtnText, { color: colors.textSecondary }]}>Start over</Text>
          </TouchableOpacity>

          <TouchableOpacity onPress={handleFinish} style={styles.finishBtn} accessibilityLabel="Finish recording">
            <View style={styles.finishIconSquare} />
            <Text style={styles.finishBtnText}>Finish</Text>
          </TouchableOpacity>

          {phase === 'mic_lost' ? (
            <TouchableOpacity onPress={handleDelete} style={styles.secondaryBtn} accessibilityLabel="Delete meeting">
              <Ionicons name="trash-outline" size={22} color="#EF4444" />
              <Text style={[styles.secondaryBtnText, { color: '#EF4444' }]}>Delete</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity onPress={togglePause} style={styles.secondaryBtn} accessibilityLabel={phase === 'paused' ? 'Resume' : 'Pause'}>
              <Ionicons name={phase === 'paused' ? 'play-outline' : 'pause-outline'} size={22} color={colors.textSecondary} />
              <Text style={[styles.secondaryBtnText, { color: colors.textSecondary }]}>{phase === 'paused' ? 'Resume' : 'Pause'}</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      <AttendeesSheet
        visible={editPeople && !!attendees}
        onClose={() => setEditPeople(false)}
        people={people}
        initial={attendees ?? { attendeeIds: [], extraNames: [] }}
        onSave={savePeople}
        note="Someone joined late? Add them; the notes will include them."
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, justifyContent: 'space-between' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
  headerTitle: { flex: 1, fontFamily: 'Urbanist-SemiBold', fontSize: 16, textAlign: 'center' },
  peopleBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, height: 36 },
  peopleText: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  centerContainer: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  micCircle: { width: 140, height: 140, borderRadius: 70, alignItems: 'center', justifyContent: 'center', marginBottom: 28 },
  micInnerCircle: { width: 80, height: 80, borderRadius: 40, alignItems: 'center', justifyContent: 'center' },
  timerText: { fontFamily: 'Poppins-Bold', fontSize: 48, fontVariant: ['tabular-nums'], letterSpacing: -1 },
  statusLabel: { fontFamily: 'Urbanist-Regular', fontSize: 14, marginTop: 8, textAlign: 'center' },
  smallNote: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 10, textAlign: 'center' },
  statsRow: { flexDirection: 'row', gap: 16, marginTop: 18, borderWidth: 1, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 8 },
  statText: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  messageBox: { alignItems: 'center', gap: 10, paddingHorizontal: 8 },
  messageTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 18, textAlign: 'center' },
  messageBody: { fontFamily: 'Urbanist-Regular', fontSize: 14, textAlign: 'center', lineHeight: 20 },
  primaryBtn: { marginTop: 14, height: 46, borderRadius: 12, paddingHorizontal: 22, alignItems: 'center', justifyContent: 'center' },
  primaryBtnText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 15 },
  linkBtn: { marginTop: 10, padding: 8 },
  linkText: { fontFamily: 'Urbanist-SemiBold', fontSize: 14, textAlign: 'center' },
  controlsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', paddingHorizontal: 24, paddingBottom: 28 },
  secondaryBtn: { alignItems: 'center', gap: 6, width: 80 },
  secondaryBtnText: { fontFamily: 'Urbanist-Medium', fontSize: 12 },
  finishBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: '#EF4444',
    gap: 4,
    shadowColor: '#EF4444',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.4,
    shadowRadius: 12,
    elevation: 8,
  },
  finishIconSquare: { width: 22, height: 22, borderRadius: 4, backgroundColor: '#FFFFFF' },
  finishBtnText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 12 },
});
