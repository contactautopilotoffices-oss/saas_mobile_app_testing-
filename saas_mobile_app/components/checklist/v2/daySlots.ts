/**
 * One day's checklist slots for the day timeline (Figma pending/08-01).
 * Same rules as the existing screen and web SOPCompletionHistory (IST wall-clock times):
 *  - hourly ("every_N_hours"): start_time + n×N inside start..end (overnight windows wrap);
 *  - daily: one slot start..end; weekly: same weekday as when it started;
 *    on_demand / monthly / paused: only when there is a run that day.
 * A slot's status comes from its run (slot_time or the run's time):
 *   completed (late when is_late) · in_progress / pending → in progress · missed.
 * With no run: inside the window → due, ahead → upcoming, past → missed — except hourly days that
 * already have a completed run, which web counts as covered (no missed slots).
 */
import { getISTDateParts, parseHourlyInterval, computeSlotTime } from '@/utils/checklistTime';

export type SlotStatus = 'done' | 'late' | 'in_progress' | 'missed' | 'due' | 'upcoming' | 'not_done';

export interface DaySlot {
  key: string;
  template: any;
  start: Date;
  end: Date;
  startLabel: string; // "10:00"
  status: SlotStatus;
  run: any | null;
}

const hhmm = (t?: string | null) => (t ? t.slice(0, 5) : null);
const at = (dateIso: string, time: string) => new Date(`${dateIso}T${time.slice(0, 5)}:00+05:30`);
const label = (d: Date) => {
  const p = getISTDateParts(d);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
};

function runStatus(run: any): SlotStatus | null {
  if (!run) return null;
  if (run.status === 'completed') return run.is_late ? 'late' : 'done';
  if (run.status === 'missed') return 'missed';
  // 'pending' rows are pre-made per slot by the server (generate_sop_completions): not started yet.
  if (run.status === 'in_progress' || run.status === 'partial') return 'in_progress';
  return null;
}

export function buildDaySlots(templates: any[], runs: any[], dateIso: string, now: Date): DaySlot[] {
  const out: DaySlot[] = [];
  const dow = new Date(`${dateIso}T12:00:00+05:30`).getUTCDay();

  for (const t of templates) {
    const tRuns = runs.filter((r) => r.template_id === t.id && r.completion_date === dateIso);
    const interval = parseHourlyInterval(t.frequency || '');
    const hasWindow = !!(t.start_time && t.end_time);
    const startedAt = t.started_at ? new Date(t.started_at) : null;

    // Slot windows for this template on this day
    const windows: { start: Date; end: Date }[] = [];
    if (t.is_running && hasWindow && interval) {
      const s = at(dateIso, t.start_time);
      let e = at(dateIso, t.end_time);
      if (e <= s) e = new Date(e.getTime() + 86_400_000); // overnight
      for (let st = s.getTime(); st + interval * 3_600_000 <= e.getTime() + 1; st += interval * 3_600_000) {
        windows.push({ start: new Date(st), end: new Date(Math.min(st + interval * 3_600_000, e.getTime())) });
      }
    } else if (t.is_running && hasWindow && (t.frequency === 'daily' || (t.frequency === 'weekly' && startedAt && getDow(startedAt) === dow))) {
      const s = at(dateIso, t.start_time);
      let e = at(dateIso, t.end_time);
      if (e <= s) e = new Date(e.getTime() + 86_400_000);
      windows.push({ start: s, end: e });
    }

    const used = new Set<string>();
    const dayCovered = tRuns.some((r) => r.status === 'completed');

    for (const w of windows) {
      if (startedAt && w.end < startedAt) continue; // before the template was started
      const slotKey = label(w.start);
      // Match a run to this slot: explicit slot_time first, else the slot its time falls in.
      const run =
        tRuns.find((r) => !used.has(r.id) && hhmm(r.slot_time) === slotKey) ??
        (interval
          ? tRuns.find((r) => !used.has(r.id) && !r.slot_time && computeSlotTime(t.frequency, t.start_time, t.end_time, new Date(r.created_at)) === slotKey)
          : tRuns.find((r) => !used.has(r.id)));
      if (run) used.add(run.id);

      let status = runStatus(run);
      if (!status) {
        if (now >= w.start && now <= w.end) status = 'due';
        else if (now < w.start) status = 'upcoming';
        else status = interval && dayCovered ? 'not_done' : 'missed';
      }
      out.push({ key: `${t.id}-${slotKey}`, template: t, start: w.start, end: w.end, startLabel: slotKey, status, run: run ?? null });
    }

    // Runs that did not match a scheduled slot (on demand, monthly, paused, extra runs)
    for (const r of tRuns) {
      if (used.has(r.id)) continue;
      const st = r.slot_time ? at(dateIso, r.slot_time) : new Date(r.completed_at || r.created_at);
      out.push({
        key: `${t.id}-run-${r.id}`,
        template: t,
        start: st,
        end: st,
        startLabel: label(st),
        status: runStatus(r) ?? 'not_done',
        run: r,
      });
    }
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime());
}

function getDow(d: Date) {
  return new Date(`${getISTDateParts(d).isoDate}T12:00:00+05:30`).getUTCDay();
}

export function daySummary(slots: DaySlot[]) {
  const c = { done: 0, late: 0, missed: 0, left: 0, total: slots.length };
  for (const s of slots) {
    if (s.status === 'done') c.done++;
    else if (s.status === 'late') c.late++;
    else if (s.status === 'missed') c.missed++;
    else if (s.status !== 'not_done') c.left++;
  }
  const finished = c.done + c.late;
  const onTimePct = finished + c.missed > 0 ? Math.round((c.done / (finished + c.missed)) * 100) : null;
  return { ...c, finished, onTimePct };
}

/** Monday-first week around a date (IST). */
export function weekOf(dateIso: string) {
  const d = new Date(`${dateIso}T12:00:00+05:30`);
  const dow = (d.getUTCDay() + 6) % 7; // 0 = Monday
  const monday = new Date(d.getTime() - dow * 86_400_000);
  return Array.from({ length: 7 }, (_, i) => getISTDateParts(new Date(monday.getTime() + i * 86_400_000)).isoDate);
}
