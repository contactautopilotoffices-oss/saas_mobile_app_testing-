// @ts-nocheck
/**
 * Meeting rooms (every role) — Figma "03 Meeting rooms": 01 Meeting rooms (credits card, capacity chips, room cards),
 * 02 Room pick time and 03 Confirm booking sheet (components/meeting-rooms/v2).
 * Web rule sources (saas_one): frontend/components/meeting-rooms/TenantRoomBooking.tsx (credits, refill below half quota,
 * capacity Any / 2-4 / 6-10 / 12+, one admin slot per booking, company picker only when canViewAll), RoomCard.tsx
 * (PAST / PARTIAL slots), AdminRoomManager / AdminBookingList / AdminRevenuePanel (Manage, All, Revenue tabs),
 * app/api/meeting-room-bookings (canViewAll = bookingVisibility; credit deduction), book-room page (HR / CRM, no credits).
 * Swaps (mobile-studio/engineering/figma-services-flow-check-2026-11-20.md): multi-slot + Custom time → one admin slot
 * (largest free ≥30 min segment for a partly booked slot); Company field → admins (canViewAll) only.
 */
import { sounds } from '@/lib/sounds';
import { clearMeetingCountdown, refreshDashboardAfterBooking } from '@/lib/meetingLive';
import { track } from '@/lib/analytics';
import React, { useEffect, useState, useRef, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  FlatList,
  Alert,
  StyleSheet,
  RefreshControl,
  BackHandler,
  ScrollView,
  ActivityIndicator,
  Modal,
  Pressable,
  TextInput,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useGlobalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { useModuleBack } from '@/lib/useModuleBack';
import { LinearGradient } from 'expo-linear-gradient';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/context';
import { readableTone } from '@/components/tenant/tenantGlass';
import { Colors } from '@/constants/Colors';
import SafeBlurView from '@/components/ui/SafeBlurView';
import { toast } from '@/lib/toast';
import * as haptics from '@/lib/haptics';
import IconButton from '@/components/ui/IconButton';
import PageTransition from '@/components/ui/PageTransition';
import { AppToast } from '@/components/ui/AppToast';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import {
  getMeetingRooms,
  getMeetingRoomBookings,
  getMeetingRoomCredits,
  createMeetingRoomBooking,
  cancelMeetingRoomBookingApi,
  getRefillRequestsApi,
  getCompanyRoomBookingsApi,
  createRefillRequestApi,
  getBookablePropertiesApi,
  deleteMeetingRoomApi,
  isCreditFreeBookingRole,
  MeetingRoom,
  MeetingRoomBooking,
  MeetingRoomCredit,
  RefillRequest,
  BookableProperty,
} from '@/services/meetingRoomService';
import AdminBookingList from '@/components/meeting-rooms/AdminBookingList';
import AdminRevenueCard from '@/components/meeting-rooms/AdminRevenueCard';
import { mmkvAsyncStorage } from '@/utils/storage';
import { useMeetingRoomStore } from '@/stores/meetingRoomStore';
import {
  ChevronLeft,
  Settings2,
  Users,
  MapPin,
  CalendarDays,
  Armchair,
  CreditCard,
  Plus,
  Trash2,
  Building2,
  ChevronRight,
  DoorOpen,
  Zap,
  AlertTriangle,
  Pencil,
  Search,
  X,
} from 'lucide-react-native';
import {
  BottomSheetModal,
  BottomSheetScrollView,
  BottomSheetBackdrop,
  type BottomSheetBackdropProps,
} from '@gorhom/bottom-sheet';
import { format, addDays } from 'date-fns';
import { useServerQuery } from '@/hooks/useServerQuery';
import { queryKeys } from '@/utils/queryKeys';
import { LightThemeScope } from '@/context/ThemeContext';
import { FilterChip, Segmented } from '@/components/ops/primitives';
import { OpsSkeleton } from '@/components/ops/States';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { RoomsBrowse } from '@/components/meeting-rooms/v2/RoomsBrowse';
import { MyBookingCard, RefillCard, GroupHeader, bookingGroup, groupTone } from '@/components/meeting-rooms/v2/BookingCards';
import { CreditsCard } from '@/components/meeting-rooms/v2/CreditsCard';
import { CreditUsageSheet } from '@/components/meeting-rooms/v2/CreditUsageSheet';
import { time12, hoursBetween, hoursLabel } from '@/components/meeting-rooms/v2/slotRules';
import { CancelBookingSheet } from '@/components/meeting-rooms/v2/CancelBookingSheet';
import { createClient } from '@/utils/supabase/client';

/** "2026-12-08" → "Tue, 8 Dec 2026" (web shows en-GB dates). */
function bookingDay(dateStr: string): string {
  const [y, m, d] = String(dateStr || '').split('T')[0].split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return isNaN(dt.getTime()) ? String(dateStr) : dt.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

// ─── Types ────────────────────────────────────────────────────────────────────

const LAST_BOOKING_PROPERTY_KEY = 'book_room_last_property';

/** Booking times are IST wall-clock values; same PAST rule as web TenantRoomBooking/AdminBookingList. */
function isBookingPast(bookingDate: string, startTime: string): boolean {
  if (!bookingDate || !startTime) return false;
  const [y, m, d] = String(bookingDate).split('T')[0].split('-').map(Number);
  const [h, min] = String(startTime).split(':').map(Number);
  const utc = Date.UTC(y, m - 1, d, h - 5, min - 30);
  return !isNaN(utc) && utc <= Date.now();
}

const REFILL_STATUS_COLORS: Record<string, string> = {
  pending: '#F59E0B',
  approved: '#10B981',
  rejected: '#F43F5E',
};

// ─── Constants ────────────────────────────────────────────────────────────────

const TIME_SLOTS = [
  { label: '09:00 AM', start: '09:00', end: '10:00' },
  { label: '10:00 AM', start: '10:00', end: '11:00' },
  { label: '11:00 AM', start: '11:00', end: '12:00' },
  { label: '12:00 PM', start: '12:00', end: '13:00' },
  { label: '01:00 PM', start: '13:00', end: '14:00' },
  { label: '02:00 PM', start: '14:00', end: '15:00' },
  { label: '03:00 PM', start: '15:00', end: '16:00' },
  { label: '04:00 PM', start: '16:00', end: '17:00' },
  { label: '05:00 PM', start: '17:00', end: '18:00' },
  { label: '06:00 PM', start: '18:00', end: '19:00' },
  { label: '07:00 PM', start: '19:00', end: '20:00' },
];

// ─── Amenity helpers ──────────────────────────────────────────────────────────

function getAmenityIcon(amenity: string): string {
  const map: Record<string, string> = {
    tv: '📺',
    video_conference: '🎥',
    wifi: '📶',
    coffee: '☕',
    parking: '🅿️',
    air_conditioning: '❄️',
    wheelchair_access: '♿',
    phone: '📞',
  };
  return map[amenity.toLowerCase()] || '✨';
}

function formatAmenityLabel(amenity: string): string {
  return amenity.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase());
}

function formatRemainingHours(hours: number): string {
  const num = typeof hours === 'string' ? parseFloat(hours) : hours;
  const h = Math.floor(num);
  const m = Math.round((num - h) * 60);
  
  if (h === 0) return `${m} minute${m !== 1 ? 's' : ''}`;
  if (m === 0) return `${h} hour${h !== 1 ? 's' : ''}`;
  return `${h} hour${h !== 1 ? 's' : ''} ${m} minute${m !== 1 ? 's' : ''}`;
}

// ─── Room Detail Bottom Sheet ─────────────────────────────────────────────────

// Gorhom sheets: dimmed backdrop (tap to close) and Android back closes the sheet
const renderSheetBackdrop = (props: BottomSheetBackdropProps) => (
  <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} pressBehavior="close" opacity={0.5} />
);

function useSheetBackHandler(ref: React.RefObject<BottomSheetModal | null>) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      ref.current?.dismiss();
      return true;
    });
    return () => sub.remove();
  }, [open, ref]);
  return {
    onChange: (index: number) => setOpen(index >= 0),
    onDismiss: () => setOpen(false),
  };
}

function RoomDetailSheet({
  room,
  credit,
  isAdmin,
  bottomSheetRef,
  onBook,
  onEdit,
  onDeactivate,
  deactivating,
  onDismiss,
}: {
  room: MeetingRoom | null;
  credit: MeetingRoomCredit | null;
  isAdmin: boolean;
  bottomSheetRef: React.RefObject<BottomSheetModal | null>;
  onBook: (success: boolean, msg?: string) => void;
  /** Admin manage mode (web AdminRoomManager): Edit / Deactivate instead of booking. */
  onEdit?: (room: MeetingRoom) => void;
  onDeactivate?: (room: MeetingRoom) => void;
  deactivating?: boolean;
  onDismiss?: () => void;
}) {
  const manageMode = isAdmin && !!onEdit;
  const snapPoints = useMemo(() => ['65%', '85%'], []);
  const { theme } = useTheme();
  const colors = Colors[theme];
  const isDark = theme === 'dark';
  const chipBg = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.05)';
  const sheetBack = useSheetBackHandler(bottomSheetRef);
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [selectedSlot, setSelectedSlot] = useState<(typeof TIME_SLOTS)[0] | null>(null);
  const [bookingLoading, setBookingLoading] = useState(false);
  const bookingRef = useRef(false);

  useEffect(() => {
    setSelectedDate(new Date());
    setSelectedSlot(null);
  }, [room?.id]);

  const dateOptions = useMemo(() => {
    const dates = [];
    for (let i = 0; i < 7; i++) {
      dates.push(addDays(new Date(), i));
    }
    return dates;
  }, []);

  async function handleBook(overrideSlot?: typeof TIME_SLOTS[0]) {
    const targetSlot = overrideSlot?.start ? overrideSlot : selectedSlot;
    if (!room || !targetSlot || bookingRef.current) return;
    bookingRef.current = true;
    setBookingLoading(true);
    try {
      const response = await createMeetingRoomBooking({
        meetingRoomId: room.id,
        propertyId: room.property_id,
        date: format(selectedDate, 'yyyy-MM-dd'),
        startTime: targetSlot.start,
        endTime: targetSlot.end,
      });
      if (response.error) throw new Error(response.error);
      setSelectedSlot(null);
      bottomSheetRef.current?.dismiss();
      onBook(true, `Room booked for ${targetSlot.label}`);
    } catch (err: any) {
      onBook(false, err.message || 'Could not book this room.');
    } finally {
      bookingRef.current = false;
      setBookingLoading(false);
    }
  }

  if (!room) return null;

  return (
    <BottomSheetModal
      ref={bottomSheetRef}
      snapPoints={snapPoints}
      backdropComponent={renderSheetBackdrop}
      onChange={sheetBack.onChange}
      onDismiss={() => {
        sheetBack.onDismiss();
        onDismiss?.();
      }}
      backgroundStyle={{ backgroundColor: colors.card }}
      handleIndicatorStyle={{ backgroundColor: colors.textTertiary }}
    >
      <BottomSheetScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        {/* Room Info */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 16 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 20, fontFamily: 'Poppins-SemiBold', color: colors.text }}>{room.name}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
              <MapPin size={14} color={colors.textSecondary} />
              <Text style={{ color: colors.textSecondary, fontFamily: 'Urbanist-Medium', fontSize: 14 }}>{room.location || 'General Area'}</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
              <Users size={14} color={colors.textSecondary} />
              <Text style={{ color: colors.textSecondary, fontFamily: 'Urbanist-Medium', fontSize: 14 }}>{room.capacity} people</Text>
            </View>
            {room.size ? (
              <Text style={{ color: colors.textSecondary, fontFamily: 'Urbanist-Medium', fontSize: 14, marginTop: 4 }}>{room.size} sqft</Text>
            ) : null}
          </View>
          {manageMode && (
            <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, backgroundColor: room.status === 'inactive' ? 'rgba(148,163,184,0.18)' : 'rgba(16,185,129,0.15)' }}>
              <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Bold', textTransform: 'uppercase', color: room.status === 'inactive' ? colors.textSecondary : readableTone('#10B981', isDark) }}>
                {room.status === 'inactive' ? 'Inactive' : 'Active'}
              </Text>
            </View>
          )}
        </View>

        {/* Admin actions (web AdminRoomManager: edit via RoomFormModal, deactivate) */}
        {manageMode && (
          <View style={{ flexDirection: 'row', gap: 10, marginBottom: 16 }}>
            <TouchableOpacity
              onPress={() => onEdit?.(room)}
              accessibilityRole="button"
              accessibilityLabel="Edit room"
              style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 14, borderRadius: 12, borderWidth: 1, borderColor: '#708F96' }}
            >
              <Pencil size={16} color="#708F96" />
              <Text style={{ color: readableTone('#708F96', isDark), fontFamily: 'Poppins-SemiBold', fontSize: 15 }}>Edit</Text>
            </TouchableOpacity>
            {room.status !== 'inactive' && onDeactivate && (
              <TouchableOpacity
                onPress={() => onDeactivate(room)}
                disabled={deactivating}
                accessibilityRole="button"
                accessibilityLabel="Deactivate room"
                style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 14, borderRadius: 12, backgroundColor: 'rgba(239,68,68,0.12)', opacity: deactivating ? 0.6 : 1 }}
              >
                {deactivating ? <ActivityIndicator color="#EF4444" /> : <Trash2 size={16} color="#EF4444" />}
                <Text style={{ color: readableTone('#EF4444', isDark), fontFamily: 'Poppins-SemiBold', fontSize: 15 }}>Deactivate</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* Amenities */}
        {room.amenities && room.amenities.length > 0 && (
          <View style={{ marginBottom: 16 }}>
            <Text style={{ color: colors.textSecondary, fontFamily: 'Urbanist-SemiBold', fontSize: 13, marginBottom: 8 }}>AMENITIES</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {room.amenities.map((a) => (
                <View key={a} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: chipBg, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 }}>
                  <Text style={{ fontFamily: 'Urbanist-Regular' }}>{getAmenityIcon(a)}</Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 12, fontFamily: 'Urbanist-SemiBold' }}>{formatAmenityLabel(a)}</Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* Credits (non-admin) */}
        {!isAdmin && credit && (
          <View style={{ backgroundColor: 'rgba(255,159,10,0.1)', borderRadius: 12, padding: 12, marginBottom: 16, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <CreditCard size={18} color="#FF9F0A" />
            <Text style={{ color: readableTone('#FF9F0A', isDark), fontFamily: 'Urbanist-SemiBold', fontSize: 14 }}>
              {formatRemainingHours(credit.remaining_hours)} remaining · resets {format(new Date(credit.next_reset_at), 'MMM d')}
            </Text>
          </View>
        )}

        {!manageMode && (
        <>
        {/* Date Selection */}
        <Text style={{ color: colors.textSecondary, fontFamily: 'Urbanist-SemiBold', fontSize: 13, marginBottom: 8 }}>SELECT DATE</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 16 }}>
          {dateOptions.map((d) => {
            const isSelected = format(d, 'yyyy-MM-dd') === format(selectedDate, 'yyyy-MM-dd');
            return (
              <TouchableOpacity
                key={d.toISOString()}
                onPress={() => setSelectedDate(d)}
                style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10, marginRight: 8, backgroundColor: isSelected ? '#4F6E75' : chipBg }}
              >
                <Text style={{ color: isSelected ? '#FFFFFF' : colors.text, fontFamily: 'Urbanist-SemiBold', fontSize: 13 }}>{format(d, 'EEE')}</Text>
                <Text style={{ color: isSelected ? '#FFFFFF' : colors.text, fontFamily: 'Poppins-SemiBold', fontSize: 16 }}>{format(d, 'd')}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Time Slots */}
        <Text style={{ color: colors.textSecondary, fontFamily: 'Urbanist-SemiBold', fontSize: 13, marginBottom: 8 }}>SELECT TIME</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {TIME_SLOTS.map((slot) => {
            const isSelected = selectedSlot?.start === slot.start;
            return (
              <TouchableOpacity
                key={slot.start}
                onPress={() => setSelectedSlot(isSelected ? null : slot)}
                style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10, backgroundColor: isSelected ? '#10B981' : chipBg, borderWidth: 1, borderColor: isSelected ? '#10B981' : colors.border }}
              >
                <Text style={{ color: isSelected ? '#FFFFFF' : colors.text, fontFamily: 'Urbanist-SemiBold', fontSize: 13 }}>{slot.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Book Button */}
        <TouchableOpacity
          onPress={handleBook}
          disabled={!selectedSlot || bookingLoading}
          style={{ backgroundColor: selectedSlot ? '#10B981' : '#4B5563', borderRadius: 12, paddingVertical: 16, alignItems: 'center', marginTop: 20 }}
        >
          {bookingLoading ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={{ color: '#FFFFFF', fontFamily: 'Poppins-SemiBold', fontSize: 16 }}>
              {selectedSlot ? `Book ${selectedSlot.label}` : 'Select a time slot'}
            </Text>
          )}
        </TouchableOpacity>
        </>
        )}
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
}

// ─── Main Screen ──────────────────────────────────────────────────────────────

export default function RoomsRoute() {
  return (
    <LightThemeScope>
      <RoomsScreen />
    </LightThemeScope>
  );
}

function RoomsScreen() {
  const { propertyId, roomId: openRoomId, tab: openTab, bookingId: openBookingId } = useGlobalSearchParams<{ propertyId: string; roomId?: string; tab?: string; bookingId?: string }>();
  const router = useRouter();
  const moduleBack = useModuleBack();
  const { theme } = useTheme();
  const colors = Colors[theme];
  const isDark = theme === 'dark';
  const styles = useMemo(() => makeStyles(colors, isDark), [colors, isDark]);
  const insets = useSafeAreaInsets();
  const { membership, user } = useAuth();

  const { setRooms, setBookings, setCredit, setHasLoadedInitialData } = useMeetingRoomStore();
  // Admin "Manage" tab (web AdminRoomManager): tap a room -> detail sheet -> Edit / Deactivate.
  const [selectedRoom, setSelectedRoom] = useState<MeetingRoom | null>(null);
  const [deactivating, setDeactivating] = useState(false);
  const deactivatingRef = useRef(false);
  // ?tab=bookings|refills opens that tab (tenant home "Needs you" cards).
  const [activeTab, setActiveTab] = useState<'rooms' | 'manage' | 'bookings' | 'refills' | 'all-bookings' | 'revenue'>(() =>
    openTab === 'bookings' || openTab === 'refills' ? openTab : 'rooms',
  );
  // The screen can already be mounted (bottom nav); a later ?tab= still switches to it.
  useEffect(() => {
    if (openTab === 'bookings' || openTab === 'refills') setActiveTab(openTab);
  }, [openTab]);
  // My Bookings search (web TenantRoomBooking bookingSearchQuery)
  const [bookingSearch, setBookingSearch] = useState('');
  // My bookings: Upcoming first (soonest on top), History = done or cancelled (latest on top).
  const [bookingWhen, setBookingWhen] = useState<'upcoming' | 'history'>('upcoming');
  // Owner 2026-12-08: a client can also see their company's bookings (colleagues share the company credits).
  const [bookingScope, setBookingScope] = useState<'mine' | 'company'>('mine');
  const [usageOpen, setUsageOpen] = useState(false);
  // Manage tab (web AdminRoomManager): search by name / location, filter by status.
  const [manageSearch, setManageSearch] = useState('');
  const [manageStatus, setManageStatus] = useState<'all' | 'active' | 'inactive'>('all');

  const roomSheetRef = useRef<BottomSheetModal>(null);

  // ── HR / CRM cross-property booking (web /[orgId]/book-room) ──
  // Only for credit-free org roles; the server confirms the role (403 for everyone else).
  const [bookable, setBookable] = useState<BookableProperty[] | null>(null);
  const [bookingPropertyId, setBookingPropertyId] = useState('');
  const creditFree = bookable !== null;

  useEffect(() => {
    const orgId = membership?.org_id;
    if (!orgId || !isCreditFreeBookingRole(membership?.org_role)) {
      setBookable(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const res = await getBookablePropertiesApi(orgId);
      if (cancelled || res.forbidden || res.error) return;
      const list = res.properties ?? [];
      let last = '';
      try {
        last = (await mmkvAsyncStorage.getItem(LAST_BOOKING_PROPERTY_KEY)) || '';
      } catch {
        // storage unavailable
      }
      if (cancelled) return;
      setBookable(list);
      if (last && list.some((p) => p.id === last)) setBookingPropertyId(last);
      else if (propertyId && list.some((p) => p.id === propertyId)) setBookingPropertyId(propertyId);
      else if (list.length === 1) setBookingPropertyId(list[0].id);
      else setBookingPropertyId('');
    })();
    return () => {
      cancelled = true;
    };
  }, [membership?.org_id, membership?.org_role, propertyId]);

  // A room tapped on the dashboard opens on the Rooms tab, straight into that room's booking page.
  useEffect(() => {
    if (openRoomId) setActiveTab('rooms');
  }, [openRoomId]);

  const selectBookingProperty = (id: string) => {
    setBookingPropertyId(id);
    setActiveTab('rooms');
    (id ? mmkvAsyncStorage.setItem(LAST_BOOKING_PROPERTY_KEY, id) : mmkvAsyncStorage.removeItem(LAST_BOOKING_PROPERTY_KEY)).catch(() => {});
  };

  // The property whose rooms are shown and booked: the route's property, or the HR/CRM user's pick.
  const activePropertyId = creditFree ? bookingPropertyId : propertyId;
  const bookingProperty = creditFree ? bookable?.find((p) => p.id === bookingPropertyId) : undefined;
  const activePropertyRole = String(membership?.properties?.find((p: any) => p.id === activePropertyId)?.role || '').toLowerCase();

  // Room/credit management buttons: same property/org roles as web's credit admins
  // (property_admin, staff, org_admin; org_super_admin and org_admin inherited from the org).
  // The server re-checks every write. Who sees all bookings is decided by the server (canViewAll).
  // Derived during render (not in an effect) so the very first fetch already knows the role.
  const isAdmin = useMemo(
    () => !!membership && !!activePropertyId && ['property_admin', 'staff', 'org_admin', 'org_super_admin'].includes(activePropertyRole),
    [membership, activePropertyId, activePropertyRole]
  );

  const fetchData = useCallback(async () => {
    const empty = { rooms: [] as MeetingRoom[], bookings: [] as MeetingRoomBooking[], credit: null as MeetingRoomCredit | null, canViewAll: false };
    const propertyId = activePropertyId;
    if (!propertyId) return empty;
    try {
      // Bookings come from the route, which returns every booking only to property_admin,
      // ops_super_admin, org_super_admin and master admins (web bookingVisibility) and own bookings to everyone else.
      const [roomsRes, bookingsRes, creditsRes] = await Promise.all([
        getMeetingRooms(propertyId),
        getMeetingRoomBookings(propertyId),
        isAdmin || creditFree ? Promise.resolve({ credit: null }) : getMeetingRoomCredits(propertyId),
      ]);
      const rooms = roomsRes.rooms || [];
      const bookings = bookingsRes.bookings || [];
      const credit = !isAdmin && !creditFree && creditsRes.credit !== undefined ? creditsRes.credit : null;
      setRooms(rooms);
      setBookings(bookings);
      setCredit(credit);
      setHasLoadedInitialData(true);
      return { rooms, bookings, credit, canViewAll: !!bookingsRes.canViewAll };
    } catch (e) {
      console.error('[Rooms] fetch error:', e);
      // Throw so react-query keeps the last good data and retries, instead of caching "no rooms".
      throw e;
    }
  }, [activePropertyId, isAdmin, creditFree, setRooms, setBookings, setCredit, setHasLoadedInitialData]);

  const { data, isLoading, isFetching, isStale, refetch } = useServerQuery(
    queryKeys.property.rooms(activePropertyId || propertyId),
    fetchData,
    {
      staleTime: 1000 * 30,
      refetchOnMount: true,
      // Web AdminBookingList / TenantRoomBooking keep the booking lists live (8 s poll + realtime); poll while a list is open.
      refetchInterval: activeTab === 'all-bookings' || activeTab === 'bookings' ? 15 * 1000 : false,
    }
  );

  // Realtime: any booking or cancellation at this property refreshes the lists straight away.
  useEffect(() => {
    if (!activePropertyId) return;
    let supabase: ReturnType<typeof createClient> | null = null;
    let channel: any = null;
    try {
      supabase = createClient();
      channel = supabase
        .channel(`rooms_screen_bookings_${activePropertyId}_${Date.now()}`)
        .on(
          'postgres_changes' as any,
          { event: '*', schema: 'public', table: 'meeting_room_bookings', filter: `property_id=eq.${activePropertyId}` },
          () => { refetch(); },
        )
        .subscribe();
    } catch {
      channel = null;
    }
    return () => {
      if (supabase && channel) supabase.removeChannel(channel);
    };
  }, [activePropertyId, refetch]);

  const rooms = data?.rooms ?? [];
  const credit = data?.credit ?? null;
  const canViewAll = !!data?.canViewAll;

  useEffect(() => {
    if (!canViewAll && activeTab === 'all-bookings') setActiveTab('bookings');
  }, [canViewAll, activeTab]);

  useEffect(() => {
    if (!isAdmin && activeTab === 'manage') setActiveTab('rooms');
  }, [isAdmin, activeTab]);

  // Coming back from add-room / edit / credits: reload rooms (those screens don't touch this query).
  // Any other return only reloads when the cached rooms are stale.
  const skipFirstFocusRef = useRef(true);
  const reloadOnReturnRef = useRef(false);
  const isStaleRef = useRef(isStale);
  isStaleRef.current = isStale;
  useFocusEffect(
    useCallback(() => {
      if (skipFirstFocusRef.current) {
        skipFirstFocusRef.current = false;
        return;
      }
      if (!reloadOnReturnRef.current && !isStaleRef.current) return;
      reloadOnReturnRef.current = false;
      refetch();
    }, [refetch])
  );

  // The sheet renders only once a room is set, so present it after that render.
  useEffect(() => {
    if (!selectedRoom) return;
    const id = requestAnimationFrame(() => roomSheetRef.current?.present());
    return () => cancelAnimationFrame(id);
  }, [selectedRoom?.id]);

  const openRoom = (room: MeetingRoom) => {
    haptics.tap();
    if (selectedRoom?.id === room.id) roomSheetRef.current?.present();
    else setSelectedRoom(room);
  };

  const handleEditRoom = (room: MeetingRoom) => {
    roomSheetRef.current?.dismiss();
    reloadOnReturnRef.current = true;
    router.push(`/property/${propertyId}/rooms/${room.id}/edit` as never);
  };

  // Web AdminRoomManager handleDelete: confirm, then DELETE /api/meeting-rooms/:id (soft: status inactive).
  const handleDeactivateRoom = (room: MeetingRoom) => {
    Alert.alert('Deactivate room', `Deactivate "${room.name}"? It will no longer be bookable.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Deactivate',
        style: 'destructive',
        onPress: async () => {
          if (deactivatingRef.current) return;
          deactivatingRef.current = true;
          setDeactivating(true);
          try {
            const res = await deleteMeetingRoomApi(room.id);
            if (res.error) throw new Error(res.error);
            toast.success('Room deactivated');
            roomSheetRef.current?.dismiss();
            refetch();
          } catch (err: any) {
            toast.fromError(err, "Couldn't deactivate the room.");
          } finally {
            deactivatingRef.current = false;
            setDeactivating(false);
          }
        },
      },
    ]);
  };

  // ── Refill requests (web TenantRoomBooking): tenants ask for more hours and see their requests ──
  const showRefills = !isAdmin && !creditFree;
  // Cache-first (persisted 'meeting-rooms' root): reopening the tab paints the last list at once.
  const refillsQ = useServerQuery<RefillRequest[]>(
    ['meeting-rooms', String(activePropertyId), 'refills'],
    async () => {
      const res = await getRefillRequestsApi(activePropertyId as string);
      if (res.error) throw new Error(res.error);
      return res.requests ?? [];
    },
    { enabled: !!activePropertyId && showRefills && activeTab === 'refills', staleTime: 30 * 1000 },
  );
  const myRequests = refillsQ.data ?? [];
  const [refillsPulling, setRefillsPulling] = useState(false);
  const [refillOpen, setRefillOpen] = useState(false);
  const [refillReason, setRefillReason] = useState('');
  const [refillSending, setRefillSending] = useState(false);
  const [refillSent, setRefillSent] = useState(false);
  const [refillError, setRefillError] = useState('');

  const fetchMyRequests = useCallback(async () => {
    if (!activePropertyId) return;
    await refillsQ.refetch();
  }, [activePropertyId, refillsQ]);
  const pullRefills = async () => {
    setRefillsPulling(true);
    try {
      await refillsQ.refetch();
    } finally {
      setRefillsPulling(false);
    }
  };

  useEffect(() => {
    if (!showRefills && activeTab === 'refills') setActiveTab('rooms');
  }, [showRefills, activeTab]);

  const openRefill = () => {
    setRefillError('');
    setRefillSent(false);
    setRefillOpen(true);
  };

  async function handleRefillRequest() {
    if (!activePropertyId) return;
    if (refillSending) return;
    setRefillSending(true);
    setRefillError('');
    let res: Awaited<ReturnType<typeof createRefillRequestApi>>;
    try {
      res = await createRefillRequestApi(activePropertyId, refillReason);
    } catch (e: any) {
      res = { error: e?.message || 'Failed to send request' } as any;
    } finally {
      setRefillSending(false);
    }
    if (res.error) {
      track('refill_request_failed');
      setRefillError(res.error || 'Failed to send request');
      return;
    }
    track('refill_requested', { reason: !!refillReason.trim() });
    setRefillSent(true);
    if (activeTab === 'refills') fetchMyRequests();
    setTimeout(() => {
      setRefillOpen(false);
      setRefillSent(false);
      setRefillReason('');
    }, 2000);
  }

  // Spinner only for a user pull, not for background refetches
  // The caller's own company's bookings (mobile server scope=company); cache-first like the rest of the screen.
  const companyBookingsQ = useServerQuery(
    ['meeting-rooms', String(activePropertyId), 'company-bookings'],
    async () => {
      const res = await getCompanyRoomBookingsApi(activePropertyId as string);
      if (res.error) throw new Error(res.error);
      return { bookings: res.bookings ?? [], company: res.company ?? null };
    },
    {
      enabled: !!activePropertyId && !canViewAll && !creditFree && activeTab === 'bookings' && bookingScope === 'company',
      staleTime: 15 * 1000,
      refetchInterval: activeTab === 'bookings' && bookingScope === 'company' ? 15 * 1000 : false,
    },
  );
  const showCompanyScope = !canViewAll && !creditFree;
  const { refreshing: bookingsRefreshing, onRefresh: onBookingsRefresh } = usePullToRefresh(async () => {
    await Promise.all([refetch(), bookingScope === 'company' ? companyBookingsQ.refetch() : Promise.resolve()]);
  });

  const switchTab = (tab: typeof activeTab) => {
    if (tab !== activeTab) haptics.select();
    setActiveTab(tab);
  };

  const displayedBookings = useMemo(() => {
    const list = data?.bookings ?? [];
    if (activeTab === 'all-bookings' && canViewAll) return list;
    const isHistory = (b: any) => b.status === 'cancelled' || b.status === 'rejected' || isBookingPast(b.booking_date, b.end_time || b.start_time);
    const key = (b: any) => `${String(b.booking_date).split('T')[0]} ${b.start_time}`;
    const source: any[] = bookingScope === 'company' && showCompanyScope ? ((companyBookingsQ.data as any)?.bookings ?? []) : list.filter((b) => b.user_id === user?.id);
    const mine = source
      .filter((b) => (bookingWhen === 'history' ? isHistory(b) : !isHistory(b)))
      .sort((a, b) => (bookingWhen === 'history' ? key(b).localeCompare(key(a)) : key(a).localeCompare(key(b))));
    const q = bookingSearch.trim().toLowerCase();
    if (!q) return mine;
    return mine.filter((b) =>
      [b.meeting_room?.name, b.meeting_room?.location, b.booking_date, b.start_time, b.end_time, b.status, b.attendee_email, b.comment, b.title, b.tenant?.full_name]
        .some((v) => v != null && String(v).toLowerCase().includes(q))
    );
  }, [data?.bookings, activeTab, user?.id, canViewAll, bookingSearch, bookingWhen, bookingScope, showCompanyScope, companyBookingsQ.data]);

  // Today / Tomorrow / This week / Later (upcoming) or month (history) headers between the cards.
  const bookingRows = useMemo(() => {
    const rows: ({ kind: 'head'; key: string; title: string; count: number } | { kind: 'item'; key: string; item: any })[] = [];
    const counts = new Map<string, number>();
    displayedBookings.forEach((b) => {
      const g = bookingGroup(b, bookingWhen === 'history');
      counts.set(g, (counts.get(g) ?? 0) + 1);
    });
    let last = '';
    displayedBookings.forEach((b) => {
      const g = bookingGroup(b, bookingWhen === 'history');
      if (g !== last) {
        rows.push({ kind: 'head', key: `h-${g}`, title: g, count: counts.get(g) ?? 0 });
        last = g;
      }
      rows.push({ kind: 'item', key: b.id, item: b });
    });
    return rows;
  }, [displayedBookings, bookingWhen]);
  // Owner 2026-12-14: "Your next booking" opens straight on that booking: My bookings, scrolled to it, highlighted.
  const bookingListRef = useRef<FlatList<any>>(null);
  const [focusBookingId, setFocusBookingId] = useState<string | null>(null);
  const [cancelItem, setCancelItem] = useState<any | null>(null);
  useEffect(() => {
    if (!openBookingId) return;
    setBookingWhen('upcoming');
    setBookingScope('mine');
    setBookingSearch('');
    setFocusBookingId(String(openBookingId));
  }, [openBookingId]);
  useEffect(() => {
    if (!focusBookingId || activeTab !== 'bookings') return;
    const index = bookingRows.findIndex((r) => r.kind === 'item' && r.item.id === focusBookingId);
    if (index < 0) return;
    const t = setTimeout(() => {
      bookingListRef.current?.scrollToIndex({ index, viewPosition: 0.3, animated: true });
    }, 350);
    const clear = setTimeout(() => setFocusBookingId(null), 4000);
    return () => {
      clearTimeout(t);
      clearTimeout(clear);
    };
  }, [focusBookingId, bookingRows, activeTab]);
  const companyName = (companyBookingsQ.data as any)?.company?.name as string | undefined;
  const companyMissing = bookingScope === 'company' && companyBookingsQ.data && !(companyBookingsQ.data as any).company;

  async function handleCancelBooking(bookingId: string) {
    sounds.tap();
    try {
      const res = await cancelMeetingRoomBookingApi(bookingId);
      if (res.error) throw new Error(res.error);
      sounds.success();
      void clearMeetingCountdown(bookingId);
      refreshDashboardAfterBooking();
      track('booking_cancelled');
      toast.success('Booking cancelled');
      refetch();
    } catch (err: any) {
      toast.fromError(err, "Couldn't cancel the booking.");
    }
  }

  function handleBook(success: boolean, msg?: string) {
    if (success) {
      toast.success(msg || 'Booked!');
      refetch();
    } else {
      toast.error(msg || "Couldn't book this room.");
    }
  }

  return (
    <View style={[styles.container, { backgroundColor: OC.bg }]}>
      {/* Figma 01 head: back, eyebrow + title, calendar (my bookings) and admin buttons */}
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <IconButton accessibilityLabel="Back" onPress={moduleBack} style={styles.backBtn}>
          <ChevronLeft size={22} color={OC.text} />
        </IconButton>
        <View style={styles.headerTop}>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerEyebrow} numberOfLines={1}>
              {creditFree && bookingProperty ? bookingProperty.name : 'Book your workspace'}
            </Text>
            <Text style={styles.headerTitle} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>Meeting rooms</Text>
          </View>
          {!(creditFree && !activePropertyId) && (
            <IconButton accessibilityLabel="My bookings" style={styles.adminBtn} onPress={() => switchTab('bookings')}>
              <CalendarDays size={21} color={OC.text} />
            </IconButton>
          )}
          {isAdmin && (
            <>
              <IconButton accessibilityLabel="Add room" style={styles.adminBtn} onPress={() => {
                  reloadOnReturnRef.current = true;
                  router.push(`/property/${propertyId}/rooms/add-room`);
                }}>
                <Plus size={21} color={OC.text} />
              </IconButton>
              <IconButton accessibilityLabel="Credits and settings" style={styles.adminBtn} onPress={() => {
                  reloadOnReturnRef.current = true;
                  router.push(`/property/${propertyId}/rooms/admin-credits`);
                }}>
                <Settings2 size={21} color={OC.text} />
              </IconButton>
            </>
          )}
        </View>

        {/* HR / CRM: which property is being booked (web book-room page) */}
        {creditFree && bookingProperty && (bookable?.length ?? 0) > 1 && (
          <TouchableOpacity style={styles.changePropertyBtn} onPress={() => selectBookingProperty('')}>
            <Building2 size={14} color={OC.textMuted} />
            <Text style={styles.changePropertyText}>Change property · no credits needed</Text>
          </TouchableOpacity>
        )}

        {/* Tabs (hidden while an HR/CRM user is still choosing a property) */}
        {!(creditFree && !activePropertyId) && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20, marginTop: 14 }} contentContainerStyle={{ paddingHorizontal: 20 }}>
            <FilterChip label="Rooms" active={activeTab === 'rooms'} onPress={() => switchTab('rooms')} />
            <FilterChip label="My bookings" active={activeTab === 'bookings'} onPress={() => switchTab('bookings')} />
            {showRefills && <FilterChip label="Refills" active={activeTab === 'refills'} onPress={() => switchTab('refills')} />}
            {isAdmin && <FilterChip label="Manage" active={activeTab === 'manage'} onPress={() => switchTab('manage')} />}
            {canViewAll && <FilterChip label="All bookings" active={activeTab === 'all-bookings'} onPress={() => switchTab('all-bookings')} />}
            {(isAdmin || canViewAll) && <FilterChip label="Revenue" active={activeTab === 'revenue'} onPress={() => switchTab('revenue')} />}
          </ScrollView>
        )}
      </View>

      {/* Content */}
      <PageTransition key={creditFree && !activePropertyId ? 'pick-property' : activeTab}>
      {creditFree && !activePropertyId ? (
        <FlatList
          data={bookable ?? []}
          keyExtractor={(p) => p.id}
          contentContainerStyle={[styles.listContent, { paddingBottom: Math.max(insets.bottom, 12) + 160 }]}
          renderItem={({ item: p }) => (
            <TouchableOpacity style={styles.propertyCard} activeOpacity={0.8} onPress={() => selectBookingProperty(p.id)}>
              <View style={styles.propertyIcon}>
                <Building2 size={20} color="#708F96" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardName} numberOfLines={1}>{p.name}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 }}>
                  <DoorOpen size={12} color={colors.textSecondary} />
                  <Text style={styles.cardMetaText}>{p.room_count} meeting room{p.room_count === 1 ? '' : 's'}</Text>
                </View>
              </View>
              <ChevronRight size={18} color={colors.textSecondary} />
            </TouchableOpacity>
          )}
          ListHeaderComponent={<Text style={[styles.cardMetaText, { marginBottom: 12 }]}>Choose a property to see its meeting rooms.</Text>}
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <Building2 size={48} color={colors.textTertiary} />
              <Text style={styles.emptyTitle}>No properties with meeting rooms yet.</Text>
            </View>
          }
        />
      ) : isLoading && activeTab !== 'rooms' && activeTab !== 'refills' ? (
        <View style={{ flex: 1, padding: 16 }}>
          <OpsSkeleton variant={activeTab === 'bookings' ? 'bookings' : 'list'} count={3} />
        </View>
      ) : activeTab === 'rooms' ? (
        <View style={{ flex: 1, paddingTop: 4 }}>
          <RoomsBrowse
            key={activePropertyId}
            propertyId={activePropertyId}
            credit={!isAdmin && !creditFree ? credit : null}
            canViewAll={canViewAll}
            onBooked={refetch}
            openRoomId={openRoomId ? String(openRoomId) : undefined}
            onOpenRoomHandled={() => router.setParams({ roomId: undefined } as any)}
            bottomPad={Math.max(insets.bottom, 12) + 160}
            header={!isAdmin && !creditFree && credit ? <CreditsCard credit={credit} onRefill={openRefill} onUsage={() => setUsageOpen(true)} /> : null}
          />
        </View>
      ) : activeTab === 'manage' && isAdmin ? (
        <FlatList
          data={rooms.filter((r) => {
            if (manageStatus !== 'all' && (r.status === 'inactive' ? 'inactive' : 'active') !== manageStatus) return false;
            const q = manageSearch.trim().toLowerCase();
            return !q || [r.name, r.location].some((v) => v && String(v).toLowerCase().includes(q));
          })}
          keyboardShouldPersistTaps="handled"
          keyExtractor={(r) => r.id}
          style={{ flex: 1 }}
          contentContainerStyle={[styles.listContent, { paddingBottom: Math.max(insets.bottom, 12) + 160 }]}
          refreshControl={<RefreshControl refreshing={bookingsRefreshing} onRefresh={onBookingsRefresh} tintColor={colors.primary} />}
          ListHeaderComponent={
            <View>
              <View style={styles.searchBox}>
                <Search size={16} color={colors.textSecondary} />
                <TextInput
                  value={manageSearch}
                  onChangeText={setManageSearch}
                  placeholder="Search rooms by name or location"
                  placeholderTextColor={colors.textTertiary}
                  style={styles.searchInput}
                  autoCorrect={false}
                  returnKeyType="search"
                  accessibilityLabel="Search rooms"
                />
                {manageSearch ? (
                  <TouchableOpacity onPress={() => setManageSearch('')} hitSlop={8} accessibilityLabel="Clear search">
                    <X size={16} color={colors.textSecondary} />
                  </TouchableOpacity>
                ) : null}
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20, marginBottom: 12 }} contentContainerStyle={{ paddingHorizontal: 20 }}>
                {([
                  ['all', `All ${rooms.length}`],
                  ['active', `Active ${rooms.filter((r) => r.status !== 'inactive').length}`],
                  ['inactive', `Inactive ${rooms.filter((r) => r.status === 'inactive').length}`],
                ] as const).map(([k, label]) => (
                  <FilterChip key={k} label={label} active={manageStatus === k} onPress={() => setManageStatus(k)} />
                ))}
              </ScrollView>
              <Text style={[styles.cardMetaText, { marginBottom: 12 }]}>Tap a room to edit or deactivate it.</Text>
            </View>
          }
          renderItem={({ item: room }) => (
            <TouchableOpacity
              style={[styles.propertyCard, room.status === 'inactive' && { opacity: 0.6 }]}
              activeOpacity={0.8}
              onPress={() => openRoom(room)}
              accessibilityRole="button"
              accessibilityLabel={`Manage ${room.name}`}
            >
              <View style={styles.propertyIcon}>
                <DoorOpen size={20} color="#708F96" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardName} numberOfLines={1}>{room.name}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 }}>
                  <MapPin size={12} color={colors.textSecondary} />
                  <Text style={styles.cardMetaText} numberOfLines={1}>{room.location || 'General Area'} · {room.capacity} people</Text>
                </View>
              </View>
              {room.status === 'inactive' ? (
                <View style={[styles.amenityChip, { margin: 0 }]}>
                  <Text style={styles.amenityText}>INACTIVE</Text>
                </View>
              ) : null}
              <ChevronRight size={18} color={colors.textSecondary} />
            </TouchableOpacity>
          )}
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <DoorOpen size={48} color={colors.textTertiary} />
              <Text style={styles.emptyTitle}>{rooms.length ? 'No rooms match' : 'No meeting rooms yet'}</Text>
              <Text style={styles.emptySubtitle}>{rooms.length ? 'Try another search or filter.' : 'Add one with the + button.'}</Text>
            </View>
          }
        />
      ) : activeTab === 'all-bookings' && canViewAll ? (
        <AdminBookingList
          propertyId={activePropertyId}
          rooms={rooms}
          bookings={data?.bookings ?? []}
          currentUserId={user?.id}
          propertyRole={activePropertyRole}
          isMasterAdmin={!!membership?.is_master_admin}
          refreshing={isFetching && !isLoading}
          onChanged={refetch}
        />
      ) : activeTab === 'revenue' ? (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={[styles.listContent, { paddingBottom: Math.max(insets.bottom, 12) + 160 }]}>
          <AdminRevenueCard propertyId={activePropertyId} />
        </ScrollView>
      ) : activeTab === 'refills' ? (
        <FlatList
          data={myRequests}
          keyExtractor={(r) => r.id}
          style={{ flex: 1 }}
          contentContainerStyle={[styles.listContent, { paddingBottom: Math.max(insets.bottom, 12) + 160 }]}
          refreshing={refillsPulling}
          onRefresh={pullRefills}
          ListHeaderComponent={
            credit ? (
              <RefillRule
                remaining={Number(credit.remaining_hours) || 0}
                monthly={Number(credit.monthly_hours) || 0}
                resetAt={(credit as any).next_reset_at}
                pending={(myRequests ?? []).some((r: any) => r.status === 'pending')}
                onRequest={openRefill}
              />
            ) : null
          }
          renderItem={({ item: req }) => <RefillCard req={req} />}
          ListEmptyComponent={
            refillsQ.isLoading && !refillsQ.data ? (
              <OpsSkeleton variant="refills" count={3} />
            ) : (
              <View style={styles.emptyState}>
                <Zap size={48} color={colors.textTertiary} />
                <Text style={styles.emptyTitle}>No refill requests yet</Text>
                <Text style={styles.emptySubtitle}>Requests you raise will appear here</Text>
              </View>
            )
          }
        />
      ) : (
        <FlatList
          ref={bookingListRef}
          data={bookingRows}
          keyExtractor={(row) => row.key}
          onScrollToIndexFailed={(info) => {
            bookingListRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: true });
          }}
          style={{ flex: 1 }}
          contentContainerStyle={[styles.listContent, { paddingBottom: Math.max(insets.bottom, 12) + 160 }]}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={bookingsRefreshing} onRefresh={onBookingsRefresh} tintColor={colors.primary} />}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <View>
            <View style={{ marginBottom: 10 }}>
              <Segmented
                options={[
                  { key: 'upcoming', label: 'Upcoming' },
                  { key: 'history', label: 'History' },
                ]}
                value={bookingWhen}
                onChange={(v) => setBookingWhen(v as 'upcoming' | 'history')}
              />
            </View>
            {/* Owner 2026-12-14: whose bookings is a small bronze (web secondary) toggle, not a second row of tab chips. */}
            {showCompanyScope ? (
              <View style={scope.row}>
                <Text style={scope.label}>Showing</Text>
                {(
                  [
                    { key: 'mine', label: 'Just me', Icon: Users },
                    { key: 'company', label: companyName || 'My company', Icon: Building2 },
                  ] as const
                ).map(({ key, label, Icon }) => {
                  const on = bookingScope === key;
                  return (
                    <TouchableOpacity
                      key={key}
                      onPress={() => setBookingScope(key)}
                      style={[scope.chip, on && scope.chipOn]}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                    >
                      <Icon size={14} color={on ? OC.secondaryDark : OC.textSoft} />
                      <Text style={[scope.text, on && scope.textOn]} numberOfLines={1}>{label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : null}
            <View style={styles.searchBox}>
              <Search size={16} color={colors.textSecondary} />
              <TextInput
                value={bookingSearch}
                onChangeText={setBookingSearch}
                placeholder="Search by room, date or status"
                placeholderTextColor={colors.textTertiary}
                style={styles.searchInput}
                autoCorrect={false}
                returnKeyType="search"
                accessibilityLabel="Search bookings"
              />
              {bookingSearch ? (
                <TouchableOpacity onPress={() => setBookingSearch('')} hitSlop={8} accessibilityLabel="Clear search">
                  <X size={16} color={colors.textSecondary} />
                </TouchableOpacity>
              ) : null}
            </View>
            </View>
          }
          renderItem={({ item: row }) => {
            if (row.kind === 'head') return <GroupHeader title={row.title} count={row.count} tone={bookingWhen === 'history' ? 'done' : groupTone(row.title)} />;
            const item = row.item;
            const started = isBookingPast(item.booking_date, item.start_time);
            const isMine = item.user_id === user?.id;
            const canCancel = (canViewAll || isMine) && item.status === 'confirmed' && !started;
            return (
              <MyBookingCard
                item={item}
                highlight={item.id === focusBookingId}
                isPast={isBookingPast(item.booking_date, item.end_time || item.start_time)}
                showBooker={bookingScope === 'company' && showCompanyScope}
                isMine={isMine}
                canCancel={canCancel}
                onCancel={() => setCancelItem(item)}
              />
            );
          }}
          ListEmptyComponent={
            bookingScope === 'company' && companyBookingsQ.isLoading && !companyBookingsQ.data ? (
              <OpsSkeleton variant="bookings" count={3} />
            ) : companyMissing ? (
              <View style={styles.emptyState}>
                <Building2 size={48} color={colors.textTertiary} />
                <Text style={styles.emptyTitle}>You're not linked to a company here</Text>
                <Text style={styles.emptySubtitle}>Ask your property admin to add you to your company.</Text>
              </View>
            ) : (
            <View style={styles.emptyState}>
              <Armchair size={48} color={colors.textTertiary} />
              <Text style={styles.emptyTitle}>{bookingWhen === 'upcoming' ? 'No upcoming bookings' : 'No past bookings'}</Text>
              <Text style={styles.emptySubtitle}>
                {bookingSearch.trim()
                  ? 'No bookings match your search.'
                  : bookingScope === 'company'
                    ? bookingWhen === 'upcoming'
                      ? 'No one in your company has a room booked.'
                      : 'Your company has no past bookings.'
                    : bookingWhen === 'upcoming'
                      ? 'Book a room from the Rooms tab.'
                      : 'Bookings you had will show here.'}
              </Text>
            </View>
            )
          }
        />
      )}
      </PageTransition>

      {credit && !isAdmin && !creditFree ? (
        <CreditUsageSheet
          visible={usageOpen}
          onClose={() => setUsageOpen(false)}
          propertyId={activePropertyId as string}
          credit={credit}
          userId={user?.id}
          companyName={(companyBookingsQ.data as any)?.company?.name}
        />
      ) : null}

      {/* Room Detail Sheet */}
      <RoomDetailSheet
        room={selectedRoom}
        credit={credit}
        isAdmin={isAdmin}
        bottomSheetRef={roomSheetRef}
        onBook={handleBook}
        onEdit={isAdmin ? handleEditRoom : undefined}
        onDeactivate={isAdmin ? handleDeactivateRoom : undefined}
        deactivating={deactivating}
        onDismiss={() => setSelectedRoom(null)}
      />

      {/* Refill Request Modal (web TenantRoomBooking) */}
      <Modal visible={refillOpen} transparent animationType="fade" onRequestClose={() => !refillSending && setRefillOpen(false)}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <Pressable style={styles.modalOverlay} onPress={() => !refillSending && setRefillOpen(false)}>
            <Pressable style={styles.modalCard} onPress={() => {}}>
              {refillSent ? (
                <View style={{ alignItems: 'center', paddingVertical: 24, gap: 8 }}>
                  <Zap size={36} color="#10B981" />
                  <Text style={styles.cardName}>Request Sent!</Text>
                  <Text style={styles.emptySubtitle}>Admin will review your refill request shortly.</Text>
                </View>
              ) : (
                <>
                  <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 14 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.cardName}>Request Credit Refill</Text>
                      <Text style={styles.cardMetaText}>
                        {Number(credit?.remaining_hours ?? 0)}h remaining of {Number(credit?.monthly_hours ?? 0)}h monthly
                      </Text>
                    </View>
                    <IconButton
                      accessibilityLabel="Close"
                      onPress={() => setRefillOpen(false)}
                      disabled={refillSending}
                      size={18}
                      color={colors.textSecondary}
                      style={{ marginTop: -10, marginRight: -10 }}
                    />
                  </View>
                  <TextInput
                    style={styles.refillInput}
                    value={refillReason}
                    onChangeText={setRefillReason}
                    placeholder="Reason for refill (optional)..."
                    placeholderTextColor={colors.textTertiary}
                    multiline
                  />
                  {refillError ? <Text style={styles.refillError}>{refillError}</Text> : null}
                  <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
                    <TouchableOpacity style={[styles.modalBtn, styles.modalBtnGhost]} onPress={() => setRefillOpen(false)} disabled={refillSending}>
                      <Text style={styles.modalBtnGhostText}>Cancel</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[styles.modalBtn, styles.modalBtnPrimary, refillSending && { opacity: 0.6 }]} onPress={handleRefillRequest} disabled={refillSending}>
                      {refillSending ? <ActivityIndicator size="small" color="#FFF" /> : null}
                      <Text style={styles.modalBtnPrimaryText}>{refillSending ? 'Sending...' : 'Send Request'}</Text>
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
                location: cancelItem.meeting_room?.location ?? null,
                day: bookingDay(cancelItem.booking_date),
                range: `${time12(cancelItem.start_time, false)} to ${time12(cancelItem.end_time)}`,
                creditNote: creditFree ? null : `${hoursLabel(hoursBetween(cancelItem.start_time, cancelItem.end_time))} goes back to your room credits`,
              }
            : null
        }
        onKeep={() => setCancelItem(null)}
        onConfirm={async () => {
          await handleCancelBooking(cancelItem.id);
          setCancelItem(null);
        }}
      />
    </View>
  );
}

// ─── Styles ────────────────────────────────────────────────────────────────────

// Themed styles (the screen was dark-only)
/**
 * Owner 2026-12-14: say on the Refills page when a refill can be asked for. Rule (owner kept it): once less than half
 * of the month's credits are left. Servers also refuse a second request while one is waiting.
 */
function RefillRule({ remaining, monthly, resetAt, pending, onRequest }: { remaining: number; monthly: number; resetAt?: string | null; pending: boolean; onRequest: () => void }) {
  const half = monthly / 2;
  const open = remaining < half;
  const pct = monthly > 0 ? Math.max(0, Math.min(1, remaining / monthly)) : 0;
  const reset = resetAt ? new Date(resetAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : null;
  return (
    <View style={rr.card}>
      <Text style={rr.kicker}>HOW REFILLS WORK</Text>
      <Text style={rr.rule}>
        You can ask for extra hours once you have <Text style={rr.em}>less than half</Text> of your monthly credits left
        {monthly ? ` (under ${hoursLabel(half)} of ${hoursLabel(monthly)})` : ''}. An admin approves each request.
      </Text>
      <View style={rr.track}>
        <View style={[rr.fill, { width: `${pct * 100}%`, backgroundColor: open ? OC.secondary : OC.primary }]} />
        <View style={rr.mark} />
      </View>
      <View style={rr.legend}>
        <Text style={rr.legendText}>{hoursLabel(remaining)} left</Text>
        <Text style={rr.legendText}>Refill opens below {hoursLabel(half)}</Text>
      </View>
      {pending ? (
        <View style={rr.status}>
          <Text style={rr.statusText}>Your request is waiting for an admin. You can ask again once it is decided.</Text>
        </View>
      ) : open ? (
        <TouchableOpacity style={rr.btn} onPress={onRequest} accessibilityRole="button">
          <Zap size={16} color="#fff" />
          <Text style={rr.btnText}>Request a refill</Text>
        </TouchableOpacity>
      ) : (
        <View style={rr.status}>
          <Text style={rr.statusText}>
            You still have {hoursLabel(remaining)}. The button appears here once you are below {hoursLabel(half)}
            {reset ? `, and credits reset on ${reset}` : ''}.
          </Text>
        </View>
      )}
    </View>
  );
}

const rr = StyleSheet.create({
  card: { backgroundColor: '#fff', borderRadius: 22, padding: 16, marginBottom: 16, borderWidth: 1, borderColor: OC.hairline, ...shadowCard },
  kicker: { fontFamily: OF.display, fontSize: 11, letterSpacing: 1.2, color: OC.secondaryDark },
  rule: { fontFamily: OF.body, fontSize: 14, lineHeight: 20, color: OC.text, marginTop: 8 },
  em: { fontFamily: OF.display, color: OC.text },
  track: { height: 8, borderRadius: 4, backgroundColor: '#E6EEF0', marginTop: 14, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  mark: { position: 'absolute', left: '50%', top: -2, width: 2, height: 12, backgroundColor: OC.secondaryDark },
  legend: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  legendText: { fontFamily: OF.body, fontSize: 12, color: OC.textSoft },
  status: { marginTop: 14, backgroundColor: OC.secondarySoft, borderRadius: 14, padding: 12 },
  statusText: { fontFamily: OF.body, fontSize: 13, lineHeight: 18, color: OC.secondaryDark },
  btn: { marginTop: 14, minHeight: 50, borderRadius: 999, backgroundColor: OC.navy, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  btnText: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
});

const scope = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  label: { fontFamily: OF.body, fontSize: 12, color: OC.textSoft, marginRight: 2 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, minHeight: 34, borderRadius: 999, borderWidth: 1, borderColor: OC.border, backgroundColor: '#fff', maxWidth: 180 },
  chipOn: { backgroundColor: OC.secondarySoft, borderColor: OC.secondaryLight },
  text: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  textOn: { fontFamily: OF.display, color: OC.secondaryDark },
});

const makeStyles = (c: typeof Colors.light, isDark: boolean) => StyleSheet.create({
  container: { flex: 1 },
  header: { paddingHorizontal: 20, paddingBottom: 12, zIndex: 10 },
  headerTop: { flexDirection: 'row', alignItems: 'flex-end', gap: 10 },
  backBtn: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', marginBottom: 14, ...shadowCard },
  headerEyebrow: { fontFamily: OF.display, fontSize: 13, letterSpacing: 1.6, color: OC.textSoft, textTransform: 'uppercase', marginBottom: 4 },
  headerTitle: { fontFamily: OF.display, fontSize: 32, lineHeight: 40, color: OC.text },
  headerSubtitle: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: c.textSecondary, marginTop: 2 },
  adminBtn: { width: 52, height: 52, borderRadius: 26, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadowCard },
  creditBanner: { paddingHorizontal: 16, paddingTop: 12 },
  creditBannerInner: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: 'rgba(255,159,10,0.25)', overflow: 'hidden' },
  creditBannerText: { fontSize: 13, fontFamily: 'Urbanist-SemiBold', color: c.text },
  creditBannerHighlight: { color: '#FF9F0A', fontFamily: 'Poppins-SemiBold' },
  refillBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)' },
  refillBtnText: { fontSize: 10, fontFamily: 'Urbanist-Bold', textTransform: 'uppercase', letterSpacing: 0.5 },
  propertyBar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.12)' : c.border, backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.05)' },
  propertyBarText: { flex: 1, fontSize: 14, fontFamily: 'Urbanist-Bold', color: c.text },
  changePropertyBtn: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, marginTop: 10, paddingHorizontal: 12, height: 34, borderRadius: 17, backgroundColor: '#fff', borderWidth: 1, borderColor: OC.border },
  changePropertyText: { fontFamily: OF.display, fontSize: 13, color: OC.textMuted },
  propertyCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 22, backgroundColor: '#fff', marginBottom: 10, ...shadowCard },
  propertyIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: 'rgba(112,143,150,0.18)', alignItems: 'center', justifyContent: 'center' },
  newRefillBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 52, borderRadius: 18, backgroundColor: OC.navy, marginBottom: 12 },
  newRefillText: { fontSize: 13, fontFamily: 'Urbanist-Bold', color: '#FFFFFF' },
  modalOverlay: { flex: 1, backgroundColor: isDark ? 'rgba(0,0,0,0.65)' : 'rgba(15,23,42,0.4)', justifyContent: 'center', padding: 24 },
  modalCard: { backgroundColor: c.card, borderRadius: 20, padding: 18, borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.1)' : c.border },
  refillInput: { minHeight: 80, textAlignVertical: 'top', backgroundColor: isDark ? 'rgba(0,0,0,0.25)' : c.surface, borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.1)' : c.border, borderRadius: 12, padding: 12, color: c.text, fontFamily: 'Urbanist-Medium', fontSize: 14 },
  refillError: { marginTop: 8, fontSize: 12, fontFamily: 'Urbanist-SemiBold', color: isDark ? '#F87171' : '#B91C1C' },
  modalBtn: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', paddingVertical: 12, borderRadius: 12 },
  modalBtnGhost: { borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.15)' : c.border },
  modalBtnGhostText: { fontSize: 14, fontFamily: 'Urbanist-Bold', color: c.textSecondary },
  modalBtnPrimary: { backgroundColor: OC.navy },
  modalBtnPrimaryText: { fontSize: 14, fontFamily: 'Urbanist-Bold', color: '#FFFFFF' },
  tabBar: { flexDirection: 'row', marginHorizontal: 16, marginTop: 16, backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)', borderRadius: 12, padding: 4 },
  tab: { flex: 1, paddingVertical: 10, alignItems: 'center', borderRadius: 10 },
  tabActive: { backgroundColor: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.10)' },
  tabText: { fontSize: 14, fontFamily: 'Urbanist-SemiBold', color: c.textSecondary },
  tabTextActive: { color: c.text },
  loadingState: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  loadingText: { fontSize: 14, fontFamily: 'Urbanist-Medium', color: c.textSecondary, marginTop: 16 },
  listContent: { paddingHorizontal: 20, paddingTop: 8 },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, minHeight: 50, borderRadius: 18, backgroundColor: '#fff', marginBottom: 12, ...shadowCard },
  searchInput: { flex: 1, paddingVertical: 0, fontSize: 14, fontFamily: OF.body, color: OC.text },
  bookingCard: { borderRadius: 22, backgroundColor: '#fff', marginBottom: 12, ...shadowCard },
  cardContent: { padding: 16 },
  cardName: { fontSize: 16, fontFamily: OF.display, color: OC.text },
  cardMetaText: { fontSize: 13, fontFamily: OF.body, color: OC.textMuted },
  amenityChip: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.08)' : c.border },
  amenityText: { fontSize: 10, fontFamily: 'Urbanist-SemiBold', color: c.textSecondary },
  emptyState: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: 60, paddingHorizontal: 32 },
  emptyTitle: { fontSize: 16, fontFamily: OF.display, color: OC.text, textAlign: 'center', marginBottom: 6, marginTop: 12 },
  emptySubtitle: { fontSize: 14, fontFamily: 'Urbanist-Medium', color: c.textSecondary, textAlign: 'center' },
});
