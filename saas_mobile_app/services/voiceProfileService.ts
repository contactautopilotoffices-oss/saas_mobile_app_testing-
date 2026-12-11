import { isCallFailure, meetingCall } from '@/services/meetingAssistantService';

/**
 * LiveVoice ID — "My voice" (web frontend/components/task-manager/voice/voiceApi.ts, owner 2026-11-02).
 * Any signed-in person sets up, replaces or deletes their OWN voiceprint; the server decides everything.
 */

export const VOICE_PATH = '/api/task-manager/voice';

export type VoiceServerState = 'online' | 'waking' | 'offline' | 'not_configured';
export type ClipProblem = 'too_short' | 'too_long' | 'too_quiet' | 'too_loud' | 'too_much_silence' | null;

export interface VoiceInfo {
  setupMissing: boolean;
  me: { enrolled: boolean; updatedAt?: string; clipAgreement?: number };
  server: { state: VoiceServerState; detail: string | null };
  /** Meetings I start name who spoke (my department has the switch ON) */
  meetingVoiceOn: boolean;
  consentVersion: string;
}

export const CLIP_PROBLEM_TEXT: Record<Exclude<ClipProblem, null>, string> = {
  too_short: 'Too short. Read the whole sentence.',
  too_long: 'Too long.',
  too_quiet: 'Too quiet. Hold the phone closer.',
  too_loud: 'Too loud. Hold the phone a little further away.',
  too_much_silence: 'Mostly silence. Start speaking right after you press record.',
};

export const voiceProfileService = {
  async get(): Promise<VoiceInfo> {
    const r = await meetingCall<VoiceInfo>(VOICE_PATH, undefined, { timeoutMs: 20_000 });
    if (isCallFailure(r)) throw new Error(r.error || 'Could not load voice settings');
    const { ok: _ok, ...info } = r;
    return info as VoiceInfo;
  },

  /** Three base64 clips → the server makes the voiceprint (clips are never stored). */
  async save(
    clips: string[],
    consentVersion: string
  ): Promise<{ ok: boolean; me?: VoiceInfo['me']; status?: number; error?: string; clips?: Array<{ problem: ClipProblem }> | null }> {
    const r = await meetingCall<{ me: VoiceInfo['me'] }>(
      VOICE_PATH,
      { clips, consent: true, consentVersion },
      { timeoutMs: 90_000 }
    );
    if (!isCallFailure(r)) return { ok: true, me: r.me };
    const problems = r.raw?.clips;
    return { ok: false, status: r.status, error: r.error, clips: Array.isArray(problems) ? (problems as Array<{ problem: ClipProblem }>) : null };
  },

  async remove(): Promise<VoiceInfo['me']> {
    const r = await meetingCall<{ me: VoiceInfo['me'] }>(VOICE_PATH, undefined, { method: 'DELETE', timeoutMs: 20_000 });
    if (isCallFailure(r)) throw new Error(r.error || 'Could not delete. Please try again.');
    return r.me;
  },
};
