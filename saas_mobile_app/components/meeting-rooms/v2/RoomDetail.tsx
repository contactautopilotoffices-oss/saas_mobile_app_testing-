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
import { View, Text, Pressable, StyleSheet, ScrollView, Modal, StatusBar, ActivityIndicator, TextInput, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Image } from 'expo-image';
import { useQueryClient } from '@tanstack/react-query';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { ChevronLeft, Check, ChevronDown, Clock, X, Maximize2 } from 'lucide-react-native';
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
import { toast } from '@/lib/toast';
import * as haptics from '@/lib/haptics';
import { AppToast } from '@/components/ui/AppToast';
import { OpsSheet } from '@/components/ops/Sheets';
import { EmptyState, Segmented } from '@/components/ops/primitives';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { CalendarClock } from 'lucide-react-native';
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
  const close = () => {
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
        setError(cleanBookingError(res.error));
        return;
      }
      haptics.success();
      await queryClient.invalidateQueries({ queryKey: availabilityKey(propertyId, dateStr) });
      onBooked?.();
      toast.success('Booking confirmed', `${room.name}, ${dayWord}, ${range}`);
      setConfirmOpen(false);
      resetForm();
      setDayIndex(PAST_DAYS);
      onClose();
    } catch (e: any) {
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
        <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 120 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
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
              <View style={{ paddingVertical: 40, alignItems: 'center' }}>
                <ActivityIndicator color={OC.primary} />
              </View>
            ) : isPastDay ? null : mode === 'slots' ? (
              <View style={st.grid}>
                {states.map(([sl, a]) => {
                  const passed = a.type === 'PAST';
                  const disabled = a.type === 'BOOKED' || passed;
                  const on = slotPick?.slotId === sl.id;
                  const partial = a.type === 'PARTIAL';
                  if (passed) {
                    // Owner 2026-12-08: a time that has gone by shows blank and can't be picked.
                    return (
                      <View
                        key={sl.id}
                        style={[st.slot, st.slotPassed]}
                        accessibilityLabel={`${time12(sl.start_time)}, time has passed`}
                        accessible
                      >
                        <Text style={st.slotPassedText}>{time12(sl.start_time, false)}</Text>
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
                      style={[st.slot, disabled && st.slotOff, on && st.slotOn]}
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

        <View style={[st.bar, { paddingBottom: insets.bottom + 12 }]}>
          <Pressable
            onPress={() => {
              setError('');
              avail.refetch();
              setConfirmOpen(true);
            }}
            disabled={!pick || short}
            style={[st.barBtn, (!pick || short) && { opacity: 0.45 }]}
            accessibilityRole="button"
          >
            <Text style={st.barText} numberOfLines={1}>
              {isPastDay
                ? 'Past days can\'t be booked'
                : pick
                  ? `Book ${range}${credit ? ` · ${hoursLabel(hours)} credit` : ''}`
                  : mode === 'custom'
                    ? 'Pick a free time'
                    : 'Pick a time'}
            </Text>
          </Pressable>
        </View>

        <OpsSheet visible={confirmOpen} onClose={() => !booking && setConfirmOpen(false)} title="Confirm booking" maxHeight="88%">
          <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }}>
            <Text style={st.sheetSub}>
              {room.name} · {dayWord} · {range}
              {pick ? ` · ${hoursLabel(hours)}` : ''}
            </Text>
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
                <Text style={st.fieldLabel}>Guest email (optional)</Text>
                <TextInput
                  value={guestEmail}
                  onChangeText={setGuestEmail}
                  placeholder="We'll email them the booking details"
                  placeholderTextColor={OC.textSoft}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={st.input}
                />
              </View>
              <View style={[st.field, { borderBottomWidth: 0 }]}>
                <Text style={st.fieldLabel}>Notes (optional)</Text>
                <TextInput value={notes} onChangeText={setNotes} placeholder="Agenda, setup needs" placeholderTextColor={OC.textSoft} multiline maxLength={200} style={st.input} />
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
              style={[st.barBtn, { marginTop: 16 }, (booking || !pick || pickClash) && { opacity: 0.6 }]}
              accessibilityRole="button"
            >
              {booking ? <ActivityIndicator color="#fff" /> : <Text style={st.barText}>Book room</Text>}
            </Pressable>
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
      </View>
      <AppToast />
    </Modal>
  );
}

const st = StyleSheet.create({
  hero: { height: 330, paddingHorizontal: 20, paddingBottom: 20, overflow: 'hidden', backgroundColor: '#2B3742' },
  glass: { width: 48, height: 48, borderRadius: 24, backgroundColor: 'rgba(255,255,255,0.22)', alignItems: 'center', justifyContent: 'center' },
  chip: { alignSelf: 'flex-start', backgroundColor: '#fff', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7, marginBottom: 10 },
  chipText: { fontFamily: OF.display, fontSize: 13, color: OC.text },
  title: { fontFamily: OF.display, fontSize: 30, lineHeight: 36, color: '#fff' },
  meta: { fontFamily: OF.body, fontSize: 14, color: 'rgba(255,255,255,0.82)', marginTop: 4 },
  amenity: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: '#fff', borderWidth: 1, borderColor: OC.border },
  amenityText: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  day: { height: 40, paddingHorizontal: 16, borderRadius: 999, backgroundColor: '#fff', borderWidth: 1, borderColor: OC.border, justifyContent: 'center' },
  dayOn: { backgroundColor: OC.navy, borderColor: OC.navy },
  dayPast: { backgroundColor: '#F3F6F7', borderStyle: 'dashed' },
  pastBanner: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#fff', borderRadius: 16, padding: 14, borderWidth: 1, borderColor: OC.border },
  pastBannerText: { flex: 1, fontFamily: OF.body, fontSize: 13, color: OC.textMuted, lineHeight: 18 },
  dayText: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  section: { fontFamily: OF.display, fontSize: 13, letterSpacing: 1.4, color: OC.textSoft, marginBottom: 12, marginLeft: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  slot: { width: '23.5%', height: 58, borderRadius: 16, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadowCard },
  slotOff: { backgroundColor: '#EEF1F3', shadowOpacity: 0, elevation: 0 },
  slotPassed: { backgroundColor: 'transparent', shadowOpacity: 0, elevation: 0, borderWidth: 1, borderStyle: 'dashed', borderColor: '#D5DEE3' },
  slotPassedText: { fontFamily: OF.body, fontSize: 13, color: '#C4CED5' },
  slotOn: { backgroundColor: OC.navy },
  slotTime: { fontFamily: OF.display, fontSize: 16, color: OC.text },
  slotTimeOff: { color: '#B6C2CC', textDecorationLine: 'line-through' },
  slotAmPm: { fontFamily: OF.body, fontSize: 11, color: OC.textSoft, marginTop: 1 },
  partialDot: { position: 'absolute', top: 8, right: 8, width: 7, height: 7, borderRadius: 4, backgroundColor: OC.warning },
  customCard: { backgroundColor: '#fff', borderRadius: 22, padding: 16, ...shadowCard },
  timeBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 50, borderRadius: 14, backgroundColor: '#F4F7F8', paddingHorizontal: 14 },
  timeText: { fontFamily: OF.display, fontSize: 17, color: OC.text },
  durRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  dur: { height: 38, paddingHorizontal: 14, borderRadius: 999, backgroundColor: '#F4F7F8', justifyContent: 'center' },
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
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 12, backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: OC.hairline },
  barBtn: { height: 56, borderRadius: 18, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  barText: { fontFamily: OF.display, fontSize: 16, color: '#fff' },
  sheetSub: { fontFamily: OF.body, fontSize: 14, color: OC.textMuted, marginTop: -8, marginBottom: 14 },
  form: { backgroundColor: '#F4F7F8', borderRadius: 22, paddingHorizontal: 16 },
  field: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: OC.border },
  fieldLabel: { fontFamily: OF.bodyRegular, fontSize: 13, color: OC.textMuted, marginBottom: 6 },
  fieldValue: { fontFamily: OF.displayMedium, fontSize: 16, color: OC.text },
  input: { fontFamily: OF.displayMedium, fontSize: 16, color: OC.text, paddingVertical: 2 },
  companyBtn: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  companyRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, gap: 8 },
  companyText: { flex: 1, fontFamily: OF.body, fontSize: 15, color: OC.text },
  error: { fontFamily: OF.body, fontSize: 13, color: OC.errorText, marginTop: 12 },
  photoBg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', alignItems: 'center', justifyContent: 'center' },
  photoClose: { position: 'absolute', right: 16, width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  photoName: { position: 'absolute', left: 70, right: 70, textAlign: 'center', fontFamily: OF.display, fontSize: 15, color: 'rgba(255,255,255,0.8)' },
});
