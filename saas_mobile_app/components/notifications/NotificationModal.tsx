import React, { useRef, useState } from 'react';
import { useServerQuery } from '@/hooks/useServerQuery';
import { Image } from 'expo-image';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  FlatList,
  Modal,
  RefreshControl,
  Alert,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, { FadeOut, LinearTransition } from 'react-native-reanimated';
import * as haptics from '@/lib/haptics';
import { Zap, CreditCard, ClipboardList, Wallet, FileText, IndianRupee, Paperclip, X } from 'lucide-react-native';
import Tap from '@/components/ui/Tap';
import { OC, OF, OR, TINT, TintName, shadowCard } from '@/components/ops/theme';
import { toast } from '@/lib/toast';
import { canSeeElectricityBills } from '@/components/electricity/billAccess';
import { pickDocument } from '@/components/ppm/mobile/pickDocument';
import { pendingActionsService, routeForInboxItem, type InboxItem, type InboxButton, type PendingAction } from '@/services/pendingActionsService';
import type { UploadFile } from '@/services/electricityPipelineService';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/utils/api/mobileApi';
import { useAuth } from '@/hooks/useAuth';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/context';
import { markNotificationRead, markAllNotificationsRead } from '@/services/notificationService';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import IconButton from '@/components/ui/IconButton';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import { isTaskType, taskRouteFor } from '@/components/tasks/taskLinks';
import { hrRouteFor } from '@/components/hr/hrLinks';
import { resolveStorageUrl } from '@/lib/storageUrl';

interface Props {
  visible: boolean;
  onClose: () => void;
  propertyId: string;
  role?: string;
  /** Shown above the list, e.g. the tenant's next room booking. */
  topCard?: React.ReactNode;
}

type TabKey = 'notifications' | 'pending';

const NO_NOTIFICATIONS: any[] = [];

// Shared with the tenant home "Needs you" strip, which reads the same cache entry so the
// unread rows it counts are the ones this modal shows (and marks read).
const isChecklistNotif = (n: any) => {
  const typeStr = String(n.type || n.notification_type || n.entity_type || '').toLowerCase();
  const titleStr = String(n.title || '').toLowerCase();
  const bodyStr = String(n.body || n.message || '').toLowerCase();
  return (
    typeStr.includes('checklist') ||
    typeStr.includes('sop') ||
    titleStr.includes('checklist') ||
    titleStr.includes('sop') ||
    bodyStr.includes('checklist') ||
    bodyStr.includes('sop')
  );
};


export const notificationsQueryKey = (userId?: string | null, role?: string) => ['notifications', userId ?? '', role ?? 'all'];

export async function fetchNotifications(role?: string): Promise<any[]> {
  const url = role ? `/api/users/notifications?role=${encodeURIComponent(role)}` : '/api/users/notifications';
  const response = await apiFetch<{ success: boolean; data: any[] }>(url);
  if (!response.success || !response.data) {
    throw new Error('Failed to load notifications');
  }
  // notifications.created_at is a "timestamp without time zone" holding UTC (e.g. 2026-12-11T11:59:38).
  // new Date() reads such a string as phone-local time, so in India every row looked 5h 30m old.
  const rawData = (response.data || []).map((n) => ({ ...n, created_at: asUtcIso(n.created_at) }));
  return role === 'tenant' ? rawData.filter((n) => !isChecklistNotif(n)) : rawData;
}

/** Adds the missing "Z" to a time-zone-less ISO timestamp so it is read as UTC. */
export function asUtcIso(value: unknown): any {
  if (typeof value !== 'string') return value;
  return /T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(value) ? `${value}Z` : value;
}

export default function NotificationModal({ visible, onClose, propertyId, role, topCard }: Props) {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState<TabKey>('notifications');
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();
  const queryClient = useQueryClient();

  // The endpoint scopes by the signed-in user and the optional role; propertyId
  // is only used for navigation, so it stays out of the key.
  const notificationsKey = notificationsQueryKey(user?.id, role);
  const { data, isLoading, isFetching, error, refetch } = useServerQuery<any[]>(
    notificationsKey,
    () => fetchNotifications(role),
    // Only fetch while the modal is open. staleTime 0 keeps the old behaviour of
    // revalidating on every open, but cached rows now paint immediately.
    { enabled: visible && !!user, staleTime: 0 }
  );
  const notifications = data ?? NO_NOTIFICATIONS;
  const unreadCount = notifications.filter((n) => !n.is_read).length;
  // Owner 2026-12-11: a notification leaves the list once it is read (tap, swipe or Mark all read).
  // Read ones stay reachable under "Show earlier".
  const [showEarlier, setShowEarlier] = useState(false);
  const readCount = notifications.length - unreadCount;
  const listData = showEarlier ? notifications : notifications.filter((n) => !n.is_read);
  const [markingAll, setMarkingAll] = useState(false);
  const markAllRead = async () => {
    if (!user?.id || markingAll) return;
    setMarkingAll(true);
    const prev = queryClient.getQueryData(notificationsKey) as any[] | undefined;
    queryClient.setQueryData(notificationsKey, (rows: any[] | undefined) => (rows ? rows.map((n) => ({ ...n, is_read: true })) : rows));
    const res = await markAllNotificationsRead(user.id);
    setMarkingAll(false);
    if (res.error) {
      queryClient.setQueryData(notificationsKey, prev);
      toast.error("Couldn't mark them read. Try again.");
      return;
    }
    queryClient.invalidateQueries({ queryKey: ['notifications', 'unread-count'] });
  };
  const inbox = usePendingInbox(visible);
  const { refreshing, onRefresh } = usePullToRefresh(() => Promise.all([refetch(), inbox.refetch()]));

  const getIconName = (type?: string) => {
    if (isTaskType(type)) return type === 'TASK_COMPLETED' ? 'checkmark-done' : type === 'TASK_OVERDUE' ? 'alarm' : 'checkbox';
    switch (type) {
      case 'TICKET_CREATED':
      case 'ticket_assigned': return 'time';
      case 'TICKET_ESCALATED':
      case 'sla_warning': return 'timer';
      case 'visitor_arrived': return 'person';
      default: return 'notifications';
    }
  };

  const getIconColor = (type?: string) => {
    if (isTaskType(type)) return type === 'TASK_COMPLETED' ? '#10B981' : type === 'TASK_OVERDUE' ? '#EF4444' : '#6366F1';
    switch (type) {
      case 'TICKET_CREATED':
      case 'ticket_assigned': return '#3B82F6';
      case 'TICKET_ESCALATED':
      case 'sla_warning': return '#F59E0B';
      case 'visitor_arrived': return '#10B981';
      default: return '#708F96';
    }
  };

  const formatNotificationTime = (dateString: string) => {
    const date = new Date(dateString);
    const today = new Date();
    const diffMs = today.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 7) return `${diffDays}d ago`;
    return date.toLocaleDateString();
  };

  // Mark one row read: update the cached list right away (dot disappears), then tell the server.
  const markRead = (item: any) => {
    if (!item?.id || item.is_read) return;
    queryClient.setQueryData(notificationsKey, (prev: any[] | undefined) =>
      prev ? prev.map((n) => (n.id === item.id ? { ...n, is_read: true } : n)) : prev
    );
    markNotificationRead(String(item.id)).catch(() => {});
  };

  const handleNotificationPress = (item: any) => {
    markRead(item);
    // Task Manager rows (TASK_* types, or web links with ?tab=tasks) open the org-wide tasks screens.
    const taskRoute = taskRouteFor({ type: item.type ?? item.notification_type, link: item.deep_link, taskId: item.task_id });
    if (taskRoute) {
      onClose();
      router.push(taskRoute as never);
      return;
    }
    // HR ticket rows (web /hr-tickets links with id= or ticketId=, HR_TICKET_* types) open the HR screens.
    const hrRoute = hrRouteFor({ type: item.type ?? item.notification_type, link: item.deep_link });
    if (hrRoute) {
      onClose();
      router.push(hrRoute as never);
      return;
    }
    if (item.ticket_id) {
      router.push(`/property/${propertyId}/tickets/${item.ticket_id}`);
      onClose();
    }
    // No linked ticket: stay on the list; the row is now marked read.
  };

  // Swipe either way to clear an unread row: it is marked read and slides off the list.
  const renderSwipeBg = (align: 'left' | 'right') => () => (
    <View style={[styles.swipeBg, align === 'left' ? { alignItems: 'flex-start' } : { alignItems: 'flex-end' }]}>
      <Ionicons name="checkmark-done" size={20} color="#fff" />
      <Text style={styles.swipeBgText}>Read</Text>
    </View>
  );

  const renderItem = ({ item }: { item: any }) => (
    <Animated.View exiting={FadeOut.duration(180)} layout={LinearTransition.duration(220)}>
    <ReanimatedSwipeable
      enabled={!item.is_read}
      friction={1.4}
      overshootLeft={false}
      overshootRight={false}
      leftThreshold={80}
      rightThreshold={80}
      renderLeftActions={renderSwipeBg('left')}
      renderRightActions={renderSwipeBg('right')}
      onSwipeableWillOpen={() => {
        haptics.tap();
        markRead(item);
      }}
    >
    <TouchableOpacity
      style={[styles.notificationItem, { backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : colors.surface, borderColor: colors.border }]}
      onPress={() => handleNotificationPress(item)}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityHint={item.ticket_id ? 'Opens the ticket' : isTaskType(item.type ?? item.notification_type) ? 'Opens Tasks' : undefined}
    >
      {item.photo_url ? (
        <Image
          source={{ uri: resolveStorageUrl(item.photo_url) }}
          style={[styles.iconContainer, styles.imagePlaceholder, { backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)' }]}
          contentFit="cover"
          cachePolicy="memory-disk"
          transition={150}
          recyclingKey={String(item.id)}
        />
      ) : (
        <View style={[styles.iconContainer, { backgroundColor: `${getIconColor(item.type ?? item.notification_type)}20` }]}>
          <Ionicons name={getIconName(item.type ?? item.notification_type)} size={20} color={getIconColor(item.type ?? item.notification_type)} />
        </View>
      )}
      <View style={styles.notificationContent}>
        <View style={styles.notificationHeader}>
          <Text style={[styles.notificationTitle, { color: colors.textPrimary }, item.is_read && { fontFamily: 'Urbanist-Medium' }]} numberOfLines={1}>{item.title}</Text>
          {!item.is_read && <View style={styles.unreadDot} />}
        </View>
        <Text style={[styles.notificationBody, { color: colors.textSecondary }]} numberOfLines={2}>{item.body || item.message}</Text>
        <Text style={[styles.notificationTime, { color: isDark ? colors.textTertiary : colors.textSecondary }]}>{formatNotificationTime(item.created_at)}</Text>
      </View>
    </TouchableOpacity>
    </ReanimatedSwipeable>
    </Animated.View>
  );

  const earlierToggle = readCount > 0 ? (
    <Tap
      onPress={() => setShowEarlier((v) => !v)}
      style={styles.earlier}
      accessibilityRole="button"
      accessibilityLabel={showEarlier ? 'Hide read notifications' : `Show ${readCount} read notifications`}
    >
      <Text style={styles.earlierText}>{showEarlier ? 'Hide read notifications' : `Show earlier (${readCount} read)`}</Text>
    </Tap>
  ) : null;

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      {/* Android modals sit outside the app's gesture root, so the swipeable rows need their own. */}
      <GestureHandlerRootView style={{ flex: 1 }}>
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={[styles.modalContent, { paddingTop: insets.top + 10 }]}>
          <View style={styles.header}>
            <Text style={[styles.headerTitle, { color: colors.textPrimary, flex: 1 }]}>Notifications</Text>
            {/* Web NotificationBell "Mark all as read". */}
            {unreadCount > 0 ? (
              <Tap onPress={markAllRead} disabled={markingAll} hitSlop={8} style={styles.markAll} accessibilityRole="button" accessibilityLabel="Mark all notifications as read">
                <Text style={styles.markAllText}>{markingAll ? 'Marking…' : 'Mark all read'}</Text>
              </Tap>
            ) : null}
            <IconButton accessibilityLabel="Close notifications" onPress={onClose} size={24} />
          </View>

          {isLoading && !data ? (
            <LoadingState variant="list" count={6} style={{ paddingHorizontal: 0 }} />
          ) : error && !data ? (
            <ErrorState
              error={error}
              fallback="We couldn't load your notifications. Please try again."
              onRetry={() => refetch()}
              retrying={isFetching}
            />
          ) : (
            <FlatList
              data={listData}
              keyExtractor={(item) => String(item.id)}
              renderItem={renderItem}
              contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + 40 }]}
              showsVerticalScrollIndicator={false}
              refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
              ListHeaderComponent={
                <>
                  {topCard}
                  <PendingActionsSection inbox={inbox} propertyId={propertyId} onNavigate={onClose} style={{ marginBottom: 16 }} />
                </>
              }
              ListFooterComponent={earlierToggle}
              ListEmptyComponent={
                inbox.items.length ? null : (
                  <EmptyState
                    icon="notifications-outline"
                    title={readCount > 0 ? "You're all caught up" : 'No notifications yet'}
                    message={readCount > 0 ? 'Read notifications are under Show earlier.' : 'Updates about your tickets and visitors show up here.'}
                  />
                )
              }
            />
          )}
        </View>
      </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  modalContent: { flex: 1, padding: 20, paddingBottom: 0 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, marginRight: -10 },
  headerTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 24 },
  markAll: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: '#EEF2F4', marginRight: 6 },
  markAllText: { fontFamily: 'Urbanist-SemiBold', fontSize: 13, color: '#1F3B44' },
  closeButton: { padding: 8 },
  loader: { flex: 1, justifyContent: 'center' },
  listContent: { paddingBottom: 100 },
  notificationItem: { flexDirection: 'row', borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 14, marginBottom: 10 },
  iconContainer: { width: 44, height: 44, borderRadius: 12, justifyContent: 'center', alignItems: 'center', marginRight: 12 },
  imagePlaceholder: { overflow: 'hidden' },
  notificationContent: { flex: 1 },
  notificationHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
  notificationTitle: { fontFamily: 'Urbanist-SemiBold', fontSize: 15, flex: 1 },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#3B82F6', marginLeft: 8 },
  notificationBody: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 18, marginBottom: 6 },
  notificationTime: { fontFamily: 'Urbanist-Regular', fontSize: 11 },
  swipeBg: { flex: 1, justifyContent: 'center', paddingHorizontal: 22, borderRadius: 12, marginBottom: 10, backgroundColor: '#1F3B44' },
  swipeBgText: { fontFamily: 'Urbanist-SemiBold', fontSize: 12, color: '#fff', marginTop: 2 },
  earlier: { alignSelf: 'center', paddingHorizontal: 16, paddingVertical: 10, marginTop: 4, borderRadius: 999, backgroundColor: '#EEF2F4' },
  earlierText: { fontFamily: 'Urbanist-SemiBold', fontSize: 13, color: '#1F3B44' },
});

// ── Needs your action ────────────────────────────────────────────────────────────────────────────
// Web NotificationBell Pending tab (saas_one origin/main NotificationBell.tsx:278-327 feed,
// 541-597 actions) plus PendingActionsBell Dismiss (PendingActionsBell.tsx:133-148). Used here and on
// app/ops/notifications. Shows nothing when the list is empty, loading or unavailable.

const NO_ITEMS: InboxItem[] = [];

export type PendingInbox = ReturnType<typeof usePendingInbox>;

export function usePendingInbox(enabled = true) {
  const { user, membership } = useAuth();
  const orgId = membership?.org_id ?? null;
  const key = ['pending-actions', user?.id ?? '', orgId ?? ''];
  const q = useServerQuery<InboxItem[]>(key, () => pendingActionsService.listInbox(orgId), {
    enabled: enabled && !!user,
    staleTime: 0,
  });
  return { key, items: q.data ?? NO_ITEMS, refetch: q.refetch };
}

function moduleIcon(item: InboxItem): { Icon: any; tint: TintName } {
  if (item.source === 'petty_cash') return { Icon: Wallet, tint: 'purple' };
  switch ((item.raw as PendingAction).domain) {
    case 'electricity_dispute': return { Icon: Zap, tint: 'amber' };
    case 'electricity_payment': return { Icon: CreditCard, tint: 'blue' };
    case 'po_approval': return { Icon: IndianRupee, tint: 'slate' };
    case 'invoice_control': return { Icon: FileText, tint: 'purple' };
    default: return { Icon: ClipboardList, tint: 'slate' };
  }
}

const confirmAsk = (title: string, message: string, okText: string, destructive: boolean) =>
  new Promise<boolean>((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: okText, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });

export function PendingActionsSection({
  inbox,
  propertyId,
  onNavigate,
  style,
}: {
  inbox: PendingInbox;
  propertyId?: string | null;
  /** Called before leaving the screen (the bell popup closes itself). */
  onNavigate?: () => void;
  style?: any;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const { membership } = useAuth();
  const [actingId, setActingId] = useState<string | null>(null);
  const [responding, setResponding] = useState<InboxItem | null>(null);
  const items = inbox.items;

  if (!items.length && !responding) return null;

  const routeOf = (item: InboxItem) =>
    routeForInboxItem(item, { propertyId, canSeeElectricityBills: canSeeElectricityBills(membership) });

  const drop = (id: string) =>
    qc.setQueryData(inbox.key, (prev: InboxItem[] | undefined) => (prev ? prev.filter((x) => x.id !== id) : prev));

  const open = (item: InboxItem) => {
    const route = routeOf(item);
    if (!route) {
      toast.info('Not in the app yet', 'Open this one on the web app.');
      return;
    }
    onNavigate?.();
    router.push(route as never);
  };

  // Web: approve / reject close the row with that verb (PATCH status 'done'); approve then opens the link.
  const close = async (item: InboxItem, verb: 'approve' | 'reject') => {
    const ok = await confirmAsk(
      verb === 'approve' ? 'Approve this?' : 'Reject this?',
      item.title,
      verb === 'approve' ? 'Approve' : 'Reject',
      verb === 'reject',
    );
    if (!ok) return;
    setActingId(item.id);
    try {
      await pendingActionsService.act((item.raw as PendingAction).id, verb);
      drop(item.id);
      toast.success(verb === 'approve' ? 'Approved' : 'Rejected');
      const route = verb === 'approve' ? routeOf(item) : null;
      if (route) {
        onNavigate?.();
        router.push(route as never);
      }
    } catch (e) {
      toast.fromError(e, 'Could not update this action');
      inbox.refetch();
    } finally {
      setActingId(null);
    }
  };

  const dismiss = async (item: InboxItem) => {
    const ok = await confirmAsk('Dismiss this?', 'It leaves your list. Nothing else changes.', 'Dismiss', true);
    if (!ok) return;
    setActingId(item.id);
    try {
      await pendingActionsService.dismiss((item.raw as PendingAction).id);
      drop(item.id);
      toast.success('Dismissed');
    } catch (e) {
      toast.fromError(e, 'Could not dismiss this action');
      inbox.refetch();
    } finally {
      setActingId(null);
    }
  };

  const onButton = (item: InboxItem, b: InboxButton) => {
    if (b.kind === 'approve' || b.kind === 'reject') {
      void close(item, b.kind);
      return;
    }
    // Respond on an electricity dispute is answered here, on the same route the bill tracker uses:
    // the dispute tracker web links to is not open to property admins in the app.
    if (b.kind === 'respond' && item.source === 'system_action' && (item.raw as PendingAction).domain === 'electricity_dispute') {
      setResponding(item);
      return;
    }
    open(item);
  };

  return (
    <View style={style}>
      {items.length ? (
        <>
          <View style={pa.head}>
            <Text style={pa.headTitle}>Needs your action</Text>
            <Text style={pa.headCount}>{items.length} open</Text>
          </View>
          <View style={{ gap: 10 }}>
            {items.map((item) => {
              const { Icon, tint } = moduleIcon(item);
              const busy = actingId === item.id;
              return (
                <View key={item.id} style={pa.card}>
                  <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
                    <View style={[pa.icon, { backgroundColor: TINT[tint].bg }]}>
                      <Icon size={18} color={TINT[tint].fg} />
                    </View>
                    <View style={{ flex: 1, marginLeft: 12 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <View style={pa.badge}>
                          <Text style={pa.badgeText} numberOfLines={1}>{item.module}</Text>
                        </View>
                        <Text style={pa.age}>{pendingActionsService.ago(item.created_at)}</Text>
                      </View>
                      <Text style={pa.title} numberOfLines={2}>{item.title}</Text>
                      {item.description ? <Text style={pa.desc} numberOfLines={2}>{item.description}</Text> : null}
                    </View>
                  </View>
                  <View style={pa.actions}>
                    {item.buttons.map((b) => (
                      <Tap
                        key={b.key}
                        disabled={busy}
                        onPress={() => onButton(item, b)}
                        accessibilityRole="button"
                        style={[pa.btn, b.kind === 'approve' ? pa.btnDark : b.kind === 'reject' ? pa.btnDanger : pa.btnSoft, busy && { opacity: 0.5 }]}
                      >
                        <Text style={[pa.btnText, { color: b.kind === 'approve' ? '#fff' : b.kind === 'reject' ? OC.errorText : OC.navy }]}>{b.label}</Text>
                      </Tap>
                    ))}
                    {item.canDismiss ? (
                      <Tap disabled={busy} onPress={() => void dismiss(item)} accessibilityRole="button" style={[pa.btn, pa.btnPlain, busy && { opacity: 0.5 }]}>
                        <Text style={[pa.btnText, { color: OC.textMuted }]}>Dismiss</Text>
                      </Tap>
                    ) : null}
                    {busy ? <ActivityIndicator size="small" color={OC.navy} style={{ marginLeft: 4 }} /> : null}
                  </View>
                </View>
              );
            })}
          </View>
        </>
      ) : null}
      <DisputeReplySheet
        item={responding}
        onClose={() => setResponding(null)}
        onSent={(item) => {
          setResponding(null);
          drop(item.id);
          inbox.refetch();
        }}
      />
    </View>
  );
}

/** Reply to an electricity dispute: text plus optional files, POST /api/electricity/disputes/:id/respond. */
function DisputeReplySheet({ item, onClose, onSent }: { item: InboxItem | null; onClose: () => void; onSent: (item: InboxItem) => void }) {
  const insets = useSafeAreaInsets();
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<UploadFile[]>([]);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);

  const attach = async () => {
    try {
      const f = await pickDocument({ extensions: ['pdf', 'jpg', 'jpeg', 'png', 'doc', 'docx', 'xls', 'xlsx'] });
      if (f) setFiles((prev) => [...prev, { uri: f.uri, name: f.name, mimeType: f.mimeType }]);
    } catch (e) {
      toast.fromError(e, 'Could not attach the file');
    }
  };

  const send = async () => {
    if (!item || busy.current) return;
    if (!body.trim()) {
      toast.error('Write a reply first');
      return;
    }
    busy.current = true;
    setSending(true);
    const action = item.raw as PendingAction;
    try {
      await pendingActionsService.respondToDispute(action.entity_id, body.trim(), files);
    } catch (e) {
      toast.fromError(e, 'Could not send the reply');
      busy.current = false;
      setSending(false);
      return;
    }
    // Reply saved; close the inbox row with the verb (web PendingActionsBell handleAction).
    await pendingActionsService.act(action.id, 'respond').catch(() => {});
    toast.success('Reply sent');
    busy.current = false;
    setSending(false);
    setBody('');
    setFiles([]);
    onSent(item);
  };

  return (
    <Modal visible={!!item} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={pa.sheetWrap}>
        <View style={[pa.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={[pa.headTitle, { flex: 1 }]}>Reply to dispute</Text>
            <Tap onPress={onClose} hitSlop={10} accessibilityLabel="Close">
              <X size={22} color={OC.textMuted} />
            </Tap>
          </View>
          {item ? <Text style={[pa.desc, { marginTop: 6 }]} numberOfLines={3}>{item.description || item.title}</Text> : null}
          <TextInput
            value={body}
            onChangeText={setBody}
            placeholder="Explain the bill or what you checked"
            placeholderTextColor={OC.textSoft}
            multiline
            style={pa.input}
            editable={!sending}
          />
          {files.map((f, i) => (
            <View key={`${f.uri}-${i}`} style={pa.fileRow}>
              <Paperclip size={14} color={OC.textMuted} />
              <Text style={[pa.desc, { flex: 1, marginTop: 0, marginLeft: 6 }]} numberOfLines={1}>{f.name}</Text>
              <Tap onPress={() => setFiles((prev) => prev.filter((_, j) => j !== i))} hitSlop={8} accessibilityLabel={`Remove ${f.name}`}>
                <X size={16} color={OC.textMuted} />
              </Tap>
            </View>
          ))}
          <View style={[pa.actions, { marginTop: 14 }]}>
            <Tap onPress={attach} disabled={sending} style={[pa.btn, pa.btnSoft, { flex: 1 }]}>
              <Text style={[pa.btnText, { color: OC.navy }]}>Attach file</Text>
            </Tap>
            <Tap onPress={send} disabled={sending} style={[pa.btn, pa.btnDark, { flex: 1 }, sending && { opacity: 0.6 }]}>
              {sending ? <ActivityIndicator size="small" color="#fff" /> : <Text style={[pa.btnText, { color: '#fff' }]}>Send reply</Text>}
            </Tap>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const pa = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  headTitle: { fontFamily: OF.display, fontSize: 16, color: OC.text },
  headCount: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  card: { backgroundColor: OC.card, borderRadius: OR.lg, padding: 14, ...shadowCard },
  icon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  badge: { backgroundColor: TINT.amber.bg, borderRadius: OR.pill, paddingHorizontal: 9, paddingVertical: 3, flexShrink: 1, marginRight: 8 },
  badgeText: { fontFamily: OF.display, fontSize: 11, color: OC.warningText },
  age: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted },
  title: { fontFamily: OF.display, fontSize: 14, color: OC.text, marginTop: 6 },
  desc: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginTop: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 12 },
  btn: { height: 36, paddingHorizontal: 14, borderRadius: OR.sm, alignItems: 'center', justifyContent: 'center' },
  btnDark: { backgroundColor: OC.navy },
  btnDanger: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#FECACA' },
  btnSoft: { backgroundColor: TINT.slate.bg },
  btnPlain: { backgroundColor: 'transparent' },
  btnText: { fontFamily: OF.display, fontSize: 13 },
  sheetWrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(26,35,50,0.35)' },
  sheet: { backgroundColor: OC.card, borderTopLeftRadius: OR.xl, borderTopRightRadius: OR.xl, padding: 20 },
  input: {
    minHeight: 110,
    marginTop: 14,
    borderWidth: 1,
    borderColor: OC.border,
    borderRadius: OR.md,
    padding: 12,
    textAlignVertical: 'top',
    fontFamily: OF.body,
    fontSize: 14,
    color: OC.text,
  },
  fileRow: { flexDirection: 'row', alignItems: 'center', marginTop: 8 },
});
