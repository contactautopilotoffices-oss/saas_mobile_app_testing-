// @ts-nocheck
/**
 * Purchase Mailbox digest — mobile port of web saas_one frontend/components/accounts/MailDigest.tsx.
 *
 *   <MailDigest organizationId={orgId} />
 *
 * Same behaviour as web:
 *  - Visible only when accountsCaps(membership, orgId).canSee; otherwise the role message.
 *  - Reads the newest 300 mailbox_threads rows for the org (+ exact total + resolved count) and
 *    groups them into Needs a reply / Requests with no action / Shared, no discovery /
 *    Everything else. Overflow is surfaced ("Showing the N most recent of M threads").
 *  - "Table does not exist" → the not-connected setup card; any other failure → error text.
 *  - Resolve / Reopen goes through PATCH /api/accounts/mailbox/:id (server stamps resolved_at),
 *    optimistic with rollback.
 *
 * Differences: no Supabase realtime refresh (mobile does not open channels here — use the
 * refresh button), and the fetch waits for canSee instead of running before the gate.
 * Note: web does not currently mount MailDigest on the Payment Tracker page (only the
 * dashboard MailDigestWidget uses the data), so the host decides where this goes.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/context';
import Skeleton from '@/components/ui/Skeleton';
import IconButton from '@/components/ui/IconButton';
import * as haptics from '@/lib/haptics';
import { usePalette, toneText } from '@/components/procurement/CatalogUi';
import { accountsCaps } from '@/services/accounts/roles';
import {
  fetchMailThreads,
  setMailThreadResolved,
  type MailCategory,
  type MailThread,
} from '@/services/financeSheetsService';

const SECTIONS: { key: MailCategory; label: string; blurb: string; color: string; icon: string }[] = [
  { key: 'awaiting_reply', label: 'Needs a reply from you', blurb: 'Someone asked and the mailbox has not answered.', color: '#F97316', icon: 'chatbox-ellipses-outline' },
  { key: 'unactioned_request', label: 'Requests with no action', blurb: 'Someone needs an item and nobody has picked it up.', color: '#EAB308', icon: 'cube-outline' },
  { key: 'no_discovery', label: 'Shared, no discovery started', blurb: 'Something landed and no conversation followed.', color: '#6366F1', icon: 'file-tray-outline' },
  { key: 'other', label: 'Everything else', blurb: 'Already handled or nothing pending.', color: '#94A3B8', icon: 'mail-outline' },
];

export default function MailDigest({ organizationId }: { organizationId?: string }) {
  const { membership } = useAuth();
  const p = usePalette();
  const { colors } = useTheme();
  const primary = colors?.primary || '#708F96';
  const orgId = organizationId || membership?.org_id || undefined;
  const caps = useMemo(() => accountsCaps(membership, orgId), [membership, orgId]);

  const [threads, setThreads] = useState<MailThread[]>([]);
  const [total, setTotal] = useState(0);
  const [resolvedCount, setResolvedCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchThreads = useCallback(async () => {
    if (!orgId || !caps.canSee) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const r = await fetchMailThreads(orgId);
    setUnavailable(r.notProvisioned);
    setError(r.error);
    setThreads(r.threads);
    setTotal(r.total);
    setResolvedCount(r.resolvedCount);
    setLoading(false);
  }, [orgId, caps.canSee]);

  useEffect(() => {
    fetchThreads();
  }, [fetchThreads]);

  const toggleResolved = async (t: MailThread) => {
    const next = !t.is_resolved;
    haptics.select();
    setError(null);
    setThreads((prev) => prev.map((x) => (x.id === t.id ? { ...x, is_resolved: next } : x)));
    setResolvedCount((c) => Math.max(0, c + (next ? 1 : -1)));
    try {
      await setMailThreadResolved(t.id, next, orgId);
    } catch {
      setThreads((prev) => prev.map((x) => (x.id === t.id ? { ...x, is_resolved: t.is_resolved } : x)));
      setResolvedCount((c) => Math.max(0, c + (next ? -1 : 1)));
      setError('Could not update that thread.');
    }
  };

  const visible = useMemo(() => threads.filter((t) => showResolved || !t.is_resolved), [threads, showResolved]);
  const grouped = useMemo(() => {
    const map = new Map<MailCategory, MailThread[]>(SECTIONS.map((sec) => [sec.key, [] as MailThread[]]));
    for (const t of visible) map.get(t.category)?.push(t);
    return map;
  }, [visible]);

  if (!caps.canSee) {
    return (
      <Text style={[s.small, { color: p.subtext, textAlign: 'center', paddingVertical: 60 }]}>
        The purchase mailbox digest isn’t available for your role.
      </Text>
    );
  }

  return (
    <View style={{ marginBottom: 16 }}>
      <View style={s.headerRow}>
        <View style={{ flex: 1 }}>
          <View style={s.titleRow}>
            <Ionicons name="mail-outline" size={18} color={primary} />
            <Text style={[s.title, { color: p.text }]}>Purchase Mailbox</Text>
          </View>
          <Text style={[s.small, { color: p.subtext, marginTop: 2 }]}>What the shared inbox is still waiting on you for.</Text>
        </View>
        <IconButton icon="refresh" size={18} color={p.subtext} accessibilityLabel="Refresh" onPress={() => fetchThreads()} />
      </View>

      {resolvedCount > 0 && (
        <TouchableOpacity
          onPress={() => setShowResolved((v) => !v)}
          style={[s.outlineBtn, { borderColor: p.border }]}
          activeOpacity={0.8}
        >
          <Text style={[s.outlineText, { color: p.subtext }]}>
            {showResolved ? 'Hide' : 'Show'} resolved ({resolvedCount})
          </Text>
        </TouchableOpacity>
      )}

      {error ? <Text style={[s.tiny, { color: toneText('#EF4444', p.isDark), marginBottom: 8 }]}>{error}</Text> : null}

      {!loading && threads.length < total && (
        <Text style={[s.tiny, { color: p.muted, marginBottom: 8 }]}>
          Showing the {threads.length} most recent of {total} threads — resolve some to see older ones.
        </Text>
      )}

      {loading ? (
        <View style={{ gap: 8 }}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} width="100%" height={64} borderRadius={12} />
          ))}
        </View>
      ) : unavailable ? (
        <View style={[s.card, s.center, { backgroundColor: p.card, borderColor: p.border }]}>
          <Ionicons name="mail-outline" size={36} color={p.muted} />
          <Text style={[s.bold, { color: p.text, marginTop: 10, textAlign: 'center' }]}>
            The purchase mailbox isn’t connected yet
          </Text>
          <Text style={[s.small, { color: p.subtext, marginTop: 6, textAlign: 'center' }]}>
            Once purchase@worksquare.in is linked over Zoho Mail, threads waiting on the team show up here grouped by
            what they need — an answer, an action, or a first response.
          </Text>
          <Text style={[s.tiny, { color: p.muted, marginTop: 10, textAlign: 'center' }]}>
            Setup: add the ZOHO_MAIL_* credentials, then the digest refreshes every 4 hours.
          </Text>
        </View>
      ) : threads.length === 0 ? (
        <View style={[s.card, s.center, { backgroundColor: p.card, borderColor: p.border }]}>
          <Ionicons name="file-tray-outline" size={36} color={p.muted} />
          <Text style={[s.bold, { color: p.text, marginTop: 10 }]}>Nothing waiting on the team right now</Text>
          <Text style={[s.small, { color: p.subtext, marginTop: 6, textAlign: 'center' }]}>
            No purchase-mailbox threads need an answer or an action in the last few weeks.
          </Text>
        </View>
      ) : (
        <View style={{ gap: 18 }}>
          {SECTIONS.map((section) => {
            const rows = grouped.get(section.key) || [];
            const fg = toneText(section.color, p.isDark);
            return (
              <View key={section.key}>
                <View style={[s.titleRow, { marginBottom: 8 }]}>
                  <Ionicons name={section.icon} size={15} color={fg} />
                  <Text style={[s.bold, { color: p.text, flexShrink: 1 }]}>{section.label}</Text>
                  <View style={[s.countPill, { backgroundColor: section.color + '1A' }]}>
                    <Text style={[s.countText, { color: fg }]}>{rows.length}</Text>
                  </View>
                </View>
                {rows.length === 0 ? (
                  <Text style={[s.tiny, { color: p.muted, paddingLeft: 22 }]}>{section.blurb} Nothing here right now.</Text>
                ) : (
                  <View style={[s.card, { backgroundColor: p.card, borderColor: p.border, padding: 0, overflow: 'hidden' }]}>
                    {rows.map((t, i) => (
                      <ThreadRow
                        key={t.id}
                        thread={t}
                        accent={section.color}
                        first={i === 0}
                        onToggle={() => toggleResolved(t)}
                      />
                    ))}
                  </View>
                )}
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

function ThreadRow({ thread, accent, first, onToggle }: { thread: MailThread; accent: string; first: boolean; onToggle: () => void }) {
  const p = usePalette();
  const waiting = thread.waiting_on || thread.from_address || 'Unassigned';
  return (
    <View
      style={[
        s.threadRow,
        { borderTopColor: p.border, borderTopWidth: first ? 0 : 1, opacity: thread.is_resolved ? 0.55 : 1 },
      ]}
    >
      <View style={[s.dotSmall, { backgroundColor: accent }]} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[s.bold, { color: p.text }]} numberOfLines={1}>
          {thread.subject || '(no subject)'}
        </Text>
        {thread.snippet ? (
          <Text style={[s.small, { color: p.subtext, marginTop: 2 }]} numberOfLines={2}>
            {thread.snippet}
          </Text>
        ) : null}
        <Text style={[s.tiny, { color: p.muted, marginTop: 4 }]} numberOfLines={1}>
          Waiting on <Text style={{ fontFamily: 'Urbanist-Bold', color: p.subtext }}>{waiting}</Text>
        </Text>
        {thread.from_address ? (
          <Text style={[s.tiny, { color: p.muted }]} numberOfLines={1}>
            from {thread.from_address}
          </Text>
        ) : null}
        <View style={{ flexDirection: 'row', gap: 12, marginTop: 3 }}>
          <View style={s.metaItem}>
            <Ionicons name="time-outline" size={11} color={p.muted} />
            <Text style={[s.tiny, { color: p.muted }]}>{age(thread.last_message_at)}</Text>
          </View>
          <View style={s.metaItem}>
            <Ionicons name="attach-outline" size={11} color={p.muted} />
            <Text style={[s.tiny, { color: p.muted }]}>
              {thread.message_count} msg{thread.message_count === 1 ? '' : 's'}
            </Text>
          </View>
        </View>
      </View>
      <TouchableOpacity
        onPress={onToggle}
        accessibilityLabel={thread.is_resolved ? 'Reopen thread' : 'Mark as handled'}
        style={[s.resolveBtn, { borderColor: p.border }]}
        activeOpacity={0.8}
      >
        <Ionicons name={thread.is_resolved ? 'refresh' : 'checkmark'} size={13} color={p.subtext} />
        <Text style={[s.outlineText, { color: p.subtext }]}>{thread.is_resolved ? 'Reopen' : 'Resolve'}</Text>
      </TouchableOpacity>
    </View>
  );
}

// Ages read better than dates for a "how stale is this" list.
function age(iso: string | null): string {
  if (!iso) return '—';
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return days < 30 ? `${days}d ago` : `${Math.round(days / 30)}mo ago`;
}

const s = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginBottom: 10 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontFamily: 'Poppins-SemiBold', fontSize: 18 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14 },
  center: { alignItems: 'center', paddingVertical: 32 },
  outlineBtn: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 10 },
  outlineText: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  countPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 },
  countText: { fontFamily: 'Urbanist-Bold', fontSize: 11 },
  threadRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingHorizontal: 14, paddingVertical: 12 },
  dotSmall: { width: 6, height: 6, borderRadius: 3, marginTop: 6 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  resolveBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 7 },
  bold: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  small: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  tiny: { fontFamily: 'Urbanist-Regular', fontSize: 11 },
});
