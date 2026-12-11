/**
 * Notes Tracker (/hr/notes) — port of web HRNotesTrackerTab (H-T2).
 *
 * The last 200 comments of the org (server: HR / org super admin; confidential & anonymous tickets only for
 * super admin / director / handlers; anonymous senders masked). Grouped by ticket, newest activity first.
 * Type / scope / search filters are client-side like web; "Include submitter replies" refetches.
 */
import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, FlatList, TextInput, ScrollView, Switch } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { EmptyState, ErrorState, LoadingState, NoSearchResults } from '@/components/ui/StateViews';
import ThemedRefreshControl from '@/components/ui/ThemedRefreshControl';
import PressableScale from '@/components/ui/PressableScale';
import IconButton from '@/components/ui/IconButton';
import HRHeaderMenuButton, { hrBackOrHome } from '@/components/hr/HRHeaderMenuButton';
import { haptics } from '@/lib/haptics';
import { hrErrorMessage } from '@/services/hrService';
import { hrDirectoryService, type HRNote, type HRNoteType } from '@/services/hrDirectoryService';
import { HRStatusChip, HRTypeBadge, Initials, formatHrDate, useTone } from '@/components/hr/hrUi';

type Scope = 'all' | 'mine';

interface TicketGroup {
  ticket_id: string;
  ticket_number: string;
  ticket_subject: string;
  ticket_type: string;
  ticket_status: string;
  ticket_level: number;
  ticket_category: string;
  is_confidential: boolean;
  is_anonymous: boolean;
  submitter_name: string;
  submitter_department: string;
  submitter_location: string;
  notes: HRNote[];
  last_activity_at: string;
}

const EMPTY: HRNote[] = [];

function relativeTime(iso: string): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const minutes = Math.floor((Date.now() - t) / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export default function HRNotesTrackerScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const internalTone = useTone('amber');

  const [includeSubmitter, setIncludeSubmitter] = useState(false);
  const [typeFilter, setTypeFilter] = useState<HRNoteType>('all');
  const [scope, setScope] = useState<Scope>('all');
  const [search, setSearch] = useState('');

  const { data, isLoading, isError, error, refetch, isFetching } = useServerQuery(
    ['hr', 'admin', 'notes', includeSubmitter ? '1' : '0'],
    () => hrDirectoryService.getNotes({ includeSubmitter }),
    { staleTime: 30_000 }
  );
  const pull = usePullToRefresh(refetch);
  const notes = data?.data ?? EMPTY;

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    return notes.filter((n) => {
      if (typeFilter === 'internal' && !n.is_internal) return false;
      if (typeFilter === 'public' && n.is_internal) return false;
      if (scope === 'mine' && !n.is_mine) return false;
      if (!q) return true;
      return [n.content, n.ticket_number, n.ticket_subject, n.author_name, n.submitter_name, n.ticket_category].some((v) =>
        String(v || '').toLowerCase().includes(q)
      );
    });
  }, [notes, typeFilter, scope, search]);

  const groups = useMemo(() => {
    const map = new Map<string, TicketGroup>();
    for (const n of filtered) {
      let g = map.get(n.ticket_id);
      if (!g) {
        g = {
          ticket_id: n.ticket_id,
          ticket_number: n.ticket_number,
          ticket_subject: n.ticket_subject,
          ticket_type: n.ticket_type,
          ticket_status: n.ticket_status,
          ticket_level: n.ticket_level,
          ticket_category: n.ticket_category,
          is_confidential: n.is_confidential,
          is_anonymous: n.is_anonymous,
          submitter_name: n.submitter_name,
          submitter_department: n.submitter_department,
          submitter_location: n.submitter_location,
          notes: [],
          last_activity_at: n.created_at,
        };
        map.set(n.ticket_id, g);
      }
      g.notes.push(n);
      if (new Date(n.created_at).getTime() > new Date(g.last_activity_at).getTime()) g.last_activity_at = n.created_at;
    }
    const list = [...map.values()];
    list.sort((a, b) => new Date(b.last_activity_at).getTime() - new Date(a.last_activity_at).getTime());
    list.forEach((g) => g.notes.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()));
    return list;
  }, [filtered]);

  const stats = useMemo(
    () => ({
      total: filtered.length,
      internal: filtered.filter((n) => n.is_internal).length,
      public: filtered.filter((n) => !n.is_internal).length,
      tickets: groups.length,
    }),
    [filtered, groups]
  );

  const openTicket = useCallback((id: string) => router.push(`/hr/${id}` as never), [router]);

  const chip = (active: boolean, label: string, onPress: () => void) => (
    <PressableScale
      key={label}
      haptic="select"
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={[styles.chip, { borderColor: active ? colors.primaryFill : colors.border, backgroundColor: active ? colors.primaryFill : 'transparent' }]}
    >
      <Text style={[styles.chipText, { color: active ? '#FFFFFF' : colors.textSecondary }]}>{label}</Text>
    </PressableScale>
  );

  const stat = (label: string, value: number) => (
    <View key={label} style={[styles.stat, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Text style={[styles.statValue, { color: colors.textPrimary }]}>{value}</Text>
      <Text style={[styles.statLabel, { color: colors.textSecondary }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );

  const renderGroup = ({ item: g }: { item: TicketGroup }) => (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <PressableScale
        onPress={() => openTicket(g.ticket_id)}
        scaleTo={0.99}
        accessibilityRole="button"
        accessibilityLabel={`Open ticket ${g.ticket_number}`}
        style={{ gap: 6 }}
      >
        <View style={styles.rowBetween}>
          <Text style={[styles.ticketNum, { color: colors.primary }]} numberOfLines={1}>
            #{g.ticket_number}
          </Text>
          <Text style={[styles.small, { color: colors.textTertiary }]}>{relativeTime(g.last_activity_at)}</Text>
        </View>
        <Text style={[styles.subject, { color: colors.textPrimary }]} numberOfLines={2}>
          {g.ticket_subject}
        </Text>
        <View style={styles.pills}>
          <HRTypeBadge type={g.ticket_type} />
          <HRStatusChip status={g.ticket_status} level={g.ticket_level} />
          <Text style={[styles.small, { color: colors.textSecondary }]}>L{g.ticket_level || 1}</Text>
        </View>
        <Text style={[styles.small, { color: colors.textSecondary }]} numberOfLines={1}>
          {g.ticket_category} · {g.submitter_name}
          {g.submitter_department ? ` · ${g.submitter_department}` : ''}
        </Text>
      </PressableScale>

      <View style={{ gap: 8 }}>
        {g.notes.map((n) => (
          <View
            key={n.id}
            style={[
              styles.note,
              n.is_internal
                ? { backgroundColor: internalTone.bg, borderColor: internalTone.bg }
                : { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
            ]}
          >
            <View style={styles.noteHead}>
              <Initials name={n.author_name} size={26} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.author, { color: colors.textPrimary }]} numberOfLines={1}>
                  {n.author_name}
                </Text>
                <Text style={[styles.small, { color: colors.textSecondary }]} numberOfLines={1}>
                  {n.author_role}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 2 }}>
                <View style={styles.kind}>
                  <Ionicons
                    name={n.is_internal ? 'lock-closed' : 'chatbubble-outline'}
                    size={11}
                    color={n.is_internal ? internalTone.fg : colors.textTertiary}
                  />
                  <Text style={[styles.kindText, { color: n.is_internal ? internalTone.fg : colors.textTertiary }]}>
                    {n.is_internal ? 'Internal note' : 'Public reply'}
                  </Text>
                </View>
                <Text style={[styles.small, { color: colors.textTertiary }]} accessibilityLabel={formatHrDate(n.created_at)}>
                  {relativeTime(n.created_at)}
                </Text>
              </View>
            </View>
            <Text style={[styles.content, { color: colors.textPrimary }]}>{n.content}</Text>
            {n.attachment_urls.length ? (
              <Text style={[styles.small, { color: colors.textSecondary }]}>
                {n.attachment_urls.length} attachment{n.attachment_urls.length === 1 ? '' : 's'}
              </Text>
            ) : null}
          </View>
        ))}
      </View>

      <PressableScale
        onPress={() => openTicket(g.ticket_id)}
        accessibilityRole="button"
        accessibilityLabel={`Open ticket ${g.ticket_number}`}
        style={[styles.openBtn, { borderColor: colors.border }]}
      >
        <Text style={[styles.openText, { color: colors.primary }]}>Open ticket</Text>
        <Ionicons name="arrow-forward" size={14} color={colors.primary} />
      </PressableScale>
    </View>
  );

  const header = (
    <View style={{ gap: 10, marginBottom: 4 }}>
      <View style={styles.stats}>
        {stat('Notes', stats.total)}
        {stat('Internal', stats.internal)}
        {stat('Public', stats.public)}
        {stat('Tickets', stats.tickets)}
      </View>

      <View style={[styles.searchBox, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Ionicons name="search" size={18} color={colors.textTertiary} />
        <TextInput
          placeholder="Search notes, ticket, author…"
          placeholderTextColor={colors.textTertiary}
          value={search}
          onChangeText={setSearch}
          style={[styles.searchInput, { color: colors.textPrimary }]}
          accessibilityLabel="Search notes"
        />
        {search ? (
          <IconButton icon="close-circle" size={18} color={colors.textTertiary} accessibilityLabel="Clear search" onPress={() => setSearch('')} />
        ) : null}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {chip(typeFilter === 'all', 'All', () => setTypeFilter('all'))}
        {chip(typeFilter === 'internal', 'Internal notes', () => setTypeFilter('internal'))}
        {chip(typeFilter === 'public', 'Public replies', () => setTypeFilter('public'))}
        <View style={[styles.divider, { backgroundColor: colors.border }]} />
        {chip(scope === 'all', 'Everyone', () => setScope('all'))}
        {chip(scope === 'mine', 'My notes', () => setScope('mine'))}
      </ScrollView>

      <View style={[styles.toggleRow, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.toggleTitle, { color: colors.textPrimary }]}>Include submitter replies</Text>
          <Text style={[styles.small, { color: colors.textSecondary }]}>Show the employee's own public replies too</Text>
        </View>
        <Switch
          value={includeSubmitter}
          onValueChange={(v) => {
            haptics.select();
            setIncludeSubmitter(v);
          }}
          trackColor={{ true: colors.primaryFill, false: colors.border }}
          thumbColor="#FFFFFF"
          accessibilityLabel="Include submitter replies"
        />
      </View>
    </View>
  );

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <IconButton icon="arrow-back" accessibilityLabel="Back" onPress={() => hrBackOrHome(router)} color={colors.textPrimary} />
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Notes Tracker</Text>
        <HRHeaderMenuButton />
      </View>

      {isLoading && !data ? (
        <View style={{ padding: 16 }}>
          <LoadingState variant="cards" count={4} />
        </View>
      ) : isError && !data ? (
        <ErrorState message={hrErrorMessage(error, 'Could not load the notes ledger.')} onRetry={() => refetch()} retrying={isFetching} />
      ) : (
        <FlatList
          data={groups}
          keyExtractor={(g) => g.ticket_id}
          renderItem={renderGroup}
          ListHeaderComponent={header}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          refreshControl={<ThemedRefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
          ListEmptyComponent={
            search ? (
              <NoSearchResults query={search} onClear={() => setSearch('')} />
            ) : (
              <EmptyState
                icon="document-text-outline"
                title="No notes yet"
                message={
                  typeFilter !== 'all' || scope !== 'all'
                    ? 'No notes match these filters.'
                    : 'Internal notes and replies on HR tickets will appear here.'
                }
                compact
              />
            )
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  headerTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 18, flex: 1, marginLeft: 4 },
  list: { padding: 16, paddingBottom: 40, gap: 12, flexGrow: 1 },
  stats: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, borderWidth: 1, borderRadius: 12, paddingVertical: 10, alignItems: 'center' },
  statValue: { fontFamily: 'Poppins-SemiBold', fontSize: 18 },
  statLabel: { fontFamily: 'Urbanist-SemiBold', fontSize: 11 },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, height: 44 },
  searchInput: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 14 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 18, borderWidth: 1 },
  chipText: { fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
  divider: { width: 1, marginVertical: 4 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 12, padding: 12 },
  toggleTitle: { fontFamily: 'Urbanist-SemiBold', fontSize: 14 },
  card: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 10 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  ticketNum: { fontFamily: 'Urbanist-Bold', fontSize: 12, flexShrink: 1 },
  subject: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  pills: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  small: { fontFamily: 'Urbanist-Regular', fontSize: 11 },
  note: { borderWidth: 1, borderRadius: 12, padding: 10, gap: 6 },
  noteHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  author: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  kind: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  kindText: { fontFamily: 'Urbanist-Bold', fontSize: 10 },
  content: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 19 },
  openBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
  },
  openText: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
});
