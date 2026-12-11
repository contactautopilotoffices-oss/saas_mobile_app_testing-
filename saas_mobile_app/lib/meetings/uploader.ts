import * as FileSystem from 'expo-file-system/legacy';
import NetInfo from '@react-native-community/netinfo';
import { isCallFailure, meetingCall, meetingPath, type MeetingSpace } from '@/services/meetingAssistantService';
import { forgetMeeting, pendingPieces, removePiece, type StoredPiece } from './pieceStore';

/**
 * Meeting Assistant — uploads a meeting's audio pieces from the phone's safety copy (pieceStore.ts) to private
 * storage, in order, and never gives up while the app is open. Port of web uploader.ts (owner 2026-11-13):
 *   - every request has a time limit; a hung upload is cancelled and tried again;
 *   - upload links come twenty at a time (`upload_urls`) and are kept, so a retry is one PUT to storage;
 *   - the moment the connection comes back (NetInfo) the next try starts; waits are short (max 15 s);
 *   - a piece is removed from the phone only after storage confirmed it;
 *   - one uploader per meeting, shared by the recorder and the list's recovery banner;
 *   - if the server says the meeting no longer takes audio (finished, deleted) the leftover pieces are dropped.
 */

const URL_BATCH = 20;
/** A signed upload link is good for 2 hours; stop using it well before that. */
const URL_SAFE_MS = 90 * 60 * 1000;
const URL_CALL_TIMEOUT_MS = 20_000;
/** Time allowed for one PUT: a base plus 1 s per 10 KB, at most 10 minutes. */
const PUT_BASE_MS = 30_000;
const PUT_MS_PER_BYTE = 1 / 10;
const PUT_MAX_MS = 10 * 60 * 1000;
const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 15_000;

const ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';

export type UploadState = 'idle' | 'uploading' | 'retrying' | 'offline' | 'done' | 'closed';
export interface UploadProgress {
  pending: number;
  uploaded: number;
  state: UploadState;
  problem: string | null;
  lastOkAt: number | null;
  failingSince: number | null;
  closed: 'finished' | 'gone' | null;
}

export interface Uploader {
  add(piece: StoredPiece): void;
  kick(): void;
  wait(): Promise<void>;
  stop(): void;
  clear(): Promise<void>;
  subscribe(fn: (p: UploadProgress) => void): () => void;
  progress(): UploadProgress;
}

type UploadLink = { signedUrl: string; contentType: string; until: number };
class Closed extends Error {
  constructor(public readonly why: 'finished' | 'gone') {
    super(why);
  }
}

const uploaders = new Map<string, Uploader>();
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The one uploader for a meeting (made on first use). */
export function getUploader(meetingId: string, space: MeetingSpace): Uploader {
  let u = uploaders.get(meetingId);
  if (!u) {
    u = makeUploader(meetingId, space);
    uploaders.set(meetingId, u);
  }
  return u;
}

function makeUploader(meetingId: string, space: MeetingSpace): Uploader {
  const path = meetingPath(meetingId, space);
  let queue: StoredPiece[] = [];
  let loaded = false;
  let running = false;
  let stopped = false;
  const links = new Map<string, UploadLink>();
  const listeners = new Set<(p: UploadProgress) => void>();
  const waiters = new Set<() => void>();
  let wakeUp: (() => void) | null = null;
  let online = true;
  const progress: UploadProgress = { pending: 0, uploaded: 0, state: 'idle', problem: null, lastOkAt: null, failingSince: null, closed: null };

  const emit = (patch: Partial<UploadProgress>) => {
    Object.assign(progress, patch, { pending: queue.length });
    for (const fn of listeners) fn({ ...progress });
    if ((!queue.length && loaded) || progress.closed || stopped) {
      for (const w of waiters) w();
      waiters.clear();
    }
  };

  const unsubscribeNet = NetInfo.addEventListener((s) => {
    const now = s.isConnected !== false && s.isInternetReachable !== false;
    if (now && !online) wakeUp?.();
    online = now;
  });

  const pause = async (ms: number) => {
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      wakeUp = () => {
        clearTimeout(t);
        resolve();
      };
    });
    wakeUp = null;
  };

  const dedupe = (list: StoredPiece[]) => {
    const seen = new Set<string>();
    return list
      .filter((p) => (seen.has(p.key) ? false : (seen.add(p.key), true)))
      .sort((a, b) => a.segment - b.segment || a.seq - b.seq);
  };

  const linkFor = async (p: StoredPiece): Promise<UploadLink> => {
    const have = links.get(p.key);
    if (have && have.until > Date.now()) return have;
    const r = await meetingCall<{ bucket: string; contentType: string; urls: Array<{ seq: number; path: string; token: string; signedUrl: string }> }>(
      path,
      { action: 'upload_urls', segment: p.segment, from: p.seq, count: URL_BATCH, mimeType: p.mime },
      { timeoutMs: URL_CALL_TIMEOUT_MS }
    );
    if (isCallFailure(r)) {
      if (r.code === 'FINISHED') throw new Closed('finished');
      if (r.code === 'NOT_FOUND') throw new Closed('gone');
      throw new Error(r.error);
    }
    const until = Date.now() + URL_SAFE_MS;
    for (const u of r.urls) {
      links.set(`${meetingId}/${p.segment}/${u.seq}`, { signedUrl: u.signedUrl, contentType: r.contentType, until });
    }
    const link = links.get(p.key);
    if (!link) throw new Error('No upload link was given for this piece.');
    return link;
  };

  /** PUT the file straight to storage with a time limit (the task is cancelled when it runs over). */
  const put = async (p: StoredPiece, link: UploadLink) => {
    const info = await FileSystem.getInfoAsync(p.uri);
    if (!info.exists) {
      // The file is gone from the phone (cleared by the system): nothing left to send for this piece
      return;
    }
    const task = FileSystem.createUploadTask(link.signedUrl, p.uri, {
      httpMethod: 'PUT',
      uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
      headers: {
        'Content-Type': link.contentType || p.mime,
        'x-upsert': 'true',
        ...(ANON_KEY ? { apikey: ANON_KEY, authorization: `Bearer ${ANON_KEY}` } : {}),
      },
    });
    const timer = setTimeout(() => {
      void task.cancelAsync().catch(() => undefined);
    }, Math.min(PUT_MAX_MS, PUT_BASE_MS + p.bytes * PUT_MS_PER_BYTE));
    try {
      const res = await task.uploadAsync();
      if (!res) throw new Error('The upload was cut off.');
      if (res.status >= 200 && res.status < 300) return;
      links.delete(p.key);
      throw new Error(`Storage answered ${res.status}`);
    } finally {
      clearTimeout(timer);
    }
  };

  const drain = async () => {
    if (running) return;
    running = true;
    try {
      if (!loaded) {
        queue = dedupe([...(await pendingPieces(meetingId)), ...queue]);
        loaded = true;
      }
      let delay = RETRY_MIN_MS;
      while (!stopped && queue.length && !progress.closed) {
        const p = queue[0];
        emit({ state: 'uploading' });
        try {
          await put(p, await linkFor(p));
          await removePiece(p.key);
          queue.shift();
          delay = RETRY_MIN_MS;
          emit({ uploaded: progress.uploaded + 1, lastOkAt: Date.now(), failingSince: null, problem: null, state: queue.length ? 'uploading' : 'done' });
        } catch (err) {
          if (err instanceof Closed) {
            queue = [];
            await forgetMeeting(meetingId);
            uploaders.delete(meetingId);
            unsubscribeNet();
            emit({ state: 'closed', closed: err.why, problem: null });
            break;
          }
          emit({
            state: online ? 'retrying' : 'offline',
            problem: err instanceof Error ? err.message : 'Upload failed',
            failingSince: progress.failingSince ?? Date.now(),
          });
          await pause(delay + Math.floor(Math.random() * 1000));
          delay = Math.min(delay * 2, RETRY_MAX_MS);
        }
      }
      if (!queue.length && !progress.closed) emit({ state: 'done', problem: null, failingSince: null });
    } finally {
      running = false;
      emit({});
    }
  };

  return {
    add(piece) {
      queue = dedupe([...queue, piece]);
      stopped = false;
      emit({});
      void drain();
    },
    kick() {
      stopped = false;
      void drain();
    },
    wait() {
      if ((!queue.length && loaded) || progress.closed || stopped) return Promise.resolve();
      return new Promise<void>((resolve) => {
        waiters.add(resolve);
        void drain();
      });
    },
    stop() {
      stopped = true;
      wakeUp?.();
      emit({});
    },
    async clear() {
      stopped = true;
      wakeUp?.();
      while (running) await sleep(100);
      queue = [];
      links.clear();
      await forgetMeeting(meetingId);
      uploaders.delete(meetingId);
      unsubscribeNet();
      emit({ state: 'idle', problem: null, failingSince: null });
    },
    subscribe(fn) {
      listeners.add(fn);
      fn({ ...progress, pending: queue.length });
      return () => {
        listeners.delete(fn);
      };
    },
    progress() {
      return { ...progress, pending: queue.length };
    },
  };
}
