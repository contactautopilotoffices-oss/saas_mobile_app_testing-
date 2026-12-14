/**
 * Figma 03 Meeting rooms · 01 "Meeting rooms": credits card (passed in as `header`), capacity chips and room cards.
 * Web rules (saas_one TenantRoomBooking.tsx + GET /api/meeting-rooms/available): capacity chips Any size / 2-4 / 6-10 / 12+
 * filter rooms with capacity ≥ 0 / 2 / 6 / 12 (the route's `gte('capacity', n)`); active rooms only; availability comes from
 * today's confirmed bookings and the admin slots (see slotRules). Tapping a room opens RoomDetail (Figma 02 / 03).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView, RefreshControl, ActivityIndicator } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { DoorOpen, CloudOff } from 'lucide-react-native';
import { getMeetingRooms, getMeetingRoomBookingsByDate, getMeetingRoomSlotsApi, MeetingRoom, MeetingRoomCredit, MeetingRoomSlot } from '@/services/meetingRoomService';
import { useMeetingRoomStore } from '@/stores/meetingRoomStore';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { FilterChip, EmptyState } from '@/components/ops/primitives';
import { Appear } from '@/components/ops/Filters';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { RoomArt } from './RoomArt';
import { RoomDetail, availabilityKey } from './RoomDetail';
import { formatLocalDate, roomTodayStatus, toMins } from './slotRules';
import { createClient } from '@/utils/supabase/client';
import { OpsSkeleton } from '@/components/ops/States';

/** Shared with AdminSlotManager, so admin slot edits refresh this list too. */
export const SLOTS_KEY = ['meeting-rooms', 'slots'] as const;
const NO_SLOTS: MeetingRoomSlot[] = [];

const CAPACITY = [
  { label: 'Any size', value: 0 },
  { label: '2 to 4', value: 2 },
  { label: '6 to 10', value: 6 },
  { label: '12+', value: 12 },
];

const TONE: Record<string, string> = { free: '#059669', partial: '#D97706', busy: '#E11D48', full: OC.textMuted };

export function RoomsBrowse({
  propertyId,
  credit,
  canViewAll,
  header,
  onBooked,
  bottomPad = 160,
  openRoomId,
  onOpenRoomHandled,
}: {
  propertyId: string;
  credit?: MeetingRoomCredit | null;
  canViewAll?: boolean;
  header?: React.ReactNode;
  onBooked?: () => void;
  bottomPad?: number;
  /** Open this room's booking page straight away (dashboard room card tap). */
  openRoomId?: string;
  onOpenRoomHandled?: () => void;
}) {
  const queryClient = useQueryClient();
  const [capacity, setCapacity] = useState(0);
  const [open, setOpen] = useState<MeetingRoom | null>(null);
  const todayStr = formatLocalDate(new Date());

  const { data: slots = NO_SLOTS } = useServerQuery<MeetingRoomSlot[]>(SLOTS_KEY, async () => {
    const res = await getMeetingRoomSlotsApi();
    if (res.error) throw new Error(res.error);
    return res.slots ?? [];
  });

  const roomsQ = useServerQuery<MeetingRoom[]>(
    ['meeting-rooms', propertyId, 'rooms', 'active'],
    async () => {
      const res = await getMeetingRooms(propertyId, 'active');
      if (res.error) throw new Error(res.error);
      return res.rooms ?? [];
    },
    { enabled: !!propertyId, staleTime: 60 * 1000 },
  );

  // Dashboard "Today's availability" card → straight to that room's booking page (owner 2026-12-08).
  useEffect(() => {
    if (!openRoomId || !roomsQ.data) return;
    const room = roomsQ.data.find((r) => r.id === openRoomId);
    if (room) setOpen(room);
    onOpenRoomHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRoomId, roomsQ.data]);

  // No keepPreviousData: another day's bookings must never make a booked slot look free.
  const todayQ = useServerQuery<{ bookings: any[] }>(
    availabilityKey(propertyId, todayStr),
    async () => {
      const res = await getMeetingRoomBookingsByDate(propertyId, todayStr);
      if (res.error) throw new Error(res.error);
      return { bookings: res.bookings ?? [] };
    },
    { enabled: !!propertyId, staleTime: 30 * 1000 },
  );

  // Bridge: AdminBookingList invalidates the store's per-date entry after a cancellation; mirror that into the query cache.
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

  // Web 059364c5: free slots update live when anyone books or cancels at this property (realtime on
  // meeting_room_bookings). Refetches every loaded day for the property; quiet if realtime is unavailable.
  useEffect(() => {
    if (!propertyId) return;
    let supabase: ReturnType<typeof createClient> | null = null;
    let channel: any = null;
    try {
      supabase = createClient();
      channel = supabase
        .channel(`meeting_room_bookings_${propertyId}_${Date.now()}`)
        .on(
          'postgres_changes' as any,
          { event: '*', schema: 'public', table: 'meeting_room_bookings', filter: `property_id=eq.${propertyId}` },
          () => { queryClient.invalidateQueries({ queryKey: ['meeting-rooms', propertyId, 'availability'] }); },
        )
        .subscribe();
    } catch {
      channel = null;
    }
    return () => {
      if (supabase && channel) supabase.removeChannel(channel);
    };
  }, [propertyId, queryClient]);

  const { refreshing, onRefresh } = usePullToRefresh(async () => {
    await Promise.all([roomsQ.refetch(), todayQ.refetch()]);
  });

  const now = new Date();
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const rooms = useMemo(() => (roomsQ.data ?? []).filter((r) => (Number(r.capacity) || 0) >= capacity), [roomsQ.data, capacity]);
  const bookingsFor = (id: string) => (todayQ.data?.bookings ?? []).filter((b: any) => b.meeting_room_id === id);
  const openStatus = open ? roomTodayStatus(bookingsFor(open.id), slots, nowMins) : null;

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: bottomPad, gap: 16 }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={OC.primary} />}
      >
        {header}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20 }}>
          {CAPACITY.map((c) => (
            <FilterChip key={c.value} label={c.label} active={capacity === c.value} onPress={() => setCapacity(c.value)} />
          ))}
        </ScrollView>

        {roomsQ.isLoading && !roomsQ.data ? (
          <OpsSkeleton variant="rooms" count={2} style={{ marginTop: 12 }} />
        ) : roomsQ.isError && !roomsQ.data ? (
          <Pressable onPress={() => roomsQ.refetch()}>
            <EmptyState icon={CloudOff} title="Couldn't load rooms" sub="Check your connection and tap to try again." />
          </Pressable>
        ) : rooms.length === 0 ? (
          <EmptyState icon={DoorOpen} title="No rooms match" sub={capacity ? 'Try another size.' : 'No meeting rooms are open for booking here yet.'} />
        ) : (
          rooms.map((room, i) => {
            const status = roomTodayStatus(bookingsFor(room.id), slots, nowMins);
            const nextFree = status.tone === 'busy' ? bookingsFor(room.id).find((b: any) => toMins(b.start_time) <= nowMins && toMins(b.end_time) > nowMins) : null;
            return (
              <Appear key={`${capacity}-${room.id}`} index={i}>
                <Pressable onPress={() => setOpen(room)} style={({ pressed }) => [c.card, pressed && { opacity: 0.92, transform: [{ scale: 0.995 }] }]} accessibilityRole="button" accessibilityLabel={`${room.name}, ${status.label}`}>
                  <View style={c.art}>
                    <RoomArt photoUrl={room.photo_url} style={StyleSheet.absoluteFill} />
                    <View style={c.chip}>
                      <View style={[c.dot, { backgroundColor: TONE[status.tone] }]} />
                      <Text style={c.chipText}>{status.label}</Text>
                    </View>
                  </View>
                  <View style={c.foot}>
                    <View style={{ flex: 1 }}>
                      <Text style={c.name} numberOfLines={1}>
                        {room.name}
                      </Text>
                      <Text style={c.meta} numberOfLines={1}>
                        {[`${room.capacity} seats`, room.location].filter(Boolean).join(' · ')}
                        {nextFree ? ` · free at ${String(nextFree.end_time).slice(0, 5)}` : ''}
                      </Text>
                    </View>
                    {room.hourly_rate != null ? (
                      <Text style={c.rate}>{Number(room.hourly_rate) > 0 ? `₹${Number(room.hourly_rate).toLocaleString('en-IN')}/hr` : 'Free'}</Text>
                    ) : null}
                  </View>
                </Pressable>
              </Appear>
            );
          })
        )}
      </ScrollView>

      <RoomDetail
        room={open}
        visible={!!open}
        onClose={() => setOpen(null)}
        propertyId={propertyId}
        slots={slots}
        credit={credit}
        canViewAll={canViewAll}
        todayLabel={openStatus?.label ?? 'Available now'}
        onRefresh={() => Promise.all([roomsQ.refetch(), todayQ.refetch()])}
        onBooked={() => {
          queryClient.invalidateQueries({ queryKey: availabilityKey(propertyId, todayStr) });
          onBooked?.();
        }}
      />
    </View>
  );
}

const c = StyleSheet.create({
  card: { backgroundColor: '#fff', borderRadius: 26, overflow: 'hidden', ...shadowCard },
  art: { height: 150, backgroundColor: '#EDF1F2' },
  chip: { position: 'absolute', left: 12, top: 12, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#fff', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  chipText: { fontFamily: OF.display, fontSize: 13, color: OC.text },
  foot: { flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 16, paddingVertical: 14, gap: 10 },
  name: { fontFamily: OF.display, fontSize: 18, color: OC.text },
  meta: { fontFamily: OF.body, fontSize: 14, color: OC.textSoft, marginTop: 3 },
  rate: { fontFamily: OF.body, fontSize: 13, color: OC.textSoft, marginTop: 4 },
});
