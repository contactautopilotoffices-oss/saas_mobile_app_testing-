/**
 * Figma 03 Meeting rooms · 02 "Room pick time" and 03 "Sheet Confirm booking".
 * Web rules (saas_one frontend/components/meeting-rooms/TenantRoomBooking.tsx + RoomCard.tsx, POST /api/meeting-room-bookings):
 *  - next 14 days; book one admin-defined slot ("Slots") or any start/end ("Custom time", web RoomCard isCustomTime;
 *    owner 2026-12-08 brought it back after the 2026-11-20 slot-only swap). Custom time: end after start, at least
 *    30 minutes, not in the past, no overlap (slotRules.customTimeError). A partly booked slot books its largest free
 *    ≥30 min segment; on today a running slot only offers what is left of it;
 *  - the room's booked times for the day are listed, so a custom time can be chosen around them;
 *  - web live conflict check: availability refreshes every 15 s while open (web polls 8 s + realtime); if someone
 *    books the picked time meanwhile, the pick is dropped and the confirm sheet says so instead of failing on submit;
 *  - confirm: Company (optional) only when the server says canViewAll (admin books for a client; credits come from
 *    that company), guest email (optional), notes/comment (optional);
 *  - credits: the route deducts the booked hours and refuses when credits are short (message shown as is). The bar
 *    warns before sending when the picked time needs more hours than are left;
 *  - tap the photo to see it full screen (web RoomCard showPhoto); all amenities are listed.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView, Modal, StatusBar, ActivityIndicator, TextInput, Platform, RefreshControl } from 'react-native';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { OpsSkeleton } from '@/components/ops/States';
import Animated, { FadeIn, FadeInDown, ZoomIn, useAnimatedStyle, useSharedValue, withRepeat, withTiming, Easing } from 'react-native-reanimated';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Image } from 'expo-image';
import { useQueryClient } from '@tanstack/react-query';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { ChevronLeft, Check, ChevronDown, Clock, X, Maximize2, CalendarCheck, ArrowRight } from 'lucide-react-native';
import {
  createMeetingRoomBooking,
  getMeetingRoomBookingsByDate,
  getCompaniesWithCreditsApi,
  MeetingRoom,
  MeetingRoomCredit,
  MeetingRoomSlot,
} from '@/services/meetingRoomService';
import { useServerQuery } from '@/hooks/useServerQuery';
import { useAuth } from '@/hooks/useAuth';
import { queryKeys } from '@/utils/queryKeys';
import * as haptics from '@/lib/haptics';
import { sounds } from '@/lib/sounds';
import { refreshDashboardAfterBooking } from '@/lib/meetingLive';
import { track } from '@/lib/analytics';
import { AppToast } from '@/components/ui/AppToast';
import { OpsSheet } from '@/components/ops/Sheets';
import { EmptyState, Segmented } from '@/components/ops/primitives';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { CalendarClock, BellRing } from 'lucide-react-native';
import { RoomArt } from './RoomArt';
import {
  slotAvailability,
  formatLocalDate,
  time12,
  hoursBetween,
  hoursLabel,
  cleanBookingError,
  toMins,
  toTime,
  nowCut,
  customTimeError,
  clashes,
  SlotState,
} from './slotRules';

export const availabilityKey = (propertyId: string, dateStr: string) => ['meeting-rooms', propertyId, 'availability', dateStr] as const;

const amenityLabel = (a: string) => a.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase()).replace('Tv', 'TV');

type Mode = 'slots' | 'custom';
type Pick = { slotId: string; start: string; end: string; partial: boolean };

const PAST_DAYS = 7;
const DURATIONS = [30, 60, 90, 120, 180];
const DAY_END = 23 * 60 + 59;
const durLabel = (m: number) => hoursLabel(m / 60);

/** Default custom start: the next half hour on today, 9 AM on other days. */
function defaultStart(isToday: boolean, nowMins: number) {
  if (!isToday) return 9 * 60;
  return Math.min(Math.ceil(nowCut(nowMins) / 30) * 30, 23 * 60);
}

function minsToDate(mins: number) {
  const d = new Date();
  d.setHours(Math.floor(mins / 60), mins % 60, 0, 0);
  return d;
}

function TimeField({ label, mins, onChange }: { label: string; mins: number; onChange: (m: number) => void }) {
  const [open, setOpen] = useState(false);
  const handle = (event: DateTimePickerEvent, date?: Date) => {
    if (Platform.OS === 'android') setOpen(false);
    if (event.type === 'set' && date) onChange(date.getHours() * 60 + date.getMinutes());
  };
  return (
    <View style={{ flex: 1 }}>
      <Text style={st.fieldLabel}>{label}</Text>
      <Pressable
        onPress={() => {
          haptics.select();
          setOpen((o) => !o);
        }}
        style={st.timeBtn}
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${time12(toTime(mins))}. Change`}
      >
        <Clock size={16} color={OC.textMuted} />
        <Text style={st.timeText}>{time12(toTime(mins))}</Text>
      </Pressable>
      {open ? (
        <DateTimePicker
          value={minsToDate(mins)}
          mode="time"
          minuteInterval={Platform.OS === 'ios' ? 5 : undefined}
          display={Platform.OS === 'ios' ? 'spinner' : 'default'}
          themeVariant="light"
          onChange={handle}
        />
      ) : null}
    </View>
  );
}

export function RoomDetail({
  room,
  visible,
  onClose,
  propertyId,
  slots,
  credit,
  canViewAll,
  todayLabel,
  onBooked,
  onRefresh: onRefreshParent,
}: {
  room: MeetingRoom | null;
  visible: boolean;
  onClose: () => void;
  propertyId: string;
  slots: MeetingRoomSlot[];
  credit?: MeetingRoomCredit | null;
  canViewAll?: boolean;
  todayLabel: string;
  onBooked?: () => void;
  /** Reloads what the parent owns (time slots, room list, credits) on pull-to-refresh. */
  onRefresh?: () => unknown | Promise<unknown>;
}) {
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  // Owner 2026-12-08: past days can be looked at (what was booked), never booked. 7 days back, today, 13 ahead.
  const days = useMemo(() => Array.from({ length: PAST_DAYS + 14 }, (_, i) => new Date(Date.now() + (i - PAST_DAYS) * 86400000)), []);
  const [dayIndex, setDayIndex] = useState(PAST_DAYS);
  const dayStripRef = useRef<{ scrollTo: (o: { x: number; animated?: boolean }) => void } | null>(null);
  const todayX = useRef(0);
  const [mode, setMode] = useState<Mode>(slots.length ? 'slots' : 'custom');
  const [slotPick, setSlotPick] = useState<Pick | null>(null);
  const [gridW, setGridW] = useState(0);
  const [cStart, setCStart] = useState(9 * 60);
  const [cEnd, setCEnd] = useState(10 * 60);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [companyId, setCompanyId] = useState('');
  const [companyOpen, setCompanyOpen] = useState(false);
  const [guestEmail, setGuestEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [booking, setBooking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const date = days[dayIndex];
  const dateStr = formatLocalDate(date);
  const isToday = dayIndex === PAST_DAYS;
  const isPastDay = dayIndex < PAST_DAYS;
  const now = new Date();
  const nowMins = now.getHours() * 60 + now.getMinutes();

  // Opens on Slots (web "Quick Picks" first); with no admin slots custom time is the only way to book
  // (web: "No predefined slots available. Use Custom Time."). Re-checked on open: this stays mounted while closed,
  // so the slot list may only have loaded after the first render.
  useEffect(() => {
    if (visible && room) track('room_opened');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, room?.id]);
  useEffect(() => {
    if (visible) setMode(slots.length ? 'slots' : 'custom');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, room?.id]);
  useEffect(() => {
    if (!slots.length) setMode('custom');
  }, [slots.length]);

  // Fresh custom defaults for each day (and each room opened).
  useEffect(() => {
    if (!visible) return;
    const s = defaultStart(isToday, nowMins);
    setCStart(s);
    setCEnd(Math.min(s + 60, DAY_END));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, dayIndex, room?.id]);

  // Same cache entry as the list, so booked slots never show free. Polled while open (web live slot sync).
  const avail = useServerQuery(
    availabilityKey(propertyId, dateStr),
    async () => {
      const res = await getMeetingRoomBookingsByDate(propertyId, dateStr);
      if (res.error) throw new Error(res.error);
      return { bookings: res.bookings ?? [] };
    },
    { enabled: visible && !!propertyId && !!room, staleTime: 15 * 1000, refetchInterval: visible ? 15 * 1000 : false },
  );
  // Owner 2026-12-14: "on booking page I am not able to refresh". Pull down reloads bookings, slots and credits.
  const pull = usePullToRefresh(async () => {
    await Promise.all([avail.refetch(), onRefreshParent?.()]);
  });
  const roomBookings = useMemo(
    () =>
      ((avail.data as any)?.bookings ?? [])
        .filter((b: any) => b.meeting_room_id === room?.id && b.status !== 'cancelled')
        .sort((a: any, b: any) => toMins(a.start_time) - toMins(b.start_time)),
    [avail.data, room?.id],
  );

  const companiesQ = useServerQuery(
    ['meeting-rooms', 'companies', propertyId],
    async () => {
      const res = await getCompaniesWithCreditsApi(propertyId);
      if (res.error) throw new Error(res.error);
      return (res.companies ?? []).map((c: any) => ({ id: String(c.id), name: String(c.name ?? 'Company') }));
    },
    { enabled: visible && !!canViewAll && !!propertyId, staleTime: 5 * 60 * 1000 },
  );
  const companies = (companiesQ.data as { id: string; name: string }[] | undefined) ?? [];

  // "Booked today" only has times (the availability route sends no booker). Mark the ones that are yours or your
  // company's from the booking lists this app already holds (my bookings, company bookings), matched by room/day/time.
  const { user } = useAuth();
  const whoseKey = (b: any) => `${b.meeting_room_id}|${String(b.booking_date ?? dateStr).split('T')[0]}|${toMins(b.start_time)}|${toMins(b.end_time)}`;
  const mineSet = new Set<string>();
  const companySet = new Set<string>();
  ((queryClient.getQueryData(queryKeys.property.rooms(propertyId)) as any)?.bookings ?? []).forEach((b: any) => {
    if (b.user_id === user?.id && b.status !== 'cancelled') mineSet.add(whoseKey(b));
  });
  ((queryClient.getQueryData(['meeting-rooms', propertyId, 'company-bookings']) as any)?.bookings ?? []).forEach((b: any) => {
    if (b.status === 'cancelled') return;
    if (b.user_id === user?.id) mineSet.add(whoseKey(b));
    else companySet.add(whoseKey(b));
  });
  const whose = (b: any) => {
    const k = whoseKey({ ...b, meeting_room_id: room?.id, booking_date: dateStr });
    return mineSet.has(k) ? 'mine' : companySet.has(k) ? 'company' : '';
  };

  const states = useMemo(
    () =>
      slots.map(
        (sl) => [sl, isPastDay ? ({ type: 'PAST' } as SlotState) : slotAvailability(sl, roomBookings, isToday, nowMins)] as [MeetingRoomSlot, SlotState],
      ),
    [slots, roomBookings, isToday, isPastDay, nowMins],
  );

  const customErr = isPastDay ? 'This day has passed.' : customTimeError(cStart, cEnd, roomBookings, isToday, nowMins);
  const pick: Pick | null = isPastDay
    ? null
    : mode === 'custom'
      ? customErr
        ? null
        : { slotId: 'custom', start: toTime(cStart), end: toTime(cEnd), partial: false }
      : slotPick;

  // Web live conflict detection: someone else booked the picked slot while this screen was open.
  const pickClash = !!pick && !booking && clashes(pick.start, pick.end, roomBookings);
  useEffect(() => {
    if (mode !== 'slots' || !slotPick || booking || confirmOpen) return;
    if (clashes(slotPick.start, slotPick.end, roomBookings)) {
      setSlotPick(null);
      setNotice('That time was just booked by someone else. Pick another.');
      haptics.warning?.();
    }
  }, [roomBookings, slotPick, mode, booking, confirmOpen]);

  const resetForm = () => {
    setSlotPick(null);
    setCompanyId('');
    setCompanyOpen(false);
    setGuestEmail('');
    setNotes('');
    setError('');
    setNotice('');
  };
  const [booked, setBooked] = useState<{ id?: string; room: string; day: string; range: string; hours: number; left: number | null } | null>(null);
  const finish = (openBooking?: boolean) => {
    const id = booked?.id;
    setBooked(null);
    resetForm();
    setDayIndex(PAST_DAYS);
    onClose();
    if (openBooking && id) router.push(`/property/${propertyId}/rooms?tab=bookings&bookingId=${id}` as any);
  };
  const close = () => {
    if (booked) return finish();
    if (booking) return;
    setConfirmOpen(false);
    setPhotoOpen(false);
    resetForm();
    setDayIndex(PAST_DAYS);
    onClose();
  };

  const hours = pick ? hoursBetween(pick.start, pick.end) : 0;
  const remaining = credit ? Number(credit.remaining_hours) || 0 : null;
  const short = remaining != null && !!pick && hours > remaining;
  const dayWord = isToday ? 'Today' : date.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  const range = pick ? `${time12(pick.start, false)} to ${time12(pick.end)}` : '';

  const book = async () => {
    if (!room || !pick || booking || pickClash) return;
    setBooking(true);
    sounds.tap();
    setError('');
    try {
      const res = await createMeetingRoomBooking({
        meetingRoomId: room.id,
        propertyId,
        date: dateStr,
        startTime: pick.start,
        endTime: pick.end,
        comment: notes.trim() || undefined,
        attendeeEmail: guestEmail.trim() || undefined,
        companyId: canViewAll && companyId ? companyId : undefined,
      });
      if (res.error) {
        track('booking_failed', { mode });
        setError(cleanBookingError(res.error));
        return;
      }
      haptics.success();
      sounds.success();
      track('booking_confirmed', { hours, mode, days_ahead: dayIndex - PAST_DAYS, notes: !!notes.trim(), guest: !!guestEmail.trim() });
      await queryClient.invalidateQueries({ queryKey: availabilityKey(propertyId, dateStr) });
      onBooked?.();
      refreshDashboardAfterBooking();
      // Same as a raised ticket: a full success screen with what was booked, not just a toast.
      setConfirmOpen(false);
      setBooked({
        id: (res as any).booking?.id,
        room: room.name,
        day: dayWord,
        range,
        hours,
        left: remaining != null ? Math.max(0, remaining - hours) : null,
      });
    } catch (e: any) {
      track('booking_failed', { mode, network: true });
      setError(e?.message || 'Could not book this room.');
    } finally {
      setBooking(false);
    }
  };

  if (!room) return null;
  const amenities = (room.amenities ?? []).map(amenityLabel);
  const meta = [`${room.capacity} seats`, room.location || null].filter(Boolean).join(' · ');
  const companyName = companies.find((c) => c.id === companyId)?.name;
  const loadingDay = avail.isLoading && !avail.data;

  const setStart = (m: number) => {
    setNotice('');
    const len = Math.max(30, cEnd - cStart);
    setCStart(m);
    setCEnd(Math.min(m + len, DAY_END));
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close} statusBarTranslucent>
      <StatusBar barStyle="light-content" />
      <View style={{ flex: 1, backgroundColor: OC.bg }}>
        <ScrollView
          contentContainerStyle={{ paddingBottom: insets.bottom + 120 }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor="#fff" colors={[OC.primary]} progressViewOffset={insets.top + 8} />}
        >
          <Pressable
            style={st.hero}
            onPress={() => room.photo_url && setPhotoOpen(true)}
            disabled={!room.photo_url}
            accessibilityRole={room.photo_url ? 'imagebutton' : undefined}
            accessibilityLabel={room.photo_url ? `See ${room.name} photo` : undefined}
          >
            <RoomArt photoUrl={room.photo_url} style={StyleSheet.absoluteFill} chairs />
            <LinearGradient colors={['rgba(0,0,0,0.25)', 'rgba(0,0,0,0)', 'rgba(16,24,32,0.82)']} locations={[0, 0.4, 1]} style={StyleSheet.absoluteFill} />
            <View style={{ paddingTop: insets.top + 10, flexDirection: 'row', justifyContent: 'space-between' }}>
              <Pressable onPress={close} style={st.glass} accessibilityRole="button" accessibilityLabel="Back">
                <ChevronLeft size={22} color="#fff" />
              </Pressable>
              {room.photo_url ? (
                <View style={st.glass} pointerEvents="none">
                  <Maximize2 size={18} color="#fff" />
                </View>
              ) : null}
            </View>
            <View style={{ flex: 1 }} />
            <View style={st.chip}>
              <Text style={st.chipText}>{isToday ? todayLabel : isPastDay ? `${dayWord} · past` : dayWord}</Text>
            </View>
            <Text style={st.title} numberOfLines={2}>
              {room.name}
            </Text>
            <Text style={st.meta} numberOfLines={2}>
              {meta}
            </Text>
          </Pressable>

          {amenities.length ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 14, gap: 6 }}>
              {amenities.map((a) => (
                <View key={a} style={st.amenity}>
                  <Text style={st.amenityText}>{a}</Text>
                </View>
              ))}
            </ScrollView>
          ) : null}

          <ScrollView
            ref={dayStripRef as any}
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 20, paddingVertical: 14, gap: 8 }}
          >
            {days.map((d, i) => {
              const on = i === dayIndex;
              const past = i < PAST_DAYS;
              return (
                <Pressable
                  key={i}
                  onLayout={
                    i === PAST_DAYS
                      ? (e) => {
                          // Open on today, with yesterday just peeking in on the left so past days are discoverable.
                          if (todayX.current) return;
                          todayX.current = e.nativeEvent.layout.x;
                          dayStripRef.current?.scrollTo({ x: Math.max(0, e.nativeEvent.layout.x - 70), animated: false });
                        }
                      : undefined
                  }
                  onPress={() => {
                    if (!on) haptics.select();
                    setDayIndex(i);
                    setSlotPick(null);
                    setNotice('');
                  }}
                  style={[st.day, past && st.dayPast, on && st.dayOn]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`${d.toDateString()}${past ? ', past, view only' : ''}`}
                >
                  <Text style={[st.dayText, past && { color: OC.textSoft }, on && { color: '#fff' }]}>
                    {i === PAST_DAYS ? 'Today' : i === PAST_DAYS - 1 ? 'Yesterday' : d.toLocaleDateString('en-US', { weekday: 'short' })}{' '}
                    {i === PAST_DAYS - 1 ? '' : d.getDate()}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={{ paddingHorizontal: 20 }}>
            <View style={st.sectionRow}>
              <Text style={st.section}>{isPastDay ? 'THIS DAY HAS PASSED' : 'PICK A TIME'}</Text>
            </View>
            {isPastDay ? (
              <View style={st.pastBanner}>
                <Clock size={16} color={OC.textMuted} />
                <Text style={st.pastBannerText}>You can see what was booked on {dayWord}, but past days can't be booked.</Text>
              </View>
            ) : null}
            {slots.length && !isPastDay ? (
              <View style={{ marginBottom: 14 }}>
                <Segmented
                  options={[
                    { key: 'slots', label: 'Slots' },
                    { key: 'custom', label: 'Custom time' },
                  ]}
                  value={mode}
                  onChange={(m) => {
                    setMode(m as Mode);
                    setNotice('');
                  }}
                />
              </View>
            ) : null}

            {loadingDay ? (
              <OpsSkeleton variant="slots" count={8} />
            ) : isPastDay ? null : mode === 'slots' ? (
              <View style={st.grid} onLayout={(e) => setGridW(e.nativeEvent.layout.width)}>
                {states.map(([sl, a]) => {
                  const tileW = gridW ? Math.floor((gridW - 8 * 3) / 4) : undefined;
                  // Slots are shared by all rooms; a slot that isn't one hour (e.g. 10:30 AM to 6:30 PM) shows its end,
                  // so two slots starting at 11:00 can be told apart.
                  const odd = toMins(sl.end_time) - toMins(sl.start_time) !== 60;
                  const passed = a.type === 'PAST';
                  const disabled = a.type === 'BOOKED' || passed;
                  const on = slotPick?.slotId === sl.id;
                  const partial = a.type === 'PARTIAL';
                  if (passed) {
                    // Owner 2026-12-08: a time that has gone by shows blank and can't be picked.
                    return (
                      <View
                        key={sl.id}
                        style={[st.slot, tileW ? { width: tileW } : null, st.slotPassed]}
                        accessibilityLabel={`${time12(sl.start_time)}, time has passed`}
                        accessible
                      >
                        <Text style={st.slotPassedText}>{time12(sl.start_time, false)}</Text>
                        {odd ? <Text style={st.slotPassedText}>–{time12(sl.end_time, false)}</Text> : null}
                      </View>
                    );
                  }
                  return (
                    <Pressable
                      key={sl.id}
                      disabled={disabled}
                      onPress={() => {
                        if (a.type !== 'AVAILABLE' && a.type !== 'PARTIAL') return;
                        haptics.select();
                        setNotice('');
                        setSlotPick(on ? null : { slotId: sl.id, start: a.start, end: a.end, partial });
                      }}
                      style={[st.slot, tileW ? { width: tileW } : null, odd && { height: 70 }, disabled && st.slotOff, on && st.slotOn]}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on, disabled }}
                      accessibilityLabel={`${time12(sl.start_time)} to ${time12(sl.end_time)}${disabled ? ', unavailable' : partial ? ', partly free' : ''}`}
                    >
                      <Text style={[st.slotTime, disabled && st.slotTimeOff, on && { color: '#fff' }]}>{time12(sl.start_time, false)}</Text>
                      <Text style={[st.slotAmPm, disabled && st.slotTimeOff, on && { color: 'rgba(255,255,255,0.75)' }]}>
                        {partial
                          ? toMins(a.start) !== toMins(sl.start_time)
                            ? `from ${time12(a.start, false)}`
                            : `till ${time12(a.end, false)}`
                          : a.type === 'BOOKED'
                            ? 'booked'
                            : odd
                              ? `till ${time12(sl.end_time)}`
                              : toMins(sl.start_time) >= 720
                                ? 'PM'
                                : 'AM'}
                      </Text>
                      {partial && !on ? <View style={st.partialDot} /> : null}
                    </Pressable>
                  );
                })}
              </View>
            ) : (
              <View style={st.customCard}>
                <View style={{ flexDirection: 'row', gap: 12 }}>
                  <TimeField label="Start" mins={cStart} onChange={setStart} />
                  <TimeField
                    label="End"
                    mins={cEnd}
                    onChange={(m) => {
                      setNotice('');
                      setCEnd(m);
                    }}
                  />
                </View>
                <Text style={[st.fieldLabel, { marginTop: 14 }]}>Length</Text>
                <View style={st.durRow}>
                  {DURATIONS.map((d) => {
                    const on = cEnd - cStart === d;
                    const fits = cStart + d <= DAY_END;
                    return (
                      <Pressable
                        key={d}
                        disabled={!fits}
                        onPress={() => {
                          haptics.select();
                          setNotice('');
                          setCEnd(cStart + d);
                        }}
                        style={[st.dur, on && st.durOn, !fits && { opacity: 0.4 }]}
                        accessibilityRole="button"
                        accessibilityState={{ selected: on, disabled: !fits }}
                      >
                        <Text style={[st.durText, on && { color: '#fff' }]}>{durLabel(d)}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                {customErr ? (
                  <Text style={st.customErr}>{customErr}</Text>
                ) : (
                  <Text style={st.customOk}>
                    {time12(toTime(cStart), false)} to {time12(toTime(cEnd))} is free · {hoursLabel((cEnd - cStart) / 60)}
                  </Text>
                )}
              </View>
            )}

            {!loadingDay && !isPastDay && mode === 'slots' && slots.length === 0 ? (
              <EmptyState icon={CalendarClock} title="No time slots yet" sub="Use Custom time to book." />
            ) : null}

            {!loadingDay ? (
              <View style={st.bookedBox}>
                <Text style={st.bookedTitle}>{isToday ? 'Booked today' : `Booked on ${dayWord}`}</Text>
                {roomBookings.length ? (
                  <Text style={st.bookedSub}>{isPastDay ? 'Times this room was in use.' : 'These times are taken and cannot be booked.'}</Text>
                ) : null}
                {roomBookings.length ? (
                  <View style={st.bookedWrap}>
                    {roomBookings.map((b: any) => {
                      const w = whose(b);
                      return (
                        <View
                          key={b.id ?? `${b.start_time}-${b.end_time}`}
                          style={[st.bookedChip, w === 'mine' && st.bookedChipMine, w === 'company' && st.bookedChipCompany]}
                        >
                          <Text style={[st.bookedChipText, w === 'mine' && { color: '#047857' }, w === 'company' && { color: '#1D4ED8' }]}>
                            {time12(b.start_time, false)} to {time12(b.end_time)}
                            {w === 'mine' ? ' · You' : w === 'company' ? ' · Your team' : ''}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                ) : (
                  <Text style={st.bookedNone}>{isPastDay ? 'Nothing was booked that day.' : 'Nothing booked yet. Every time is free.'}</Text>
                )}
              </View>
            ) : null}

            {notice ? <Text style={[st.hint, { color: OC.errorText }]}>{notice}</Text> : null}
            {mode === 'slots' && slotPick?.partial ? (
              <Text style={st.hint}>Only {time12(slotPick.start, false)} to {time12(slotPick.end)} is free in this slot. That is what will be booked.</Text>
            ) : null}
            {credit && !isPastDay ? (
              <Text style={[st.hint, short && { color: OC.errorText }]}>
                {short
                  ? `This needs ${hoursLabel(hours)} but only ${hoursLabel(remaining ?? 0)} of credits are left. Pick a shorter time or request a refill.`
                  : `${hoursLabel(remaining ?? 0)} of credits left. Booking uses one credit hour per hour.`}
              </Text>
            ) : null}
          </View>
        </ScrollView>

        {/* Owner 2026-12-14: floating button (no white bar). Light pill until a time is picked, then a solid "Book" pill. */}
        <View style={[st.bar, { paddingBottom: insets.bottom + 14 }]} pointerEvents="box-none">
          <Animated.View key={pick && !short && !isPastDay ? 'ready' : 'idle'} entering={FadeInDown.springify().damping(18)}>
            <Pressable
              onPress={() => {
                haptics.tap();
                setError('');
                avail.refetch();
                setConfirmOpen(true);
              }}
              disabled={!pick || short || isPastDay}
              style={({ pressed }) => [
                st.fab,
                pick && !short && !isPastDay ? st.fabReady : st.fabIdle,
                pressed && { transform: [{ scale: 0.97 }] },
              ]}
              accessibilityRole="button"
              accessibilityState={{ disabled: !pick || short || isPastDay }}
            >
              {pick && !short && !isPastDay ? (
                <>
                  <View style={st.fabIcon}>
                    <CalendarCheck size={18} color={OC.navy} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={st.fabText} numberOfLines={1}>Book {range}</Text>
                    <Text style={st.fabSub} numberOfLines={1}>
                      {dayWord}{credit ? ` · uses ${hoursLabel(hours)} credit` : ''}
                    </Text>
                  </View>
                  <ArrowRight size={20} color="#fff" />
                </>
              ) : (
                <>
                  <Clock size={18} color={OC.textMuted} />
                  <Text style={st.fabIdleText} numberOfLines={1}>
                    {isPastDay
                      ? "Past days can't be booked"
                      : short
                        ? 'Not enough credits for this time'
                        : mode === 'custom'
                          ? 'Pick a free start and end time'
                          : 'Pick a time slot to book'}
                  </Text>
                </>
              )}
            </Pressable>
          </Animated.View>
        </View>

        <OpsSheet visible={confirmOpen} onClose={() => !booking && setConfirmOpen(false)} title="Confirm booking" maxHeight="88%">
          <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }}>
            {/* Owner 2026-12-14: clearer confirm screen. Room with photo, then date and time as tiles, then credits. */}
            <View style={st.sumCard}>
              <View style={st.sumTop}>
                {room.photo_url ? (
                  <Image source={{ uri: room.photo_url }} style={st.sumThumb} contentFit="cover" cachePolicy="memory-disk" />
                ) : (
                  <View style={[st.sumThumb, { alignItems: 'center', justifyContent: 'center' }]}>
                    <CalendarCheck size={22} color="#fff" />
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <Text style={st.sumRoom} numberOfLines={1}>{room.name}</Text>
                  <Text style={st.sumMeta} numberOfLines={1}>{room.capacity} seats{room.location ? ` · ${room.location}` : ''}</Text>
                </View>
              </View>
              <View style={st.sumTiles}>
                <View style={st.sumTile}>
                  <Text style={st.sumTileLabel}>DATE</Text>
                  <Text style={st.sumTileValue} numberOfLines={1}>
                    {date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}
                  </Text>
                  <Text style={st.sumTileSub}>{dayWord}</Text>
                </View>
                <View style={st.sumTile}>
                  <Text style={st.sumTileLabel}>TIME</Text>
                  <Text style={st.sumTileValue} numberOfLines={1} adjustsFontSizeToFit>{range}</Text>
                  <Text style={st.sumTileSub}>{pick ? hoursLabel(hours) : ''}</Text>
                </View>
              </View>
              {credit ? (
                <View style={st.sumCreditRow}>
                  <Text style={st.sumCredit}>Uses {hoursLabel(hours)} credit</Text>
                  <Text style={st.sumCreditLeft}>{hoursLabel(Math.max(0, (remaining ?? 0) - hours))} left after</Text>
                </View>
              ) : null}
            </View>
            <Text style={st.formTitle}>Add details (optional)</Text>
            <View style={st.form}>
              {canViewAll && companies.length > 0 ? (
                <View style={st.field}>
                  <Text style={st.fieldLabel}>Company (optional)</Text>
                  <Pressable onPress={() => setCompanyOpen((o) => !o)} style={st.companyBtn} accessibilityRole="button">
                    <Text style={[st.fieldValue, { flex: 1 }]} numberOfLines={1}>
                      {companyName ? `${companyName} · credits used from here` : 'Internal / staff booking'}
                    </Text>
                    <ChevronDown size={18} color={OC.textMuted} />
                  </Pressable>
                  {companyOpen ? (
                    <ScrollView style={{ maxHeight: 200, marginTop: 6 }} nestedScrollEnabled>
                      {[{ id: '', name: 'Internal / staff booking (no company)' }, ...companies].map((c) => (
                        <Pressable
                          key={c.id || 'none'}
                          onPress={() => {
                            setCompanyId(c.id);
                            setCompanyOpen(false);
                          }}
                          style={st.companyRow}
                        >
                          <Text style={[st.companyText, c.id === companyId && { fontFamily: OF.display }]} numberOfLines={1}>
                            {c.name}
                          </Text>
                          {c.id === companyId ? <Check size={16} color={OC.text} /> : null}
                        </Pressable>
                      ))}
                    </ScrollView>
                  ) : null}
                </View>
              ) : null}
              <View style={st.field}>
                <Text style={st.fieldLabel}>Guest email</Text>
                <TextInput
                  value={guestEmail}
                  onChangeText={setGuestEmail}
                  placeholder="guest@company.com · we'll email them"
                  placeholderTextColor={OC.textSoft}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={st.input}
                />
              </View>
              <View style={[st.field, { borderBottomWidth: 0 }]}>
                <Text style={st.fieldLabel}>Notes</Text>
                <TextInput value={notes} onChangeText={setNotes} placeholder="Agenda, setup needs, tea/coffee…" placeholderTextColor={OC.textSoft} multiline maxLength={200} style={st.input} />
              </View>
            </View>
            {pickClash ? (
              <Text style={st.error}>This time was just booked by someone else. Close this and pick another time.</Text>
            ) : error ? (
              <Text style={st.error}>{error}</Text>
            ) : null}
            <Pressable
              onPress={book}
              disabled={booking || !pick || pickClash}
              style={({ pressed }) => [st.confirmBtn, (booking || !pick || pickClash) && { opacity: 0.6 }, pressed && { transform: [{ scale: 0.98 }] }]}
              accessibilityRole="button"
            >
              {booking ? (
                <BookingProgress />
              ) : (
                <>
                  <Check size={20} color="#fff" />
                  <Text style={st.barText}>Confirm booking</Text>
                </>
              )}
            </Pressable>
            <Text style={st.confirmNote}>You can cancel it later from My bookings.</Text>
          </ScrollView>
        </OpsSheet>

        <Modal visible={photoOpen} transparent animationType="fade" onRequestClose={() => setPhotoOpen(false)} statusBarTranslucent>
          <Pressable style={st.photoBg} onPress={() => setPhotoOpen(false)} accessibilityRole="button" accessibilityLabel="Close photo">
            {room.photo_url ? <Image source={{ uri: room.photo_url }} style={{ width: '100%', height: '80%' }} contentFit="contain" cachePolicy="memory-disk" /> : null}
            <View style={[st.photoClose, { top: insets.top + 12 }]}>
              <X size={20} color="#fff" />
            </View>
            <Text style={[st.photoName, { top: insets.top + 22 }]} numberOfLines={1}>
              {room.name}
            </Text>
          </Pressable>
        </Modal>
        {booked ? <BookedScreen b={booked} top={insets.top} bottom={insets.bottom} onDone={() => setTimeout(() => finish(), 160)} onView={() => setTimeout(() => finish(true), 160)} /> : null}
      </View>
      <AppToast />
    </Modal>
  );
}

const fmtH = (h: number) => {
  const m = Math.round(h * 60);
  return m % 60 ? `${Math.floor(m / 60) ? `${Math.floor(m / 60)}h ` : ''}${m % 60}m` : `${m / 60}h`;
};

/** While the booking is being saved: spinner, words, and a light sweeping across the button. */
function BookingProgress() {
  const x = useSharedValue(-1);
  useEffect(() => {
    x.value = withRepeat(withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.quad) }), -1, false);
  }, [x]);
  const sweep = useAnimatedStyle(() => ({ transform: [{ translateX: x.value * 220 }] }));
  return (
    <View style={bk.prog}>
      <Animated.View pointerEvents="none" style={[bk.sweep, sweep]} />
      <ActivityIndicator color="#fff" size="small" />
      <Text style={st.barText}>Booking your room…</Text>
    </View>
  );
}

/** Booking done: same shape as "Request submitted" for tickets (rings + tick, summary card, two buttons). */
function BookedScreen({ b, top, bottom, onDone, onView }: { b: { id?: string; room: string; day: string; range: string; hours: number; left: number | null }; top: number; bottom: number; onDone: () => void; onView: () => void }) {
  return (
    <Animated.View entering={FadeIn.duration(200)} style={[StyleSheet.absoluteFill, { backgroundColor: OC.bg }]}>
      <ScrollView contentContainerStyle={[bk.wrap, { paddingTop: top + 48, paddingBottom: bottom + 20 }]} showsVerticalScrollIndicator={false}>
        <Animated.View entering={ZoomIn.springify().damping(12)} style={bk.ring1}>
          <View style={bk.ring2}>
            <View style={bk.dot}>
              <Check size={40} color="#fff" strokeWidth={3} />
            </View>
          </View>
        </Animated.View>
        <Animated.Text entering={FadeInDown.delay(150)} style={bk.title}>Room booked!</Animated.Text>
        <Animated.Text entering={FadeInDown.delay(200)} style={bk.sub}>Your booking is confirmed</Animated.Text>
        <Animated.View entering={FadeInDown.delay(260)} style={bk.card}>
          <Text style={bk.cardLabel}>ROOM</Text>
          <Text style={bk.room}>{b.room}</Text>
          <View style={bk.cells}>
            <View style={bk.cell}>
              <Text style={bk.cellLabel}>Date</Text>
              <Text style={bk.cellValue}>{b.day}</Text>
            </View>
            <View style={[bk.cell, { flex: 1.6 }]}>
              <Text style={bk.cellLabel}>Time</Text>
              <Text style={bk.cellValue} numberOfLines={1}>{b.range}</Text>
            </View>
          </View>
          <View style={bk.credit}>
            <Text style={bk.creditText}>{fmtH(b.hours)} used{b.left != null ? ` · ${fmtH(b.left)} credits left` : ''}</Text>
          </View>
        </Animated.View>
        <Animated.View entering={FadeInDown.delay(320)} style={bk.remind}>
          <BellRing size={16} color={OC.secondaryDark} />
          <Text style={bk.remindText}>We'll show a countdown 30 min before it starts.</Text>
        </Animated.View>
        <View style={{ flex: 1, minHeight: 24 }} />
        <View style={bk.btns}>
          <Pressable onPress={onView} style={({ pressed }) => [bk.btn, bk.btnGhost, pressed && { opacity: 0.8 }]} accessibilityRole="button">
            <Text style={[bk.btnText, { color: OC.text }]}>View booking</Text>
          </Pressable>
          <Pressable onPress={onDone} style={({ pressed }) => [bk.btn, pressed && { opacity: 0.85 }]} accessibilityRole="button">
            <Text style={bk.btnText}>Done</Text>
          </Pressable>
        </View>
      </ScrollView>
    </Animated.View>
  );
}

const bk = StyleSheet.create({
  prog: { flex: 1, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, overflow: 'hidden', borderRadius: 999 },
  sweep: { position: 'absolute', top: 0, bottom: 0, width: 90, backgroundColor: 'rgba(255,255,255,0.14)', borderRadius: 999 },
  wrap: { flexGrow: 1, alignItems: 'center', paddingHorizontal: 20 },
  ring1: { width: 200, height: 200, borderRadius: 100, backgroundColor: '#F5EEE4', alignItems: 'center', justifyContent: 'center' },
  ring2: { width: 158, height: 158, borderRadius: 79, backgroundColor: '#E9DCC6', alignItems: 'center', justifyContent: 'center' },
  dot: { width: 106, height: 106, borderRadius: 53, backgroundColor: OC.secondary, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: OF.display, fontSize: 26, color: OC.text, marginTop: 26 },
  sub: { fontFamily: OF.body, fontSize: 14, color: OC.textMuted, marginTop: 6, textAlign: 'center' },
  card: { alignSelf: 'stretch', borderRadius: 24, padding: 20, marginTop: 26, backgroundColor: OC.navy },
  cardLabel: { fontFamily: OF.body, fontSize: 11, letterSpacing: 1, color: OC.secondaryLight },
  room: { fontFamily: OF.display, fontSize: 24, color: '#fff', marginTop: 4 },
  cells: { flexDirection: 'row', gap: 10, marginTop: 16 },
  cell: { flex: 1, borderRadius: 14, padding: 10, backgroundColor: 'rgba(255,255,255,0.08)' },
  cellLabel: { fontFamily: OF.body, fontSize: 12, color: 'rgba(255,255,255,0.6)' },
  cellValue: { fontFamily: OF.display, fontSize: 15, color: '#fff', marginTop: 2 },
  credit: { marginTop: 12, borderTopWidth: 1, borderTopColor: 'rgba(196,164,121,0.3)', paddingTop: 10 },
  creditText: { fontFamily: OF.body, fontSize: 13, color: OC.secondaryLight },
  remind: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 16, backgroundColor: '#F5EEE4', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, alignSelf: 'stretch' },
  remindText: { flex: 1, fontFamily: OF.body, fontSize: 13, color: OC.secondaryDark },
  btns: { flexDirection: 'row', gap: 12, alignSelf: 'stretch' },
  btn: { flex: 1, minHeight: 56, borderRadius: 18, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center' },
  btnGhost: { backgroundColor: '#fff', borderWidth: 1, borderColor: OC.border },
  btnText: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
});

const st = StyleSheet.create({
  hero: { height: 330, paddingHorizontal: 20, paddingBottom: 20, overflow: 'hidden', backgroundColor: '#2B3742' },
  glass: { width: 48, height: 48, borderRadius: 24, backgroundColor: 'rgba(255,255,255,0.22)', alignItems: 'center', justifyContent: 'center' },
  chip: { alignSelf: 'flex-start', backgroundColor: '#fff', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7, marginBottom: 10 },
  chipText: { fontFamily: OF.display, fontSize: 13, color: OC.text },
  title: { fontFamily: OF.display, fontSize: 30, lineHeight: 36, color: '#fff' },
  meta: { fontFamily: OF.body, fontSize: 14, color: 'rgba(255,255,255,0.82)', marginTop: 4 },
  amenity: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: '#fff', borderWidth: 1, borderColor: OC.border },
  amenityText: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  day: { minHeight: 40, paddingHorizontal: 16, borderRadius: 999, backgroundColor: '#fff', borderWidth: 1, borderColor: OC.border, justifyContent: 'center' },
  dayOn: { backgroundColor: OC.navy, borderColor: OC.navy },
  dayPast: { backgroundColor: '#F3F6F7', borderStyle: 'dashed' },
  pastBanner: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#fff', borderRadius: 16, padding: 14, borderWidth: 1, borderColor: OC.border },
  pastBannerText: { flex: 1, fontFamily: OF.body, fontSize: 13, color: OC.textMuted, lineHeight: 18 },
  dayText: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  section: { fontFamily: OF.display, fontSize: 13, letterSpacing: 1.4, color: OC.textSoft, marginBottom: 12, marginLeft: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  slot: { width: '23.5%', minHeight: 58, borderRadius: 16, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadowCard },
  slotOff: { backgroundColor: '#EEF1F3', shadowOpacity: 0, elevation: 0 },
  slotPassed: { backgroundColor: 'transparent', shadowOpacity: 0, elevation: 0, borderWidth: 1, borderStyle: 'dashed', borderColor: '#D5DEE3' },
  slotPassedText: { fontFamily: OF.body, fontSize: 13, color: '#C4CED5' },
  slotOn: { backgroundColor: OC.navy },
  slotTime: { fontFamily: OF.display, fontSize: 16, color: OC.text },
  slotTimeOff: { color: '#B6C2CC', textDecorationLine: 'line-through' },
  slotAmPm: { fontFamily: OF.body, fontSize: 11, color: OC.textSoft, marginTop: 1 },
  partialDot: { position: 'absolute', top: 8, right: 8, width: 7, height: 7, borderRadius: 4, backgroundColor: OC.warning },
  customCard: { backgroundColor: '#fff', borderRadius: 22, padding: 16, ...shadowCard },
  timeBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 50, borderRadius: 14, backgroundColor: '#F4F7F8', paddingHorizontal: 14 },
  timeText: { fontFamily: OF.display, fontSize: 17, color: OC.text },
  durRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  dur: { minHeight: 38, paddingHorizontal: 14, borderRadius: 999, backgroundColor: '#F4F7F8', justifyContent: 'center' },
  durOn: { backgroundColor: OC.navy },
  durText: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  customErr: { fontFamily: OF.body, fontSize: 13, color: OC.errorText, marginTop: 14 },
  customOk: { fontFamily: OF.body, fontSize: 13, color: OC.successText, marginTop: 14 },
  bookedBox: { marginTop: 16, backgroundColor: '#fff', borderRadius: 20, padding: 14, ...shadowCard },
  bookedTitle: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  bookedWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  bookedChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, backgroundColor: '#FDECEF' },
  bookedChipText: { fontFamily: OF.body, fontSize: 13, color: OC.errorText },
  bookedChipMine: { backgroundColor: '#E7F8F1' },
  bookedChipCompany: { backgroundColor: '#E0EAFE' },
  bookedSub: { fontFamily: OF.body, fontSize: 12, color: OC.textSoft, marginTop: 2 },
  bookedNone: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginTop: 6 },
  hint: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginTop: 14, marginHorizontal: 4 },
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 18 },
  fab: { minHeight: 60, borderRadius: 999, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingVertical: 10 },
  fabReady: { backgroundColor: OC.navy, shadowColor: '#0B1B20', shadowOpacity: 0.28, shadowRadius: 18, shadowOffset: { width: 0, height: 10 }, elevation: 12, paddingLeft: 10 },
  fabIdle: { backgroundColor: '#fff', justifyContent: 'center', borderWidth: 1, borderColor: OC.hairline, shadowColor: '#0B1B20', shadowOpacity: 0.12, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 6 },
  fabIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  fabText: { fontFamily: OF.display, fontSize: 16, color: '#fff' },
  fabSub: { fontFamily: OF.body, fontSize: 12, color: 'rgba(255,255,255,0.72)', marginTop: 1 },
  fabIdleText: { fontFamily: OF.display, fontSize: 15, color: OC.textMuted },
  barBtn: { minHeight: 56, borderRadius: 18, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  barText: { fontFamily: OF.display, fontSize: 16, color: '#fff' },
  sheetSub: { fontFamily: OF.body, fontSize: 14, color: OC.textMuted, marginBottom: 14 },
  sumCard: { backgroundColor: OC.navy, borderRadius: 22, padding: 14, gap: 12, marginBottom: 18 },
  sumTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sumThumb: { width: 52, height: 52, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.14)' },
  sumRoom: { fontFamily: OF.display, fontSize: 18, color: '#fff' },
  sumMeta: { fontFamily: OF.body, fontSize: 12, color: 'rgba(255,255,255,0.7)', marginTop: 2 },
  sumTiles: { flexDirection: 'row', gap: 10 },
  sumTile: { flex: 1, backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 16, paddingVertical: 10, paddingHorizontal: 12 },
  sumTileLabel: { fontFamily: OF.display, fontSize: 10, letterSpacing: 1.2, color: 'rgba(255,255,255,0.6)' },
  sumTileValue: { fontFamily: OF.display, fontSize: 16, color: '#fff', marginTop: 4 },
  sumTileSub: { fontFamily: OF.body, fontSize: 12, color: 'rgba(255,255,255,0.7)', marginTop: 1 },
  sumCreditRow: { flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.14)', paddingTop: 10 },
  sumCreditLeft: { fontFamily: OF.display, fontSize: 13, color: '#fff' },
  formTitle: { fontFamily: OF.display, fontSize: 12, letterSpacing: 1, color: OC.textMuted, textTransform: 'uppercase', marginBottom: 8, marginLeft: 4 },
  confirmBtn: { minHeight: 56, borderRadius: 999, backgroundColor: OC.navy, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 18, shadowColor: '#0B1B20', shadowOpacity: 0.22, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 8 },
  confirmNote: { fontFamily: OF.body, fontSize: 12, color: OC.textSoft, textAlign: 'center', marginTop: 10, marginBottom: 4 },
  sumCredit: { fontFamily: OF.body, fontSize: 13, color: 'rgba(255,255,255,0.75)' },
  form: { backgroundColor: '#F4F7F8', borderRadius: 22, paddingHorizontal: 16 },
  field: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: OC.border },
  fieldLabel: { fontFamily: OF.display, fontSize: 13, color: OC.text, marginBottom: 4 },
  fieldValue: { fontFamily: OF.displayMedium, fontSize: 16, color: OC.text },
  input: { fontFamily: OF.body, fontSize: 15, color: OC.text, paddingVertical: 2 },
  companyBtn: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  companyRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, gap: 8 },
  companyText: { flex: 1, fontFamily: OF.body, fontSize: 15, color: OC.text },
  error: { fontFamily: OF.body, fontSize: 13, color: OC.errorText, marginTop: 12 },
  photoBg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', alignItems: 'center', justifyContent: 'center' },
  photoClose: { position: 'absolute', right: 16, width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  photoName: { position: 'absolute', left: 70, right: 70, textAlign: 'center', fontFamily: OF.display, fontSize: 15, color: 'rgba(255,255,255,0.8)' },
});
