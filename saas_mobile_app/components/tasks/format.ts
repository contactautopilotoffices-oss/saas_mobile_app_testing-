/**
 * Task Manager — pure helpers (dates, due dates, notes, names). Ported from web
 * task-manager/dueDates.ts, frontend/components/procurement/tasks/types.ts and task-manager/DateRangePicker.tsx.
 * No React, no network.
 */
import type { TaskDue, TaskStatus, WTask } from '@/services/taskManagerService';
import { ALL_TIME_FROM } from '@/services/taskManagerService';

export { ALL_TIME_FROM };

// ---------------------------------------------------------------------------------------------------------------
// Status labels
// ---------------------------------------------------------------------------------------------------------------

export const STATUSES: ReadonlyArray<TaskStatus> = ['pending', 'in_progress', 'completed'];

export const STATUS_LABEL: Record<TaskStatus, string> = {
  pending: 'To do',
  in_progress: 'In progress',
  completed: 'Done',
};

export const STATUS_EMPTY: Record<TaskStatus, string> = {
  pending: 'Nothing waiting. Add a task or move one back here.',
  in_progress: 'Move a task here when you start on it.',
  completed: 'Finished tasks land here.',
};

/** The two moves that make sense from each status (web TaskView MOVES). */
export const MOVES: Record<TaskStatus, Array<{ to: TaskStatus; label: string }>> = {
  pending: [{ to: 'in_progress', label: 'Mark in progress' }, { to: 'completed', label: 'Mark as done' }],
  in_progress: [{ to: 'pending', label: 'Mark as pending' }, { to: 'completed', label: 'Mark as done' }],
  completed: [{ to: 'pending', label: 'Mark as pending' }, { to: 'in_progress', label: 'Mark in progress' }],
};

// ---------------------------------------------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------------------------------------------

export const firstName = (name: string) => (name || '').split(' ')[0] || name;

export const initials = (name: string) =>
  (name || '').split(' ').filter(Boolean).slice(0, 2).map((s) => s[0]?.toUpperCase()).join('') || '?';

const AVATAR_COLORS = ['#6366F1', '#10B981', '#0EA5E9', '#A855F7', '#F43F5E', '#F59E0B'];

/** A stable colour per person, so the same face looks the same everywhere. */
export function avatarColor(name: string): string {
  let h = 0;
  for (let i = 0; i < (name || '').length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

// ---------------------------------------------------------------------------------------------------------------
// Notes (description lines; "Remark:" shows without the prefix)
// ---------------------------------------------------------------------------------------------------------------

export function notesOf(description: string | null | undefined): string[] {
  return String(description || '')
    .split('\n')
    .map((l) => l.trim().replace(/^Remark:\s*/i, ''))
    .filter(Boolean);
}

// ---------------------------------------------------------------------------------------------------------------
// Days (YYYY-MM-DD)
// ---------------------------------------------------------------------------------------------------------------

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const IST_OFFSET = 5.5 * HOUR;

const pad = (n: number) => String(n).padStart(2, '0');

/** The viewer's local calendar day. */
export const localDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Today in India. */
export const todayIST = () => new Date(Date.now() + IST_OFFSET).toISOString().slice(0, 10);
export const istDateOf = (ms: number): string => new Date(ms + IST_OFFSET).toISOString().slice(0, 10);

export const shiftDay = (iso: string, days: number): string => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
export const addDueDays = shiftDay;

export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY);

/** YYYY-MM-DD → Date at local noon (safe for the native picker). */
export function isoToDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}
export const dateToIso = (date: Date) => localDay(date);

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "29 Oct". */
export function shortDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
/** "Tue 3 Nov". */
export function dayLabel(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return `${DAY_NAMES[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
/** An ISO timestamp as "19 Oct, 11:30 am" in India time. */
export function shortDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  const d = new Date(ms + IST_OFFSET);
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}, ${h % 12 === 0 ? 12 : h % 12}:${pad(m)} ${h < 12 ? 'am' : 'pm'}`;
}
/** "5:00 pm". */
export function timeLabel(time: string): string {
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${pad(m || 0)} ${h < 12 ? 'am' : 'pm'}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Date range (Today / Yesterday / Last 7 / All time / day / range ≤ 31 days)
// ---------------------------------------------------------------------------------------------------------------

export interface DateRange { from: string; to: string }
export const MAX_RANGE_DAYS = 31;
export type RangeMode = 'today' | 'yesterday' | 'last7' | 'all' | 'day' | 'range';

export const todayRange = (): DateRange => { const t = localDay(); return { from: t, to: t }; };
export const last7Range = (): DateRange => { const t = localDay(); return { from: shiftDay(t, -6), to: t }; };

export function rangeMode(r: DateRange): RangeMode {
  const t = localDay();
  if (r.from === ALL_TIME_FROM) return 'all';
  if (r.from === t && r.to === t) return 'today';
  const y = shiftDay(t, -1);
  if (r.from === y && r.to === y) return 'yesterday';
  if (r.from === shiftDay(t, -6) && r.to === t) return 'last7';
  return r.from === r.to ? 'day' : 'range';
}

export function rangeForMode(mode: Exclude<RangeMode, 'day' | 'range'>): DateRange {
  const t = localDay();
  if (mode === 'today') return { from: t, to: t };
  if (mode === 'yesterday') { const y = shiftDay(t, -1); return { from: y, to: y }; }
  if (mode === 'last7') return { from: shiftDay(t, -6), to: t };
  return { from: ALL_TIME_FROM, to: t };
}

/** Same rule as the server: no future days, at most 31 days (All time excepted). */
export function clampRange(r: DateRange): DateRange {
  const t = localDay();
  if (r.from === ALL_TIME_FROM) return { from: ALL_TIME_FROM, to: t };
  let from = r.from > t ? t : r.from;
  let to = r.to > t ? t : r.to;
  if (from > to) [from, to] = [to, from];
  if (daysBetween(from, to) + 1 > MAX_RANGE_DAYS) from = shiftDay(to, -(MAX_RANGE_DAYS - 1));
  return { from, to };
}

export function rangeLabel(r: DateRange): string {
  const mode = rangeMode(r);
  if (mode === 'today') return `Today · ${shortDate(r.from)}`;
  if (mode === 'yesterday') return `Yesterday · ${shortDate(r.from)}`;
  if (mode === 'last7') return 'Last 7 days';
  if (mode === 'all') return 'All time';
  return mode === 'day' ? dayLabel(r.from) : `${shortDate(r.from)} – ${shortDate(r.to)}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Due dates (port of web task-manager/dueDates.ts)
// ---------------------------------------------------------------------------------------------------------------

export type DueTone = 'late' | 'soon' | 'ok';

export function dueInstant(due: TaskDue): number {
  return Date.parse(`${due.date}T${due.time ? `${due.time}:00` : '23:59:59'}+05:30`);
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "40 min", "3 h 20 min", "1 day 4 h". */
export function spanLabel(ms: number): string {
  const mins = Math.max(1, Math.round(Math.abs(ms) / MINUTE));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60), m = mins % 60;
  if (h < 24) return m ? `${h} h ${m} min` : `${h} h`;
  const d = Math.floor(h / 24), rh = h % 24;
  return rh ? `${plural(d, 'day')} ${rh} h` : plural(d, 'day');
}

export function dueLabel(due: TaskDue): string {
  return due.time ? `${dayLabel(due.date)}, ${timeLabel(due.time)}` : dayLabel(due.date);
}

export function openDueStatus(due: TaskDue, startDate: string, now: number): { tone: DueTone; label: string; dayOf: { n: number; total: number } | null } {
  const today = istDateOf(now);
  const at = dueInstant(due);
  const total = daysBetween(startDate, due.date) + 1;
  const n = daysBetween(startDate, today) + 1;
  const dayOf = total > 1 && n >= 1 && n <= total ? { n, total } : null;
  if (now > at) {
    const label = due.time ? `Overdue by ${spanLabel(now - at)}` : `Overdue by ${plural(Math.max(1, daysBetween(due.date, today)), 'day')}`;
    return { tone: 'late', label, dayOf: null };
  }
  if (due.date === today) return { tone: 'soon', label: due.time ? `Due in ${spanLabel(at - now)}` : 'Due today', dayOf };
  const left = daysBetween(today, due.date);
  return { tone: 'ok', label: left === 1 ? 'Due tomorrow' : `Due in ${plural(left, 'day')}`, dayOf };
}

export function doneDueStatus(due: TaskDue, completedAt: string): { onTime: boolean; label: string; lateMs: number } {
  const done = Date.parse(completedAt);
  if (due.time) {
    const diff = done - dueInstant(due);
    if (diff <= 0) return { onTime: true, label: -diff >= MINUTE ? `Done on time · ${spanLabel(diff)} early` : 'Done on time', lateMs: 0 };
    return { onTime: false, label: `Done ${spanLabel(diff)} late`, lateMs: diff };
  }
  const days = daysBetween(due.date, istDateOf(done));
  if (days <= 0) return { onTime: true, label: days < 0 ? `Done on time · ${plural(-days, 'day')} early` : 'Done on time', lateMs: 0 };
  return { onTime: false, label: `Done ${plural(days, 'day')} late`, lateMs: days * DAY };
}

export function dueToneOf(task: WTask, now: number): DueTone | null {
  if (!task.due || task.status === 'completed') return null;
  return openDueStatus(task.due, task.assignedDate, now).tone;
}

/** What the due picker holds: a date and a time or '' (end of day). null = no deadline. */
export interface DueValue { date: string; time: string }

export const dueValueOf = (due: TaskDue | null | undefined): DueValue | null => (due ? { date: due.date, time: due.time ?? '' } : null);

/** What to send to the server. With `clear`, "no deadline" is sent as null (Edit). */
export function dueBody(value: DueValue | null, clear = false): { dueDate?: string | null; dueTime?: string | null } {
  if (value) return { dueDate: value.date, dueTime: value.time || null };
  return clear ? { dueDate: null, dueTime: null } : {};
}

/** Card tone (web Board cardTone): late wins, then carried/soon, handed over, given by someone. */
export type CardTone = 'late' | 'warn' | 'handover' | 'given' | 'plain';
export function cardToneOf(task: WTask, due: DueTone | null): CardTone {
  if (due === 'late') return 'late';
  if (task.isCarriedForward || due === 'soon') return 'warn';
  if (task.handedOverByName) return 'handover';
  if (task.assignedByName) return 'given';
  return 'plain';
}

// ---------------------------------------------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------------------------------------------

export function fileSizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const WEEKDAYS_SHORT = DAY_NAMES;
