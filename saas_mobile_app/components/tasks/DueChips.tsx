/**
 * Countdown chip on open tasks ("Due in 3 h", "Overdue by 2 days", "Day 2 of 5") and on-time / late on done ones.
 * One shared 30-second clock for every card (web due.tsx useNow).
 */
import React, { useSyncExternalStore } from 'react';
import type { WTask } from '@/services/taskManagerService';
import { Badge } from './ui';
import { doneDueStatus, openDueStatus } from './format';

const TICK = 30_000;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
function subscribe(cb: () => void) {
  listeners.add(cb);
  if (!timer) timer = setInterval(() => listeners.forEach((l) => l()), TICK);
  return () => {
    listeners.delete(cb);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}
const snapshot = () => Math.floor(Date.now() / TICK);

export function useNow(): number {
  return useSyncExternalStore(subscribe, snapshot, snapshot) * TICK;
}

export function DueChips({ task, now }: { task: WTask; now: number }) {
  if (!task.due) return null;
  if (task.status === 'completed') {
    if (!task.completedAt) return null;
    const s = doneDueStatus(task.due, task.completedAt);
    return <Badge hue={s.onTime ? 'emerald' : 'rose'} icon="checkmark-circle-outline" label={s.label} />;
  }
  const s = openDueStatus(task.due, task.assignedDate, now);
  return (
    <>
      <Badge hue={s.tone === 'late' ? 'rose' : s.tone === 'soon' ? 'amber' : 'indigo'} icon={s.tone === 'ok' ? 'calendar-outline' : 'alarm-outline'} label={s.label} />
      {s.dayOf ? <Badge hue="zinc" label={`Day ${s.dayOf.n} of ${s.dayOf.total}`} /> : null}
    </>
  );
}

export default DueChips;
