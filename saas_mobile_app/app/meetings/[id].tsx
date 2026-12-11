import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  TextInput,
  Modal,
  FlatList,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import { haptics } from '@/lib/haptics';
import {
  meetingAssistantService,
  MeetingDetailResponse,
  MeetingSpace,
  MeetingTask,
  TranscriptLine,
  PROCESSING_STATUSES,
  isMeetingSpace,
} from '@/services/meetingAssistantService';
import MeetingStatusPanel from '@/components/meetings/MeetingStatusPanel';
import { LoadingState } from '@/components/ui/StateViews';

type ActiveTab = 'summary' | 'tasks' | 'transcript';

function formatClock(seconds: number | null): string {
  if (!seconds) return '00:00';
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h
    ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export default function MeetingDetailScreen() {
  const { colors, isDark } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ id: string; space?: string }>();

  const meetingId = params.id as string;
  const space: MeetingSpace = isMeetingSpace(params.space) ? params.space : 'tech';

  const [activeTab, setActiveTab] = useState<ActiveTab>('summary');
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [sendingTasks, setSendingTasks] = useState(false);
  const [sendingNotes, setSendingNotes] = useState(false);
  const [transcriptSearch, setTranscriptSearch] = useState('');

  // Editing Task Modal
  const [editingTask, setEditingTask] = useState<MeetingTask | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editOwnerId, setEditOwnerId] = useState<string | null>(null);
  const [savingTask, setSavingTask] = useState(false);

  // Rename Meeting Modal
  const [renameVisible, setRenameVisible] = useState(false);
  const [newTitle, setNewTitle] = useState('');

  // Cached server query - loads immediately from persistent storage
  const meetingQueryKey = ['meetings', 'detail', meetingId, space] as const;
  const {
    data,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useServerQuery(meetingQueryKey, () => meetingAssistantService.get(meetingId, space));

  useEffect(() => {
    if (data?.meeting?.title && !newTitle) {
      setNewTitle(data.meeting.title);
    }
  }, [data?.meeting?.title]);

  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Real-time polling while status is transcribing or extracting
  useEffect(() => {
    if (data && PROCESSING_STATUSES.includes(data.meeting.status)) {
      pollIntervalRef.current = setInterval(() => {
        refetch();
      }, 3500);
    } else {
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
    }

    return () => {
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
    };
  }, [data?.meeting.status]);

  const meeting = data?.meeting;
  const tasks = data?.tasks || [];
  const people = data?.people || [];

  const draftTasks = useMemo(() => tasks.filter((t) => t.status === 'draft'), [tasks]);

  const toggleSelectTask = (id: string) => {
    haptics.select();
    setSelectedTaskIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const selectAllDrafts = () => {
    haptics.select();
    if (selectedTaskIds.length === draftTasks.length) {
      setSelectedTaskIds([]);
    } else {
      setSelectedTaskIds(draftTasks.map((t) => t.id));
    }
  };

  const handleSendTasks = async (taskIdsToSend?: string[]) => {
    const ids = taskIdsToSend || selectedTaskIds;
    if (!ids.length) {
      Alert.alert('No Tasks Selected', 'Please select draft tasks to send to Task Manager.');
      return;
    }

    try {
      setSendingTasks(true);
      haptics.tap();
      const res = await meetingAssistantService.sendTasks(meetingId, ids, 'autopilot', space);
      haptics.success();
      Alert.alert(
        'Tasks Dispatched',
        `Successfully created ${res.sent.length} task(s) in Task Manager.${
          res.skipped.length ? `\n${res.skipped.length} task(s) skipped.` : ''
        }`
      );
      setSelectedTaskIds([]);
      await queryClient.invalidateQueries({ queryKey: ['meetings'] });
      await refetch();
    } catch (err) {
      Alert.alert('Error Sending Tasks', err instanceof Error ? err.message : 'Failed to send tasks');
    } finally {
      setSendingTasks(false);
    }
  };

  const handleSendWhatsAppNotes = async () => {
    Alert.alert(
      'Send Notes via WhatsApp?',
      'Meeting summary and personal task lists will be messaged to all team members present.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Send on WhatsApp',
          onPress: async () => {
            try {
              setSendingNotes(true);
              haptics.tap();
              const res = await meetingAssistantService.sendNotes(meetingId, space);
              haptics.success();
              Alert.alert('Notes Sent', `WhatsApp delivered to ${res.sent} attendee(s).`);
              await queryClient.invalidateQueries({ queryKey: ['meetings'] });
              await refetch();
            } catch (err) {
              Alert.alert('Error', err instanceof Error ? err.message : 'Could not send WhatsApp notes.');
            } finally {
              setSendingNotes(false);
            }
          },
        },
      ]
    );
  };

  const handleSaveTask = async () => {
    if (!editingTask) return;
    try {
      setSavingTask(true);
      haptics.tap();
      await meetingAssistantService.updateTask(
        meetingId,
        {
          taskId: editingTask.id,
          title: editTitle.trim(),
          note: editNote.trim(),
          ownerUserIds: editOwnerId ? [editOwnerId] : [],
        },
        space
      );
      setEditingTask(null);
      await queryClient.invalidateQueries({ queryKey: ['meetings'] });
      await refetch();
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Could not update task');
    } finally {
      setSavingTask(false);
    }
  };

  const handleSaveRename = async () => {
    if (!newTitle.trim()) return;
    try {
      haptics.tap();
      await meetingAssistantService.rename(meetingId, newTitle.trim(), space);
      setRenameVisible(false);
      await queryClient.invalidateQueries({ queryKey: ['meetings'] });
      await refetch();
    } catch (err) {
      Alert.alert('Error', 'Could not rename meeting');
    }
  };

  const handleDiscardMeeting = () => {
    Alert.alert(
      'Delete Meeting?',
      'This will delete the meeting notes, transcript, and audio. Tasks already sent to people will stay.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              haptics.tap();
              await meetingAssistantService.discard(meetingId, space);
              await queryClient.invalidateQueries({ queryKey: ['meetings'] });
              router.back();
            } catch (err) {
              Alert.alert('Error', 'Could not delete meeting.');
            }
          },
        },
      ]
    );
  };

  const filteredTranscript = useMemo(() => {
    const list = meeting?.transcript || [];
    if (!transcriptSearch.trim()) return list;
    const q = transcriptSearch.toLowerCase().trim();
    return list.filter(
      (line) =>
        line.text.toLowerCase().includes(q) ||
        (line.speaker && line.speaker.toLowerCase().includes(q))
    );
  }, [meeting?.transcript, transcriptSearch]);

  if (isLoading && !data) {
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]}>
        <LoadingState variant="detail" />
      </SafeAreaView>
    );
  }

  if (isError && !data) {
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]}>
        <View style={styles.centerBox}>
          <Text style={[styles.errorText, { color: colors.textPrimary }]}>
            {error instanceof Error ? error.message : 'Could not load meeting'}
          </Text>
          <TouchableOpacity onPress={() => refetch()} style={styles.backButton}>
            <Text style={{ fontFamily: 'Urbanist-SemiBold', color: '#FFFFFF' }}>Retry</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  if (!meeting) {
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]}>
        <View style={styles.centerBox}>
          <Text style={[styles.errorText, { color: colors.textPrimary }]}>Meeting not found</Text>
          <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
            <Text style={{ fontFamily: 'Urbanist-SemiBold', color: '#FFFFFF' }}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const isProcessing = PROCESSING_STATUSES.includes(meeting.status);

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.iconBtn}>
          <Ionicons name="arrow-back" size={20} color={colors.textPrimary} />
        </TouchableOpacity>
        <View style={styles.headerTitleWrap}>
          <Text style={[styles.headerTitle, { color: colors.textPrimary }]} numberOfLines={1}>
            {meeting.title}
          </Text>
          <Text style={[styles.headerSub, { color: colors.textSecondary }]}>
            {meeting.meetingDate} • {formatClock(meeting.durationSeconds)}
          </Text>
        </View>

        <TouchableOpacity onPress={() => setRenameVisible(true)} style={styles.iconBtn}>
          <Ionicons name="pencil-outline" size={18} color={colors.textPrimary} />
        </TouchableOpacity>
        <TouchableOpacity onPress={handleDiscardMeeting} style={styles.iconBtn}>
          <Ionicons name="trash-outline" size={18} color="#EF4444" />
        </TouchableOpacity>
      </View>

      {/* Live Processing Banner */}
      {isProcessing && (
        <View style={styles.processingBanner}>
          <ActivityIndicator size="small" color="#FFFFFF" />
          <View style={{ flex: 1 }}>
            <Text style={styles.processingTitle}>
              {meeting.status === 'transcribing' || meeting.status === 'uploaded'
                ? 'Turning speech into text with Sarvam / Whisper AI...'
                : meeting.status === 'identifying'
                ? 'Recognising who spoke from the voices people set up...'
                : 'Writing notes & draft action items with Claude AI...'}
            </Text>
            <Text style={styles.processingSubtitle}>Live updating automatically</Text>
          </View>
        </View>
      )}

      {/* Tabs */}
      <View style={[styles.tabBar, { borderBottomColor: isDark ? colors.border : '#E5E7EB' }]}>
        <TouchableOpacity
          onPress={() => setActiveTab('summary')}
          style={[styles.tabItem, activeTab === 'summary' && { borderBottomColor: colors.primary, borderBottomWidth: 2 }]}
        >
          <Text style={[styles.tabText, { color: activeTab === 'summary' ? colors.primary : colors.textSecondary }]}>
            Notes & Summary
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setActiveTab('tasks')}
          style={[styles.tabItem, activeTab === 'tasks' && { borderBottomColor: colors.primary, borderBottomWidth: 2 }]}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={[styles.tabText, { color: activeTab === 'tasks' ? colors.primary : colors.textSecondary }]}>
              Action Items
            </Text>
            {tasks.length > 0 && (
              <View style={styles.badgeCount}>
                <Text style={styles.badgeCountText}>{tasks.length}</Text>
              </View>
            )}
          </View>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setActiveTab('transcript')}
          style={[styles.tabItem, activeTab === 'transcript' && { borderBottomColor: colors.primary, borderBottomWidth: 2 }]}
        >
          <Text style={[styles.tabText, { color: activeTab === 'transcript' ? colors.primary : colors.textSecondary }]}>
            Transcript
          </Text>
        </TouchableOpacity>
      </View>

      {/* Tab Content */}
      <ScrollView contentContainerStyle={styles.contentWrap} showsVerticalScrollIndicator={false}>
        {activeTab === 'summary' && (
          <>
            {/* Parity 2026-11-17 (web #209): continue recording, retry, recording gaps, speakers, people, download */}
            {data && <MeetingStatusPanel data={data} space={space} onChanged={refetch} />}

            {/* Quick Actions Bar */}
            <View style={styles.actionPillsRow}>
              <TouchableOpacity
                onPress={handleSendWhatsAppNotes}
                disabled={sendingNotes || isProcessing}
                style={[styles.actionPillBtn, { backgroundColor: '#10B981' }]}
              >
                {sendingNotes ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Ionicons name="logo-whatsapp" size={16} color="#FFFFFF" />
                    <Text style={styles.actionPillText}>Send WhatsApp Notes</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>

            {/* Executive Summary */}
            <View
              style={[
                styles.sectionCard,
                {
                  backgroundColor: isDark ? colors.surface : '#FFFFFF',
                  borderColor: isDark ? colors.border : '#E5E7EB',
                },
              ]}
            >
              <View style={styles.cardHeaderRow}>
                <Ionicons name="sparkles" size={16} color="#8B5CF6" />
                <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Executive Summary</Text>
              </View>
              <Text style={[styles.cardBodyText, { color: colors.textPrimary }]}>
                {meeting.summary?.summary || 'Generating summary from transcript...'}
              </Text>
            </View>

            {/* Key Decisions */}
            {meeting.summary?.decisions && meeting.summary.decisions.length > 0 && (
              <View
                style={[
                  styles.sectionCard,
                  {
                    backgroundColor: isDark ? colors.surface : '#FFFFFF',
                    borderColor: isDark ? colors.border : '#E5E7EB',
                  },
                ]}
              >
                <View style={styles.cardHeaderRow}>
                  <Ionicons name="checkmark-circle" size={16} color="#10B981" />
                  <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Key Decisions Agreed</Text>
                </View>
                {meeting.summary.decisions.map((dec, idx) => (
                  <View key={idx} style={styles.bulletRow}>
                    <Ionicons name="checkmark" size={15} color="#10B981" style={{ marginTop: 2 }} />
                    <Text style={[styles.bulletText, { color: colors.textPrimary }]}>{dec}</Text>
                  </View>
                ))}
              </View>
            )}

            {/* Open Questions */}
            {meeting.summary?.openQuestions && meeting.summary.openQuestions.length > 0 && (
              <View
                style={[
                  styles.sectionCard,
                  {
                    backgroundColor: isDark ? colors.surface : '#FFFFFF',
                    borderColor: isDark ? colors.border : '#E5E7EB',
                  },
                ]}
              >
                <View style={styles.cardHeaderRow}>
                  <Ionicons name="help-circle" size={16} color="#F59E0B" />
                  <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Open Questions & Next Steps</Text>
                </View>
                {meeting.summary.openQuestions.map((q, idx) => (
                  <View key={idx} style={styles.bulletRow}>
                    <Ionicons name="alert-circle-outline" size={15} color="#F59E0B" style={{ marginTop: 2 }} />
                    <Text style={[styles.bulletText, { color: colors.textPrimary }]}>{q}</Text>
                  </View>
                ))}
              </View>
            )}

            {/* Discussion Notes by Topic */}
            {meeting.summary?.notes && meeting.summary.notes.length > 0 && (
              <View style={{ gap: 10 }}>
                <Text style={[styles.groupHeading, { color: colors.textSecondary }]}>
                  DISCUSSION TOPICS
                </Text>
                {meeting.summary.notes.map((noteItem, idx) => (
                  <View
                    key={idx}
                    style={[
                      styles.sectionCard,
                      {
                        backgroundColor: isDark ? colors.surface : '#FFFFFF',
                        borderColor: isDark ? colors.border : '#E5E7EB',
                      },
                    ]}
                  >
                    <Text style={[styles.topicTitle, { color: colors.textPrimary }]}>{noteItem.topic}</Text>
                    {noteItem.points.map((pt, pIdx) => (
                      <View key={pIdx} style={styles.bulletRow}>
                        <Text style={{ color: colors.primary, marginRight: 6 }}>•</Text>
                        <Text style={[styles.bulletText, { color: colors.textPrimary }]}>{pt}</Text>
                      </View>
                    ))}
                  </View>
                ))}
              </View>
            )}
          </>
        )}

        {activeTab === 'tasks' && (
          <>
            {/* Task Controls Bar */}
            {draftTasks.length > 0 && (
              <View style={styles.taskBarRow}>
                <TouchableOpacity onPress={selectAllDrafts} style={styles.selectDraftsBtn}>
                  <Ionicons
                    name={
                      selectedTaskIds.length === draftTasks.length
                        ? 'checkbox'
                        : 'square-outline'
                    }
                    size={18}
                    color={colors.primary}
                  />
                  <Text style={[styles.selectDraftsText, { color: colors.primary }]}>
                    {selectedTaskIds.length === draftTasks.length
                      ? 'Deselect all'
                      : `Select all drafts (${draftTasks.length})`}
                  </Text>
                </TouchableOpacity>

                {selectedTaskIds.length > 0 && (
                  <TouchableOpacity
                    onPress={() => handleSendTasks()}
                    disabled={sendingTasks}
                    style={[styles.sendBatchBtn, { backgroundColor: colors.primary }]}
                  >
                    {sendingTasks ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <>
                        <Ionicons name="paper-plane" size={14} color="#FFFFFF" />
                        <Text style={styles.sendBatchText}>
                          Send ({selectedTaskIds.length})
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>
                )}
              </View>
            )}

            {tasks.length === 0 ? (
              <View style={styles.emptyTasksBox}>
                <Ionicons name="checkbox-outline" size={40} color={colors.textSecondary} />
                <Text style={[styles.emptyTasksTitle, { color: colors.textPrimary }]}>No action items yet</Text>
                <Text style={[styles.emptyTasksSub, { color: colors.textSecondary }]}>
                  Action items will be extracted automatically once speech transcription completes.
                </Text>
              </View>
            ) : (
              tasks.map((task) => {
                const isSelected = selectedTaskIds.includes(task.id);
                const isSent = task.status === 'sent';
                return (
                  <View
                    key={task.id}
                    style={[
                      styles.taskCard,
                      {
                        backgroundColor: isDark ? colors.surface : '#FFFFFF',
                        borderColor: isSelected
                          ? colors.primary
                          : isDark
                          ? colors.border
                          : '#E5E7EB',
                      },
                    ]}
                  >
                    <View style={styles.taskHeaderRow}>
                      {!isSent && (
                        <TouchableOpacity
                          onPress={() => toggleSelectTask(task.id)}
                          style={styles.taskCheckbox}
                        >
                          <Ionicons
                            name={isSelected ? 'checkbox' : 'square-outline'}
                            size={20}
                            color={isSelected ? colors.primary : colors.textSecondary}
                          />
                        </TouchableOpacity>
                      )}
                      <Text
                        style={[
                          styles.taskTitle,
                          { color: colors.textPrimary, flex: 1 },
                          isSent && { color: colors.textSecondary },
                        ]}
                      >
                        {task.title}
                      </Text>
                      <View
                        style={[
                          styles.taskStatusPill,
                          {
                            backgroundColor: isSent
                              ? 'rgba(16, 185, 129, 0.15)'
                              : 'rgba(59, 130, 246, 0.15)',
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.taskStatusText,
                            { color: isSent ? '#10B981' : '#3B82F6' },
                          ]}
                        >
                          {isSent ? 'Sent' : 'Draft'}
                        </Text>
                      </View>
                    </View>

                    {task.note && (
                      <Text style={[styles.taskNote, { color: colors.textSecondary }]}>
                        {task.note}
                      </Text>
                    )}

                    {/* LiveVoice ID: who asked for it, when the voice was recognised; Sent tab: who it went out as */}
                    {(!!task.askedByName || (isSent && !!task.sentAs)) && (
                      <Text style={[styles.taskNote, { color: colors.textSecondary }]}>
                        {task.askedByName ? `Asked by ${task.askedByName}` : ''}
                        {task.askedByName && isSent && task.sentAs ? ' · ' : ''}
                        {isSent && task.sentAs ? `Sent as ${task.sentAs}` : ''}
                      </Text>
                    )}

                    {/* Proof Quote */}
                    {task.quote && (
                      <View style={styles.quoteBox}>
                        <Text style={styles.quoteText}>"{task.quote}"</Text>
                      </View>
                    )}

                    <View style={styles.taskMetaRow}>
                      <View style={styles.ownerBadge}>
                        <Ionicons name="person-circle-outline" size={14} color="#3B82F6" />
                        <Text style={styles.ownerText}>
                          {task.ownerNames.length ? task.ownerNames.join(', ') : task.ownerName || 'Unassigned'}
                        </Text>
                      </View>

                      {task.dueDate && (
                        <View style={styles.dueBadge}>
                          <Ionicons name="calendar-outline" size={13} color="#F59E0B" />
                          <Text style={styles.dueText}>Due {task.dueDate}</Text>
                        </View>
                      )}

                      {!isSent && (
                        <View style={styles.taskActionsRight}>
                          <TouchableOpacity
                            onPress={() => {
                              setEditingTask(task);
                              setEditTitle(task.title);
                              setEditNote(task.note || '');
                              setEditOwnerId(task.ownerUserIds[0] || null);
                            }}
                            style={styles.taskActionBtn}
                          >
                            <Ionicons name="create-outline" size={16} color={colors.textSecondary} />
                          </TouchableOpacity>
                          <TouchableOpacity
                            onPress={() => handleSendTasks([task.id])}
                            style={[styles.taskSendSingleBtn, { backgroundColor: colors.primary }]}
                          >
                            <Text style={styles.taskSendSingleText}>Send</Text>
                          </TouchableOpacity>
                        </View>
                      )}
                    </View>
                  </View>
                );
              })
            )}
          </>
        )}

        {activeTab === 'transcript' && (
          <>
            <View
              style={[
                styles.searchBox,
                {
                  backgroundColor: isDark ? colors.surface : '#FFFFFF',
                  borderColor: isDark ? colors.border : '#E5E7EB',
                },
              ]}
            >
              <Ionicons name="search-outline" size={16} color={colors.textSecondary} />
              <TextInput
                placeholder="Search transcript lines..."
                placeholderTextColor={colors.textSecondary}
                value={transcriptSearch}
                onChangeText={setTranscriptSearch}
                style={[styles.searchInput, { color: colors.textPrimary }]}
              />
            </View>

            {filteredTranscript.length === 0 ? (
              <View style={styles.emptyTasksBox}>
                <Ionicons name="document-text-outline" size={40} color={colors.textSecondary} />
                <Text style={[styles.emptyTasksTitle, { color: colors.textPrimary }]}>No speech transcript yet</Text>
                <Text style={[styles.emptyTasksSub, { color: colors.textSecondary }]}>
                  {isProcessing
                     ? 'Processing audio with speech models. Please wait a moment...'
                     : 'No transcript lines recorded.'}
                </Text>
              </View>
            ) : (
              filteredTranscript.map((line, idx) => (
                <View
                  key={idx}
                  style={[
                    styles.transcriptRow,
                    {
                      borderBottomColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)',
                    },
                  ]}
                >
                  <View style={styles.transcriptMeta}>
                    <Text style={styles.speakerTag}>
                      {line.speaker || 'Speaker'}
                      {line.speakerUserId ? ' ✓' : ''}
                    </Text>
                    <Text style={[styles.timeTag, { color: colors.textSecondary }]}>
                      {formatClock(line.start)}
                    </Text>
                  </View>
                  <Text style={[styles.transcriptText, { color: colors.textPrimary }]}>{line.text}</Text>
                </View>
              ))
            )}
          </>
        )}
      </ScrollView>

      {/* Edit Task Modal */}
      <Modal visible={!!editingTask} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { backgroundColor: isDark ? '#1E293B' : '#FFFFFF' }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Edit Action Item</Text>
              <TouchableOpacity onPress={() => setEditingTask(null)}>
                <Ionicons name="close" size={20} color={colors.textPrimary} />
              </TouchableOpacity>
            </View>

            <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>TITLE</Text>
            <TextInput
              value={editTitle}
              onChangeText={setEditTitle}
              style={[
                styles.modalInput,
                {
                  color: colors.textPrimary,
                  borderColor: isDark ? colors.border : '#E5E7EB',
                },
              ]}
            />

            <Text style={[styles.inputLabel, { color: colors.textSecondary, marginTop: 12 }]}>
              NOTE / DETAILS
            </Text>
            <TextInput
              value={editNote}
              onChangeText={setEditNote}
              multiline
              numberOfLines={3}
              style={[
                styles.modalInput,
                {
                  height: 70,
                  color: colors.textPrimary,
                  borderColor: isDark ? colors.border : '#E5E7EB',
                },
              ]}
            />

            <Text style={[styles.inputLabel, { color: colors.textSecondary, marginTop: 12 }]}>
              REASSIGN OWNER
            </Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 8 }}>
              {people.map((p) => {
                const isSelected = editOwnerId === p.id;
                return (
                  <TouchableOpacity
                    key={p.id}
                    onPress={() => setEditOwnerId(p.id)}
                    style={[
                      styles.ownerChip,
                      isSelected
                        ? { backgroundColor: colors.primary }
                        : {
                            backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F3F4F6',
                          },
                    ]}
                  >
                    <Text style={{ fontFamily: 'Urbanist-Regular', fontSize: 12, color: isSelected ? '#FFFFFF' : colors.textPrimary }}>
                      {p.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            <TouchableOpacity
              onPress={handleSaveTask}
              disabled={savingTask}
              style={[styles.saveBtn, { backgroundColor: colors.primary }]}
            >
              {savingTask ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.saveBtnText}>Save Task</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Rename Meeting Modal */}
      <Modal visible={renameVisible} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { backgroundColor: isDark ? '#1E293B' : '#FFFFFF' }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Rename Meeting</Text>
              <TouchableOpacity onPress={() => setRenameVisible(false)}>
                <Ionicons name="close" size={20} color={colors.textPrimary} />
              </TouchableOpacity>
            </View>

            <TextInput
              value={newTitle}
              onChangeText={setNewTitle}
              style={[
                styles.modalInput,
                {
                  color: colors.textPrimary,
                  borderColor: isDark ? colors.border : '#E5E7EB',
                  marginTop: 10,
                },
              ]}
            />

            <TouchableOpacity
              onPress={handleSaveRename}
              style={[styles.saveBtn, { backgroundColor: colors.primary, marginTop: 16 }]}
            >
              <Text style={styles.saveBtnText}>Save Name</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  loadingText: {
    marginTop: 12,
    fontFamily: 'Urbanist-Regular', fontSize: 14,
  },
  errorText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 16,
    marginBottom: 12,
  },
  backButton: {
    backgroundColor: '#3B82F6',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 8,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitleWrap: {
    flex: 1,
  },
  headerTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 17,
  },
  headerSub: {
    fontFamily: 'Urbanist-Regular', fontSize: 12,
    marginTop: 2,
  },
  processingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#708F96',
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 12,
    borderRadius: 12,
    gap: 12,
  },
  processingTitle: {
    color: '#FFFFFF',
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
  },
  processingSubtitle: {
    color: 'rgba(255,255,255,0.7)',
    fontFamily: 'Urbanist-Regular', fontSize: 11,
    marginTop: 1,
  },
  tabBar: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    paddingHorizontal: 16,
  },
  tabItem: {
    paddingVertical: 12,
    marginRight: 20,
  },
  tabText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 14,
  },
  badgeCount: {
    backgroundColor: 'rgba(59, 130, 246, 0.15)',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 10,
  },
  badgeCountText: {
    color: '#3B82F6',
    fontFamily: 'Urbanist-Bold', fontSize: 11,
  },
  contentWrap: {
    padding: 16,
    gap: 12,
  },
  actionPillsRow: {
    flexDirection: 'row',
    marginBottom: 4,
  },
  actionPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    gap: 6,
  },
  actionPillText: {
    color: '#FFFFFF',
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
  },
  sectionCard: {
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  cardTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 15,
  },
  cardBodyText: {
    fontFamily: 'Urbanist-Regular', fontSize: 14,
    lineHeight: 22,
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 6,
  },
  bulletText: {
    flex: 1,
    fontFamily: 'Urbanist-Regular', fontSize: 14,
    lineHeight: 20,
  },
  groupHeading: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    letterSpacing: 0.8,
    marginTop: 8,
  },
  topicTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 14,
    marginBottom: 8,
  },
  taskBarRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  selectDraftsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  selectDraftsText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
  },
  sendBatchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 16,
    gap: 4,
  },
  sendBatchText: {
    color: '#FFFFFF',
    fontFamily: 'Urbanist-SemiBold', fontSize: 12,
  },
  emptyTasksBox: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 8,
  },
  emptyTasksTitle: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 16,
  },
  emptyTasksSub: {
    fontFamily: 'Urbanist-Regular', fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
  },
  taskCard: {
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
  },
  taskHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  taskCheckbox: {
    padding: 2,
  },
  taskTitle: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 14,
    lineHeight: 20,
  },
  taskStatusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  taskStatusText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 11,
  },
  taskNote: {
    fontFamily: 'Urbanist-Regular', fontSize: 13,
    lineHeight: 18,
  },
  quoteBox: {
    backgroundColor: 'rgba(150, 150, 150, 0.08)',
    padding: 8,
    borderRadius: 8,
    borderLeftWidth: 3,
    borderLeftColor: '#3B82F6',
  },
  quoteText: {
    fontFamily: 'Urbanist-Regular', fontSize: 12,
    fontStyle: 'italic',
    color: '#64748B',
  },
  taskMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  ownerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  ownerText: {
    fontFamily: 'Urbanist-Medium', fontSize: 12,
    color: '#3B82F6',
  },
  dueBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  dueText: {
    fontFamily: 'Urbanist-Medium', fontSize: 11,
    color: '#F59E0B',
  },
  taskActionsRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  taskActionBtn: {
    padding: 4,
  },
  taskSendSingleBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  taskSendSingleText: {
    color: '#FFFFFF',
    fontFamily: 'Urbanist-SemiBold', fontSize: 11,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 38,
    gap: 8,
    marginBottom: 8,
  },
  searchInput: {
    flex: 1,
    fontFamily: 'Urbanist-Regular', fontSize: 13,
  },
  transcriptRow: {
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 4,
  },
  transcriptMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  speakerTag: {
    fontFamily: 'Urbanist-Bold', fontSize: 12,
    color: '#3B82F6',
  },
  timeTag: {
    fontFamily: 'Urbanist-Regular', fontSize: 11,
  },
  transcriptText: {
    fontFamily: 'Urbanist-Regular', fontSize: 14,
    lineHeight: 20,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    padding: 20,
  },
  modalContent: {
    borderRadius: 16,
    padding: 20,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  modalTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 16,
  },
  inputLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    letterSpacing: 0.6,
  },
  modalInput: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontFamily: 'Urbanist-Regular', fontSize: 14,
    marginTop: 4,
  },
  ownerChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    marginRight: 6,
  },
  saveBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    height: 44,
    borderRadius: 10,
    marginTop: 16,
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontFamily: 'Urbanist-SemiBold', fontSize: 14,
  },
});
