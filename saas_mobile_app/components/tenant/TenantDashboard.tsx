/**
 * Tenant / client home, v2 design (owner 2026-12-08: tickets and meeting rooms up front;
 * "if there is no ticket then show meeting rooms on top"). Ops card kit (components/ops theme).
 * Design PNGs: mobile-studio/design-workspace/screens/tenant-new/v2-0*.png
 *
 * Content and rules follow web TenantDashboard (saas_one frontend/components/dashboard/TenantDashboard.tsx):
 *  - tickets are the non-internal tickets THIS user raised (owner 2026-12-08: other clients' external tickets
 *    stay on the Requests page only); active = not resolved/closed/pending_validation,
 *    closed = resolved/closed/pending_validation;
 *  - SLA chip = sla_deadline / sla_breached / sla_paused, same rule as the tickets list "SLA Breached" filter;
 *  - "To check" = pending_validation tickets the user raised; the check happens on ticket detail
 *    (owner 2026-12-08 removed the inline "Is it fixed?" card from home);
 *  - meeting room credits = meeting_room_credits remaining / monthly hours (company or user);
 *  - room availability = active rooms + today's confirmed bookings + admin slots, via the rooms screen's slotRules;
 *  - visitors = today's visitors hosted by this user (same query as tenant/visitors).
 * Ordering: with no active ticket and nothing to check, Meeting rooms move above My tickets.
 * Raise request = the existing TicketCreateModal. Booking = the existing rooms screen.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, StatusBar, Modal, Pressable, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDistanceToNowStrict } from 'date-fns';
import { Image } from 'expo-image';
import Svg, { Circle } from 'react-native-svg';
import {
  Plus,
  Bell,
  Menu,
  ChevronRight,
  ChevronDown,
  CloudOff,
  MapPin,
  Camera,
  CalendarDays,
  Users,
  CircleCheck,
  CalendarClock,
  MessagesSquare,
  MessageCircle,
  UserRound,
  Settings,
  LogOut,
  Ticket as TicketIcon,
  LayoutGrid,
  X,
  Check,
  Clock,
  TriangleAlert,
  Pause,
  Building2,
  Bug,
} from 'lucide-react-native';
import { useAuth } from '@/hooks/useAuth';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useSuperTenantProperties } from '@/hooks/tenant/useSuperTenantProperties';
import { serverApi } from '@/lib/serverApi';
import {
  getMeetingRoomCredits,
  getMeetingRoomBookings,
  getMeetingRooms,
  getMeetingRoomBookingsByDate,
  getMeetingRoomSlotsApi,
  getRefillRequestsApi,
  MeetingRoom,
  MeetingRoomSlot,
} from '@/services/meetingRoomService';
import { slotAvailability, roomTodayStatus, toMins, time12 as slotTime12 } from '@/components/meeting-rooms/v2/slotRules';
import { syncMeetingCountdowns, type LiveBooking } from '@/lib/meetingLive';
import { RoomArt } from '@/components/meeting-rooms/v2/RoomArt';
import { RoomDetail, availabilityKey } from '@/components/meeting-rooms/v2/RoomDetail';
import { queryKeys } from '@/utils/queryKeys';
import { SLOTS_KEY } from '@/components/meeting-rooms/v2/RoomsBrowse';
import { useServerQuery } from '@/hooks/useServerQuery';
import { vmsService } from '@/services/vmsService';
import { TicketCreateModal } from '../tickets/TicketCreateModal';
import { getTicketProgress } from '@/utils/ticketing/ticketProgress';
import NotificationModal, { fetchNotifications, notificationsQueryKey } from '@/components/notifications/NotificationModal';
import { mmkvAsyncStorage } from '@/utils/storage';
import SignOutModal from '@/components/ui/SignOutModal';
import FeedbackSheet from '@/components/feedback/FeedbackSheet';
import Animated, { useAnimatedProps } from 'react-native-reanimated';
import { CountUp, Float, useFillIn } from '@/components/ui/motion';
import { SideDrawer, SideDrawerEdge, useSideDrawer } from '@/components/tenant/SideDrawer';
import { useDashboardStore } from '@/stores/dashboardStore';
import { TenantPropertySheet, type TenantProperty } from '@/components/tenant/TenantPropertySheet';
import Tap from '@/components/ui/Tap';
import { haptics } from '@/lib/haptics';
import { OCard, IconChip, FilterChip, SkeletonBar, Badge } from '@/components/ops/primitives';
import { OC, OF, OR, OT, TINT, TintName, shadowCard } from '@/components/ops/theme';

interface TenantDashboardProps {
  propertyId: string;
  isSuperTenant?: boolean;
}

type HomeTicket = {
  id: string;
  ticket_number?: string | null;
  title?: string | null;
  status: string;
  priority?: string | null;
  created_at: string;
  raised_by?: string | null;
  assigned_to?: string | null;
  sla_deadline?: string | null;
  sla_breached?: boolean | null;
  sla_paused?: boolean | null;
  photo_before_url?: string | null;
  photo_after_url?: string | null;
  resolved_at?: string | null;
  work_started_at?: string | null;
  assignee?: { full_name?: string | null } | null;
};

type RoomToday = {
  room: MeetingRoom;
  status: { label: string; tone: 'free' | 'partial' | 'busy' | 'full' };
  slots: { label: string; booked: boolean; partial: boolean }[];
};

type HomeData = {
  open: number;
  closed: number;
  active: HomeTicket[];
  toCheck: HomeTicket[];
  credit: { remaining: number; monthly: number; resetsAt?: string | null } | null;
  upcomingBookings: number;
  nextBooking: { id: string; date: string; start: string; end: string; room: string; location?: string } | null;
  /** Own upcoming bookings, for the live countdown in the notification tray (lib/meetingLive). */
  myUpcoming?: LiveBooking[];
  rooms: RoomToday[];
  roomsFreeNow: number;
  visitorsToday: number;
  visitorsWaiting: number;
  /** False until one load has the ticket numbers; the layout never switches to rooms-first on a guess. */
  ticketsKnown: boolean;
  /** Own credit refill requests: one waiting, and those an admin decided in the last 14 days. */
  refillPending?: boolean;
  refillsDecided?: { id: string; status: 'approved' | 'rejected'; hours?: number; note?: string | null; at: string }[];
};

const CLOSED_STATES = ['resolved', 'closed', 'pending_validation'];

const STATUS_LABEL: Record<string, string> = {
  open: 'Open',
  assigned: 'Assigned',
  in_progress: 'In progress',
  paused: 'Paused',
  waitlist: 'Waitlist',
  blocked: 'On hold',
  reopened: 'Reopened',
  pending_validation: 'Check it',
  resolved: 'Resolved',
  closed: 'Closed',
};
const statusLabel = (s: string) => STATUS_LABEL[s] ?? s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

const STEPS = ['Raised', 'Assigned', 'Working', 'Done'];
/** Same stage rules as the ticket page and Requests list (utils/ticketing/ticketProgress): waitlist / on hold are
 *  not "Working" — waitlist means nobody has the ticket yet. Pending validation sits on the last dot here. */
function stepOf(t: HomeTicket) {
  if (t.status === 'pending_validation') return 3;
  const { stages, index } = getTicketProgress({
    status: t.status,
    validationEnabled: false,
    assigned: !!t.assigned_to,
    workStartedAt: t.work_started_at,
  });
  return Math.min(index, stages.length - 1);
}

function appVersionLabel(): string | undefined {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const C = require('expo-constants').default;
    return C?.expoConfig?.version ?? C?.nativeApplicationVersion ?? undefined;
  } catch {
    return undefined;
  }
}

function initialsOf(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || 'U'
  );
}

function ago(iso?: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return `${formatDistanceToNowStrict(d)} ago`;
}

function ymd(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function hoursText(n: number) {
  return `${Math.round(n * 10) / 10}h`;
}

function spanText(ms: number) {
  const mins = Math.max(1, Math.round(ms / 60000));
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  if (h < 24) return mins % 60 ? `${h}h ${mins % 60}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d}d ${h % 24}h` : `${d}d`;
}

/** Same rule as the tickets list SLA filter: past deadline or flagged, and not paused. */
function slaChip(t: HomeTicket): { text: string; tone: 'ok' | 'soon' | 'bad' | 'paused' } | null {
  if (t.sla_paused) return { text: 'SLA paused', tone: 'paused' };
  const dl = t.sla_deadline ? new Date(t.sla_deadline).getTime() : NaN;
  const now = Date.now();
  if (t.sla_breached || (!isNaN(dl) && dl < now)) return { text: isNaN(dl) || dl >= now ? 'SLA breached' : `Breached ${spanText(now - dl)}`, tone: 'bad' };
  if (isNaN(dl)) return null;
  const left = dl - now;
  return { text: `${spanText(left)} left`, tone: left < 60 * 60000 ? 'soon' : 'ok' };
}
const SLA_TONE = {
  ok: { bg: '#E7F8F1', fg: '#047857', icon: Clock },
  soon: { bg: '#FEF6E4', fg: '#B45309', icon: Clock },
  bad: { bg: '#FDECEC', fg: '#DC2626', icon: TriangleAlert },
  paused: { bg: '#EEF2F4', fg: '#4B5969', icon: Pause },
} as const;

const ROOM_TONE: Record<string, { fg: string; dot: string }> = {
  free: { fg: '#047857', dot: '#10B981' },
  partial: { fg: '#B45309', dot: '#F59E0B' },
  busy: { fg: '#BE123C', dot: '#F43F5E' },
  full: { fg: '#4B5969', dot: '#94A3B8' },
};

/** Slot chip text: "1 PM" on the hour, "10:30" otherwise, so four chips fit a room card. */
function slotLabel(t: string) {
  const [h, m] = t.split(':').map(Number);
  return m ? slotTime12(t, false) : `${h % 12 || 12} ${h >= 12 ? 'PM' : 'AM'}`;
}

type RoomsRaw = { rooms: MeetingRoom[]; bookings: any[]; canViewAll: boolean; credit: any; today: string; todays: any[]; slots: MeetingRoomSlot[] };

async function loadHome(
  propertyId: string,
  userId: string,
  hostName: string,
  prev?: HomeData,
  onRooms?: (raw: Partial<RoomsRaw>) => void,
): Promise<HomeData> {
  const base = [
    { op: 'eq' as const, column: 'property_id', value: propertyId },
    { op: 'eq' as const, column: 'internal', value: false },
    { op: 'eq' as const, column: 'raised_by', value: userId },
  ];
  const ticketSelect =
    'id, ticket_number, title, status, priority, created_at, raised_by, assigned_to, sla_deadline, sla_breached, sla_paused, photo_before_url, photo_after_url, resolved_at, work_started_at, assignee:users!assigned_to(full_name)';
  const now = new Date();
  const today = ymd(now);
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const notClosed = { op: 'not' as const, column: 'status', operator: 'in', value: `(${CLOSED_STATES.join(',')})` };

  const [openRes, closedRes, activeRes, checkRes, creditRes, bookingRes, visitorRes, roomsRes, todayRes, slotsRes, refillRes] = await Promise.allSettled([
    serverApi.query<any>({ table: 'tickets', action: 'select', select: 'id', selectOptions: { count: 'exact', head: true }, filters: [...base, notClosed] }),
    serverApi.query<any>({
      table: 'tickets',
      action: 'select',
      select: 'id',
      selectOptions: { count: 'exact', head: true },
      filters: [...base, { op: 'in', column: 'status', values: CLOSED_STATES }],
    }),
    serverApi.query<HomeTicket[]>({
      table: 'tickets',
      action: 'select',
      select: ticketSelect,
      filters: [...base, notClosed],
      orders: [{ column: 'created_at', ascending: false }],
      limit: 6,
    }),
    serverApi.query<HomeTicket[]>({
      table: 'tickets',
      action: 'select',
      select: ticketSelect,
      filters: [...base, { op: 'eq', column: 'status', value: 'pending_validation' }],
      orders: [{ column: 'created_at', ascending: false }],
      limit: 6,
    }),
    getMeetingRoomCredits(propertyId),
    getMeetingRoomBookings(propertyId),
    vmsService.fetchVisitors(propertyId, { dateFilter: 'today', hostId: userId, hostName: hostName || undefined }),
    getMeetingRooms(propertyId, 'active'),
    getMeetingRoomBookingsByDate(propertyId, today),
    getMeetingRoomSlotsApi(),
    getRefillRequestsApi(propertyId),
  ]);

  const val = <T,>(r: PromiseSettledResult<T>) => (r.status === 'fulfilled' ? r.value : null);
  // A call "worked" only if it resolved without an error. A failed call must never read as "nothing":
  // on the phone a dropped request showed "No open tickets" and flipped the page to rooms-first.
  const ok = (r: PromiseSettledResult<any>) => r.status === 'fulfilled' && !r.value?.error && r.value?.success !== false;

  const ticketsOk = ok(openRes) && ok(activeRes) && ok(checkRes);
  const roomsOk = ok(roomsRes) && ok(todayRes) && ok(slotsRes);
  const bookingsOk = ok(bookingRes);
  const creditOk = ok(creditRes);
  const visitorsOk = ok(visitorRes) && (val(visitorRes) as any)?.success === true;
  // Hand the room data to the Rooms screen's caches, so its first open paints at once instead of loading again.
  try {
    onRooms?.({
      rooms: ok(roomsRes) ? (val(roomsRes) as any)?.rooms ?? [] : undefined,
      bookings: ok(bookingRes) ? (val(bookingRes) as any)?.bookings ?? [] : undefined,
      canViewAll: !!(val(bookingRes) as any)?.canViewAll,
      credit: ok(creditRes) ? (val(creditRes) as any)?.credit ?? null : undefined,
      today,
      todays: ok(todayRes) ? (val(todayRes) as any)?.bookings ?? [] : undefined,
      slots: ok(slotsRes) ? (val(slotsRes) as any)?.slots ?? [] : undefined,
    });
  } catch {
    // seeding is best effort
  }
  if (!prev && !ticketsOk && !roomsOk) throw new Error("Couldn't load your home. Check the connection and pull to refresh.");

  const credit = val(creditRes)?.credit;
  const mine = (val(bookingRes)?.bookings ?? [])
    .filter((b) => b.user_id === userId && !['cancelled', 'rejected'].includes(String(b.status)))
    .filter((b) => b.booking_date > today || (b.booking_date === today && toMins(b.end_time) > nowMins))
    .sort((a, b) => `${a.booking_date} ${a.start_time}`.localeCompare(`${b.booking_date} ${b.start_time}`));
  const nb = mine[0];

  // Room availability today, same rules as the rooms screen (slotRules).
  const slots: MeetingRoomSlot[] = [...(val(slotsRes)?.slots ?? [])].sort((a, b) => toMins(a.start_time) - toMins(b.start_time));
  const todays: any[] = val(todayRes)?.bookings ?? [];
  const rooms: RoomToday[] = (val(roomsRes)?.rooms ?? []).map((room) => {
    const rb = todays.filter((b) => b.meeting_room_id === room.id);
    const upcoming = slots
      .map((sl) => ({ sl, st: slotAvailability(sl, rb, true, nowMins) }))
      .filter((x) => x.st.type !== 'PAST')
      .slice(0, 4)
      .map((x) => ({ label: slotLabel(x.sl.start_time), booked: x.st.type === 'BOOKED', partial: x.st.type === 'PARTIAL' }));
    return { room, status: roomTodayStatus(rb, slots, nowMins), slots: upcoming };
  });
  const rank = { free: 0, partial: 1, busy: 2, full: 3 } as const;
  rooms.sort((a, b) => rank[a.status.tone] - rank[b.status.tone]);

  const visitors: any[] = visitorsOk ? (val(visitorRes) as any).data?.visitors ?? [] : [];

  // Web sends no alert when an admin decides a refill (only the History tab shows it), so home surfaces it.
  const refillsOk = ok(refillRes);
  const refills: any[] = (val(refillRes) as any)?.requests ?? [];
  const since = Date.now() - 14 * 86400000;
  const refillsDecided = refills
    .filter((r) => (r.status === 'approved' || r.status === 'rejected') && r.reviewed_at && new Date(r.reviewed_at).getTime() > since)
    .sort((a, b) => String(b.reviewed_at).localeCompare(String(a.reviewed_at)))
    .slice(0, 3)
    .map((r) => ({ id: r.id, status: r.status, hours: r.requested_hours ?? undefined, note: r.admin_note, at: r.reviewed_at }));

  return {
    // Ticket numbers move together, so the page layout (tickets-first vs rooms-first) never comes from half a load.
    open: ticketsOk ? Number(val(openRes)?.count ?? 0) : prev?.open ?? 0,
    active: ticketsOk ? ((val(activeRes)?.data as HomeTicket[]) ?? []) : prev?.active ?? [],
    toCheck: ticketsOk ? ((val(checkRes)?.data as HomeTicket[]) ?? []) : prev?.toCheck ?? [],
    closed: ok(closedRes) ? Number(val(closedRes)?.count ?? 0) : prev?.closed ?? 0,
    credit: !creditOk
      ? prev?.credit ?? null
      : credit
        ? { remaining: Number(credit.remaining_hours) || 0, monthly: Number(credit.monthly_hours) || 0, resetsAt: credit.next_reset_at }
        : null,
    upcomingBookings: bookingsOk ? mine.length : prev?.upcomingBookings ?? 0,
    myUpcoming: !bookingsOk
      ? prev?.myUpcoming ?? []
      : mine.slice(0, 5).map((b) => ({
          id: b.id,
          propertyId: b.property_id || propertyId,
          room: b.meeting_room?.name || 'Meeting room',
          location: b.meeting_room?.location ?? null,
          date: b.booking_date,
          start: b.start_time,
          end: b.end_time,
        })),
    nextBooking: !bookingsOk
      ? prev?.nextBooking ?? null
      : nb
        ? { id: nb.id, date: nb.booking_date, start: nb.start_time, end: nb.end_time, room: nb.meeting_room?.name || 'Meeting room', location: nb.meeting_room?.location }
        : null,
    rooms: roomsOk ? rooms.slice(0, 8) : prev?.rooms ?? [],
    roomsFreeNow: roomsOk ? rooms.filter((r) => r.status.tone === 'free' || r.status.tone === 'partial').length : prev?.roomsFreeNow ?? 0,
    visitorsToday: visitorsOk ? visitors.length : prev?.visitorsToday ?? 0,
    visitorsWaiting: visitorsOk
      ? visitors.filter((x) => (x.approval_status || 'pending') === 'pending' && x.status !== 'checked_out').length
      : prev?.visitorsWaiting ?? 0,
    ticketsKnown: ticketsOk || !!prev?.ticketsKnown,
    refillPending: refillsOk ? refills.some((r) => r.status === 'pending') : prev?.refillPending,
    refillsDecided: refillsOk ? refillsDecided : prev?.refillsDecided ?? [],
  };
}

/**
 * Same data the Rooms screen asks for, under its own query keys (RoomsBrowse rooms / today / slots and the screen's
 * main query). Only fills what is missing, so a fresher list already in the cache is never replaced.
 */
function seedRoomCaches(qc: ReturnType<typeof useQueryClient>, propertyId: string, raw: Partial<RoomsRaw>) {
  const fill = (key: readonly unknown[], value: unknown) => {
    if (value === undefined || qc.getQueryData(key as unknown[]) !== undefined) return;
    qc.setQueryData(key as unknown[], value);
  };
  fill(['meeting-rooms', propertyId, 'rooms', 'active'], raw.rooms);
  if (raw.todays !== undefined && raw.today) fill(availabilityKey(propertyId, raw.today), { bookings: raw.todays });
  fill(SLOTS_KEY, raw.slots);
  if (raw.rooms !== undefined && raw.bookings !== undefined && raw.credit !== undefined) {
    fill(queryKeys.property.rooms(propertyId), { rooms: raw.rooms, bookings: raw.bookings, credit: raw.credit, canViewAll: !!raw.canViewAll });
  }
}

function nextBookingWhen(nb: NonNullable<HomeData['nextBooking']>) {
  const start = new Date(`${nb.date}T${nb.start.slice(0, 5)}:00`);
  const diff = start.getTime() - Date.now();
  if (diff <= 0) return 'on now';
  if (nb.date === ymd(new Date())) return `in ${spanText(diff)}`;
  return start.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
}

/** "Your next booking" card. Owner 2026-12-14: shown on the dashboard and at the top of Notifications. */
function NextBookingCard({ nb, onPress, style }: { nb: NonNullable<HomeData['nextBooking']>; onPress: () => void; style?: any }) {
  return (
    <Tap onPress={onPress} accessibilityRole="button" style={style}>
      <LinearGradient colors={['#E6EEF0', '#F5EEE4']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.next}>
        <View style={s.cal}>
          <Text style={s.calMon} maxFontSizeMultiplier={1}>{new Date(`${nb.date}T00:00:00`).toLocaleDateString('en-IN', { month: 'short' }).toUpperCase()}</Text>
          <Text style={s.calDay} maxFontSizeMultiplier={1}>{Number(nb.date.slice(8, 10))}</Text>
        </View>
        <View style={{ flex: 1, marginLeft: 12, minWidth: 0 }}>
          <Text style={[s.rowTitle, { fontSize: 14 }]} numberOfLines={1}>
            Your next booking · {nextBookingWhen(nb)}
          </Text>
          <Text style={s.rowSub} numberOfLines={1}>
            {slotTime12(nb.start)} – {slotTime12(nb.end)} · {nb.room}
            {nb.location ? `, ${nb.location}` : ''}
          </Text>
        </View>
        <ChevronRight size={18} color={OC.textSoft} />
      </LinearGradient>
    </Tap>
  );
}

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** Credits ring; the arc fills from 0 when the number arrives (owner 2026-12-14, loading animations). */
function Ring({ pct, size = 76 }: { pct: number; size?: number }) {
  const stroke = 8;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const p = useFillIn(150, 900, pct);
  const arc = useAnimatedProps(() => ({ strokeDasharray: [(c * pct * p.value) / 100, c] as any }));
  return (
    <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
      <Circle cx={size / 2} cy={size / 2} r={r} stroke="#E6EEF0" strokeWidth={stroke} fill="none" />
      {pct > 0 ? (
        <AnimatedCircle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={pct < 20 ? OC.warning : OC.secondary}
          strokeWidth={stroke}
          fill="none"
          animatedProps={arc}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      ) : null}
    </Svg>
  );
}

export default function TenantDashboard({ propertyId, isSuperTenant }: TenantDashboardProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const queryClient = useQueryClient();
  const { user, membership, signOut } = useAuth();

  const [selectedPropertyId, setSelectedPropertyId] = useState(propertyId);
  useEffect(() => setSelectedPropertyId(propertyId), [propertyId]);
  const [showTicketModal, setShowTicketModal] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const drawer = useSideDrawer();
  const [showSignOut, setShowSignOut] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  const [tab, setTab] = useState<'active' | 'check'>('active');
  // Owner 2026-12-08: a room tapped on the dashboard opens its booking page right here (no Rooms page in between);
  // closing it comes back to the dashboard.
  const [openRoom, setOpenRoom] = useState<RoomToday | null>(null);

  const { properties: superTenantProperties } = useSuperTenantProperties(isSuperTenant ? user?.id : undefined);

  const fullName: string = user?.user_metadata?.full_name || 'Member';
  const avatarUrl: string | undefined = user?.user_metadata?.avatar_url || user?.user_metadata?.user_photo_url;
  const propertyName = String(
    membership?.properties?.find((p: any) => p.id === selectedPropertyId)?.name ||
      superTenantProperties?.find((p: any) => p.property_id === selectedPropertyId)?.name ||
      'Your workplace',
  ).replace(/[\s,]+$/, '');
  // Every property this client can open: tenant / super-tenant memberships plus the super-tenant list.
  const myProperties: TenantProperty[] = useMemo(() => {
    const seen = new Map<string, TenantProperty>();
    for (const p of membership?.properties ?? []) {
      if (['tenant', 'super_tenant'].includes(String(p.role || '').toLowerCase()) && p.id && !seen.has(p.id))
        seen.set(p.id, { id: p.id, name: String(p.name || 'Property').replace(/[\s,]+$/, ''), code: p.code, image: p.image_url });
    }
    for (const p of superTenantProperties ?? []) {
      if (p.property_id && !seen.has(p.property_id))
        seen.set(p.property_id, { id: p.property_id, name: String(p.name || 'Property').replace(/[\s,]+$/, ''), code: p.code });
    }
    return [...seen.values()];
  }, [membership?.properties, superTenantProperties]);
  const canSwitch = myProperties.length > 1;
  const [showProperties, setShowProperties] = useState(false);
  // Switching moves the whole tenant app (Requests, Rooms, Community read the route's property).
  // Same as the property-selection screen: remember the choice, then open the property root, which sends each
  // role to its own home. Wait for the sheet to finish closing first: navigating while the Modal is still
  // closing crashed Fabric on the phone (2026-12-14, "addViewAt ... already has a parent").
  const switchProperty = (id: string) => {
    setShowProperties(false);
    if (id === selectedPropertyId) return;
    haptics.select();
    useDashboardStore.getState().setSelectedPropertyId(id);
    setTimeout(() => router.replace(`/property/${id}` as any), 350);
  };

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['tenant_home', selectedPropertyId, user?.id],
    queryFn: () =>
      loadHome(
        selectedPropertyId,
        user!.id,
        fullName,
        queryClient.getQueryData(['tenant_home', selectedPropertyId, user?.id]) as HomeData | undefined,
        (raw) => seedRoomCaches(queryClient, selectedPropertyId, raw),
      ),
    enabled: !!selectedPropertyId && !!user?.id,
    staleTime: 30_000,
  });
  const { refreshing, onRefresh } = usePullToRefresh(refetch);
  // Live countdown card in the Android tray for my upcoming bookings (owner 2026-12-14, Rapido-style).
  const upcomingKey = JSON.stringify(data?.myUpcoming ?? null);
  useEffect(() => {
    if (data?.myUpcoming) void syncMeetingCountdowns(data.myUpcoming);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [upcomingKey]);

  const go = (route: string) => router.push(`/property/${selectedPropertyId}/${route}` as any);
  // Same cache entry as the rooms screen (persisted), so the booking page has its slots at once.
  const { data: roomSlots = [] } = useServerQuery<MeetingRoomSlot[]>(SLOTS_KEY as unknown as string[], async () => {
    const res = await getMeetingRoomSlotsApi();
    if (res.error) throw new Error(res.error);
    return res.slots ?? [];
  });
  const openTicket = (id: string) => router.push(`/property/${selectedPropertyId}/tickets/${id}` as any);

  const greeting = useMemo(() => {
    const h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  }, []);

  const loadingFirst = isLoading && !data;
  const ticketList = tab === 'check' ? data?.toCheck ?? [] : data?.active ?? [];
  const hasTickets = !!data && (data.open > 0 || data.toCheck.length > 0);
  const roomsFirst = !!data && data.ticketsKnown && !hasTickets;
  const credit = data?.credit;
  const creditPct = credit && credit.monthly > 0 ? Math.max(0, Math.min(100, (credit.remaining / credit.monthly) * 100)) : 0;
  const ticketW = ticketList.length === 1 ? width - 32 : Math.min(300, width - 64);

  const drawerItems = [
    { label: 'Home', route: 'tenant', icon: LayoutGrid, section: 'Main' },
    { label: 'Requests', route: 'tenant/requests', icon: TicketIcon, section: 'Main' },
    { label: 'Meeting rooms', route: 'rooms', icon: CalendarDays, section: 'Main' },
    // Web TenantDashboard "PPM Calendar" (<PPMCalendar readOnly />): read-only for tenant roles.
    { label: 'PPM calendar', route: 'ppm', icon: CalendarClock, section: 'Main' },
    { label: 'Visitors', route: 'tenant/visitors', icon: Users, section: 'Building' },
    { label: 'Community', route: 'tenant/communities', icon: MessagesSquare, section: 'Building' },
    { label: 'My company', route: 'tenant/company', icon: Building2, section: 'Building' },
    { label: 'Profile', route: 'profile', icon: UserRound, section: 'Account' },
    { label: 'Settings', route: 'settings', icon: Settings, section: 'Account' },
    // Web FeedbackModal ("Send Feedback & Issue"): opens the bug report sheet, not a screen.
    { label: 'Report a bug', route: '#feedback', icon: Bug, section: 'Account' },
  ];

  // KPI strip: ticket numbers lead when there is ticket work, room numbers lead when there is none.
  const kpis: { n: string; l: string; warn?: boolean; on: () => void }[] = roomsFirst
    ? [
        { n: credit ? hoursText(credit.remaining) : '0h', l: 'Room credits', on: () => go('rooms') },
        { n: String(data?.roomsFreeNow ?? 0), l: 'Rooms free now', on: () => go('rooms') },
        { n: '0', l: 'Open tickets', on: () => go('tenant/requests?filter=open&raisedBy=me') },
      ]
    : [
        { n: loadingFirst ? '–' : String(data?.open ?? 0), l: 'Active tickets', on: () => go('tenant/requests?filter=open&raisedBy=me') },
        { n: loadingFirst ? '–' : String(data?.toCheck.length ?? 0), l: 'To check', warn: (data?.toCheck.length ?? 0) > 0, on: () => setTab('check') },
        { n: loadingFirst ? '–' : credit ? hoursText(credit.remaining) : '0h', l: 'Room credits', on: () => go('rooms') },
      ];

  // ── Needs you ──────────────────────────────────────────────────────────
  // Owner 2026-12-08: on opening the app the client sees at once what waits on them and what changed.
  // Actions = web's "needs client action" signals (visitor approvals, pending_validation tickets) plus a
  // booking about to start, refill decisions (web sends no alert for these) and low credits. Updates =
  // unread rows of the notifications table, read from the bell modal's own cache entry.
  const { data: notifs } = useServerQuery<any[]>(notificationsQueryKey(user?.id, 'tenant'), () => fetchNotifications('tenant'), {
    enabled: !!user?.id,
    staleTime: 30_000,
  });
  const unread = (notifs ?? []).filter((n) => !n.is_read);
  const seenKey = `tenant_home_seen:${user?.id ?? ''}`;
  const [seen, setSeen] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    mmkvAsyncStorage
      .getItem(seenKey)
      .then((raw) => {
        if (live && raw) setSeen(JSON.parse(raw));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [seenKey]);
  // Owner 2026-12-08: once the updates list has been opened, the card stays away until something newer arrives.
  const updatesSeenKey = `tenant_home_updates_seen:${user?.id ?? ''}`;
  const [updatesSeenAt, setUpdatesSeenAt] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    mmkvAsyncStorage
      .getItem(updatesSeenKey)
      .then((raw) => {
        if (live) setUpdatesSeenAt(Number(raw) || 0);
      })
      .catch(() => live && setUpdatesSeenAt(0));
    return () => {
      live = false;
    };
  }, [updatesSeenKey]);
  const openUpdates = () => {
    const now = Date.now();
    setUpdatesSeenAt(now);
    mmkvAsyncStorage.setItem(updatesSeenKey, String(now)).catch(() => {});
    setShowNotifications(true);
  };
  // Null until the stored time is read, so the card never flashes in and out on open.
  const freshUnread = updatesSeenAt === null ? [] : unread.filter((n) => new Date(n.created_at).getTime() > updatesSeenAt);
  const markSeen = (id: string) =>
    setSeen((prev) => {
      const next = [...prev.filter((x) => x !== id), id].slice(-40);
      mmkvAsyncStorage.setItem(seenKey, JSON.stringify(next)).catch(() => {});
      return next;
    });

  type Need = { key: string; icon: any; tint: TintName; title: string; sub: string; cta: string; act?: boolean; onPress: () => void };
  const needs: Need[] = [];
  if (data) {
    if (data.visitorsWaiting > 0) {
      const n = data.visitorsWaiting;
      needs.push({
        key: 'visitors',
        icon: Users,
        tint: 'amber',
        title: `${n} visitor${n === 1 ? '' : 's'} waiting for you`,
        sub: 'Let them in or turn them away',
        cta: 'Review',
        act: true,
        onPress: () => go('tenant/visitors'),
      });
    }
    if (data.toCheck.length > 0) {
      const one = data.toCheck.length === 1 ? data.toCheck[0] : null;
      needs.push({
        key: 'check',
        icon: CircleCheck,
        tint: 'purple',
        title: one ? `Is it fixed? ${one.title || one.ticket_number || 'your request'}` : `${data.toCheck.length} fixes to check`,
        sub: one ? 'The work is done. Confirm it or reopen it' : 'Confirm each one or reopen it',
        cta: 'Check',
        act: true,
        onPress: () => (one ? openTicket(one.id) : go('tenant/requests?filter=pending')),
      });
    }
    const nb = data.nextBooking;
    if (nb && nb.date === ymd(new Date())) {
      const startMs = new Date(`${nb.date}T${nb.start.slice(0, 5)}:00`).getTime() - Date.now();
      const endMs = new Date(`${nb.date}T${nb.end.slice(0, 5)}:00`).getTime() - Date.now();
      if (startMs <= 60 * 60000 && endMs > 0) {
        needs.push({
          key: 'booking',
          icon: CalendarDays,
          tint: 'blue',
          title: startMs <= 0 ? `${nb.room} · on now` : `${nb.room} in ${spanText(startMs)}`,
          sub: `Your booking · ${slotTime12(nb.start)} – ${slotTime12(nb.end)}`,
          cta: 'View',
          onPress: () => go(`rooms?tab=bookings&bookingId=${nb.id}`),
        });
      }
    }
    for (const r of data.refillsDecided ?? []) {
      if (seen.includes(r.id)) continue;
      const okd = r.status === 'approved';
      needs.push({
        key: `refill-${r.id}`,
        icon: okd ? CircleCheck : X,
        tint: okd ? 'green' : 'red',
        title: okd ? `Refill approved${r.hours ? ` · ${hoursText(r.hours)} added` : ''}` : 'Refill request declined',
        sub: r.note?.trim() || (okd ? 'Your room credits were topped up' : 'Ask your admin for details'),
        cta: 'See',
        onPress: () => {
          markSeen(r.id);
          go('rooms?tab=refills');
        },
      });
    }
    if (credit && credit.monthly > 0 && credit.remaining < 1 && !data.refillPending) {
      needs.push({
        key: 'credits',
        icon: Clock,
        tint: 'orange',
        title: credit.remaining <= 0 ? 'No room credits left' : `Only ${hoursText(credit.remaining)} of room credits left`,
        sub: credit.resetsAt
          ? `Resets ${new Date(credit.resetsAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} · ask for a refill`
          : 'Ask your admin for a refill',
        cta: 'Refill',
        onPress: () => go('rooms'),
      });
    }
  }
  const actionCount = needs.filter((n) => n.act).length;
  if (freshUnread.length > 0) {
    needs.push({
      key: 'updates',
      icon: Bell,
      tint: 'slate',
      title: `${freshUnread.length} new update${freshUnread.length === 1 ? '' : 's'}`,
      // Rows can be months old, so say when the latest came in rather than calling them new.
      sub: [String(freshUnread[0]?.title || freshUnread[0]?.message || 'On your requests and visitors'), ago(freshUnread[0]?.created_at)]
        .filter(Boolean)
        .join(' · '),
      cta: 'Open',
      onPress: openUpdates,
    });
  }
  const bellCount = actionCount + freshUnread.length;

  const needsSection =
    needs.length > 0 ? (
      <View key="needs">
        <View style={s.secHead}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={s.secTitle}>{actionCount > 0 ? 'Needs you' : 'New for you'}</Text>
            {actionCount > 0 ? (
              <View style={s.needCount}>
                <Text style={s.needCountText}>{actionCount}</Text>
              </View>
            ) : null}
          </View>
        </View>
        <View style={{ marginHorizontal: 16, gap: 10 }}>
          {needs.map((n) => {
            const Icon = n.icon;
            const tone = TINT[n.tint];
            return (
              <OCard
                key={n.key}
                style={[s.need, { borderLeftColor: tone.fg }]}
                onPress={() => {
                  haptics.tap();
                  n.onPress();
                }}
              >
                <View style={[s.needIcon, { backgroundColor: tone.bg }]}>
                  <Icon size={19} color={tone.fg} />
                </View>
                <View style={{ flex: 1, marginLeft: 12, minWidth: 0 }}>
                  <Text style={s.rowTitle} numberOfLines={1}>
                    {n.title}
                  </Text>
                  <Text style={s.rowSub} numberOfLines={1}>
                    {n.sub}
                  </Text>
                </View>
                <View style={[s.smallBtn, n.act ? { backgroundColor: OC.navy } : s.btnGhostGrey]}>
                  <Text style={[s.smallBtnText, { color: n.act ? '#fff' : OC.text }]}>{n.cta}</Text>
                </View>
              </OCard>
            );
          })}
        </View>
      </View>
    ) : null;

  // ── Sections ────────────────────────────────────────────────────────────

  const ticketsSection = (
    <View key="tickets">
      <View style={s.secHead}>
        <Text style={s.secTitle}>My tickets</Text>
        <Tap onPress={() => go('tenant/requests')} hitSlop={8}>
          <Text style={s.secLink}>See all</Text>
        </Tap>
      </View>

      {loadingFirst ? (
        <OCard style={{ marginHorizontal: 16, padding: 16, gap: 10 }}>
          <SkeletonBar width="40%" height={12} />
          <SkeletonBar width="85%" height={14} />
          <SkeletonBar width="55%" />
          <SkeletonBar width="100%" height={6} style={{ marginTop: 8 }} />
        </OCard>
      ) : hasTickets ? (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabs}>
            <TabPill label="Active" count={data!.open} on={tab === 'active'} onPress={() => setTab('active')} />
            <TabPill label="To check" count={data!.toCheck.length} on={tab === 'check'} onPress={() => setTab('check')} />
            <TabPill label="Closed" count={data!.closed} on={false} onPress={() => go('tenant/requests?filter=closed&raisedBy=me')} />
          </ScrollView>
          {ticketList.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              snapToInterval={ticketW + 12}
              decelerationRate="fast"
              contentContainerStyle={{ paddingHorizontal: 16, gap: 12, paddingBottom: 4 }}
            >
              {ticketList.map((t) => (
                <TicketCard key={t.id} t={t} width={ticketW} even={ticketList.length > 1} onPress={() => openTicket(t.id)} />
              ))}
            </ScrollView>
          ) : (
            <OCard style={[s.row, { marginHorizontal: 16, padding: 14 }]}>
              <IconChip icon={CircleCheck} tint="green" size={38} />
              <Text style={[s.rowTitle, { marginLeft: 12, flex: 1 }]}>{tab === 'check' ? 'Nothing to check' : 'No active tickets'}</Text>
            </OCard>
          )}

        </>
      ) : (
        <OCard
          style={[s.row, { marginHorizontal: 16, padding: 14 }]}
          onPress={() => go(data && data.closed > 0 ? 'tenant/requests?filter=closed&raisedBy=me' : 'tenant/requests')}
        >
          <Float>
            <IconChip icon={CircleCheck} tint="green" size={40} />
          </Float>
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={s.rowTitle}>No open tickets</Text>
            <Text style={s.rowSub}>{data && data.closed > 0 ? `All ${data.closed} requests closed` : 'Raise one any time from the bar above'}</Text>
          </View>
          <View style={[s.smallBtn, s.btnGhostGrey]}>
            <Text style={[s.smallBtnText, { color: OC.text }]}>{data && data.closed > 0 ? 'History' : 'All requests'}</Text>
          </View>
        </OCard>
      )}
    </View>
  );

  const roomsSection = (
    <View key="rooms">
      <View style={s.secHead}>
        <Text style={s.secTitle}>Meeting rooms</Text>
        <Tap onPress={() => go('rooms')} hitSlop={8}>
          <Text style={s.secLink}>Book a room</Text>
        </Tap>
      </View>

      <OCard style={s.credit} onPress={() => go('rooms')}>
        <View style={s.ringWrap}>
          <Ring pct={creditPct} />
          {loadingFirst ? (
            <SkeletonBar width={36} height={14} />
          ) : (
            <>
              <CountUp value={credit ? hoursText(credit.remaining) : '0h'} duration={900} style={s.ringNum} />
              <Text style={s.ringSub}>{credit ? `of ${hoursText(credit.monthly)}` : 'no credits'}</Text>
            </>
          )}
        </View>
        <View style={{ flex: 1, marginLeft: 14, minWidth: 0 }}>
          <Text style={s.rowTitle}>{credit || loadingFirst ? 'Room credits left' : 'No room credits'}</Text>
          <Text style={s.rowSub} numberOfLines={2}>
            {credit
              ? `${hoursText(Math.max(0, credit.monthly - credit.remaining))} used this month${
                  credit.resetsAt ? ` · resets ${new Date(credit.resetsAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''
                }`
              : loadingFirst
                ? ' '
                : 'Ask your admin to allot hours'}
          </Text>
          {data ? (
            <View style={{ flexDirection: 'row', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
              <Text style={s.miniTag}>
                {data.upcomingBookings} booking{data.upcomingBookings === 1 ? '' : 's'}
              </Text>
              <Text style={[s.miniTag, data.roomsFreeNow > 0 && { backgroundColor: OC.primarySoft, color: OC.primaryDark }]}>
                {data.roomsFreeNow} room{data.roomsFreeNow === 1 ? '' : 's'} free now
              </Text>
            </View>
          ) : null}
        </View>
      </OCard>

      {data?.nextBooking ? (
        <NextBookingCard nb={data.nextBooking} onPress={() => go(`rooms?tab=bookings&bookingId=${data.nextBooking!.id}`)} style={{ marginHorizontal: 16, marginTop: 10 }} />
      ) : null}

      {data && data.rooms.length > 0 ? (
        <>
          <View style={[s.secHead, { marginTop: 16 }]}>
            <Text style={[s.secTitle, { fontSize: 14 }]}>Today's availability</Text>
            <Tap onPress={() => go('rooms')} hitSlop={8}>
              <Text style={s.secLink}>All rooms</Text>
            </Tap>
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            snapToInterval={248}
            decelerationRate="fast"
            contentContainerStyle={{ paddingHorizontal: 16, gap: 12, paddingBottom: 4 }}
          >
            {data.rooms.map((r) => (
              <RoomCard key={r.room.id} r={r} onPress={() => setOpenRoom(r)} />
            ))}
          </ScrollView>
        </>
      ) : null}
    </View>
  );

  return (
    <View style={s.screen}>
      <StatusBar barStyle="light-content" />
      <ScrollView
        style={{ flex: 1 }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#fff" progressViewOffset={insets.top} />}
        contentContainerStyle={{ paddingBottom: insets.bottom + 120 }}
      >
        {/* Dark top: header, raise bar, KPI strip */}
        <LinearGradient colors={[OC.heroFrom, OC.navy, OC.heroTo]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[s.top, { paddingTop: insets.top + 8 }]}>
          <View style={s.header}>
            <Tap onPress={drawer.open} style={s.glassBtn} accessibilityLabel="Open menu">
              <Menu size={20} color="#fff" />
            </Tap>
            <View style={s.avatar}>
              {avatarUrl ? (
                <Image source={{ uri: avatarUrl }} style={{ width: '100%', height: '100%', borderRadius: 22 }} contentFit="cover" cachePolicy="memory-disk" />
              ) : (
                <Text style={s.avatarText}>{initialsOf(fullName)}</Text>
              )}
            </View>
            {/* Owner 2026-12-14: a long name must never push the bell off screen. Greeting and name sit on
                their own lines and the name ends in "…"; the property moved to its own button below. */}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={s.hello} numberOfLines={1}>
                {greeting}
              </Text>
              <Text style={s.hi} numberOfLines={1} ellipsizeMode="tail">
                {fullName}
              </Text>
            </View>
            <Tap onPress={openUpdates} style={s.glassBtn} accessibilityLabel="Notifications">
              <Bell size={20} color="#fff" />
              {bellCount > 0 ? (
                <View style={s.badge}>
                  <Text style={s.badgeText}>{bellCount > 9 ? '9+' : bellCount}</Text>
                </View>
              ) : null}
            </Tap>
          </View>

          <Tap
            style={s.siteBtn}
            disabled={!canSwitch}
            onPress={() => setShowProperties(true)}
            accessibilityRole={canSwitch ? 'button' : 'text'}
            accessibilityLabel={canSwitch ? `Property ${propertyName}. Switch property` : `Property ${propertyName}`}
          >
            <MapPin size={14} color={OC.secondaryLight} />
            <Text style={s.site} numberOfLines={1} ellipsizeMode="tail">
              {propertyName}
            </Text>
            {canSwitch ? (
              <View style={s.siteSwitch}>
                <Text style={s.siteSwitchText}>{myProperties.length}</Text>
                <ChevronDown size={14} color="#fff" />
              </View>
            ) : null}
          </Tap>

          <Tap
            style={s.raise}
            onPress={() => {
              haptics.tap();
              setShowTicketModal(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="Raise a request"
          >
            <View style={s.plus}>
              <Plus size={22} color="#fff" strokeWidth={2.6} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={s.raiseTitle}>Raise a request</Text>
              <Text style={s.raiseSub} numberOfLines={1}>
                Leak, AC, cleaning, IT… say it in a line
              </Text>
            </View>
            <View style={s.cam}>
              <Camera size={19} color={OC.secondaryDark} />
            </View>
          </Tap>

          <View style={s.kpis}>
            {kpis.map((k, i) => (
              <React.Fragment key={k.l}>
                {i > 0 ? <View style={s.kpiDiv} /> : null}
                <Tap style={s.kpi} onPress={k.on} accessibilityLabel={`${k.n} ${k.l}`}>
                  <CountUp value={k.n} style={[s.kpiNum, k.warn && { color: OC.heroYellow }]} />
                  <Text style={s.kpiLabel}>{k.l}</Text>
                </Tap>
              </React.Fragment>
            ))}
          </View>
        </LinearGradient>


        {!data && isError ? (
          <OCard style={[s.row, { margin: 16, marginTop: 22, padding: 16 }]} onPress={() => refetch()}>
            <IconChip icon={CloudOff} tint="amber" size={40} />
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={s.rowTitle}>Couldn't load your home</Text>
              <Text style={s.rowSub}>{(error as Error)?.message || 'Check the connection.'} Tap to try again.</Text>
            </View>
          </OCard>
        ) : roomsFirst ? (
          [needsSection, roomsSection, ticketsSection]
        ) : (
          [needsSection, ticketsSection, roomsSection]
        )}

        {/* Visitors */}
        {data ? (
          <OCard style={s.vis} onPress={() => go('tenant/visitors')}>
            <IconChip icon={Users} tint={data.visitorsWaiting > 0 ? 'amber' : 'green'} size={40} />
            <View style={{ flex: 1, marginLeft: 12, minWidth: 0 }}>
              <Text style={s.rowTitle} numberOfLines={1}>
                {data.visitorsWaiting > 0
                  ? `${data.visitorsWaiting} visitor${data.visitorsWaiting === 1 ? '' : 's'} at the gate`
                  : data.visitorsToday > 0
                    ? `${data.visitorsToday} visitor${data.visitorsToday === 1 ? '' : 's'} today`
                    : 'No visitors for you today'}
              </Text>
              <Text style={s.rowSub} numberOfLines={1}>
                {data.visitorsWaiting > 0 ? `Waiting for your approval · ${data.visitorsToday} today` : data.visitorsToday > 0 ? 'All approved' : 'Pre-register a guest'}
              </Text>
            </View>
            <View style={[s.smallBtn, data.visitorsWaiting > 0 ? { backgroundColor: OC.navy } : s.btnGhostGrey]}>
              <Text style={[s.smallBtnText, { color: data.visitorsWaiting > 0 ? '#fff' : OC.text }]}>{data.visitorsWaiting > 0 ? 'Review' : 'View'}</Text>
            </View>
          </OCard>
        ) : null}
      </ScrollView>

      {/* Existing flows */}
      <TicketCreateModal
        isOpen={showTicketModal}
        onClose={() => setShowTicketModal(false)}
        propertyId={selectedPropertyId}
        organizationId={membership?.org_id ?? ''}
        role="tenant"
        // Refresh only. Closing here hid the "Request raised" screen the instant the ticket was created
        // (owner 2026-12-14: "button gets white and no confirmation"); the person closes it from there.
        onSuccess={() => {
          refetch();
        }}
      />
      <RoomDetail
        room={openRoom?.room ?? null}
        visible={!!openRoom}
        onClose={() => setOpenRoom(null)}
        propertyId={selectedPropertyId}
        slots={roomSlots}
        credit={credit ? ({ remaining_hours: credit.remaining, monthly_hours: credit.monthly } as any) : null}
        canViewAll={false}
        todayLabel={openRoom?.status.label ?? 'Available now'}
        onBooked={() => refetch()}
        onRefresh={() => refetch()}
      />
      <NotificationModal
        visible={showNotifications}
        onClose={() => setShowNotifications(false)}
        propertyId={selectedPropertyId}
        role="tenant"
        topCard={
          data?.nextBooking ? (
            <NextBookingCard
              nb={data.nextBooking}
              onPress={() => {
                setShowNotifications(false);
                go(`rooms?tab=bookings&bookingId=${data.nextBooking!.id}`);
              }}
              style={{ marginBottom: 16 }}
            />
          ) : null
        }
      />
      <SignOutModal visible={showSignOut} onClose={() => setShowSignOut(false)} onSignOut={signOut} />
      <FeedbackSheet visible={showFeedback} onClose={() => setShowFeedback(false)} propertyId={selectedPropertyId} />

      {/* Menu: sidebar that follows the finger (components/tenant/SideDrawer) */}
      <TenantPropertySheet
        visible={showProperties}
        properties={myProperties}
        currentId={selectedPropertyId}
        onPick={switchProperty}
        onClose={() => setShowProperties(false)}
      />
      <SideDrawerEdge gesture={drawer.edge} />
      <SideDrawer
        drawer={drawer}
        items={drawerItems}
        activeRoute="tenant"
        name={fullName}
        initials={initialsOf(fullName)}
        place={propertyName}
        version={appVersionLabel()}
        onNavigate={(item) => {
          if (item.route === '#feedback') setShowFeedback(true);
          else if (item.route !== 'tenant') go(item.route);
        }}
        onSignOut={() => setShowSignOut(true)}
      />
    </View>
  );
}

function TabPill({ label, count, on, onPress }: { label: string; count: number; on: boolean; onPress: () => void }) {
  return (
    <Tap
      onPress={() => {
        haptics.select();
        onPress();
      }}
      style={[s.tab, on && s.tabOn]}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
    >
      <Text style={[s.tabText, on && { color: '#fff' }]}>{label}</Text>
      <View style={[s.tabCount, on && { backgroundColor: 'rgba(255,255,255,0.2)' }]}>
        <Text style={[s.tabCountText, on && { color: '#fff' }]}>{count}</Text>
      </View>
    </Tap>
  );
}

function TicketCard({ t, width, even, onPress }: { t: HomeTicket; width: number; even: boolean; onPress: () => void }) {
  const at = stepOf(t);
  const sla = t.status === 'pending_validation' ? null : slaChip(t);
  const tone = sla ? SLA_TONE[sla.tone] : null;
  const SlaIcon = tone?.icon;
  const who = t.assignee?.full_name;
  return (
    <OCard onPress={onPress} style={[s.tk, { width }]}>
      <View style={[s.row, { gap: 6, flexWrap: 'wrap' }]}>
        <Badge label={statusLabel(t.status)} kind={t.status} />
        {sla && tone && SlaIcon ? (
          <View style={[s.sla, { backgroundColor: tone.bg }]}>
            <SlaIcon size={12} color={tone.fg} strokeWidth={2.4} />
            <Text style={[s.slaText, { color: tone.fg }]}>{sla.text}</Text>
          </View>
        ) : null}
      </View>
      <Text style={[s.tkTitle, even && { minHeight: 42 }]} numberOfLines={2}>
        {t.title || 'Request'}
      </Text>
      <Text style={s.rowSub} numberOfLines={1}>
        {[t.ticket_number, t.created_at ? `raised ${ago(t.created_at)}` : ''].filter(Boolean).join(' · ')}
      </Text>

      <View style={s.steps}>
        {STEPS.map((_, i) => (
          <React.Fragment key={i}>
            <View style={[s.st, i < at ? s.stDone : i === at ? s.stCur : s.stNext]}>
              {i < at ? <Check size={12} color="#fff" strokeWidth={3} /> : i === at ? <View style={s.stCurDot} /> : null}
            </View>
            {i < STEPS.length - 1 ? <View style={[s.ln, i < at && { backgroundColor: OC.success }]} /> : null}
          </React.Fragment>
        ))}
      </View>
      <View style={s.stepLabels}>
        {STEPS.map((n, i) => (
          <Text key={n} style={[s.stepLabel, i === at && { color: OC.text, fontFamily: OF.display }]}>
            {n}
          </Text>
        ))}
      </View>

      <View style={s.who}>
        <View style={[s.whoAv, { backgroundColor: who ? OC.primary : '#CBD5E1' }]}>
          <Text style={s.whoAvText}>{who ? initialsOf(who) : '?'}</Text>
        </View>
        <View style={{ flex: 1, marginLeft: 9, minWidth: 0 }}>
          <Text style={s.whoName} numberOfLines={1}>
            {who || 'Not assigned yet'}
          </Text>
          <Text style={s.whoRole} numberOfLines={1}>
            {who ? (at === 2 ? 'On the job' : at === 3 ? 'Finished · check it' : 'Assigned') : 'The team will pick it up soon'}
          </Text>
        </View>
        <MessageCircle size={18} color={OC.primaryDark} />
      </View>
    </OCard>
  );
}

function RoomCard({ r, onPress }: { r: RoomToday; onPress: () => void }) {
  const tone = ROOM_TONE[r.status.tone];
  const am = (r.room.amenities ?? []).slice(0, 2);
  return (
    <OCard onPress={onPress} style={s.room}>
      <View style={s.ph}>
        <RoomArt photoUrl={r.room.photo_url} style={StyleSheet.absoluteFill} />
        <LinearGradient colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.38)']} style={StyleSheet.absoluteFill} start={{ x: 0, y: 0.45 }} end={{ x: 0, y: 1 }} />
        <View style={s.roomStat}>
          <View style={[s.roomDot, { backgroundColor: tone.dot }]} />
          <Text style={[s.roomStatText, { color: tone.fg }]}>{r.status.label}</Text>
        </View>
        <View style={s.seats}>
          <Users size={13} color="#fff" strokeWidth={2.4} />
          <Text style={s.seatsText}>{r.room.capacity} seats</Text>
        </View>
      </View>
      <View style={{ padding: 12, paddingTop: 10 }}>
        <Text style={s.roomName} numberOfLines={1}>
          {r.room.name}
        </Text>
        <View style={[s.row, { gap: 6, marginTop: 2 }]}>
          {r.room.location ? (
            <Text style={[s.rowSub, { marginTop: 0, flexShrink: 1 }]} numberOfLines={1}>
              {r.room.location}
            </Text>
          ) : null}
          {am.map((a) => (
            <Text key={a} style={s.am} numberOfLines={1}>
              {a}
            </Text>
          ))}
        </View>
        {r.slots.length > 0 ? (
          <View style={s.slots}>
            {r.slots.map((sl) => (
              <View key={sl.label} style={[s.slot, sl.booked && s.slotX, sl.partial && s.slotPartial]}>
                <Text style={[s.slotText, sl.booked && s.slotTextX]} numberOfLines={1}>
                  {sl.label}
                </Text>
                {sl.partial ? <View style={s.slotDot} /> : null}
              </View>
            ))}
          </View>
        ) : (
          <Text style={[s.rowSub, { marginTop: 10 }]}>No more slots today</Text>
        )}
      </View>
    </OCard>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: OC.bg },
  center: { alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },

  // Thin bronze rim under the dark hero.
  top: { borderBottomLeftRadius: 34, borderBottomRightRadius: 34, paddingBottom: 20, borderBottomWidth: 2, borderColor: 'rgba(196,164,121,0.55)' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 16 },
  glassBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: { position: 'absolute', top: 9, right: 10, width: 8, height: 8, borderRadius: 4, backgroundColor: '#F87171', borderWidth: 1.5, borderColor: OC.navy },
  badge: {
    position: 'absolute',
    top: 4,
    right: 4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: '#EF4444',
    borderWidth: 1.5,
    borderColor: OC.navy,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontFamily: OF.display, fontSize: 10, lineHeight: 12, color: '#fff' },
  need: { flexDirection: 'row', alignItems: 'center', padding: 12, paddingLeft: 12, borderLeftWidth: 4 },
  needIcon: { width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  needCount: { minWidth: 22, minHeight: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: '#EF4444', alignItems: 'center', justifyContent: 'center' },
  needCountText: { fontFamily: OF.display, fontSize: 12, color: '#fff' },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: OC.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: OC.secondaryLight,
  },
  avatarText: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
  hello: { fontFamily: OF.body, fontSize: 12.5, lineHeight: 16, color: OC.heroMuted },
  hi: { fontFamily: OF.display, fontSize: 18, lineHeight: 23, color: '#fff' },
  siteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    alignSelf: 'flex-start',
    maxWidth: '100%',
    marginTop: 14,
    marginHorizontal: 16,
    paddingLeft: 12,
    paddingRight: 6,
    minHeight: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  site: { fontFamily: OF.body, fontSize: 13, color: '#fff', flexShrink: 1, paddingRight: 6 },
  siteSwitch: { flexDirection: 'row', alignItems: 'center', gap: 2, height: 24, paddingLeft: 8, paddingRight: 5, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.14)' },
  siteSwitchText: { fontFamily: OF.display, fontSize: 11.5, color: '#fff' },

  raise: {
    marginTop: 18,
    marginHorizontal: 16,
    backgroundColor: '#fff',
    borderRadius: 22,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    shadowColor: '#0A1419',
    shadowOpacity: 0.25,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  plus: { width: 46, height: 46, borderRadius: 16, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center' },
  raiseTitle: { fontFamily: OF.display, fontSize: 15.5, lineHeight: 20, color: OC.text },
  raiseSub: { fontFamily: OF.body, fontSize: 12, color: OC.textSoft, marginTop: 1 },
  cam: { width: 40, height: 40, borderRadius: 14, backgroundColor: OC.secondarySoft, alignItems: 'center', justifyContent: 'center' },

  kpis: { flexDirection: 'row', alignItems: 'center', marginTop: 16, marginHorizontal: 16 },
  kpi: { flex: 1, alignItems: 'center' },
  kpiNum: { fontFamily: OF.display, fontSize: 21, lineHeight: 26, color: '#fff' },
  // Bronze small caps under the hero numbers (web secondary), the 'luxury' accent.
  kpiLabel: { fontFamily: OF.display, fontSize: 10.5, letterSpacing: 0.8, textTransform: 'uppercase', color: OC.secondaryLight, marginTop: 3 },
  kpiDiv: { width: 1, height: 30, backgroundColor: 'rgba(196,164,121,0.35)' },

  secHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 22, marginBottom: 12, marginHorizontal: 18 },
  secTitle: { fontFamily: OF.display, fontSize: 17, color: OC.text },
  secLink: { fontFamily: OF.display, fontSize: 13, color: OC.secondaryDark },

  tabs: { gap: 8, paddingHorizontal: 16, paddingBottom: 12 },
  tab: {
    height: 34,
    paddingHorizontal: 14,
    borderRadius: OR.pill,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: OC.border,
  },
  tabOn: { backgroundColor: OC.navy, borderColor: OC.navy },
  tabText: { fontFamily: OF.body, fontSize: 13, color: OC.text },
  tabCount: { minWidth: 20, minHeight: 20, borderRadius: 10, paddingHorizontal: 6, backgroundColor: '#EEF2F4', alignItems: 'center', justifyContent: 'center' },
  tabCountText: { fontFamily: OF.display, fontSize: 11, color: OC.text },

  tk: { padding: 16 },
  sla: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: OR.pill, paddingHorizontal: 9, paddingVertical: 3 },
  slaText: { fontFamily: OF.display, fontSize: 11 },
  tkTitle: { fontFamily: OF.display, fontSize: 15.5, lineHeight: 21, color: OC.text, marginTop: 10 },
  steps: { flexDirection: 'row', alignItems: 'center', marginTop: 14, marginHorizontal: 2 },
  st: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  stDone: { backgroundColor: OC.success },
  stCur: { backgroundColor: OC.text, borderWidth: 4, borderColor: '#E2E8F0', width: 26, height: 26, borderRadius: 13 },
  stCurDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#fff' },
  stNext: { borderWidth: 2, borderColor: OC.border, backgroundColor: '#fff' },
  ln: { flex: 1, height: 3, borderRadius: 2, backgroundColor: '#E2E8F0', marginHorizontal: 4 },
  stepLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4, marginHorizontal: -8 },
  stepLabel: { width: 56, textAlign: 'center', fontFamily: OF.body, fontSize: 10.5, color: OC.textSoft },
  who: { flexDirection: 'row', alignItems: 'center', marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: OC.hairline },
  whoAv: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  whoAvText: { fontFamily: OF.display, fontSize: 11, color: '#fff' },
  whoName: { fontFamily: OF.display, fontSize: 12.5, color: OC.text },
  whoRole: { fontFamily: OF.body, fontSize: 11, color: OC.textSoft },

  smallBtn: { minHeight: 36, paddingHorizontal: 14, borderRadius: OR.pill, alignItems: 'center', justifyContent: 'center', marginLeft: 8 },
  btnGhostGrey: { borderWidth: 1.5, borderColor: OC.border },
  smallBtnText: { fontFamily: OF.display, fontSize: 13 },

  rowTitle: { ...OT.cardTitle, fontSize: 15, color: OC.text },
  rowSub: { ...OT.meta, color: OC.textSoft, marginTop: 2 },

  credit: { marginHorizontal: 16, padding: 16, flexDirection: 'row', alignItems: 'center' },
  ringWrap: { width: 76, height: 76, alignItems: 'center', justifyContent: 'center' },
  ringNum: { fontFamily: OF.display, fontSize: 16, lineHeight: 19, color: OC.text },
  ringSub: { fontFamily: OF.body, fontSize: 9.5, color: OC.textSoft },
  miniTag: {
    fontFamily: OF.display,
    fontSize: 11,
    color: OC.primaryDark,
    backgroundColor: '#EEF2F4',
    borderRadius: 6,
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  next: { flexDirection: 'row', alignItems: 'center', padding: 12, paddingHorizontal: 14, borderRadius: OR.xl, borderWidth: 1, borderColor: '#DDE6F7' },
  cal: { width: 44, height: 48, borderRadius: 12, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadowCard },
  calMon: { fontFamily: OF.display, fontSize: 9, letterSpacing: 0.6, color: OC.secondaryDark },
  calDay: { fontFamily: OF.display, fontSize: 18, lineHeight: 21, color: OC.text },

  room: { width: 236, overflow: 'hidden', padding: 0 },
  ph: { height: 120, backgroundColor: '#DCE4E7', overflow: 'hidden' },
  roomStat: {
    position: 'absolute',
    top: 10,
    left: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#fff',
    borderRadius: OR.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  roomDot: { width: 7, height: 7, borderRadius: 4 },
  roomStatText: { fontFamily: OF.display, fontSize: 11 },
  seats: { position: 'absolute', bottom: 9, right: 10, flexDirection: 'row', alignItems: 'center', gap: 4 },
  seatsText: { fontFamily: OF.display, fontSize: 11, color: '#fff' },
  roomName: { fontFamily: OF.display, fontSize: 14.5, lineHeight: 19, color: OC.text },
  am: {
    fontFamily: OF.display,
    fontSize: 10,
    color: OC.primaryDark,
    backgroundColor: '#EEF2F4',
    borderRadius: 6,
    overflow: 'hidden',
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  slots: { flexDirection: 'row', gap: 6, marginTop: 10 },
  slot: { flex: 1, minHeight: 30, borderRadius: 10, borderWidth: 1, borderColor: OC.border, alignItems: 'center', justifyContent: 'center' },
  slotX: { backgroundColor: '#F1F5F9', borderColor: '#F1F5F9' },
  slotPartial: { borderColor: '#FCD9A8', backgroundColor: '#FFFBF3' },
  slotDot: { position: 'absolute', top: 4, right: 5, width: 5, height: 5, borderRadius: 3, backgroundColor: OC.warning },
  slotText: { fontFamily: OF.display, fontSize: 11, color: OC.text },
  slotTextX: { color: '#A3B0BD', textDecorationLine: 'line-through' },

  vis: { marginHorizontal: 16, marginTop: 18, padding: 14, flexDirection: 'row', alignItems: 'center' },

  roundBtnSm: { width: 36, height: 36, borderRadius: 18, backgroundColor: OC.bg, alignItems: 'center', justifyContent: 'center' },
  drawer: { width: '78%', maxWidth: 320, backgroundColor: OC.card, paddingHorizontal: 16 },
  drawerHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 },
  drawerItem: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 13, paddingHorizontal: 6, borderRadius: OR.md },
  drawerLabel: { fontFamily: OF.body, fontSize: 15, color: OC.text },
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.35)' },
});
