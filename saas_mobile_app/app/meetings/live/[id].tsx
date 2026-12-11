/**
 * Meetings with Ira — one meeting (web frontend/components/meetings/MeetingRoom.tsx): the agenda, Ira's proposed
 * decisions and the transcript, read from the server every few seconds while the meeting is open; after it ends the
 * same screen is the decision sheet where an approver confirms or rejects each proposal.
 *
 * Confirming records agreement; it does NOT approve or cancel anything in Zoho. For that, org super admins open
 * PO Approvals (the same Zoho approval flow as web, app/po-approvals.tsx → /api/po-approver/**).
 *
 * Mobile difference: the audio room runs on LiveKit, and the app has no LiveKit audio client (no new dependencies), so
 * joining the call is done from the web app. Everything else (follow live, confirm, reject, end for everyone) is here.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/lib/toast';
import IconButton from '@/components/ui/IconButton';
import { ErrorState, LoadingState } from '@/components/ui/StateViews';
import {
  DECISION_LABEL,
  liveMeetingsService,
  type AgendaItem,
  type Decision,
  type Line,
  type LiveMeetingPayload,
} from '@/services/liveMeetingsService';

type Tab = 'agenda' | 'notes' | 'transcript';

const ITEM_STATUS: Record<AgendaItem['status'], { label: string; color: string }> = {
  pending: { label: 'Waiting', color: '#6B7280' },
  current: { label: 'Now', color: '#2563EB' },
  discussed: { label: 'Decided', color: '#047857' },
  parked: { label: 'Parked', color: '#B45309' },
};

export default function LiveMeetingScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { membership } = useAuth() as any;
  const isOrgSuperAdmin = String(membership?.org_role || '').toLowerCase().includes('org_super_admin');

  const [data, setData] = useState<LiveMeetingPayload | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('agenda');
  const after = useRef(0);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const j = await liveMeetingsService.get(id, after.current);
      const fresh = j.lines ?? [];
      if (fresh.length) {
        after.current = fresh[fresh.length - 1].id;
        setLines((prev) => [...prev, ...fresh]);
      }
      setData(j);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the meeting.');
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);
  const ended = data?.meeting.status === 'ended';
  useEffect(() => {
    if (ended) return;
    const t = setInterval(() => void load(), 2500);
    return () => clearInterval(t);
  }, [load, ended]);

  const patch = async (body: { action: 'end' } | { action: 'confirm' | 'reject'; decision_id: string }, key: string) => {
    if (busy || !id) return;
    setBusy(key);
    try {
      await liveMeetingsService.patch(id, body);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'That did not work.');
    } finally {
      setBusy(null);
    }
  };

  // The newest decision per item that is still standing; corrections replace older ones
  const byItem = useMemo(() => {
    const m = new Map<string, Decision>();
    for (const d of data?.decisions ?? []) {
      if (d.kind === 'item' && d.item_id && d.state !== 'superseded') m.set(d.item_id, d);
    }
    return m;
  }, [data?.decisions]);
  const rules = (data?.decisions ?? []).filter((d) => d.kind === 'rule' && d.state !== 'superseded');

  const header = (
    <View style={styles.header}>
      <IconButton icon="arrow-back" accessibilityLabel="All meetings" onPress={() => router.back()} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.kicker, { color: data?.meeting.status === 'live' ? '#047857' : colors.textTertiary }]}>
          {data?.meeting.status === 'live' ? 'LIVE NOW' : data?.meeting.status === 'ended' ? 'ENDED' : 'NOT STARTED'}
        </Text>
        <Text style={[styles.title, { color: colors.textPrimary }]} numberOfLines={2}>
          {data?.meeting.title ?? 'Meeting'}
        </Text>
      </View>
    </View>
  );

  if (!data) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
        {header}
        {error ? <ErrorState error={error} onRetry={() => void load()} /> : <LoadingState />}
      </SafeAreaView>
    );
  }

  const { meeting, items, viewer } = data;
  const decided = items.filter((i) => i.status === 'discussed').length;
  const parked = items.filter((i) => i.status === 'parked').length;
  const iraPending = meeting.status === 'live' && !meeting.agent_joined_at;
  const toConfirm = [...byItem.values(), ...rules].filter((d) => d.state === 'proposed').length;
  const card = [styles.card, { backgroundColor: colors.surface, borderColor: colors.border }];

  const confirmEnd = () =>
    Alert.alert('End for everyone?', 'Everyone in the room is disconnected, Ira included.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'End meeting', style: 'destructive', onPress: () => void patch({ action: 'end' }, 'end') },
    ]);

  const reviewButtons = (d: Decision) =>
    viewer.can_host && d.state === 'proposed' ? (
      <View style={styles.row}>
        <TouchableOpacity
          onPress={() => void patch({ action: 'confirm', decision_id: d.id }, d.id)}
          disabled={!!busy}
          style={[styles.smallBtn, { backgroundColor: '#047857' }]}
        >
          {busy === d.id ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Text style={styles.smallBtnText}>Confirm</Text>}
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => void patch({ action: 'reject', decision_id: d.id }, d.id)}
          disabled={!!busy}
          style={[styles.smallBtn, { borderWidth: 1, borderColor: colors.border }]}
        >
          <Text style={[styles.smallBtnText, { color: colors.textPrimary }]}>Reject</Text>
        </TouchableOpacity>
      </View>
    ) : null;

  const stateTag = (d: Decision) => (
    <Text style={[styles.tag, { color: d.state === 'confirmed' ? '#047857' : d.state === 'rejected' ? '#B91C1C' : colors.textTertiary }]}>
      {d.state === 'proposed' ? 'to confirm' : d.state}
    </Text>
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
      {header}
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.small, { color: colors.textSecondary }]}>
          {meeting.host_name ? `Host ${meeting.host_name} · ` : ''}
          {items.length} {items.length === 1 ? 'item' : 'items'} on the agenda
          {meeting.status !== 'scheduled' ? ` · ${decided} decided · ${parked} parked` : ''}
        </Text>

        {!!error && (
          <View style={[card, { borderColor: '#EF4444' }]}>
            <Text style={[styles.small, { color: colors.textPrimary }]}>{error}</Text>
          </View>
        )}
        {data.setup.length > 0 && !ended && (
          <View style={[card, { borderColor: '#F59E0B' }]}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>The meeting service is not set up yet.</Text>
            {data.setup.map((s) => (
              <Text key={s} style={[styles.small, { color: colors.textSecondary }]}>
                · {s}
              </Text>
            ))}
          </View>
        )}

        {!ended && (
          <View style={card}>
            <View style={styles.row}>
              <Ionicons name="sparkles" size={18} color={colors.primary} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Ira · AI notetaker</Text>
                <Text style={[styles.small, { color: iraPending ? '#B45309' : colors.textSecondary }]}>
                  {iraPending ? "Ira hasn't joined yet" : 'Listens and takes notes — never speaks'}
                </Text>
              </View>
            </View>
            <Text style={[styles.small, { color: colors.textSecondary }]}>
              This meeting is transcribed. Decisions Ira writes down are only proposals until an approver confirms them.
            </Text>
            <View style={[styles.notice, { borderColor: colors.border }]}>
              <Ionicons name="desktop-outline" size={16} color={colors.textSecondary} />
              <Text style={[styles.small, { color: colors.textSecondary, flex: 1 }]}>
                {data.livekit_ready
                  ? 'Join the call from the web app (one device per room). This screen follows the agenda, notes and transcript live.'
                  : 'Audio is not set up yet, so joining is off.'}
              </Text>
            </View>
            {viewer.can_host && (
              <TouchableOpacity onPress={confirmEnd} disabled={busy === 'end'} style={[styles.endBtn]}>
                {busy === 'end' ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Ionicons name="call" size={14} color="#FFFFFF" />}
                <Text style={styles.smallBtnText}>End for everyone</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        <View style={[styles.tabs, { borderColor: colors.border }]}>
          {(
            [
              { id: 'agenda', label: `Agenda (${items.length})` },
              { id: 'notes', label: `Notes (${byItem.size + rules.length})` },
              { id: 'transcript', label: 'Transcript' },
            ] as Array<{ id: Tab; label: string }>
          ).map((t) => (
            <TouchableOpacity
              key={t.id}
              onPress={() => setTab(t.id)}
              style={[styles.tab, tab === t.id && { borderBottomColor: colors.primary, borderBottomWidth: 2 }]}
            >
              <Text style={[styles.tabText, { color: tab === t.id ? colors.primary : colors.textSecondary }]}>{t.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {tab === 'agenda' &&
          items.map((i) => (
            <View key={i.id} style={[card, i.status === 'current' && { borderColor: '#2563EB' }]}>
              <View style={styles.row}>
                <Text style={[styles.cardTitle, { color: colors.textPrimary, flex: 1 }]}>
                  {i.position}. {i.label}
                </Text>
                <Text style={[styles.tag, { color: ITEM_STATUS[i.status].color }]}>{ITEM_STATUS[i.status].label}</Text>
              </View>
              <Text style={[styles.small, { color: colors.textSecondary }]}>
                {[i.facts.vendor, i.facts.amount_spoken, i.facts.property, i.facts.days_waiting != null ? `${i.facts.days_waiting} days waiting` : null]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
              {i.status === 'parked' && !!i.parked_reason && (
                <Text style={[styles.small, { color: '#B45309' }]}>Parked: {i.parked_reason}</Text>
              )}
            </View>
          ))}

        {tab === 'notes' && (
          <>
            <Text style={[styles.small, { color: colors.textTertiary }]}>
              Ira writes these down as she hears them. Each is a proposal until an approver confirms it
              {toConfirm > 0 ? ` · ${toConfirm} to confirm` : ''}.
            </Text>
            {items
              .filter((i) => byItem.has(i.id))
              .map((i) => {
                const d = byItem.get(i.id)!;
                return (
                  <View key={d.id} style={card}>
                    <View style={[styles.row, { flexWrap: 'wrap' }]}>
                      <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>{i.label}</Text>
                      <Text style={[styles.tag, { color: colors.textPrimary, borderColor: colors.border, borderWidth: 1 }]}>
                        {DECISION_LABEL[d.decision ?? ''] ?? d.decision}
                      </Text>
                      {stateTag(d)}
                    </View>
                    {(!!d.owner_name || !!d.due_text) && (
                      <Text style={[styles.small, { color: colors.textSecondary }]}>
                        {d.owner_name ? `Owner ${d.owner_name}` : ''}
                        {d.due_text ? ` · by ${d.due_text}` : ''}
                      </Text>
                    )}
                    {!!d.note && <Text style={[styles.small, { color: colors.textSecondary }]}>{d.note}</Text>}
                    {!!d.said_by && <Text style={[styles.small, { color: colors.textTertiary }]}>Said by {d.said_by}</Text>}
                    {reviewButtons(d)}
                    {/* Acting in Zoho stays a person's step: the org super admin approves or rejects in PO Approvals */}
                    {d.state === 'confirmed' && (d.decision === 'approve' || d.decision === 'cancel') && isOrgSuperAdmin && (
                      <TouchableOpacity onPress={() => router.push('/po-approvals' as any)} style={styles.linkRow}>
                        <Ionicons name="open-outline" size={14} color={colors.primary} />
                        <Text style={[styles.link, { color: colors.primary }]}>Act on {i.label} in PO Approvals</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                );
              })}
            {rules.map((r) => (
              <View key={r.id} style={card}>
                <View style={[styles.row, { flexWrap: 'wrap' }]}>
                  <Text style={[styles.small, { color: colors.textPrimary, flex: 1 }]}>{r.note}</Text>
                  {stateTag(r)}
                </View>
                {!!r.said_by && <Text style={[styles.small, { color: colors.textTertiary }]}>Said by {r.said_by}</Text>}
                {reviewButtons(r)}
              </View>
            ))}
            {byItem.size + rules.length === 0 && (
              <Text style={[styles.small, { color: colors.textSecondary, textAlign: 'center', paddingVertical: 16 }]}>No notes yet.</Text>
            )}
          </>
        )}

        {tab === 'transcript' &&
          (lines.length === 0 ? (
            <Text style={[styles.small, { color: colors.textSecondary, textAlign: 'center', paddingVertical: 16 }]}>
              Nothing has been said yet.
            </Text>
          ) : (
            lines.map((l) => (
              <View key={l.id} style={styles.line}>
                <Text style={[styles.speaker, { color: l.is_agent ? colors.primary : colors.textPrimary }]}>
                  {l.speaker_name || (l.is_agent ? 'Ira' : 'Someone')}
                  <Text style={[styles.time, { color: colors.textTertiary }]}>
                    {'  '}
                    {new Date(l.spoken_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                  </Text>
                </Text>
                <Text style={[styles.small, { color: colors.textPrimary }]}>{l.text}</Text>
              </View>
            ))
          ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8 },
  kicker: { fontFamily: 'Urbanist-Bold', fontSize: 10, letterSpacing: 1 },
  title: { fontFamily: 'Poppins-SemiBold', fontSize: 20 },
  content: { padding: 16, gap: 10, paddingBottom: 48 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  small: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 18 },
  tag: { fontFamily: 'Urbanist-Bold', fontSize: 11, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 1, overflow: 'hidden' },
  notice: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', borderWidth: 1, borderRadius: 10, padding: 10 },
  endBtn: { flexDirection: 'row', gap: 6, alignSelf: 'flex-start', alignItems: 'center', backgroundColor: '#DC2626', borderRadius: 999, paddingHorizontal: 14, height: 36 },
  smallBtn: { minWidth: 84, height: 34, borderRadius: 999, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  smallBtnText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 12 },
  tabs: { flexDirection: 'row', borderBottomWidth: 1, marginTop: 4 },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 10 },
  tabText: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 2 },
  link: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  line: { gap: 2, paddingVertical: 6 },
  speaker: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  time: { fontFamily: 'Urbanist-Regular', fontSize: 11 },
});
