/**
 * Slot availability for the meeting-room booking screens. Same rules as web RoomCard
 * (saas_one frontend/components/meeting-rooms/RoomCard.tsx) and the previous mobile MeetingRoomCard:
 *  - a booking is one admin-defined slot (meeting_room_slots) or a custom start/end time (web "Custom Time",
 *    owner 2026-12-08: bring it to mobile) — see customTimeError;
 *  - on today, time before now (rounded up to 5 minutes) can't be booked: the server refuses a past start, so a slot
 *    already running only offers what is left of it, and one with under 30 minutes left is PAST;
 *  - a slot partly overlapped by bookings offers its largest free segment of at least 30 minutes (PARTIAL).
 */
import type { MeetingRoomSlot } from '@/services/meetingRoomService';

export type SlotState =
  | { type: 'PAST' | 'BOOKED' }
  | { type: 'AVAILABLE' | 'PARTIAL'; start: string; end: string };

export const toMins = (t: string) => {
  const [h, m] = String(t).split(':').map(Number);
  return h * 60 + (m || 0);
};

export const toTime = (mins: number) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}:00`;

/** Earliest bookable minute today: now rounded up to the next 5 minutes. */
export const nowCut = (nowMins: number) => Math.ceil(nowMins / 5) * 5;

const overlaps = (s: number, e: number, bookings: { start_time: string; end_time: string }[]) =>
  bookings.some((b) => toMins(b.start_time) < e && toMins(b.end_time) > s);

/**
 * Web RoomCard handleCustomBook, plus the server's past-start rule: end after start, at least 30 minutes, not before
 * now on today, no overlap with a booking. Returns '' when the time can be booked.
 */
export function customTimeError(
  startMins: number,
  endMins: number,
  bookings: { start_time: string; end_time: string }[],
  isToday: boolean,
  nowMins: number,
): string {
  if (endMins <= startMins) return 'End time must be after the start time.';
  if (endMins - startMins < 30) return 'Book at least 30 minutes.';
  if (isToday && startMins < nowCut(nowMins)) return 'That start time has already passed.';
  if (overlaps(startMins, endMins, bookings)) return 'This time overlaps a booking. Pick a free time.';
  return '';
}

/** True when a picked range now clashes with a booking (someone else booked it while it was open). */
export const clashes = (start: string, end: string, bookings: { start_time: string; end_time: string }[]) =>
  overlaps(toMins(start), toMins(end), bookings);

export const formatLocalDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** "15:00:00" → "3:00 PM" */
export function time12(t: string, withAmPm = true): string {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  const s = `${h % 12 || 12}:${String(m || 0).padStart(2, '0')}`;
  return withAmPm ? `${s} ${h >= 12 ? 'PM' : 'AM'}` : s;
}

export function slotAvailability(
  slot: Pick<MeetingRoomSlot, 'start_time' | 'end_time'>,
  bookings: { start_time: string; end_time: string }[],
  isToday: boolean,
  nowMins: number,
): SlotState {
  const s = toMins(slot.start_time);
  const e = toMins(slot.end_time);
  const cut = isToday ? nowCut(nowMins) : 0;
  // Owner 2026-12-08: once a slot's start time has gone by it is blank and can't be booked, even if part of it is
  // still ahead (a 10:30 slot showed "partly free" at 3:45 PM). The rest of the day is booked with Custom time.
  // Stricter than web RoomCard, which only blocks a slot after its end time.
  if (isToday && (s < nowMins || e - Math.max(s, cut) < 30)) return { type: 'PAST' };

  let free = [{ start: Math.max(s, cut), end: e }];
  for (const b of bookings) {
    const bs = toMins(b.start_time);
    const be = toMins(b.end_time);
    if (!(bs < e && be > s)) continue;
    const next: { start: number; end: number }[] = [];
    for (const seg of free) {
      if (be <= seg.start || bs >= seg.end) next.push(seg);
      else {
        if (bs > seg.start) next.push({ start: seg.start, end: bs });
        if (be < seg.end) next.push({ start: be, end: seg.end });
      }
    }
    free = next;
  }
  free = free.filter((seg) => seg.end - seg.start >= 30);
  if (free.length === 0) return { type: 'BOOKED' };
  if (free.length === 1 && free[0].start === s && free[0].end === e) return { type: 'AVAILABLE', start: slot.start_time, end: slot.end_time };
  free.sort((a, b) => b.end - b.start - (a.end - a.start));
  return { type: 'PARTIAL', start: toTime(free[0].start), end: toTime(free[0].end) };
}

export type RoomTodayStatus = { label: string; tone: 'free' | 'partial' | 'busy' | 'full' };

/** "12:00:00" → "12 PM", "13:30:00" → "1:30 PM" (short, for chips). */
export function shortTime(t: string): string {
  const [h, m] = String(t).split(':').map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h >= 12 ? 'PM' : 'AM'}`;
}

/**
 * Card chip for today. It says WHEN, not just "partly booked" (owner 2026-12-09: Meeting room 1 read "Partly booked"
 * and nobody could see a booking; it was someone else's 12–1 PM). Bookings that already ended don't count.
 *  In use till 1 PM · Free till 12 PM · Fully booked today · No slots left today · Available now
 */
export function roomTodayStatus(
  bookings: { start_time: string; end_time: string }[],
  slots: MeetingRoomSlot[],
  nowMins: number,
): RoomTodayStatus {
  const ahead = bookings
    .filter((b) => toMins(b.end_time) > nowMins)
    .sort((a, b) => toMins(a.start_time) - toMins(b.start_time));
  const current = ahead.find((b) => toMins(b.start_time) <= nowMins);
  if (current) {
    // Back-to-back bookings read as one stretch.
    let until = toMins(current.end_time);
    for (const b of ahead) if (toMins(b.start_time) <= until && toMins(b.end_time) > until) until = toMins(b.end_time);
    return { label: `In use till ${shortTime(toTime(until))}`, tone: 'busy' };
  }
  if (slots.length > 0) {
    const open = slots.map((sl) => slotAvailability(sl, ahead, true, nowMins)).filter((x) => x.type === 'AVAILABLE' || x.type === 'PARTIAL');
    if (open.length === 0) return { label: ahead.length ? 'Fully booked today' : 'No slots left today', tone: 'full' };
  }
  if (ahead.length > 0) return { label: `Free till ${shortTime(ahead[0].start_time)}`, tone: 'partial' };
  return { label: 'Available now', tone: 'free' };
}

/** Durations in hours, e.g. 1, 1.5. */
export const hoursBetween = (start: string, end: string) => Math.max(0, (toMins(end) - toMins(start)) / 60);

export function hoursLabel(h: number): string {
  const whole = Math.floor(h);
  const mins = Math.round((h - whole) * 60);
  if (whole === 0) return `${mins}m`;
  return mins ? `${whole}h ${mins}m` : `${whole}h`;
}

/** Route errors sometimes arrive as "Server error 402: {"error":"…"}"; keep only the message. */
export function cleanBookingError(raw: string): string {
  try {
    const i = raw.indexOf('{');
    if (i !== -1) {
      const parsed = JSON.parse(raw.substring(i));
      if (parsed?.error) return String(parsed.error);
    }
  } catch {
    // not JSON
  }
  return raw;
}
