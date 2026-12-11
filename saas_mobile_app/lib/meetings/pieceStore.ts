import * as FileSystem from 'expo-file-system/legacy';
import type { MeetingSpace } from '@/services/meetingAssistantService';

/**
 * Meeting Assistant — the phone's safety copy of recorded audio (web pieceStore.ts, IndexedDB; here: files in the app's
 * document folder + one small index file). Parity 2026-11-17.
 *
 * Every finished piece of a recording is MOVED here before it is uploaded, and removed only after storage confirmed the
 * upload (lib/meetings/uploader.ts). A crash, the app being closed, or an hour without signal loses nothing that was
 * already saved: the next time the Meeting Assistant is opened the pieces go up.
 *
 * Mobile difference from web: the phone records .m4a files, which cannot be cut into byte pieces of one file. So each
 * piece is a whole short recording and gets its OWN recording number ("segment") with piece number 0 — the server
 * reads each segment as one file, exactly as it reads a web recording.
 */

export interface StoredPiece {
  key: string;
  meetingId: string;
  space: MeetingSpace;
  segment: number;
  seq: number;
  mime: string;
  uri: string;
  bytes: number;
  createdAt: number;
}

interface MeetingMemo {
  meetingId: string;
  space: MeetingSpace;
  title: string;
  at: number;
}

interface Index {
  pieces: StoredPiece[];
  meetings: Record<string, MeetingMemo>;
}

const DIR = `${FileSystem.documentDirectory ?? ''}meeting-pieces/`;
const INDEX = `${DIR}index.json`;

export const pieceKey = (meetingId: string, segment: number, seq: number) => `${meetingId}/${segment}/${seq}`;

let chain: Promise<unknown> = Promise.resolve();
/** Index reads/writes one at a time (the recorder and the uploader both touch it). */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn);
  chain = next.catch(() => undefined);
  return next;
}

async function ensureDir(): Promise<void> {
  const info = await FileSystem.getInfoAsync(DIR);
  if (!info.exists) await FileSystem.makeDirectoryAsync(DIR, { intermediates: true });
}

async function readIndex(): Promise<Index> {
  try {
    const info = await FileSystem.getInfoAsync(INDEX);
    if (!info.exists) return { pieces: [], meetings: {} };
    const parsed = JSON.parse(await FileSystem.readAsStringAsync(INDEX)) as Partial<Index>;
    return { pieces: Array.isArray(parsed.pieces) ? parsed.pieces : [], meetings: parsed.meetings ?? {} };
  } catch {
    return { pieces: [], meetings: {} };
  }
}

async function writeIndex(idx: Index): Promise<void> {
  await ensureDir();
  await FileSystem.writeAsStringAsync(INDEX, JSON.stringify(idx));
}

/** True when the phone can keep pieces (the document folder is writable). */
export async function storeAvailable(): Promise<boolean> {
  try {
    if (!FileSystem.documentDirectory) return false;
    await ensureDir();
    return true;
  } catch {
    return false;
  }
}

/** Remember which meeting this phone records for, so the list can offer to finish its upload later. */
export function rememberMeeting(m: { meetingId: string; space: MeetingSpace; title: string }): Promise<void> {
  return serial(async () => {
    const idx = await readIndex();
    idx.meetings[m.meetingId] = { ...m, at: Date.now() };
    await writeIndex(idx);
  });
}

/**
 * Moves a finished recording file into the safety folder and lists it. Returns the stored piece, or null when it
 * could not be kept (the caller still uploads it straight from where it is).
 */
export function savePiece(input: Omit<StoredPiece, 'key' | 'uri' | 'bytes' | 'createdAt'> & { fromUri: string }): Promise<StoredPiece | null> {
  return serial(async () => {
    try {
      await ensureDir();
      const ext = input.fromUri.split('.').pop()?.split('?')[0] || 'm4a';
      const dest = `${DIR}${input.meetingId}_s${String(input.segment).padStart(2, '0')}_c${String(input.seq).padStart(5, '0')}.${ext}`;
      await FileSystem.deleteAsync(dest, { idempotent: true });
      await FileSystem.moveAsync({ from: input.fromUri, to: dest });
      const info = await FileSystem.getInfoAsync(dest);
      const piece: StoredPiece = {
        key: pieceKey(input.meetingId, input.segment, input.seq),
        meetingId: input.meetingId,
        space: input.space,
        segment: input.segment,
        seq: input.seq,
        mime: input.mime,
        uri: dest,
        bytes: info.exists && 'size' in info ? Number(info.size) || 0 : 0,
        createdAt: Date.now(),
      };
      const idx = await readIndex();
      idx.pieces = [...idx.pieces.filter((p) => p.key !== piece.key), piece];
      await writeIndex(idx);
      return piece;
    } catch {
      return null;
    }
  });
}

/** Pieces of one meeting still on the phone, in recording order. */
export function pendingPieces(meetingId: string): Promise<StoredPiece[]> {
  return serial(async () => {
    const idx = await readIndex();
    return idx.pieces.filter((p) => p.meetingId === meetingId).sort((a, b) => a.segment - b.segment || a.seq - b.seq);
  });
}

/** Meetings that still have pieces on this phone (for the "finish uploading" banner). */
export function meetingsWithPieces(): Promise<Array<MeetingMemo & { pieces: number; bytes: number }>> {
  return serial(async () => {
    const idx = await readIndex();
    const by = new Map<string, { pieces: number; bytes: number; space: MeetingSpace }>();
    for (const p of idx.pieces) {
      const c = by.get(p.meetingId) ?? { pieces: 0, bytes: 0, space: p.space };
      c.pieces += 1;
      c.bytes += p.bytes;
      by.set(p.meetingId, c);
    }
    return [...by.entries()].map(([meetingId, c]) => ({
      meetingId,
      space: idx.meetings[meetingId]?.space ?? c.space,
      title: idx.meetings[meetingId]?.title ?? 'Meeting',
      at: idx.meetings[meetingId]?.at ?? 0,
      pieces: c.pieces,
      bytes: c.bytes,
    }));
  });
}

/** Storage confirmed this piece: delete the phone's copy. */
export function removePiece(key: string): Promise<void> {
  return serial(async () => {
    const idx = await readIndex();
    const p = idx.pieces.find((x) => x.key === key);
    if (p) await FileSystem.deleteAsync(p.uri, { idempotent: true }).catch(() => undefined);
    idx.pieces = idx.pieces.filter((x) => x.key !== key);
    await writeIndex(idx);
  });
}

/** Throw away everything kept for one meeting (finished, deleted, or "Start over"). */
export function forgetMeeting(meetingId: string): Promise<void> {
  return serial(async () => {
    const idx = await readIndex();
    for (const p of idx.pieces.filter((x) => x.meetingId === meetingId)) {
      await FileSystem.deleteAsync(p.uri, { idempotent: true }).catch(() => undefined);
    }
    idx.pieces = idx.pieces.filter((x) => x.meetingId !== meetingId);
    delete idx.meetings[meetingId];
    await writeIndex(idx);
  });
}
