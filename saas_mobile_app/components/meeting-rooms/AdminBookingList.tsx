import React, { useMemo, useState } from 'react';
import { CancelBookingSheet } from '@/components/meeting-rooms/v2/CancelBookingSheet';
import { time12 } from '@/components/meeting-rooms/v2/slotRules';
import { sounds } from '@/lib/sounds';
import { clearMeetingCountdown, refreshDashboardAfterBooking } from '@/lib/meetingLive';
import { track } from '@/lib/analytics';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Modal,
  Pressable,
  ActivityIndicator,
  Alert,
  RefreshControl,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { CalendarDays, ChevronLeft, ChevronRight, Clock, LayoutGrid, ListFilter, Mail, Search, User } from 'lucide-react-native';
import {
  cancelMeetingRoomBookingApi,
  createMeetingRoomBooking,
  getCompaniesWithCreditsApi,
  MeetingRoom,
  MeetingRoomBooking,
} from '@/services/meetingRoomService';
import { useMeetingRoomStore } from '@/stores/meetingRoomStore';
import { Image as ExpoImage } from 'expo-image';
import { toast } from '@/lib/toast';
import IconButton from '@/components/ui/IconButton';
import { AppToast } from '@/components/ui/AppToast';
import { useTenantGlass, readableTone, type TenantGlass } from '@/components/tenant/tenantGlass';
import { serverApi } from '@/lib/serverApi';
import { useServerQuery } from '@/hooks/useServerQuery';

// Web AdminBookingList (property admin "Bookings" view): day timeline with free gaps you can quick-book
// (with a guest email), a list view with CONFIRMED / PAST / CANCELLED labels, and a booking detail sheet.

interface Props {
  propertyId: string;
  rooms: MeetingRoom[];
  bookings: MeetingRoomBooking[];
  currentUserId?: string;
  /** Caller's role at this property (lower-case); the server re-checks every cancel. */
  propertyRole?: string;
  isMasterAdmin?: boolean;
  refreshing?: boolean;
  onChanged: () => void;
}

const DAY_START_HOUR = 8;
const DAY_END_HOUR = 20;
// Compact strip on phones (web mobile layout): 09:00 to 18:00.
const STRIP_START = 9 * 60;
const STRIP_END = 18 * 60;
const CANCEL_ROLES = ['property_admin', 'org_super_admin', 'org_admin'];
const TECH_ROLES = ['staff', 'mst'];
const STATUS_OPTIONS = ['all', 'confirmed', 'cancelled', 'completed'] as const;

type Interval = { type: 'free' | 'booked'; startMins: number; endMins: number; start: string; end: string; booking?: MeetingRoomBooking };

const pad = (n: number) => String(n).padStart(2, '0');
const toDateStr = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const cleanDate = (s: string) => String(s || '').split('T')[0];

const timeToMins = (t: string) => {
  if (!t) return 0;
  const [h, m] = t.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};
const minsToTime = (mins: number) => `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}:00`;

const formatTime12h = (t: string) => {
  if (!t) return '';
  const [hStr, mStr] = t.split(':');
  let h = parseInt(hStr, 10);
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${pad(h)}:${mStr} ${ampm}`;
};

/** Booking times are IST wall-clock values (same check as web isBookingPast). */
const isBookingPast = (bookingDate: string, startTime: string) => {
  if (!bookingDate || !startTime) return false;
  const [y, m, d] = cleanDate(bookingDate).split('-').map(Number);
  const [h, min] = startTime.split(':').map(Number);
  const utc = Date.UTC(y, m - 1, d, h - 5, min - 30);
  return !isNaN(utc) && utc <= Date.now();
};

export default function AdminBookingList({ propertyId, rooms, bookings, currentUserId, propertyRole, isMasterAdmin, refreshing, onChanged }: Props) {
  const g = useTenantGlass();
  const styles = useMemo(() => makeStyles(g), [g]);
  const todayStr = useMemo(() => toDateStr(new Date()), []);
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [viewMode, setViewMode] = useState<'timeline' | 'list'>('timeline');
  const [selectedRoomId, setSelectedRoomId] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<(typeof STATUS_OPTIONS)[number]>('all');
  const [expandedRoomId, setExpandedRoomId] = useState<string | null>(null);

  const [detail, setDetail] = useState<MeetingRoomBooking | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const [quickBook, setQuickBook] = useState<{ room: MeetingRoom; start: string; end: string } | null>(null);
  const [qbComment, setQbComment] = useState('');
  const [qbGuestEmail, setQbGuestEmail] = useState('');
  const [qbError, setQbError] = useState('');
  const [qbSubmitting, setQbSubmitting] = useState(false);
  // Web (PR #164): an admin may book for a client company; that company's credits are charged.
  const [qbCompanyId, setQbCompanyId] = useState<string | null>(null);
  const [companies, setCompanies] = useState<{ id: string; name: string }[] | null>(null);

  const techRole = TECH_ROLES.includes(String(propertyRole || '').toLowerCase());
  const { data: isTechnical = false } = useServerQuery<boolean>(
    ['meeting-rooms', 'technical-skill', currentUserId || ''],
    async () => {
      const res = await serverApi.query<any>({
        table: 'mst_skills',
        action: 'select',
        select: 'id',
        filters: [
          { op: 'eq', column: 'user_id', value: currentUserId },
          { op: 'eq', column: 'skill_code', value: 'technical' },
        ],
        limit: 1,
        maybeSingle: true,
      });
      return !!(res as any)?.data;
    },
    { enabled: techRole && !!currentUserId, staleTime: 10 * 60 * 1000 },
  );

  const shiftDay = (delta: number) => {
    const d = new Date(`${selectedDate}T00:00:00`);
    d.setDate(d.getDate() + delta);
    setSelectedDate(toDateStr(d));
  };

  const displayDate = (s: string) => {
    const d = new Date(`${s}T00:00:00`);
    if (s === todayStr) return `Today, ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;
    return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  };

  const canCancel = (b: MeetingRoomBooking) => {
    if (b.status !== 'confirmed') return false;
    if (isBookingPast(b.booking_date, b.start_time)) return false;
    if (isMasterAdmin) return true;
    if (currentUserId && b.user_id === currentUserId) return true;
    if (CANCEL_ROLES.includes(String(propertyRole || '').toLowerCase())) return true;
    // Web canCancel: staff / MST with the technical skill may cancel too (the server checks the same).
    return TECH_ROLES.includes(String(propertyRole || '').toLowerCase()) && isTechnical;
  };

  const matchesSearch = (b: MeetingRoomBooking) => {
    if (!searchTerm) return true;
    const q = searchTerm.toLowerCase();
    return (
      !!b.tenant?.full_name?.toLowerCase().includes(q) ||
      !!b.meeting_room?.name?.toLowerCase().includes(q) ||
      !!b.attendee_email?.toLowerCase().includes(q) ||
      !!b.comment?.toLowerCase().includes(q)
    );
  };

  const activeRooms = useMemo(() => {
    const list = rooms.filter((r) => r.status !== 'inactive');
    return selectedRoomId === 'all' ? list : list.filter((r) => r.id === selectedRoomId);
  }, [rooms, selectedRoomId]);

  const dayBookings = useMemo(
    () =>
      bookings.filter(
        (b) =>
          cleanDate(b.booking_date) === selectedDate &&
          (statusFilter === 'all' || b.status === statusFilter) &&
          matchesSearch(b)
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bookings, selectedDate, statusFilter, searchTerm]
  );

  const listBookings = useMemo(
    () => dayBookings.filter((b) => selectedRoomId === 'all' || b.meeting_room_id === selectedRoomId),
    [dayBookings, selectedRoomId]
  );

  const nowMins = () => {
    const n = new Date();
    return n.getHours() * 60 + n.getMinutes();
  };

  const liveStatus = (roomBookings: MeetingRoomBooking[]): { label: string; sub?: string; color: string; bg: string } => {
    if (selectedDate !== todayStr) {
      const n = roomBookings.filter((b) => b.status === 'confirmed').length;
      return { label: n > 0 ? `${n} Bookings` : 'No Bookings', color: '#94A3B8', bg: g.pick('rgba(255,255,255,0.06)', 'rgba(15,23,42,0.05)') };
    }
    const cur = nowMins();
    const active = roomBookings.find((b) => b.status === 'confirmed' && cur >= timeToMins(b.start_time) && cur < timeToMins(b.end_time));
    if (active) return { label: 'LIVE OCCUPIED', sub: `Until ${formatTime12h(active.end_time)}`, color: '#F59E0B', bg: 'rgba(245,158,11,0.15)' };
    return { label: 'AVAILABLE', sub: 'Free now', color: '#10B981', bg: 'rgba(16,185,129,0.15)' };
  };

  const intervalsFor = (roomBookings: MeetingRoomBooking[]): Interval[] => {
    const confirmed = roomBookings
      .filter((b) => b.status === 'confirmed')
      .map((b) => ({ s: timeToMins(b.start_time), e: timeToMins(b.end_time), b }))
      .sort((a, b) => a.s - b.s);
    const out: Interval[] = [];
    let pointer = DAY_START_HOUR * 60;
    for (const c of confirmed) {
      if (c.s > pointer) out.push({ type: 'free', startMins: pointer, endMins: c.s, start: minsToTime(pointer), end: minsToTime(c.s) });
      out.push({ type: 'booked', startMins: c.s, endMins: c.e, start: c.b.start_time, end: c.b.end_time, booking: c.b });
      pointer = Math.max(pointer, c.e);
    }
    if (pointer < DAY_END_HOUR * 60) {
      out.push({ type: 'free', startMins: pointer, endMins: DAY_END_HOUR * 60, start: minsToTime(pointer), end: minsToTime(DAY_END_HOUR * 60) });
    }
    return out;
  };

  /**
   * The bookable part of a free gap. Same as web, except a gap that has already started today begins at
   * the next quarter hour (the server refuses past start times), and gaps already over are not offered.
   */
  const bookableRange = (int: Interval): { start: string; end: string } | null => {
    if (selectedDate < todayStr) return null;
    let s = int.startMins;
    if (selectedDate === todayStr) {
      const next = Math.ceil((nowMins() + 1) / 15) * 15;
      s = Math.max(s, next);
    }
    if (int.endMins - s < 30) return null;
    return { start: minsToTime(s), end: int.end };
  };

  const [cancelItem, setCancelItem] = useState<MeetingRoomBooking | null>(null);
  const handleCancel = (b: MeetingRoomBooking) => setCancelItem(b);
  const runCancel = async (b: MeetingRoomBooking) => {
          setCancellingId(b.id);
          sounds.tap();
          const res = await cancelMeetingRoomBookingApi(b.id);
          setCancellingId(null);
          if (res.error) {
            toast.fromError(res.error, "Couldn't cancel the booking.");
            return;
          }
          sounds.success();
          void clearMeetingCountdown(b.id);
          refreshDashboardAfterBooking();
          track('booking_cancelled');
          toast.success('Booking cancelled');
          if (detail?.id === b.id) setDetail({ ...b, status: 'cancelled' });
          useMeetingRoomStore.getState().invalidateDateCache(propertyId, cleanDate(b.booking_date));
          onChanged();
  };

  const openQuickBook = (room: MeetingRoom, range: { start: string; end: string }) => {
    setQbComment('');
    setQbGuestEmail('');
    setQbError('');
    setQbCompanyId(null);
    setQuickBook({ room, ...range });
    if (companies === null) {
      getCompaniesWithCreditsApi(propertyId).then((res) => {
        setCompanies((res.companies ?? []).filter((c: any) => c?.id && c?.name).map((c: any) => ({ id: c.id, name: c.name })));
      });
    }
  };

  const submitQuickBook = async () => {
    if (!quickBook) return;
    const email = qbGuestEmail.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setQbError('Enter a valid guest email or leave it empty.');
      return;
    }
    setQbSubmitting(true);
    setQbError('');
    const res = await createMeetingRoomBooking({
      meetingRoomId: quickBook.room.id,
      propertyId,
      date: selectedDate,
      startTime: quickBook.start,
      endTime: quickBook.end,
      comment: qbComment.trim() || undefined,
      attendeeEmail: email || undefined,
      companyId: qbCompanyId || undefined,
    });
    setQbSubmitting(false);
    if (res.error) {
      setQbError(res.error);
      return;
    }
    setQuickBook(null);
    // Free the room tab's cached availability for that day too.
    useMeetingRoomStore.getState().invalidateDateCache(propertyId, selectedDate);
    onChanged();
  };

  const statusBadge = (b: MeetingRoomBooking) => {
    const cancelled = b.status === 'cancelled';
    const past = isBookingPast(b.booking_date, b.start_time);
    const label = cancelled ? 'CANCELLED' : past ? 'PAST' : 'CONFIRMED';
    const color = cancelled ? '#F43F5E' : past ? '#94A3B8' : '#10B981';
    return (
      <View style={[styles.badge, { borderColor: `${color}55`, backgroundColor: `${color}1F` }]}>
        <Text style={[styles.badgeText, { color: readableTone(color, g.isDark) }]}>{label}</Text>
      </View>
    );
  };

  const renderTimelineRoom = (room: MeetingRoom) => {
    const roomBookings = dayBookings.filter((b) => b.meeting_room_id === room.id);
    const status = liveStatus(roomBookings);
    const intervals = intervalsFor(roomBookings);
    const expanded = expandedRoomId === room.id;
    const stripWidth = STRIP_END - STRIP_START;
    const nowLeft = selectedDate === todayStr && nowMins() >= STRIP_START && nowMins() <= STRIP_END ? ((nowMins() - STRIP_START) / stripWidth) * 100 : null;

    return (
      <View key={room.id} style={styles.card}>
        <View style={styles.roomHeader}>
          {room.photo_url ? (
            <ExpoImage source={{ uri: room.photo_url }} style={styles.roomPhoto} contentFit="cover" cachePolicy="memory-disk" transition={150} />
          ) : (
            <View style={[styles.roomPhoto, styles.roomPhotoEmpty]}>
              <LayoutGrid size={20} color={g.pick('#94A3B8', '#64748B')} />
            </View>
          )}
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              <Text style={styles.roomName} numberOfLines={1}>{room.name}</Text>
              <View style={[styles.badge, { backgroundColor: status.bg, borderColor: `${status.color}55` }]}>
                <Text style={[styles.badgeText, { color: readableTone(status.color, g.isDark) }]}>{status.label}</Text>
              </View>
            </View>
            <Text style={styles.meta} numberOfLines={1}>
              {room.capacity} People • {room.location || 'Meeting Space'}
              {status.sub ? ` • ${status.sub}` : ''}
            </Text>
          </View>
        </View>

        <View style={{ marginTop: 12 }}>
          <View style={styles.stripLabels}>
            <Text style={styles.stripLabel}>09:00 AM</Text>
            <Text style={styles.stripLabel}>01:00 PM</Text>
            <Text style={styles.stripLabel}>06:00 PM</Text>
          </View>
          <View style={styles.strip}>
            <View style={[StyleSheet.absoluteFill, { flexDirection: 'row' }]} pointerEvents="none">
              {Array.from({ length: 9 }).map((_, i) => (
                <View key={i} style={[styles.stripHour, i === 8 && { borderRightWidth: 0 }]} />
              ))}
            </View>
            {roomBookings.map((b) => {
              const s = Math.max(STRIP_START, timeToMins(b.start_time));
              const e = Math.min(STRIP_END, timeToMins(b.end_time));
              if (e <= s) return null;
              const cancelled = b.status === 'cancelled';
              const past = isBookingPast(b.booking_date, b.start_time);
              return (
                <TouchableOpacity
                  key={b.id}
                  onPress={() => setDetail(b)}
                  style={[
                    styles.stripBlock,
                    {
                      left: `${((s - STRIP_START) / stripWidth) * 100}%`,
                      width: `${((e - s) / stripWidth) * 100}%`,
                      backgroundColor: cancelled ? 'rgba(251,113,133,0.7)' : past ? 'rgba(148,163,184,0.55)' : '#4a7c7d',
                    },
                  ]}
                >
                  <Text style={[styles.stripBlockText, cancelled && { textDecorationLine: 'line-through' }]} numberOfLines={1}>
                    {b.tenant?.full_name?.split(' ')[0] || 'Booked'}
                  </Text>
                </TouchableOpacity>
              );
            })}
            {nowLeft !== null && <View pointerEvents="none" style={[styles.nowLine, { left: `${nowLeft}%` }]} />}
          </View>
        </View>

        <TouchableOpacity style={styles.scheduleToggle} onPress={() => setExpandedRoomId(expanded ? null : room.id)}>
          <Text style={styles.scheduleToggleText}>{expanded ? 'Hide Schedule' : `View Day Schedule (${roomBookings.length} Bookings)`}</Text>
        </TouchableOpacity>

        {expanded && (
          <View style={{ marginTop: 10, gap: 8 }}>
            {intervals.map((int, i) => {
              const booked = int.type === 'booked';
              const cancelled = int.booking?.status === 'cancelled';
              const range = booked ? null : bookableRange(int);
              return (
                <View
                  key={`${room.id}-${i}`}
                  style={[
                    styles.interval,
                    booked
                      ? { backgroundColor: cancelled ? 'rgba(244,63,94,0.08)' : g.pick('rgba(255,255,255,0.04)', 'rgba(15,23,42,0.04)'), borderColor: g.line(0.1) }
                      : { backgroundColor: 'rgba(16,185,129,0.08)', borderColor: 'rgba(16,185,129,0.3)' },
                  ]}
                >
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Clock size={13} color={booked ? g.pick('#CBD5E1', '#64748B') : g.pick('#34D399', '#059669')} />
                      <Text style={styles.intervalTime}>
                        {formatTime12h(int.start)} - {formatTime12h(int.end)}
                      </Text>
                    </View>
                    <Text style={styles.meta} numberOfLines={1}>
                      {booked
                        ? `Booked by ${int.booking?.tenant?.full_name || 'Member'}${int.booking?.comment ? ` • "${int.booking.comment}"` : ''}`
                        : range
                          ? 'Available for reservation'
                          : 'Free (time has passed)'}
                    </Text>
                  </View>
                  {booked ? (
                    <TouchableOpacity style={styles.detailsBtn} onPress={() => int.booking && setDetail(int.booking)}>
                      <Text style={styles.detailsBtnText}>Details</Text>
                    </TouchableOpacity>
                  ) : range ? (
                    <TouchableOpacity style={styles.bookBtn} onPress={() => openQuickBook(room, range)}>
                      <Text style={styles.bookBtnText}>+ Book</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              );
            })}
          </View>
        )}
      </View>
    );
  };

  const renderListBooking = (b: MeetingRoomBooking) => (
    <TouchableOpacity key={b.id} style={styles.card} activeOpacity={0.8} onPress={() => setDetail(b)}>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        {b.meeting_room?.photo_url ? (
          <ExpoImage source={{ uri: b.meeting_room.photo_url }} style={styles.roomPhoto} contentFit="cover" cachePolicy="memory-disk" transition={150} />
        ) : (
          <View style={[styles.roomPhoto, styles.roomPhotoEmpty]}>
            <CalendarDays size={20} color={g.pick('#94A3B8', '#64748B')} />
          </View>
        )}
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 6 }}>
            <Text style={styles.roomName} numberOfLines={1}>{b.meeting_room?.name || 'Meeting Room'}</Text>
            {statusBadge(b)}
          </View>
          <Text style={styles.meta}>
            {new Date(`${cleanDate(b.booking_date)}T00:00:00`).toLocaleDateString('en-GB')} • {formatTime12h(b.start_time)} - {formatTime12h(b.end_time)}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 }}>
            <User size={11} color={g.pick('#94A3B8', '#64748B')} />
            <Text style={styles.meta}>{b.tenant?.full_name || 'Member'}</Text>
          </View>
          {b.attendee_email ? <Text style={styles.guest}>Guest Email: {b.attendee_email}</Text> : null}
          {b.comment ? <Text style={styles.comment}>"{b.comment}"</Text> : null}
          <Text style={styles.tiny}>
            Booked: {new Date(b.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
          </Text>
        </View>
      </View>
      {canCancel(b) && (
        <TouchableOpacity style={styles.cancelBtn} disabled={cancellingId === b.id} onPress={() => handleCancel(b)}>
          <Text style={styles.cancelBtnText}>{cancellingId === b.id ? 'Cancelling...' : 'Cancel'}</Text>
        </TouchableOpacity>
      )}
    </TouchableOpacity>
  );

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 180, gap: 12 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={!!refreshing} onRefresh={onChanged} tintColor="#708F96" />}
      >
        {/* Date navigator + view switch */}
        <View style={styles.controls}>
          <View style={styles.dateNav}>
            <TouchableOpacity style={styles.navBtn} onPress={() => shiftDay(-1)}>
              <ChevronLeft size={16} color={g.pick('#CBD5E1', '#475569')} />
            </TouchableOpacity>
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              <CalendarDays size={14} color="#708F96" />
              <Text style={styles.dateText}>{displayDate(selectedDate)}</Text>
            </View>
            <TouchableOpacity style={styles.navBtn} onPress={() => shiftDay(1)}>
              <ChevronRight size={16} color={g.pick('#CBD5E1', '#475569')} />
            </TouchableOpacity>
            {selectedDate !== todayStr && (
              <TouchableOpacity style={styles.todayBtn} onPress={() => setSelectedDate(todayStr)}>
                <Text style={styles.todayText}>Today</Text>
              </TouchableOpacity>
            )}
          </View>

          <View style={styles.switchRow}>
            <TouchableOpacity style={[styles.switchBtn, viewMode === 'list' && styles.switchBtnActive]} onPress={() => setViewMode('list')}>
              <ListFilter size={13} color={viewMode === 'list' ? '#FFF' : g.pick('#94A3B8', '#64748B')} />
              <Text style={[styles.switchText, viewMode === 'list' && styles.switchTextActive]}>List View</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.switchBtn, viewMode === 'timeline' && styles.switchBtnActive]} onPress={() => setViewMode('timeline')}>
              <LayoutGrid size={13} color={viewMode === 'timeline' ? '#FFF' : g.pick('#94A3B8', '#64748B')} />
              <Text style={[styles.switchText, viewMode === 'timeline' && styles.switchTextActive]}>Visual Timeline</Text>
            </TouchableOpacity>
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            <TouchableOpacity style={[styles.chip, selectedRoomId === 'all' && styles.chipActive]} onPress={() => setSelectedRoomId('all')}>
              <Text style={[styles.chipText, selectedRoomId === 'all' && styles.chipTextActive]}>All Rooms ({rooms.length})</Text>
            </TouchableOpacity>
            {rooms.map((r) => (
              <TouchableOpacity key={r.id} style={[styles.chip, selectedRoomId === r.id && styles.chipActive]} onPress={() => setSelectedRoomId(r.id)}>
                <Text style={[styles.chipText, selectedRoomId === r.id && styles.chipTextActive]}>
                  {r.name} · {r.capacity}p
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <View style={styles.searchBox}>
            <Search size={14} color={g.pick('#94A3B8', '#64748B')} />
            <TextInput
              style={styles.searchInput}
              value={searchTerm}
              onChangeText={setSearchTerm}
              placeholder="Search client or room..."
              placeholderTextColor={g.ink(0.3)}
            />
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {STATUS_OPTIONS.map((s) => (
              <TouchableOpacity key={s} style={[styles.chip, statusFilter === s && styles.chipActive]} onPress={() => setStatusFilter(s)}>
                <Text style={[styles.chipText, statusFilter === s && styles.chipTextActive]}>{s === 'all' ? 'ALL STATUS' : s.toUpperCase()}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>

        {viewMode === 'timeline' ? (
          activeRooms.length === 0 ? (
            <View style={styles.empty}>
              <Text style={styles.meta}>No active meeting rooms found for this property.</Text>
            </View>
          ) : (
            activeRooms.map(renderTimelineRoom)
          )
        ) : listBookings.length === 0 ? (
          <View style={styles.empty}>
            <CalendarDays size={36} color={g.ink(0.2)} />
            <Text style={styles.meta}>No bookings found for selected criteria</Text>
          </View>
        ) : (
          listBookings.map(renderListBooking)
        )}
      </ScrollView>

      {/* Booking details */}
      <Modal visible={!!detail} transparent animationType="fade" onRequestClose={() => setDetail(null)}>
        <Pressable style={styles.overlay} onPress={() => setDetail(null)}>
          <Pressable style={styles.modal} onPress={() => {}}>
            {detail && (
              <>
                <View style={styles.modalHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.modalTitle}>{detail.meeting_room?.name || 'Booking'}</Text>
                    <Text style={styles.meta}>
                      {displayDate(cleanDate(detail.booking_date))} • {formatTime12h(detail.start_time)} - {formatTime12h(detail.end_time)}
                    </Text>
                  </View>
                  {statusBadge(detail)}
                  <IconButton accessibilityLabel="Close" onPress={() => setDetail(null)} size={18} color={g.pick('#94A3B8', '#64748B')} style={{ marginRight: -10 }} />
                </View>
                <View style={{ padding: 16, gap: 8 }}>
                  <View style={styles.detailRow}>
                    <User size={14} color={g.pick('#94A3B8', '#64748B')} />
                    <Text style={styles.detailText}>{detail.tenant?.full_name || 'Member'}</Text>
                  </View>
                  {detail.tenant?.email ? (
                    <View style={styles.detailRow}>
                      <Mail size={14} color={g.pick('#94A3B8', '#64748B')} />
                      <Text style={styles.detailText}>{detail.tenant.email}</Text>
                    </View>
                  ) : null}
                  {detail.attendee_email ? (
                    <Text style={styles.detailText}>
                      <Text style={{ color: g.pick('#94A3B8', '#475569') }}>Invited Guest: </Text>
                      {detail.attendee_email}
                    </Text>
                  ) : null}
                  {detail.comment ? <Text style={styles.comment}>"{detail.comment}"</Text> : null}
                </View>
                {canCancel(detail) && (
                  <View style={styles.modalFooter}>
                    <TouchableOpacity style={[styles.cancelBtn, { flex: 1, marginTop: 0 }]} disabled={cancellingId === detail.id} onPress={() => handleCancel(detail)}>
                      <Text style={styles.cancelBtnText}>{cancellingId === detail.id ? 'Cancelling...' : 'Cancel Booking'}</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </>
            )}
          </Pressable>
        </Pressable>
        <AppToast />
      </Modal>

      {/* Quick book a free gap */}
      <Modal visible={!!quickBook} transparent animationType="fade" onRequestClose={() => !qbSubmitting && setQuickBook(null)}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <Pressable style={styles.overlay} onPress={() => !qbSubmitting && setQuickBook(null)}>
            <Pressable style={styles.modal} onPress={() => {}}>
              {quickBook && (
                <>
                  <View style={styles.modalHeader}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.modalTitle}>{quickBook.room.name}</Text>
                      <Text style={styles.meta}>
                        {displayDate(selectedDate)} • {formatTime12h(quickBook.start)} to {formatTime12h(quickBook.end)}
                      </Text>
                    </View>
                    <IconButton
                      accessibilityLabel="Close"
                      onPress={() => setQuickBook(null)}
                      disabled={qbSubmitting}
                      size={18}
                      color={g.pick('#94A3B8', '#64748B')}
                      style={{ marginTop: -10, marginRight: -10 }}
                    />
                  </View>
                  <View style={{ padding: 16, gap: 12 }}>
                    {qbError ? <Text style={styles.errorText}>{qbError}</Text> : null}
                    <View>
                      <Text style={styles.inputLabel}>Purpose / Comment (Optional)</Text>
                      <TextInput
                        style={[styles.input, { minHeight: 64, textAlignVertical: 'top' }]}
                        value={qbComment}
                        onChangeText={setQbComment}
                        placeholder="e.g. Client meeting"
                        placeholderTextColor={g.ink(0.3)}
                        multiline
                      />
                    </View>
                    {companies && companies.length > 0 ? (
                      <View>
                        <Text style={styles.inputLabel}>Book for company (Optional)</Text>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                          <TouchableOpacity
                            style={[styles.chip, !qbCompanyId && styles.chipActive]}
                            onPress={() => setQbCompanyId(null)}
                            disabled={qbSubmitting}
                          >
                            <Text style={[styles.chipText, !qbCompanyId && styles.chipTextActive]}>None</Text>
                          </TouchableOpacity>
                          {companies.map((c) => (
                            <TouchableOpacity
                              key={c.id}
                              style={[styles.chip, qbCompanyId === c.id && styles.chipActive]}
                              onPress={() => setQbCompanyId(c.id)}
                              disabled={qbSubmitting}
                            >
                              <Text style={[styles.chipText, qbCompanyId === c.id && styles.chipTextActive]}>{c.name}</Text>
                            </TouchableOpacity>
                          ))}
                        </ScrollView>
                        {qbCompanyId ? (
                          <Text style={[styles.inputLabel, { marginTop: 6 }]}>Hours are charged to this company's credits.</Text>
                        ) : null}
                      </View>
                    ) : null}
                    <View>
                      <Text style={styles.inputLabel}>Guest Email (Optional)</Text>
                      <TextInput
                        style={styles.input}
                        value={qbGuestEmail}
                        onChangeText={setQbGuestEmail}
                        placeholder="guest@company.com"
                        placeholderTextColor={g.ink(0.3)}
                        keyboardType="email-address"
                        autoCapitalize="none"
                        autoCorrect={false}
                      />
                    </View>
                  </View>
                  <View style={styles.modalFooter}>
                    <TouchableOpacity style={[styles.footerBtn, styles.footerCancel]} onPress={() => setQuickBook(null)} disabled={qbSubmitting}>
                      <Text style={styles.footerCancelText}>Cancel</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[styles.footerBtn, styles.footerConfirm, qbSubmitting && { opacity: 0.6 }]} onPress={submitQuickBook} disabled={qbSubmitting}>
                      {qbSubmitting ? <ActivityIndicator size="small" color="#FFF" /> : null}
                      <Text style={styles.footerConfirmText}>{qbSubmitting ? 'Booking...' : 'Confirm Booking'}</Text>
                    </TouchableOpacity>
                  </View>
                </>
              )}
            </Pressable>
          </Pressable>
        </KeyboardAvoidingView>
        <AppToast />
      </Modal>
      <CancelBookingSheet
        target={
          cancelItem
            ? {
                room: cancelItem.meeting_room?.name || 'Room',
                location: (cancelItem.meeting_room as any)?.location ?? null,
                day: String(cancelItem.booking_date).slice(0, 10),
                range: `${time12(cancelItem.start_time, false)} to ${time12(cancelItem.end_time)}`,
                creditNote: 'Credit hours are refunded to the booker',
              }
            : null
        }
        onKeep={() => setCancelItem(null)}
        onConfirm={async () => {
          if (cancelItem) await runCancel(cancelItem);
          setCancelItem(null);
        }}
      />
    </View>
  );
}

const makeStyles = (g: TenantGlass) => StyleSheet.create({
  controls: { gap: 10, padding: 12, borderRadius: 16, backgroundColor: g.glass(0.05), borderWidth: 1, borderColor: g.line(0.1) },
  dateNav: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: g.recess(0.2), borderRadius: 12, padding: 4 },
  navBtn: { padding: 6, borderRadius: 8 },
  dateText: { fontSize: 13, fontFamily: 'Urbanist-Bold', color: g.ink() },
  todayBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, backgroundColor: g.glass(0.08) },
  todayText: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: g.pick('#E2E8F0', '#1E293B'), textTransform: 'uppercase' },
  switchRow: { flexDirection: 'row', gap: 4, backgroundColor: g.recess(0.2), borderRadius: 12, padding: 4 },
  switchBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 8, borderRadius: 10 },
  switchBtnActive: { backgroundColor: '#4a7c7d' },
  switchText: { fontSize: 11, fontFamily: 'Urbanist-Bold', color: g.pick('#94A3B8', '#475569'), textTransform: 'uppercase' },
  switchTextActive: { color: '#FFFFFF' },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10, backgroundColor: g.glass(0.06), borderWidth: 1, borderColor: g.line(0.1) },
  chipActive: { backgroundColor: '#4a7c7d', borderColor: '#4a7c7d' },
  chipText: { fontSize: 11, fontFamily: 'Urbanist-Bold', color: g.pick('#CBD5E1', '#334155') },
  chipTextActive: { color: '#FFFFFF' },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, borderRadius: 10, backgroundColor: g.recess(0.2), borderWidth: 1, borderColor: g.line(0.08) },
  searchInput: { flex: 1, paddingVertical: 8, color: g.ink(), fontFamily: 'Urbanist-Medium', fontSize: 13 },
  card: { padding: 14, borderRadius: 16, backgroundColor: g.glass(0.05), borderWidth: 1, borderColor: g.line(0.1) },
  roomHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  roomPhoto: { width: 52, height: 52, borderRadius: 12 },
  roomPhotoEmpty: { backgroundColor: g.glass(0.06), alignItems: 'center', justifyContent: 'center' },
  roomName: { flexShrink: 1, fontSize: 15, fontFamily: 'Poppins-SemiBold', color: g.ink() },
  meta: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: g.pick('#94A3B8', '#475569'), marginTop: 2 },
  tiny: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: g.pick('rgba(148,163,184,0.8)', '#64748B'), marginTop: 4, textTransform: 'uppercase' },
  guest: { fontSize: 12, fontFamily: 'Urbanist-Bold', color: g.pick('#708F96', '#5A737A'), marginTop: 3 },
  comment: { fontSize: 12, fontFamily: 'Urbanist-SemiBold', fontStyle: 'italic', color: g.pick('#CBD5E1', '#334155'), marginTop: 3 },
  badge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, borderWidth: 1, alignSelf: 'flex-start' },
  badgeText: { fontSize: 10, fontFamily: 'Urbanist-Bold', letterSpacing: 0.5 },
  stripLabels: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  stripLabel: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: g.pick('#94A3B8', '#475569') },
  strip: { height: 38, borderRadius: 10, backgroundColor: g.recess(0.25), borderWidth: 1, borderColor: g.line(0.08), overflow: 'hidden' },
  stripHour: { flex: 1, borderRightWidth: 1, borderRightColor: g.line(0.06) },
  stripBlock: { position: 'absolute', top: 4, bottom: 4, borderRadius: 7, paddingHorizontal: 4, justifyContent: 'center' },
  stripBlockText: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#FFFFFF' },
  nowLine: { position: 'absolute', top: 0, bottom: 0, width: 2, backgroundColor: '#F43F5E' },
  scheduleToggle: { marginTop: 12, paddingVertical: 9, borderRadius: 10, alignItems: 'center', backgroundColor: g.glass(0.05), borderWidth: 1, borderColor: g.line(0.1) },
  scheduleToggleText: { fontSize: 11, fontFamily: 'Urbanist-Bold', color: g.pick('#E2E8F0', '#1E293B'), textTransform: 'uppercase' },
  interval: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 12, borderWidth: 1 },
  intervalTime: { fontSize: 12, fontFamily: 'Urbanist-Bold', color: g.ink() },
  bookBtn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8, backgroundColor: '#4a7c7d' },
  bookBtnText: { fontSize: 11, fontFamily: 'Urbanist-Bold', color: '#FFFFFF', textTransform: 'uppercase' },
  detailsBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: g.line(0.15) },
  detailsBtnText: { fontSize: 11, fontFamily: 'Urbanist-Bold', color: g.pick('#CBD5E1', '#334155') },
  cancelBtn: { marginTop: 10, alignSelf: 'flex-end', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10, backgroundColor: 'rgba(244,63,94,0.12)', borderWidth: 1, borderColor: 'rgba(244,63,94,0.35)', alignItems: 'center' },
  cancelBtnText: { fontSize: 11, fontFamily: 'Urbanist-Bold', color: g.pick('#F43F5E', '#BE123C'), textTransform: 'uppercase' },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 40, borderRadius: 16, borderWidth: 1.5, borderStyle: 'dashed', borderColor: g.line(0.12) },
  overlay: { flex: 1, backgroundColor: g.overlay(0.65), justifyContent: 'center', padding: 20 },
  modal: { backgroundColor: g.pick('#1E293B', '#FFFFFF'), borderRadius: 20, overflow: 'hidden', borderWidth: 1, borderColor: g.line(0.1) },
  modalHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 16, borderBottomWidth: 1, borderBottomColor: g.line(0.1) },
  modalTitle: { fontSize: 17, fontFamily: 'Poppins-SemiBold', color: g.ink() },
  modalFooter: { flexDirection: 'row', gap: 10, padding: 16, borderTopWidth: 1, borderTopColor: g.line(0.1) },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  detailText: { fontSize: 13, fontFamily: 'Urbanist-SemiBold', color: g.pick('#E2E8F0', '#1E293B') },
  inputLabel: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: g.pick('#94A3B8', '#475569'), textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 },
  input: { backgroundColor: g.recess(0.25), borderWidth: 1, borderColor: g.line(0.1), borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, color: g.ink(), fontFamily: 'Urbanist-Medium', fontSize: 14 },
  errorText: { fontSize: 12, fontFamily: 'Urbanist-SemiBold', color: g.pick('#F87171', '#B91C1C'), backgroundColor: 'rgba(244,63,94,0.1)', padding: 10, borderRadius: 10 },
  footerBtn: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', paddingVertical: 12, borderRadius: 12 },
  footerCancel: { borderWidth: 1, borderColor: g.line(0.15) },
  footerCancelText: { fontSize: 14, fontFamily: 'Urbanist-Bold', color: g.pick('#CBD5E1', '#334155') },
  footerConfirm: { backgroundColor: '#4a7c7d' },
  footerConfirmText: { fontSize: 14, fontFamily: 'Urbanist-Bold', color: '#FFFFFF' },
});
