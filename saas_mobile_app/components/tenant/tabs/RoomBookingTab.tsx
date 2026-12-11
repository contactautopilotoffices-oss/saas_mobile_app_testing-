'use client';
import React, { useState, useEffect, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, RefreshControl, ScrollView, Platform, Alert, Modal, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { rowEntering } from '@/components/ui/FadeInView';
import Svg, { Path, Rect } from 'react-native-svg';
import { useMeetingRoomStore } from '@/stores/meetingRoomStore';
import { MeetingRoomCard, Room } from './MeetingRoomCard';
import { useTenantGlass, type TenantGlass } from '../tenantGlass';
import {
  createMeetingRoomBooking,
  getMeetingRoomSlotsApi,
  getMeetingRooms,
  getMeetingRoomBookingsByDate,
  MeetingRoom,
  MeetingRoomBooking,
  MeetingRoomSlot,
} from '@/services/meetingRoomService';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';

const NO_SLOTS: MeetingRoomSlot[] = [];

/** Shared with AdminSlotManager, so admin slot edits invalidate this list too. */
const SLOTS_KEY = ['meeting-rooms', 'slots'] as const;
const availabilityKey = (propertyId: string, dateStr: string) =>
  ['meeting-rooms', propertyId, 'availability', dateStr] as const;

interface RoomBookingTabProps {
  propertyId: string;
  userId: string;
  refreshing?: boolean;
  onRefresh?: () => void;
}

const CAPACITY_OPTIONS = [
  { label: 'Any', value: null },
  { label: '2+', value: 2 },
  { label: '4+', value: 4 },
  { label: '6+', value: 6 },
  { label: '8+', value: 8 },
];

const formatLocalDate = (d: Date) => {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export function RoomBookingTab({ propertyId, userId, refreshing, onRefresh }: RoomBookingTabProps) {
  const g = useTenantGlass();
  const styles = React.useMemo(() => makeStyles(g), [g]);
  const queryClient = useQueryClient();
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [selectedCapacity, setSelectedCapacity] = useState<number | null>(null);

  // Generate next 14 days
  const days = Array.from({ length: 14 }, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() + i);
      return d;
  });

  const dateStr = formatLocalDate(selectedDate);

  const { data: slots = NO_SLOTS } = useServerQuery<MeetingRoomSlot[]>(SLOTS_KEY, async () => {
    const res = await getMeetingRoomSlotsApi();
    if (res.error) throw new Error(res.error);
    return res.slots ?? [];
  });

  // No keepPreviousData here: showing the previous day's bookings under a new
  // date would make booked slots look free. Each date paints from its own cache.
  const {
    data: currentData,
    isLoading: loading,
    error: availabilityError,
    refetch: refetchAvailability,
  } = useServerQuery<{ rooms: MeetingRoom[]; bookings: MeetingRoomBooking[] }>(
    availabilityKey(propertyId, dateStr),
    async () => {
      const [roomsRes, bookingsRes] = await Promise.all([
        getMeetingRooms(propertyId, 'active'),
        getMeetingRoomBookingsByDate(propertyId, dateStr),
      ]);
      if (roomsRes.error) throw new Error(roomsRes.error);
      if (bookingsRes.error) throw new Error(bookingsRes.error);
      const rooms = roomsRes.rooms || [];
      const bookings = bookingsRes.bookings || [];
      // Keep the legacy store entry in sync for screens that still read it.
      useMeetingRoomStore.setState((state) => ({
        cachedAvailability: {
          ...state.cachedAvailability,
          [`${propertyId}_${dateStr}`]: { rooms, bookings, timestamp: Date.now() },
        },
      }));
      return { rooms, bookings };
    },
    // Same freshness window the store used (30 s); availability changes often.
    { enabled: !!propertyId, staleTime: 30 * 1000 }
  );

  // Bridge: AdminBookingList still invalidates the store's per-date entry after
  // a cancellation. Mirror that into the query cache so this tab refetches.
  useEffect(() => {
    if (!propertyId) return;
    const prefix = `${propertyId}_`;
    return useMeetingRoomStore.subscribe((state, prev) => {
      if (state.cachedAvailability === prev.cachedAvailability) return;
      Object.keys(prev.cachedAvailability).forEach((k) => {
        if (k.startsWith(prefix) && !(k in state.cachedAvailability)) {
          queryClient.invalidateQueries({ queryKey: availabilityKey(propertyId, k.slice(prefix.length)) });
        }
      });
    });
  }, [propertyId, queryClient]);

  const refreshAll = useCallback(async () => {
    await refetchAvailability();
    onRefresh?.();
  }, [refetchAvailability, onRefresh]);
  const { refreshing: pullRefreshing, onRefresh: handleRefresh } = usePullToRefresh(refreshAll);

  const handleBookRoom = async (room: Room, startTime: string, endTime: string, comment?: string, attendeeEmail?: string) => {
    const res = await createMeetingRoomBooking({
        meetingRoomId: room.id,
        propertyId,
        date: dateStr,
        startTime,
        endTime,
        comment,
        attendeeEmail,
    });

    if (res.error) {
        let cleanError = res.error;
        // Parse raw JSON errors if present e.g. "Server error 402: {"error":"..."}"
        try {
            const jsonStart = res.error.indexOf('{');
            if (jsonStart !== -1) {
                const parsed = JSON.parse(res.error.substring(jsonStart));
                if (parsed.error) cleanError = parsed.error;
            }
        } catch (e) {}

        toast.error('Booking failed', friendlyError(new Error(cleanError), "Couldn't book the room. Please try again."));
    } else {
        // Invalidate this date so it refetches immediately
        await queryClient.invalidateQueries({ queryKey: availabilityKey(propertyId, dateStr) });

        if (onRefresh) {
            onRefresh();
        }

        toast.success('Booking confirmed', `${room.name}, ${startTime.slice(0, 5)} - ${endTime.slice(0, 5)}`);
    }
  };

  // Filter rooms
  let displayRooms = currentData?.rooms || [];
  if (selectedCapacity) {
      displayRooms = displayRooms.filter(r => r.capacity >= selectedCapacity);
  }

  // Inject bookings into room objects for the card to calculate overlaps
  const roomsWithBookings = displayRooms.map(room => ({
      ...room,
      bookings: currentData?.bookings?.filter((b: any) => b.meeting_room_id === room.id) || []
  }));

  return (
    <View style={styles.container}>
      {/* Date Selector */}
      <View style={styles.dateSelectorWrap}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dateScroll}>
              {days.map((d, i) => {
                  const isSelected = d.toDateString() === selectedDate.toDateString();
                  return (
                      <TouchableOpacity
                          key={i}
                          onPress={() => setSelectedDate(d)}
                          style={[styles.dateItem, isSelected && styles.dateItemActive]}
                      >
                          <Text style={[styles.dateDayName, isSelected && styles.dateTextActive]}>
                              {d.toLocaleDateString('en-US', { weekday: 'short' })}
                          </Text>
                          <Text style={[styles.dateDayNum, isSelected && styles.dateTextActive]}>
                              {d.getDate()}
                          </Text>
                          <Text style={[styles.dateMonthName, isSelected && styles.dateTextActive]}>
                              {d.toLocaleDateString('en-US', { month: 'short' })}
                          </Text>
                      </TouchableOpacity>
                  );
              })}
          </ScrollView>
      </View>

      {/* Capacity filter */}
      <View style={styles.capacityRow}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {CAPACITY_OPTIONS.map((opt) => (
            <TouchableOpacity
                key={opt.label}
                onPress={() => setSelectedCapacity(opt.value)}
                style={[styles.capChip, selectedCapacity === opt.value && styles.capChipActive]}
                activeOpacity={0.7}
            >
                <Text style={[styles.capChipText, selectedCapacity === opt.value && styles.capChipTextActive]}>
                {opt.label}
                </Text>
            </TouchableOpacity>
            ))}
        </ScrollView>
      </View>

      {/* Rooms list */}
      <FlatList
        data={roomsWithBookings}
        keyExtractor={(item) => item.id}
        renderItem={({ item, index }) => (
          <Animated.View entering={rowEntering(index)}>
            <MeetingRoomCard
                room={item}
                slots={slots}
                selectedDate={selectedDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
                onBook={handleBookRoom}
            />
          </Animated.View>
        )}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing ?? pullRefreshing}
            onRefresh={handleRefresh}
            tintColor="#708F96"
            colors={['#708F96']}
          />
        }
        ListEmptyComponent={
          <Animated.View entering={FadeInDown.delay(100)} style={styles.empty}>
            <View style={styles.emptyIconWrap}>
              <Svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke={g.accent} strokeWidth="1.5" strokeLinecap="round">
                <Rect x="3" y="3" width="18" height="18" rx="2" />
                <Path d="M3 9h18M9 21V9" />
              </Svg>
            </View>
            <Text style={styles.emptyText}>
              {loading ? 'Finding available rooms...' : availabilityError ? "Couldn't load rooms" : 'No rooms available'}
            </Text>
            <Text style={styles.emptySubtext}>
              {loading
                ? ''
                : availabilityError
                  ? `${friendlyError(availabilityError, "We couldn't load rooms.")} Pull down to retry.`
                  : 'Try adjusting your capacity filter or selecting a different date.'}
            </Text>
          </Animated.View>
        }
      />

    </View>
  );
}

const makeStyles = (g: TenantGlass) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 8,
  },
  dateNum: {
    fontFamily: 'Urbanist-Bold',
    fontSize: 18,
    color: g.pick('#8B949E', '#57606A'),
  },
  dateNumActive: {
    color: g.ink(),
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: g.overlay(0.65),
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalContainer: {
    backgroundColor: g.pick('#1E1E1E', '#FFFFFF'),
    borderRadius: 24,
    padding: 24,
    width: '100%',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: g.line(0.1),
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.3,
    shadowRadius: 20,
    elevation: 10,
  },
  modalIconBox: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  modalTitle: {
    fontFamily: 'Poppins-SemiBold',
    fontSize: 20,
    color: g.ink(),
    marginBottom: 10,
    textAlign: 'center',
  },
  modalMessage: {
    fontFamily: 'Urbanist-Regular',
    fontSize: 15,
    color: g.ink(0.7),
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 28,
  },
  modalBtn: {
    width: '100%',
    paddingVertical: 16,
    borderRadius: 16,
    alignItems: 'center',
  },
  modalBtnText: {
    fontFamily: 'Urbanist-Bold',
    fontSize: 16,
    letterSpacing: 0.5,
  },
  title: {
    fontFamily: 'Poppins-SemiBold', fontSize: 22,
    color: g.ink(),
    letterSpacing: -0.5,
  },
  subtitle: {
    fontFamily: 'Urbanist-Medium', fontSize: 12,
    color: g.ink(0.55),
    marginTop: 2,
  },
  dateSelectorWrap: {
    paddingVertical: 12,
  },
  dateScroll: {
    paddingHorizontal: 16,
    gap: 8,
  },
  dateItem: {
    ...g.shadow,
    backgroundColor: g.glass(0.05),
    borderWidth: 1,
    borderColor: g.line(0.1),
    borderRadius: 12,
    width: 64,
    height: 72,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dateItemActive: {
    backgroundColor: 'rgba(112,143,150,0.15)',
    borderColor: '#708F96',
  },
  dateDayName: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    textTransform: 'uppercase',
    color: g.ink(0.4),
    marginBottom: 2,
  },
  dateDayNum: {
    fontFamily: 'Poppins-SemiBold', fontSize: 18,
    color: g.ink(),
    marginBottom: 2,
  },
  dateMonthName: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    textTransform: 'uppercase',
    color: g.ink(0.4),
  },
  dateTextActive: {
    color: g.accent,
  },
  capacityRow: {
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  capChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    backgroundColor: g.glass(0.08),
    borderWidth: 1,
    borderColor: g.line(0.12),
  },
  capChipActive: {
    backgroundColor: '#4F6E75',
    borderColor: '#4F6E75',
    shadowColor: '#708F96',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 3,
  },
  capChipText: {
    fontFamily: 'Urbanist-Medium', fontSize: 12,
    color: g.ink(0.55),
  },
  capChipTextActive: {
    fontFamily: 'Urbanist-SemiBold', color: '#fff',
  },
  listContent: {
    padding: 16,
    paddingBottom: 200,
  },
  empty: {
    ...g.shadow,
    backgroundColor: g.glass(0.08),
    borderRadius: 18,
    padding: 32,
    alignItems: 'center',
    marginTop: 20,
    borderWidth: 1,
    borderColor: g.line(0.12),
  },
  emptyIconWrap: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: 'rgba(112,143,150,0.12)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  emptyText: {
    fontFamily: 'Urbanist-Bold', fontSize: 16,
    color: g.ink(),
    marginBottom: 4,
  },
  emptySubtext: {
    fontSize: 13,
    color: g.ink(0.45),
    textAlign: 'center',
  },
});
