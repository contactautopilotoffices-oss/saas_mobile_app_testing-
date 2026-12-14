/**
 * Voice Transcription — Record audio + Groq Whisper transcription
 */

// Recording uses expo-audio. expo-av's native module is left out of the build (package.json
// expo.autolinking.exclude), so the old expo-av recorder could never start and the Voice button was hidden.
import { AudioModule, RecordingPresets, setAudioModeAsync, type AudioRecorder } from 'expo-audio';
import { requireOptionalNativeModule } from 'expo-modules-core';
import * as FileSystem from 'expo-file-system/legacy';
import { requestAudioPermissionWithSettings } from '@/utils/permissions';

/** True when this build has the expo-audio native module, i.e. voice input can work. */
export const VOICE_INPUT_AVAILABLE = !!requireOptionalNativeModule('ExpoAudio');

let currentRecorder: AudioRecorder | null = null;

export async function requestAudioPermission(): Promise<boolean> {
  return await requestAudioPermissionWithSettings();
}

export async function startRecording(): Promise<boolean> {
  if (!VOICE_INPUT_AVAILABLE) return false;
  try {
    const canRecord = await requestAudioPermission();
    if (!canRecord) return false;

    cancelRecording();
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });

    const recorder = new AudioModule.AudioRecorder({});
    await recorder.prepareToRecordAsync(RecordingPresets.HIGH_QUALITY);
    recorder.record();
    currentRecorder = recorder;
    return true;
  } catch (err) {
    console.warn('[VoiceTranscription] Start recording failed:', err);
    currentRecorder = null;
    return false;
  }
}

export async function stopRecording(): Promise<string | null> {
  const recorder = currentRecorder;
  if (!recorder) return null;
  currentRecorder = null;
  try {
    await recorder.stop();
    return recorder.uri ?? null;
  } catch (err) {
    console.warn('[VoiceTranscription] Stop recording failed:', err);
    return null;
  } finally {
    setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    try { recorder.release(); } catch { /* already released */ }
  }
}

export function cancelRecording(): void {
  const recorder = currentRecorder;
  if (!recorder) return;
  currentRecorder = null;
  recorder.stop().catch(() => {}).finally(() => {
    try { recorder.release(); } catch { /* already released */ }
  });
}

export async function transcribeAudio(audioUri: string): Promise<string | null> {
  const apiUrl = process.env.EXPO_PUBLIC_MOBILE_SERVER_URL;
  if (!apiUrl) {
    console.warn('[VoiceTranscription] EXPO_PUBLIC_MOBILE_SERVER_URL missing');
    return null;
  }

  try {
    const fileInfo = await FileSystem.getInfoAsync(audioUri);
    if (!fileInfo.exists) return null;

    const fileName = audioUri.split('/').pop() || 'recording.m4a';
    const mimeType = 'audio/m4a';

    const formData = new FormData();
    formData.append('file', {
      uri: audioUri,
      name: fileName,
      type: mimeType,
    } as any);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    const res = await fetch(`${apiUrl}/api/ai/transcribe-voice`, {
      method: 'POST',
      body: formData,
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.warn('[VoiceTranscription] Transcription failed:', res.status, errText);
      return null;
    }

    const data = await res.json();
    return data.text?.trim() || null;
  } catch (err) {
    console.warn('[VoiceTranscription] Transcription error:', err);
    return null;
  }
}
