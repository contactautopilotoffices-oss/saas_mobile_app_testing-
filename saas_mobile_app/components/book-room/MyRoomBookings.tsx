/**
 * The signed-in user's meeting room bookings at one property, with cancel (web TenantRoomBooking "My Bookings",
 * as the HR/CRM book-room page shows it). Used by app/book-room.
 *
 *   <MyRoomBookings propertyId={id} userId={user.id} />
 *   queryClient.invalidateQueries({ queryKey: myRoomBookingsKey(id) }); // after a new booking
 *
 * GET /api/meeting-room-bookings returns only the caller's own bookings unless they may see all; the list is
 * narrowed to the caller either way. Cancel is PATCH /api/meeting-room-bookings/:id (own booking; HR/CRM
 * bookings have no credits to refund).
 */
import { sounds } from '@/lib/sounds';
import { clearMeetingCountdown, refreshDashboardAfterBooking } from '@/lib/meetingLive';
import { track } from '@/lib/analytics';
import React, { useMemo, useRef, useState } from 'react';
import { CancelBookingSheet } from '@/components/meeting-rooms/v2/CancelBookingSheet';
import { View, Text, StyleSheet, FlatList, RefreshControl, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { toast } from '@/lib/toast';
import { rowEntering } from '@/components/ui/FadeInView';
import Animated from 'react-native-reanimated';
import PressableScale from '@/components/ui/PressableScale';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import { readableTone } from '@/components/tenant/tenantGlass';
import {
  getMeetingRoomBookings,
  cancelMeetingRoomBookingApi,
  type MeetingRoomBooking,
} from '@/services/meetingRoomService';
import { time12 } from '@/components/meeting-rooms/v2/slotRules';

export const myRoomBookingsKey = (propertyId: string) => ['book-room', 'my-bookings', propertyId] as const;

/** Booking times are IST wall-clock values; same PAST rule as web TenantRoomBooking. */
function isBookingPast(bookingDate: string, startTime: string): boolean {
  if (!bookingDate || !startTime) return false;
  const [y, m, d] = String(bookingDate).split('T')[0].split('-').map(Number);
  const [h, min] = String(startTime).split(':').map(Number);
  const utc = Date.UTC(y, m - 1, d, h - 5, min - 30);
  return !isNaN(utc) && utc <= Date.now();
}

function formatDate(dateStr: string): string {
  const [y, m, d] = String(dateStr).split('T')[0].split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  if (isNaN(dt.getTime())) return dateStr;
  return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

/** "15:00:00" → "3:00 PM" (web shows 12-hour times). */
const hhmm = (t: string) => time12(String(t || ''));

export default function MyRoomBookings({ propertyId, userId }: { propertyId: string; userId: string }) {
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => makeStyles(colors, isDark), [colors, isDark]);
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const cancellingRef = useRef(false);

  const q = useServerQuery<MeetingRoomBooking[]>(
    myRoomBookingsKey(propertyId),
    async () => {
      const res = await getMeetingRoomBookings(propertyId);
      if (res.error) throw new Error(res.error);
      return res.bookings ?? [];
    },
    { enabled: !!propertyId && !!userId, staleTime: 30 * 1000 }
  );
  const { refreshing, onRefresh } = usePullToRefresh(q.refetch);

  // Upcoming first (soonest at the top), then past and cancelled (most recent first).
  const bookings = useMemo(() => {
    const mine = (q.data ?? []).filter((b) => b.user_id === userId);
    const key = (b: MeetingRoomBooking) => `${String(b.booking_date).split('T')[0]} ${b.start_time}`;
    const active = mine.filter((b) => b.status === 'confirmed' && !isBookingPast(b.booking_date, b.start_time));
    const rest = mine.filter((b) => !active.includes(b));
    active.sort((a, b) => key(a).localeCompare(key(b)));
    rest.sort((a, b) => key(b).localeCompare(key(a)));
    return [...active, ...rest];
  }, [q.data, userId]);

  const doCancel = async (booking: MeetingRoomBooking) => {
    if (cancellingRef.current) return;
    cancellingRef.current = true;
    setCancellingId(booking.id);
    sounds.tap();
    try {
      const res = await cancelMeetingRoomBookingApi(booking.id);
      if (res.error) throw new Error(res.error);
      sounds.success();
      void clearMeetingCountdown(booking.id);
      refreshDashboardAfterBooking();
      track('booking_cancelled');
      toast.success('Booking cancelled');
      // Free the slot in the Rooms tab too (availability keys start with ['meeting-rooms', propertyId]).
      queryClient.invalidateQueries({ queryKey: ['meeting-rooms', propertyId] });
      void q.refetch(); // don't keep the cancel box spinning while the list reloads
    } catch (err: any) {
      toast.fromError(err, "Couldn't cancel the booking.");
    } finally {
      cancellingRef.current = false;
      setCancellingId(null);
    }
  };

  const [cancelItem, setCancelItem] = useState<MeetingRoomBooking | null>(null);
  const confirmCancel = (booking: MeetingRoomBooking) => setCancelItem(booking);

  if (q.isLoading && !q.data) return <LoadingState variant="cards" count={3} style={{ padding: 16 }} />;
  if (q.isError && !q.data) {
    return <ErrorState error={q.error} fallback="We couldn't load your bookings." onRetry={() => q.refetch()} retrying={q.isFetching} />;
  }

  return (
    <>
    <FlatList
      data={bookings}
      keyExtractor={(b) => b.id}
      style={{ flex: 1 }}
      contentContainerStyle={{ padding: 16, paddingBottom: Math.max(insets.bottom, 12) + 40, flexGrow: 1 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} colors={[colors.primary]} />}
      renderItem={({ item, index }) => {
        const isCancelled = item.status === 'cancelled';
        const isPast = isBookingPast(item.booking_date, item.start_time);
        const tone = isCancelled ? '#EF4444' : isPast ? '#94A3B8' : item.status === 'confirmed' ? '#10B981' : '#FF9F0A';
        const label = isCancelled ? 'Cancelled' : isPast ? 'Past' : item.status === 'confirmed' ? 'Confirmed' : item.status || 'Pending';
        const canCancel = item.status === 'confirmed' && !isPast;
        const busy = cancellingId === item.id;
        return (
          <Animated.View entering={rowEntering(index)} style={[styles.card, (isCancelled || isPast) && { opacity: 0.75 }]}>
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={styles.roomName} numberOfLines={1}>{item.meeting_room?.name || 'Meeting room'}</Text>
                {item.meeting_room?.location ? (
                  <View style={styles.metaRow}>
                    <Ionicons name="location-outline" size={13} color={colors.textSecondary} />
                    <Text style={styles.meta} numberOfLines={1}>{item.meeting_room.location}</Text>
                  </View>
                ) : null}
              </View>
              <View style={[styles.chip, { backgroundColor: `${tone}22`, borderColor: `${tone}4D` }]}>
                <Text style={[styles.chipText, { color: readableTone(tone, isDark) }]}>{label}</Text>
              </View>
            </View>
            <View style={styles.metaRow}>
              <Ionicons name="calendar-outline" size={13} color={colors.textSecondary} />
              <Text style={styles.meta}>{formatDate(item.booking_date)} · {hhmm(item.start_time)} - {hhmm(item.end_time)}</Text>
            </View>
            {item.attendee_email ? (
              <View style={styles.metaRow}>
                <Ionicons name="mail-outline" size={13} color={colors.textSecondary} />
                <Text style={styles.meta} numberOfLines={1}>Invited: {item.attendee_email}</Text>
              </View>
            ) : null}
            {item.comment ? (
              <View style={styles.metaRow}>
                <Ionicons name="chatbubble-ellipses-outline" size={13} color={colors.textSecondary} />
                <Text style={styles.meta} numberOfLines={2}>{item.comment}</Text>
              </View>
            ) : null}
            {canCancel ? (
              <PressableScale
                onPress={() => confirmCancel(item)}
                disabled={busy || !!cancellingId}
                accessibilityRole="button"
                accessibilityLabel="Cancel booking"
                style={[styles.cancelBtn, (busy || !!cancellingId) && { opacity: 0.6 }]}
              >
                {busy ? <ActivityIndicator size="small" color={readableTone('#EF4444', isDark)} /> : <Ionicons name="close-circle-outline" size={16} color={readableTone('#EF4444', isDark)} />}
                <Text style={[styles.cancelText, { color: readableTone('#EF4444', isDark) }]}>{busy ? 'Cancelling...' : 'Cancel booking'}</Text>
              </PressableScale>
            ) : null}
          </Animated.View>
        );
      }}
      ListEmptyComponent={
        <EmptyState icon="calendar-outline" title="No bookings yet" message="Rooms you book at this property show up here." />
      }
    />
    <CancelBookingSheet
      target={
        cancelItem
          ? {
              room: cancelItem.meeting_room?.name || 'Room',
              location: (cancelItem.meeting_room as any)?.location ?? null,
              day: formatDate(cancelItem.booking_date),
              range: `${hhmm(cancelItem.start_time)} – ${hhmm(cancelItem.end_time)}`,
              creditNote: 'Credit hours go back to your balance',
            }
          : null
      }
      onKeep={() => setCancelItem(null)}
      onConfirm={async () => {
        if (cancelItem) await doCancel(cancelItem);
        setCancelItem(null);
      }}
    />
    </>
  );
}

const makeStyles = (c: ReturnType<typeof useTheme>['colors'], isDark: boolean) =>
  StyleSheet.create({
    card: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : c.surface,
      padding: 14,
      marginBottom: 12,
      gap: 6,
    },
    row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
    roomName: { fontSize: 16, fontFamily: 'Poppins-SemiBold', color: c.textPrimary },
    metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    meta: { flexShrink: 1, fontSize: 13, fontFamily: 'Urbanist-Medium', color: c.textSecondary },
    chip: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, borderWidth: 1 },
    chipText: { fontSize: 11, fontFamily: 'Urbanist-Bold', textTransform: 'uppercase' },
    cancelBtn: {
      marginTop: 6,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      minHeight: 40,
      borderRadius: 10,
      backgroundColor: isDark ? 'rgba(239,68,68,0.14)' : 'rgba(239,68,68,0.08)',
    },
    cancelText: { fontSize: 13, fontFamily: 'Urbanist-Bold' },
  });
