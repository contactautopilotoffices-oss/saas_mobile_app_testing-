import { serverApi } from '@/lib/serverApi';
import { getAuthTokens, clearAuthTokenCache } from '@/utils/supabase/mobile-auth';

/**
 * Meeting Assistant API (web frontend/components/task-manager/meetings/api.ts).
 * Parity 2026-11-17 (web #133/#209): three more spaces, voice naming, chunked recording (upload_urls, heartbeat,
 * finish{force}), people during the meeting (update_attendees), rewrite_notes, bulk notes for the download.
 */

// Owner 2026-11-04 (web): procurement, design and operations have their own meetings too
export type MeetingSpace = 'tech' | 'hr' | 'admin' | 'procurement' | 'design' | 'operations';
export const MEETING_SPACES: Array<{ key: MeetingSpace; label: string; icon: string }> = [
  { key: 'tech', label: 'Tech', icon: 'code-slash-outline' },
  { key: 'hr', label: 'HR', icon: 'people-outline' },
  { key: 'admin', label: 'Management', icon: 'shield-outline' },
  { key: 'procurement', label: 'Procurement', icon: 'cart-outline' },
  { key: 'design', label: 'Design', icon: 'color-palette-outline' },
  { key: 'operations', label: 'Operations', icon: 'construct-outline' },
];
export const isMeetingSpace = (v: unknown): v is MeetingSpace =>
  typeof v === 'string' && MEETING_SPACES.some((s) => s.key === v);

// 'identifying' (web 2026-11-03): naming who spoke from the voices people set up
export type MeetingStatus =
  | 'recording'
  | 'uploaded'
  | 'transcribing'
  | 'identifying'
  | 'extracting'
  | 'ready'
  | 'failed'
  | 'discarded';
export const PROCESSING_STATUSES: MeetingStatus[] = ['uploaded', 'transcribing', 'identifying', 'extracting'];

export interface MeetingPerson {
  id: string;
  name: string;
  department: string | null;
  /** LiveVoice ID: this person has set up their voice (only on the list call) */
  voiceReady?: boolean;
}

export interface MeetingListItem {
  id: string;
  title: string;
  meetingDate: string;
  status: MeetingStatus;
  error: string | null;
  confidential: boolean;
  durationSeconds: number | null;
  createdAt: string;
  createdByName: string;
  mine: boolean;
  peopleCount: number;
  tasks: { total: number; sent: number };
}

export interface TranscriptLine {
  speaker: string | null;
  start: number;
  end: number;
  text: string;
  /** LiveVoice ID: the person whose voice this is, when recognised (`speaker` is then their name) */
  speakerUserId?: string | null;
  /** The speech service's own label ("Speaker 2"), kept when `speaker` was replaced by a name */
  voiceLabel?: string | null;
}

/** What the review screen shows about voice naming (no scores, no voiceprints). */
export interface VoiceSummary {
  state: 'pending' | 'done' | 'skipped';
  reason: string | null;
  matched: number;
  voices: number;
}

export interface MeetingDetail {
  id: string;
  title: string;
  meetingDate: string;
  status: MeetingStatus;
  error: string | null;
  confidential: boolean;
  durationSeconds: number | null;
  mine: boolean;
  createdAt: string;
  attendees: Array<{ id: string; name: string }>;
  extraNames: string[];
  transcript: TranscriptLine[];
  summary: {
    summary: string;
    notes: Array<{ topic: string; points: string[] }>;
    decisions: string[];
    openQuestions: string[];
  } | null;
  provider: string | null;
  canRetry: boolean;
  notesSentAt: string | null;
  notesSentCount: number | null;
  voice?: VoiceSummary | null;
  /** Owner 2026-11-13: the recording itself (pieces that never arrived, auto-finish, time so far) */
  recording?: {
    missingPieces: number;
    missingSeconds: number;
    autoFinished: boolean;
    elapsedSeconds: number;
    segments: number;
  } | null;
}

export interface MeetingTask {
  id: string;
  title: string;
  note: string | null;
  ownerName: string | null;
  ownerUserIds: string[];
  ownerNames: string[];
  dueDate: string | null;
  dueTime: string | null;
  quote: string | null;
  quoteAtSeconds: number | null;
  quoteFound: boolean | null;
  source: 'ai' | 'manual';
  status: 'draft' | 'sending' | 'sent' | 'deleted';
  sentAt: string | null;
  sentAs?: string | null;
  error: string | null;
  askedByUserId?: string | null;
  askedByName?: string | null;
}

export interface MeetingDetailResponse {
  meeting: MeetingDetail;
  tasks: MeetingTask[];
  people: MeetingPerson[];
  me: { name: string; department: string };
}

export interface CreateMeetingInput {
  title: string;
  attendeeIds: string[];
  extraNames: string[];
  confidential: boolean;
}

export interface UploadUrlResponse {
  bucket: string;
  path: string;
  token: string;
  contentType: string;
}

export interface UploadLinks {
  bucket: string;
  contentType: string;
  urls: Array<{ seq: number; path: string; token: string; signedUrl: string }>;
}

// ── a raw call that keeps the server's error code and details (FINISHED, NOT_FOUND, PIECES_MISSING …) ──

const MOBILE_SERVER_URL = process.env.EXPO_PUBLIC_MOBILE_SERVER_URL ?? 'http://192.168.31.236:3000';

export interface CallFailure {
  ok: false;
  error: string;
  code?: string;
  status: number;
  details?: Record<string, unknown>;
  raw?: Record<string, unknown> | null;
}
export type CallResult<T> = ({ ok: true } & T) | CallFailure;
/** Type guard (the app compiles without strictNullChecks, where `!r.ok` does not narrow the union). */
export const isCallFailure = <T,>(r: CallResult<T>): r is CallFailure => r.ok === false;

/**
 * One request with a time limit. Never throws: a dropped connection is `code: 'OFFLINE'`. Used by the recorder and
 * the uploader, which must react to the server's codes (web api.ts `call`).
 */
export async function meetingCall<T = Record<string, unknown>>(
  path: string,
  body?: Record<string, unknown>,
  opts: { timeoutMs?: number; method?: string } = {},
): Promise<CallResult<T>> {
  const attempt = async (forceRefresh: boolean) => {
    const tokens = await getAuthTokens(forceRefresh);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 20_000);
    try {
      return await fetch(`${MOBILE_SERVER_URL}${path}`, {
        method: opts.method ?? (body ? 'POST' : 'GET'),
        headers: {
          'Content-Type': 'application/json',
          ...(tokens?.accessToken ? { Authorization: `Bearer ${tokens.accessToken}` } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctl.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    let res = await attempt(false);
    if (res.status === 401) {
      clearAuthTokenCache();
      res = await attempt(true);
    }
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || !data || data.success === false) {
      return {
        ok: false,
        status: res.status,
        error: typeof data?.error === 'string' ? data.error : `The server answered ${res.status}.`,
        code: typeof data?.code === 'string' ? data.code : undefined,
        details: data?.details && typeof data.details === 'object' ? (data.details as Record<string, unknown>) : undefined,
        raw: data,
      };
    }
    return { ok: true, ...(data as T) };
  } catch {
    return { ok: false, status: 0, code: 'OFFLINE', error: 'No connection to the server. It will try again.' };
  }
}

/** Throws the server's own sentence (not "Server error 409: {…}"). */
async function act<T>(id: string, space: MeetingSpace, body: Record<string, unknown>, timeoutMs = 60_000): Promise<T> {
  const r = await meetingCall<T>(meetingPath(id, space), body, { timeoutMs });
  if (isCallFailure(r)) throw new Error(r.error);
  return r as unknown as T;
}

export const meetingsPath = (space: MeetingSpace) => `/api/task-manager/meetings?space=${space}`;
export const meetingPath = (id: string, space: MeetingSpace) =>
  `/api/task-manager/meetings/${encodeURIComponent(id)}?space=${space}`;

export const meetingAssistantService = {
  async list(space: MeetingSpace = 'tech'): Promise<{ meetings: MeetingListItem[]; people: MeetingPerson[] }> {
    const res = await serverApi.get<{ success?: boolean; meetings: MeetingListItem[]; people: MeetingPerson[] }>(
      meetingsPath(space)
    );
    if (!res.data) throw new Error(res.error?.message || 'Failed to load meetings');
    return {
      meetings: res.data.meetings || [],
      people: res.data.people || [],
    };
  },

  async get(id: string, space: MeetingSpace = 'tech'): Promise<MeetingDetailResponse> {
    const res = await serverApi.get<{ success?: boolean } & MeetingDetailResponse>(meetingPath(id, space));
    if (!res.data) throw new Error(res.error?.message || 'Failed to load meeting details');
    return res.data;
  },

  async create(input: CreateMeetingInput, space: MeetingSpace = 'tech'): Promise<{ id: string }> {
    const res = await serverApi.post<{ success?: boolean; id: string }>(meetingsPath(space), input);
    if (!res.data?.id) throw new Error(res.error?.message || 'Failed to create meeting');
    return { id: res.data.id };
  },

  async startSegment(id: string, space: MeetingSpace = 'tech'): Promise<{ segment: number }> {
    const res = await serverApi.post<{ success?: boolean; segment: number }>(meetingPath(id, space), {
      action: 'start_segment',
    });
    if (res.data?.segment === undefined) throw new Error(res.error?.message || 'Failed to start segment');
    return { segment: res.data.segment };
  },

  async uploadUrl(
    id: string,
    segment: number,
    seq: number,
    mimeType: string,
    space: MeetingSpace = 'tech'
  ): Promise<UploadUrlResponse> {
    const res = await serverApi.post<{ success?: boolean } & UploadUrlResponse>(meetingPath(id, space), {
      action: 'upload_url',
      segment,
      seq,
      mimeType,
    });
    if (!res.data?.token) throw new Error(res.error?.message || 'Failed to get upload link');
    return res.data;
  },

  async finish(id: string, space: MeetingSpace = 'tech'): Promise<{ ok: boolean }> {
    const res = await serverApi.post<{ success?: boolean; ok: boolean }>(meetingPath(id, space), { action: 'finish' });
    if (!res.data?.ok) throw new Error(res.error?.message || 'Failed to finish meeting recording');
    return { ok: true };
  },

  async resetRecording(id: string, space: MeetingSpace = 'tech'): Promise<{ ok: boolean }> {
    await act(id, space, { action: 'reset_recording' });
    return { ok: true };
  },

  async discard(id: string, space: MeetingSpace = 'tech'): Promise<{ ok: boolean }> {
    await act(id, space, { action: 'discard' });
    return { ok: true };
  },

  async retry(id: string, space: MeetingSpace = 'tech'): Promise<{ ok: boolean }> {
    await act(id, space, { action: 'retry' });
    return { ok: true };
  },

  async rename(id: string, title: string, space: MeetingSpace = 'tech'): Promise<{ title: string }> {
    const res = await serverApi.post<{ success?: boolean; title: string }>(meetingPath(id, space), {
      action: 'rename',
      title,
    });
    if (!res.data?.title) throw new Error(res.error?.message || 'Failed to rename meeting');
    return { title: res.data.title };
  },

  async sendNotes(id: string, space: MeetingSpace = 'tech'): Promise<{ sent: number; failed: number; noPhone: number }> {
    const res = await serverApi.post<{ success?: boolean; sent: number; failed: number; noPhone: number }>(
      meetingPath(id, space),
      { action: 'send_notes' }
    );
    if (!res.data) throw new Error(res.error?.message || 'Failed to send WhatsApp notes');
    return {
      sent: res.data.sent ?? 0,
      failed: res.data.failed ?? 0,
      noPhone: res.data.noPhone ?? 0,
    };
  },

  async updateTask(
    meetingId: string,
    task: {
      taskId: string;
      title?: string;
      note?: string;
      ownerUserIds?: string[];
      dueDate?: string | null;
      dueTime?: string | null;
    },
    space: MeetingSpace = 'tech'
  ): Promise<{ ok: boolean }> {
    const res = await serverApi.post<{ success?: boolean; ok: boolean }>(meetingPath(meetingId, space), {
      action: 'update_task',
      ...task,
    });
    if (!res.data?.ok) throw new Error(res.error?.message || 'Failed to update task');
    return { ok: true };
  },

  async addTask(
    meetingId: string,
    task: {
      title: string;
      note?: string;
      ownerUserIds?: string[];
      dueDate?: string | null;
      dueTime?: string | null;
    },
    space: MeetingSpace = 'tech'
  ): Promise<{ id: string }> {
    const res = await serverApi.post<{ success?: boolean; id: string }>(meetingPath(meetingId, space), {
      action: 'add_task',
      ...task,
    });
    if (!res.data?.id) throw new Error(res.error?.message || 'Failed to add task');
    return { id: res.data.id };
  },

  async deleteTask(meetingId: string, taskId: string, space: MeetingSpace = 'tech'): Promise<{ ok: boolean }> {
    const res = await serverApi.post<{ success?: boolean; ok: boolean }>(meetingPath(meetingId, space), {
      action: 'delete_task',
      taskId,
    });
    if (!res.data?.ok) throw new Error(res.error?.message || 'Failed to delete task');
    return { ok: true };
  },

  async sendTasks(
    meetingId: string,
    taskIds: string[],
    sendAs: 'autopilot' | 'me' = 'autopilot',
    space: MeetingSpace = 'tech'
  ): Promise<{ sent: Array<{ id: string; name: string }>; skipped: Array<{ id: string; title: string; why: string }> }> {
    const res = await serverApi.post<{
      success?: boolean;
      sent: Array<{ id: string; name: string }>;
      skipped: Array<{ id: string; title: string; why: string }>;
    }>(meetingPath(meetingId, space), {
      action: 'send',
      taskIds,
      sendAs,
    });
    if (!res.data) throw new Error(res.error?.message || 'Failed to send tasks');
    return {
      sent: res.data.sent || [],
      skipped: res.data.skipped || [],
    };
  },

  // ── Parity 2026-11-17 (web #209) ──

  /** Change who is present, during the recording or afterwards (anyone who can open the meeting). */
  async updateAttendees(
    id: string,
    input: { attendeeIds: string[]; extraNames: string[] },
    space: MeetingSpace
  ): Promise<{ attendees: Array<{ id: string; name: string }>; extraNames: string[]; canRewrite: boolean }> {
    return act(id, space, { action: 'update_attendees', ...input });
  },

  /** A ready meeting: write the notes and draft tasks again from the kept transcript (sent tasks stay). */
  async rewriteNotes(id: string, space: MeetingSpace): Promise<{ ok: boolean }> {
    return act(id, space, { action: 'rewrite_notes' });
  },

  /** The notes of up to 50 ready meetings, for one combined download (made on the phone). */
  async bulk(
    space: MeetingSpace,
    ids: string[]
  ): Promise<{ items: Array<{ meeting: MeetingDetail; tasks: MeetingTask[] }> }> {
    const r = await meetingCall<{ items: Array<{ meeting: MeetingDetail; tasks: MeetingTask[] }> }>(
      meetingsPath(space),
      { action: 'bulk', ids },
      { timeoutMs: 60_000 }
    );
    if (isCallFailure(r)) throw new Error(r.error);
    return { items: r.items || [] };
  },
};
