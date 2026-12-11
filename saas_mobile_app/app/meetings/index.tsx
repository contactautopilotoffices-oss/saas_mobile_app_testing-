import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  RefreshControl,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import ThemedRefreshControl from '@/components/ui/ThemedRefreshControl';
import PressableScale from '@/components/ui/PressableScale';
import { haptics } from '@/lib/haptics';
import { toast } from '@/lib/toast';
import {
  meetingAssistantService,
  MeetingListItem,
  MeetingSpace,
  MeetingStatus,
  MEETING_SPACES,
} from '@/services/meetingAssistantService';
import { meetingsWithPieces } from '@/lib/meetings/pieceStore';
import { getUploader, type UploadProgress } from '@/lib/meetings/uploader';
import { shareNotesPdf, shareNotesWord } from '@/components/meetings/exportNotes';

const EMPTY_MEETINGS: MeetingListItem[] = [];

// Web 2026-11-04: six spaces. The server decides who may open each (403 for a role without it).
const SPACES = MEETING_SPACES as Array<{ key: MeetingSpace; label: string; icon: keyof typeof Ionicons.glyphMap }>;
/** The server takes at most this many meetings per bulk download (web BULK_MAX). */
const BULK_MAX = 50;

/**
 * Owner 2026-11-13 (web PendingUploads): audio still on THIS phone from a recording that was left or cut off. Uploads
 * it in the background; shown until every piece has gone up.
 */
function PendingUploadsBanner() {
  const { colors } = useTheme();
  const router = useRouter();
  const [rows, setRows] = useState<Array<{ meetingId: string; space: MeetingSpace; title: string; pieces: number }>>([]);
  const [progress, setProgress] = useState<Record<string, UploadProgress>>({});

  const load = useCallback(() => {
    void meetingsWithPieces().then((list) => {
      setRows(list);
      for (const r of list) getUploader(r.meetingId, r.space).kick();
    });
  }, []);
  useFocusEffect(load);

  useEffect(() => {
    const offs = rows.map((r) =>
      getUploader(r.meetingId, r.space).subscribe((p) => {
        setProgress((prev) => ({ ...prev, [r.meetingId]: p }));
        if (p.state === 'done' || p.state === 'closed') load();
      })
    );
    return () => offs.forEach((off) => off());
  }, [rows, load]);

  if (!rows.length) return null;
  return (
    <View style={{ paddingHorizontal: 16, paddingBottom: 10, gap: 6 }}>
      {rows.map((r) => {
        const p = progress[r.meetingId];
        const pending = p ? p.pending : r.pieces;
        return (
          <TouchableOpacity
            key={r.meetingId}
            onPress={() => router.push({ pathname: '/meetings/[id]', params: { id: r.meetingId, space: r.space } } as any)}
            style={[styles.pendingBanner, { borderColor: '#F59E0B', backgroundColor: colors.surface }]}
          >
            <Ionicons name={p?.state === 'offline' ? 'cloud-offline-outline' : 'cloud-upload-outline'} size={18} color="#F59E0B" />
            <View style={{ flex: 1 }}>
              <Text style={[styles.pendingTitle, { color: colors.textPrimary }]} numberOfLines={1}>
                {r.title}: {pending} recording piece{pending === 1 ? '' : 's'} still on this phone
              </Text>
              <Text style={[styles.pendingSub, { color: colors.textSecondary }]}>
                {p?.state === 'offline' ? 'Waiting for signal. ' : p?.state === 'retrying' ? 'Retrying. ' : 'Uploading. '}
                Keep the app open; then open the meeting to finish it.
              </Text>
            </View>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

function formatDuration(seconds: number | null): string {
  if (!seconds) return '0:00';
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h
    ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

function formatDate(dateStr: string): string {
  const d = new Date(dateStr);
  return Number.isNaN(d.getTime())
    ? dateStr
    : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function getStatusBadge(status: MeetingStatus) {
  switch (status) {
    case 'ready':
      return { text: 'Ready', color: '#10B981', bg: 'rgba(16, 185, 129, 0.15)' };
    case 'recording':
      return { text: 'Recording', color: '#F59E0B', bg: 'rgba(245, 158, 11, 0.15)' };
    case 'uploaded':
    case 'transcribing':
      return { text: 'Transcribing', color: '#8B5CF6', bg: 'rgba(139, 92, 246, 0.15)' };
    case 'identifying':
      return { text: 'Naming Speakers', color: '#8B5CF6', bg: 'rgba(139, 92, 246, 0.15)' };
    case 'extracting':
      return { text: 'Writing Notes', color: '#3B82F6', bg: 'rgba(59, 130, 246, 0.15)' };
    case 'failed':
      return { text: 'Failed', color: '#EF4444', bg: 'rgba(239, 68, 68, 0.15)' };
    default:
      return { text: status, color: '#6B7280', bg: 'rgba(107, 114, 128, 0.15)' };
  }
}

export default function MeetingsHomeScreen() {
  const { colors, isDark } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();

  // The HR menu links to /meetings?space=hr; honour a valid space param, else Tech.
  const { space: spaceParam } = useLocalSearchParams<{ space?: string }>();
  const [activeSpace, setActiveSpace] = useState<MeetingSpace>(() =>
    SPACES.some((s) => s.key === spaceParam) ? (spaceParam as MeetingSpace) : 'tech'
  );
  const [searchQuery, setSearchQuery] = useState('');
  /** Owner 2026-11-13: "Select" mode for the bulk download (null = off) */
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [exporting, setExporting] = useState<'pdf' | 'word' | null>(null);
  const [withTranscript, setWithTranscript] = useState(false);

  const meetingsKey = ['meetings', 'list', activeSpace] as const;
  const {
    data: meetingData,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useServerQuery(meetingsKey, () => meetingAssistantService.list(activeSpace));

  const meetings = meetingData?.meetings || EMPTY_MEETINGS;
  const handleRefresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['meetings'] });
    await refetch();
  };
  const { refreshing, onRefresh } = usePullToRefresh(handleRefresh);

  const filteredMeetings = useMemo(() => {
    if (!searchQuery.trim()) return meetings;
    const q = searchQuery.toLowerCase().trim();
    return meetings.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        m.createdByName.toLowerCase().includes(q) ||
        m.meetingDate.includes(q)
    );
  }, [meetings, searchQuery]);

  const togglePick = (id: string) => {
    haptics.select();
    setPicked((prev) => {
      const next = new Set(prev ?? []);
      if (next.has(id)) next.delete(id);
      else if (next.size < BULK_MAX) next.add(id);
      return next;
    });
  };

  /** One combined PDF / Word file of the ticked meetings (web downloadPicked). Only ready meetings have notes. */
  const downloadPicked = async (kind: 'pdf' | 'word') => {
    const ids = [...(picked ?? [])];
    if (!ids.length || exporting) return;
    setExporting(kind);
    try {
      const { items } = await meetingAssistantService.bulk(activeSpace, ids);
      if (!items.length) {
        toast.info('Nothing to download', 'Only meetings with ready notes can be downloaded.');
        return;
      }
      const input = items.map((it) => ({ ...it, includeTranscript: withTranscript }));
      if (kind === 'pdf') await shareNotesPdf(input);
      else await shareNotesWord(input);
      if (items.length < ids.length) toast.info(`${ids.length - items.length} meeting(s) left out`, 'Their notes are not ready.');
      setPicked(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not download the notes.');
    } finally {
      setExporting(null);
    }
  };

  const renderItem = ({ item }: { item: MeetingListItem }) => {
    const badge = getStatusBadge(item.status);
    const selecting = picked !== null;
    const isPicked = !!picked?.has(item.id);
    return (
      <PressableScale
        onPress={() => {
          if (selecting) {
            if (item.status === 'ready') togglePick(item.id);
            return;
          }
          haptics.select();
          router.push({
            pathname: '/meetings/[id]',
            params: { id: item.id, space: activeSpace },
          } as any);
        }}
        style={[
          styles.card,
          {
            backgroundColor: isDark ? colors.surface : '#FFFFFF',
            borderColor: isDark ? colors.border : '#E5E7EB',
          },
        ]}
      >
        <View style={styles.cardHeader}>
          {selecting && (
            <Ionicons
              name={isPicked ? 'checkbox' : 'square-outline'}
              size={20}
              color={item.status === 'ready' ? colors.primary : colors.border}
              style={{ marginRight: 8, marginTop: 2 }}
            />
          )}
          <View style={styles.titleWrapper}>
            <Text style={[styles.title, { color: colors.textPrimary }]} numberOfLines={2}>
              {item.title}
            </Text>
            {item.confidential && (
              <View style={styles.confidentialBadge}>
                <Ionicons name="lock-closed" size={12} color="#F59E0B" />
                <Text style={styles.confidentialText}>Confidential</Text>
              </View>
            )}
          </View>
          <View style={[styles.statusBadge, { backgroundColor: badge.bg }]}>
            <Text style={[styles.statusText, { color: badge.color }]}>{badge.text}</Text>
          </View>
        </View>

        <View style={styles.metaRow}>
          <View style={styles.metaItem}>
            <Ionicons name="calendar-outline" size={14} color={colors.textSecondary} />
            <Text style={[styles.metaText, { color: colors.textSecondary }]}>
              {formatDate(item.meetingDate)}
            </Text>
          </View>

          {item.durationSeconds !== null && item.durationSeconds > 0 && (
            <View style={styles.metaItem}>
              <Ionicons name="time-outline" size={14} color={colors.textSecondary} />
              <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                {formatDuration(item.durationSeconds)}
              </Text>
            </View>
          )}

          <View style={styles.metaItem}>
            <Ionicons name="people-outline" size={14} color={colors.textSecondary} />
            <Text style={[styles.metaText, { color: colors.textSecondary }]}>
              {item.peopleCount} present
            </Text>
          </View>
        </View>

        <View style={styles.cardFooter}>
          <Text style={[styles.createdText, { color: colors.textSecondary }]}>
            By {item.mine ? 'You' : item.createdByName}
          </Text>

          {item.tasks.total > 0 && (
            <View style={styles.taskBadge}>
              <Ionicons name="checkbox-outline" size={13} color="#3B82F6" />
              <Text style={styles.taskBadgeText}>
                {item.tasks.sent}/{item.tasks.total} tasks sent
              </Text>
            </View>
          )}
        </View>
      </PressableScale>
    );
  };

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={[styles.iconButton, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)' }]}
        >
          <Ionicons name="arrow-back" size={20} color={colors.textPrimary} />
        </TouchableOpacity>
        <View style={styles.headerTextWrapper}>
          <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Meeting Assistant</Text>
          <Text style={[styles.headerSubtitle, { color: colors.textSecondary }]}>
            AI notes & task extractor
          </Text>
        </View>
        <TouchableOpacity
          onPress={() => router.push('/meetings/voice' as any)}
          style={[styles.iconButton, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)' }]}
          accessibilityLabel="My voice"
        >
          <Ionicons name="mic-circle-outline" size={20} color={colors.textPrimary} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => router.push('/meetings/live' as any)}
          style={[styles.iconButton, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)' }]}
          accessibilityLabel="PO review meetings with Ira"
        >
          <Ionicons name="radio-outline" size={20} color={colors.textPrimary} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => {
            haptics.select();
            router.push({
              pathname: '/meetings/new',
              params: { space: activeSpace },
            } as any);
          }}
          style={styles.newButton}
        >
          <Ionicons name="add" size={20} color="#FFFFFF" />
          <Text style={styles.newButtonText}>New</Text>
        </TouchableOpacity>
      </View>

      {/* Space Selector Pills */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={styles.spaceRow}>
        {SPACES.map((space) => {
          const isSelected = activeSpace === space.key;
          return (
            <TouchableOpacity
              key={space.key}
              onPress={() => {
                haptics.select();
                setActiveSpace(space.key);
              }}
              style={[
                styles.spacePill,
                isSelected
                  ? { backgroundColor: colors.primary }
                  : {
                      backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#F3F4F6',
                      borderColor: isDark ? colors.border : '#E5E7EB',
                      borderWidth: 1,
                    },
              ]}
            >
              <Ionicons
                name={space.icon}
                size={14}
                color={isSelected ? '#FFFFFF' : colors.textSecondary}
              />
              <Text
                style={[
                  styles.spacePillText,
                  { color: isSelected ? '#FFFFFF' : colors.textPrimary },
                ]}
              >
                {space.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      <PendingUploadsBanner />

      {/* Owner 2026-11-13: tick several ready meetings and download their notes as ONE file */}
      <View style={styles.selectBar}>
        {picked === null ? (
          <TouchableOpacity onPress={() => setPicked(new Set())} accessibilityLabel="Select meetings to download">
            <Text style={[styles.selectLink, { color: colors.primary }]}>Select to download notes</Text>
          </TouchableOpacity>
        ) : (
          <>
            <Text style={[styles.selectCount, { color: colors.textPrimary }]}>{picked.size} selected</Text>
            <TouchableOpacity onPress={() => setWithTranscript((v) => !v)} style={styles.selectToggle}>
              <Ionicons name={withTranscript ? 'checkbox' : 'square-outline'} size={16} color={colors.primary} />
              <Text style={[styles.selectSmall, { color: colors.textSecondary }]}>Transcript</Text>
            </TouchableOpacity>
            <TouchableOpacity
              disabled={!picked.size || !!exporting}
              onPress={() => void downloadPicked('pdf')}
              style={[styles.selectBtn, { borderColor: colors.border, opacity: picked.size ? 1 : 0.4 }]}
            >
              {exporting === 'pdf' ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Text style={[styles.selectBtnText, { color: colors.textPrimary }]}>PDF</Text>
              )}
            </TouchableOpacity>
            <TouchableOpacity
              disabled={!picked.size || !!exporting}
              onPress={() => void downloadPicked('word')}
              style={[styles.selectBtn, { borderColor: colors.border, opacity: picked.size ? 1 : 0.4 }]}
            >
              {exporting === 'word' ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Text style={[styles.selectBtnText, { color: colors.textPrimary }]}>Word</Text>
              )}
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setPicked(null)} accessibilityLabel="Stop selecting">
              <Ionicons name="close" size={20} color={colors.textSecondary} />
            </TouchableOpacity>
          </>
        )}
      </View>

      {/* Search Input */}
      <View style={styles.searchContainer}>
        <View
          style={[
            styles.searchBox,
            {
              backgroundColor: isDark ? colors.surface : '#FFFFFF',
              borderColor: isDark ? colors.border : '#E5E7EB',
            },
          ]}
        >
          <Ionicons name="search-outline" size={18} color={colors.textSecondary} />
          <TextInput
            placeholder="Search meetings by title or attendees..."
            placeholderTextColor={colors.textSecondary}
            value={searchQuery}
            onChangeText={setSearchQuery}
            style={[styles.searchInput, { color: colors.textPrimary }]}
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')}>
              <Ionicons name="close-circle" size={16} color={colors.textSecondary} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Content */}
      {isLoading && meetings.length === 0 ? (
        <LoadingState variant="list" />
      ) : isError && meetings.length === 0 ? (
        <ErrorState
          error={error instanceof Error ? error.message : 'Could not load meetings'}
          onRetry={handleRefresh}
        />
      ) : filteredMeetings.length === 0 ? (
        <EmptyState
          icon="mic-outline"
          title="No Meetings Found"
          message={
            searchQuery
              ? 'No meetings match your search query'
              : `No meetings recorded yet in the ${activeSpace.toUpperCase()} space`
          }
          actionLabel="Start a Meeting"
          onAction={() =>
            router.push({
              pathname: '/meetings/new',
              params: { space: activeSpace },
            } as any)
          }
        />
      ) : (
        <FlatList
          data={filteredMeetings}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <ThemedRefreshControl
              refreshing={refreshing || isFetching}
              onRefresh={onRefresh}
            />
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  iconButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  headerTextWrapper: {
    flex: 1,
  },
  headerTitle: {
    fontFamily: 'Poppins-SemiBold', fontSize: 20,
    letterSpacing: -0.3,
  },
  headerSubtitle: {
    fontFamily: 'Urbanist-Regular', fontSize: 12,
    marginTop: 2,
  },
  newButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#3B82F6',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    gap: 4,
  },
  newButtonText: {
    color: '#FFFFFF',
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
  },
  spaceRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingBottom: 10,
    gap: 8,
  },
  pendingBanner: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 12, padding: 12 },
  pendingTitle: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  pendingSub: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 2 },
  selectBar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 8, minHeight: 32 },
  selectLink: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  selectCount: { fontFamily: 'Urbanist-Bold', fontSize: 13, marginRight: 'auto' },
  selectToggle: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  selectSmall: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  selectBtn: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, height: 32, alignItems: 'center', justifyContent: 'center' },
  selectBtnText: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  spacePill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 16,
    gap: 6,
  },
  spacePillText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
  },
  searchContainer: {
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 42,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontFamily: 'Urbanist-Regular', fontSize: 14,
  },
  listContent: {
    padding: 16,
    gap: 12,
  },
  card: {
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 10,
  },
  titleWrapper: {
    flex: 1,
    marginRight: 8,
  },
  title: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 16,
    lineHeight: 22,
  },
  confidentialBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
  },
  confidentialText: {
    color: '#F59E0B',
    fontFamily: 'Urbanist-Medium', fontSize: 11,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  statusText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 11,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginBottom: 12,
  },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  metaText: {
    fontFamily: 'Urbanist-Regular', fontSize: 12,
  },
  cardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(150, 150, 150, 0.15)',
  },
  createdText: {
    fontFamily: 'Urbanist-Regular', fontSize: 11,
  },
  taskBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(59, 130, 246, 0.1)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    gap: 4,
  },
  taskBadgeText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 11,
    color: '#3B82F6',
  },
});
