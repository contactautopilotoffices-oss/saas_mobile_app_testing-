/**
 * Meetings with Ira — the list, and starting a PO approvals review (web frontend/components/meetings/MeetingsHome.tsx).
 *
 * First topic: purchase orders stuck at "pending approval". The agenda is built from Zoho when the meeting is created,
 * sorted by value, and Ira takes notes in the room. Approvers start meetings; the purchase team and accounts join them.
 * Who may see or start them is decided by the server (app/api/meetings, lib/meetings/access.ts) — same roles as web.
 */
import React, { useCallback, useState } from 'react';
import { useServerQuery } from '@/hooks/useServerQuery';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/lib/toast';
import { haptics } from '@/lib/haptics';
import IconButton from '@/components/ui/IconButton';
import ThemedRefreshControl from '@/components/ui/ThemedRefreshControl';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import { liveMeetingsService, type LiveMeetingRow, type LiveMeetingsPayload } from '@/services/liveMeetingsService';

const STATUS = {
  scheduled: { label: 'Not started', color: '#6B7280', action: 'Open' },
  live: { label: 'Live now', color: '#047857', action: 'View' },
  ended: { label: 'Ended', color: '#6B7280', action: 'View notes' },
} as const;

const STEPS = [
  'Start a review. Ira lists the stuck POs, biggest first.',
  'The purchase team and accounts join the room.',
  'Ira notes each PO. You confirm her notes after.',
];

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function LiveMeetingsScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const { membership } = useAuth() as any;
  const orgId: string | null = membership?.org_id || null;

  // Query cache (key root 'meetings' is persisted): a revisit shows the list at once, then refreshes
  // (owner 2026-11-24). Was a useState + focus fetch that started empty every time.
  const liveQ = useServerQuery<LiveMeetingsPayload>(
    ['meetings', 'live', orgId ?? ''] as any,
    () => liveMeetingsService.list(orgId as string),
    { enabled: !!orgId },
  );
  const data = liveQ.data ?? null;
  const error = liveQ.error ? (liveQ.error instanceof Error ? liveQ.error.message : 'Could not load meetings') : null;
  const [refreshing, setRefreshing] = useState(false);
  const [minDays, setMinDays] = useState('30');
  const [limit, setLimit] = useState('15');
  const [title, setTitle] = useState('');
  const [showOptions, setShowOptions] = useState(false);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    if (!orgId) return;
    await liveQ.refetch();
  }, [orgId, liveQ]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const create = async () => {
    if (!orgId || creating) return;
    setCreating(true);
    try {
      const num = (v: string, d: number) => (Number.isFinite(Number(v)) && v.trim() !== '' ? Math.round(Number(v)) : d);
      const r = await liveMeetingsService.create(orgId, { minDays: num(minDays, 30), limit: num(limit, 15), title });
      haptics.success();
      router.push({ pathname: '/meetings/live/[id]', params: { id: r.id } } as any);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not create the meeting.');
    } finally {
      setCreating(false);
    }
  };

  const open = (m: LiveMeetingRow) => router.push({ pathname: '/meetings/live/[id]', params: { id: m.id } } as any);

  const header = (
    <View style={styles.header}>
      <IconButton icon="arrow-back" accessibilityLabel="Back" onPress={() => router.back()} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.kicker, { color: colors.textTertiary }]}>MEETINGS</Text>
        <Text style={[styles.title, { color: colors.textPrimary }]}>PO reviews with Ira</Text>
      </View>
    </View>
  );

  if (!orgId) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
        {header}
        <EmptyState icon="business-outline" title="No organisation" message="Your account has no organisation, so there are no PO review meetings." />
      </SafeAreaView>
    );
  }
  if (!data && error) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
        {header}
        <ErrorState error={error} onRetry={() => void load()} />
      </SafeAreaView>
    );
  }
  if (!data) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
        {header}
        <LoadingState variant="list" />
      </SafeAreaView>
    );
  }

  const live = data.meetings.filter((m) => m.status === 'live');
  const rest = data.meetings.filter((m) => m.status !== 'live');
  const card = [styles.card, { backgroundColor: colors.surface, borderColor: colors.border }];

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
      {header}
      <ScrollView contentContainerStyle={styles.content} refreshControl={<ThemedRefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>
        <Text style={[styles.lead, { color: colors.textSecondary }]}>Meeting rooms with Ira, our agent, taking notes.</Text>

        {(error || data.note || data.setup.length > 0) && (
          <View style={[card, { borderColor: '#F59E0B' }]}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Not ready yet</Text>
            {!!error && <Text style={[styles.small, { color: colors.textSecondary }]}>· {error}</Text>}
            {!!data.note && <Text style={[styles.small, { color: colors.textSecondary }]}>· {data.note}</Text>}
            {data.setup.map((s) => (
              <Text key={s} style={[styles.small, { color: colors.textSecondary }]}>
                · {s}
              </Text>
            ))}
          </View>
        )}

        {live.map((m) => (
          <TouchableOpacity key={m.id} onPress={() => open(m)} style={[card, styles.liveRow, { borderColor: '#10B981' }]}>
            <View style={[styles.dot, { backgroundColor: '#10B981' }]} />
            <Text style={[styles.cardTitle, { color: colors.textPrimary, flex: 1 }]} numberOfLines={2}>
              {m.title}
            </Text>
            <Text style={[styles.small, { fontFamily: 'Urbanist-Bold', color: '#047857' }]}>Live · View</Text>
          </TouchableOpacity>
        ))}

        {data.provisioned && data.can_host && (
          <View style={card}>
            <View style={styles.row}>
              <Ionicons name="mic" size={18} color={colors.primary} />
              <Text style={[styles.cardTitle, { color: colors.textPrimary, flex: 1 }]}>PO approvals review</Text>
            </View>
            <Text style={[styles.small, { color: colors.textSecondary }]}>
              Ira reviews POs waiting {minDays || '30'}+ days, up to {limit || '15'}. She never approves or cancels anything herself.
            </Text>
            <TouchableOpacity onPress={() => setShowOptions((v) => !v)} style={styles.row}>
              <Ionicons name="options-outline" size={14} color={colors.textSecondary} />
              <Text style={[styles.small, { color: colors.textSecondary }]}>Options</Text>
              <Ionicons name={showOptions ? 'chevron-up' : 'chevron-down'} size={14} color={colors.textSecondary} />
            </TouchableOpacity>
            {showOptions && (
              <View style={{ gap: 8 }}>
                <View style={styles.row}>
                  <Text style={[styles.small, { color: colors.textSecondary, width: 120 }]}>Waiting at least</Text>
                  <TextInput
                    value={minDays}
                    onChangeText={setMinDays}
                    keyboardType="number-pad"
                    style={[styles.numInput, { color: colors.textPrimary, borderColor: colors.border }]}
                  />
                  <Text style={[styles.small, { color: colors.textSecondary }]}>days</Text>
                </View>
                <View style={styles.row}>
                  <Text style={[styles.small, { color: colors.textSecondary, width: 120 }]}>At most</Text>
                  <TextInput
                    value={limit}
                    onChangeText={setLimit}
                    keyboardType="number-pad"
                    style={[styles.numInput, { color: colors.textPrimary, borderColor: colors.border }]}
                  />
                  <Text style={[styles.small, { color: colors.textSecondary }]}>POs</Text>
                </View>
                <TextInput
                  value={title}
                  onChangeText={setTitle}
                  placeholder="Title (PO approvals review)"
                  placeholderTextColor={colors.textTertiary}
                  style={[styles.input, { color: colors.textPrimary, borderColor: colors.border }]}
                />
              </View>
            )}
            <TouchableOpacity
              onPress={() => void create()}
              disabled={creating}
              style={[styles.primaryBtn, { backgroundColor: colors.primaryFill, opacity: creating ? 0.6 : 1 }]}
            >
              {creating ? <ActivityIndicator color="#FFFFFF" /> : <Ionicons name="play" size={16} color="#FFFFFF" />}
              <Text style={styles.primaryText}>{creating ? 'Building agenda…' : 'Start review'}</Text>
            </TouchableOpacity>
            {STEPS.map((s, i) => (
              <View key={s} style={styles.row}>
                <View style={[styles.stepNum, { backgroundColor: colors.border }]}>
                  <Text style={[styles.stepText, { color: colors.textPrimary }]}>{i + 1}</Text>
                </View>
                <Text style={[styles.small, { color: colors.textSecondary, flex: 1 }]}>{s}</Text>
              </View>
            ))}
          </View>
        )}

        <Text style={[styles.section, { color: colors.textTertiary }]}>PAST AND UPCOMING</Text>
        {rest.length === 0 ? (
          <Text style={[styles.small, { color: colors.textSecondary, textAlign: 'center', paddingVertical: 16 }]}>
            No meetings yet.{data.can_host ? ' Start your first review above.' : ' An approver starts them.'}
          </Text>
        ) : (
          rest.map((m) => (
            <TouchableOpacity key={m.id} onPress={() => open(m)} style={card}>
              <View style={styles.row}>
                <Text style={[styles.cardTitle, { color: colors.textPrimary, flex: 1 }]} numberOfLines={2}>
                  {m.title}
                </Text>
                <Text style={[styles.badge, { color: STATUS[m.status].color, borderColor: colors.border }]}>{STATUS[m.status].label}</Text>
              </View>
              <View style={styles.row}>
                <Text style={[styles.small, { color: colors.textSecondary, flex: 1 }]}>
                  {m.items} POs · {when(m.created_at)}
                </Text>
                <Text style={[styles.small, { fontFamily: 'Urbanist-Bold', color: colors.primary }]}>{STATUS[m.status].action}</Text>
              </View>
            </TouchableOpacity>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8 },
  kicker: { fontFamily: 'Urbanist-Bold', fontSize: 10, letterSpacing: 1 },
  title: { fontFamily: 'Poppins-SemiBold', fontSize: 22 },
  content: { padding: 16, gap: 10, paddingBottom: 48 },
  lead: { fontFamily: 'Urbanist-Regular', fontSize: 14 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 8 },
  liveRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  small: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 18 },
  section: { fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 0.8, marginTop: 8 },
  badge: { fontFamily: 'Urbanist-Bold', fontSize: 11, borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  numInput: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, width: 70, fontFamily: 'Urbanist-Regular', fontSize: 14 },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontFamily: 'Urbanist-Regular', fontSize: 14 },
  primaryBtn: { flexDirection: 'row', gap: 6, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  primaryText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 14 },
  stepNum: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontFamily: 'Urbanist-Bold', fontSize: 11 },
});
