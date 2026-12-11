/**
 * Ticket escalation badges (web parity, ES-B5):
 *  - variant "detail" -> web tickets/[ticketId] Urgency Timeline header:
 *      red pulsing "Level N Active" when current_escalation_level > 0,
 *      amber "Escalation paused" when escalation_paused.
 *  - variant "list"   -> web TicketList: red "Level N Urgency" when the level is set.
 *
 * Self-contained so a ticket screen mounts it with one line: pass `ticketId`, and the
 * state is loaded from /api/escalation/ticket-status. Requests from every badge rendered
 * in the same tick are batched into one call (a ticket list = one request), and results
 * are cached for a short while. If the caller already has the ticket row, pass `level`
 * / `paused` and nothing is fetched.
 */

import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Animated } from 'react-native';
import { AlertTriangle, PauseCircle } from 'lucide-react-native';
import { useTheme } from '@/context';
import { fetchTicketEscalationStatuses, TicketEscalationStatus } from '@/services/escalationService';

// ─── Batched loader ──────────────────────────────────────────────────────────

const CACHE_TTL_MS = 60 * 1000;
const MAX_BATCH = 200;

const cache = new Map<string, { status: TicketEscalationStatus | null; at: number }>();
const listeners = new Map<string, Set<(s: TicketEscalationStatus | null) => void>>();
let pending = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;

function emit(id: string, status: TicketEscalationStatus | null) {
  listeners.get(id)?.forEach((fn) => fn(status));
}

async function flush() {
  timer = null;
  const ids = [...pending];
  pending = new Set();
  for (let i = 0; i < ids.length; i += MAX_BATCH) {
    const chunk = ids.slice(i, i + MAX_BATCH);
    const res = await fetchTicketEscalationStatuses(chunk);
    const now = Date.now();
    for (const id of chunk) {
      // On a failed request don't cache, so the next mount retries.
      if (res.error) continue;
      const status = res.statuses?.[id] ?? null;
      cache.set(id, { status, at: now });
      emit(id, status);
    }
  }
}

function request(id: string) {
  pending.add(id);
  if (!timer) timer = setTimeout(flush, 30);
}

/** Drop cached state (e.g. after the ticket was escalated / paused / resumed) and reload it. */
export function refreshTicketEscalationStatus(ticketId: string) {
  cache.delete(ticketId);
  if (listeners.get(ticketId)?.size) request(ticketId);
}

function useTicketEscalationStatus(ticketId: string | undefined, skip: boolean): TicketEscalationStatus | null {
  const [status, setStatus] = useState<TicketEscalationStatus | null>(() => {
    if (!ticketId || skip) return null;
    return cache.get(ticketId)?.status ?? null;
  });

  useEffect(() => {
    if (!ticketId || skip) return;
    let set = listeners.get(ticketId);
    if (!set) { set = new Set(); listeners.set(ticketId, set); }
    const fn = (s: TicketEscalationStatus | null) => setStatus(s);
    set.add(fn);

    const hit = cache.get(ticketId);
    if (hit) setStatus(hit.status);
    if (!hit || Date.now() - hit.at > CACHE_TTL_MS) request(ticketId);

    return () => {
      set!.delete(fn);
      if (set!.size === 0) listeners.delete(ticketId);
    };
  }, [ticketId, skip]);

  return status;
}

// ─── Component ───────────────────────────────────────────────────────────────

interface Props {
  ticketId?: string;
  /** Known values from the ticket row; when either is given nothing is fetched. */
  level?: number | null;
  paused?: boolean | null;
  variant?: 'detail' | 'list';
  style?: any;
}

function PulseDot() {
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.3, duration: 700, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);
  return <Animated.View style={[styles.dot, { opacity }]} />;
}

export default function TicketEscalationBadge({ ticketId, level, paused, variant = 'detail', style }: Props) {
  const provided = level !== undefined || paused !== undefined;
  const fetched = useTicketEscalationStatus(ticketId, provided);
  const { isDark } = useTheme();
  // Dark keeps the pastel text; light uses deeper red / amber so chips read on white.
  const red = isDark ? '#F87171' : '#DC2626';
  const redSoft = isDark ? '#FCA5A5' : '#B91C1C';
  const amber = isDark ? '#FDE047' : '#A16207';

  const lvl = provided ? level ?? 0 : fetched?.level ?? 0;
  const isPaused = provided ? !!paused : !!fetched?.paused;

  if (variant === 'list') {
    // Web TicketList shows only the level chip.
    if (!lvl) return null;
    return (
      <View style={[styles.listChip, style]}>
        <AlertTriangle size={10} color={red} />
        <Text style={[styles.listChipText, { color: red }]}>Level {lvl} Urgency</Text>
      </View>
    );
  }

  if (!(lvl > 0) && !isPaused) return null;
  return (
    <View style={[styles.row, style]}>
      {lvl > 0 && (
        <View style={[styles.pill, styles.levelPill]}>
          <PulseDot />
          <Text style={[styles.pillText, { color: redSoft }]}>Level {lvl} Active</Text>
        </View>
      )}
      {isPaused && (
        <View style={[styles.pill, styles.pausedPill]}>
          <PauseCircle size={12} color={amber} />
          <Text style={[styles.pillText, { color: amber }]}>Escalation paused</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, borderWidth: 1 },
  levelPill: { backgroundColor: 'rgba(239,68,68,0.15)', borderColor: 'rgba(239,68,68,0.25)' },
  pausedPill: { backgroundColor: 'rgba(234,179,8,0.15)', borderColor: 'rgba(234,179,8,0.25)' },
  pillText: { fontSize: 11, fontFamily: 'Urbanist-Bold' },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#EF4444' },
  listChip: {
    flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start',
    paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6,
    backgroundColor: 'rgba(239,68,68,0.2)', borderWidth: 1, borderColor: 'rgba(239,68,68,0.3)',
  },
  listChipText: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#F87171' },
});
