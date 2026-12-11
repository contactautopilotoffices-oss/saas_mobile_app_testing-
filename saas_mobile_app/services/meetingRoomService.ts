import { serverApi } from '@/lib/serverApi';
import { getCurrentUserId } from '@/utils/api/mobileApi';

// serverApi surfaces non-2xx responses as "Server error <status>: <body>"; pull out the route's `error` text.
function routeErrorMessage(error: { message: string }): string {
  const match = /^Server error \d+: ([\s\S]*)$/.exec(error.message);
  if (match) {
    try {
      const body = JSON.parse(match[1]);
      if (body?.error) return String(body.error);
    } catch {
      // body was not JSON; fall through to the raw message
    }
  }
  return error.message;
}

// ---------------------------------------------------------------------------
// Types (aligned with mobileApi.ts for drop-in replacement)
// ---------------------------------------------------------------------------

export interface MeetingRoom {
  id: string;
  property_id: string;
  name: string;
  photo_url?: string;
  location?: string;
  capacity: number;
  size?: number;
  amenities?: string[];
  status: string;
  hourly_rate?: number | null;
  created_by?: string;
  created_at: string;
}

export interface MeetingRoomBooking {
  id: string;
  meeting_room_id: string;
  property_id: string;
  user_id: string;
  booking_date: string;
  start_time: string;
  end_time: string;
  status: string;
  hourly_rate?: number | null;
  comment?: string | null;
  attendee_email?: string | null;
  company_id?: string;
  organization_id?: string;
  created_at: string;
  meeting_room?: { name: string; photo_url?: string; location?: string };
  tenant?: { full_name: string; email: string };
}

export interface MeetingRoomCredit {
  id: string;
  property_id: string;
  user_id?: string;
  company_id?: string;
  assigned_by?: string;
  monthly_hours: number;
  remaining_hours: number;
  last_reset_at: string;
  next_reset_at: string;
  created_at: string;
  updated_at: string;
}

// ---------------------------------------------------------------------------
// Meeting Room Service — routes through saas_mobile_server
// ---------------------------------------------------------------------------

export async function getMeetingRooms(propertyId: string, status?: string): Promise<{ rooms?: MeetingRoom[]; error?: string }> {
  try {
    const filters: any[] = [
      { op: 'eq', column: 'property_id', value: propertyId },
    ];
    if (status) filters.push({ op: 'eq', column: 'status', value: status });

    const { data, error } = await serverApi.query<MeetingRoom[]>({
      table: 'meeting_rooms',
      action: 'select',
      select: '*',
      filters,
      orders: [{ column: 'created_at', ascending: false }],
    });

    if (error) throw new Error(error.message);
    return { rooms: (data ?? []) as MeetingRoom[] };
  } catch (err: any) {
    return { error: err.message };
  }
}

export async function getMeetingRoomBookings(propertyId: string, status?: string, userId?: string): Promise<{ bookings?: MeetingRoomBooking[]; canViewAll?: boolean; error?: string }> {
  try {
    // The route applies web's visibility rule: only property/ops/org super admins and master admins get
    // every booking; everyone else gets only their own. userId narrows an admin's list to one user.
    const params = new URLSearchParams({ propertyId });
    if (status) params.set('status', status);
    if (userId) params.set('tenantId', userId);

    const { data, error } = await serverApi.get<{ bookings?: MeetingRoomBooking[]; canViewAll?: boolean }>(
      `/api/meeting-room-bookings?${params.toString()}`
    );

    if (error) throw new Error(routeErrorMessage(error));
    return { bookings: (data?.bookings ?? []) as MeetingRoomBooking[], canViewAll: !!data?.canViewAll };
  } catch (err: any) {
    return { error: err.message };
  }
}

/** The caller's own company's bookings at this property (mobile server scope=company). company null = not in a company. */
export async function getCompanyRoomBookingsApi(
  propertyId: string
): Promise<{ bookings?: MeetingRoomBooking[]; company?: { id: string; name: string } | null; error?: string }> {
  try {
    const params = new URLSearchParams({ propertyId, scope: 'company' });
    const { data, error } = await serverApi.get<{ bookings?: MeetingRoomBooking[]; company?: { id: string; name: string } | null }>(
      `/api/meeting-room-bookings?${params.toString()}`
    );
    if (error) throw new Error(routeErrorMessage(error));
    return { bookings: (data?.bookings ?? []) as MeetingRoomBooking[], company: data?.company ?? null };
  } catch (err: any) {
    return { error: err.message };
  }
}

export async function getMeetingRoomBookingsByDate(propertyId: string, date: string): Promise<{ bookings?: MeetingRoomBooking[]; error?: string }> {
  try {
    // Availability only: the route returns each active room with its confirmed bookings' times (no booker data), like web.
    const params = new URLSearchParams({ propertyId, date });
    const { data, error } = await serverApi.get<{ rooms?: Array<{ id: string; bookings?: any[] }> }>(
      `/api/meeting-rooms/available?${params.toString()}`
    );

    if (error) throw new Error(routeErrorMessage(error));
    const bookings = (data?.rooms ?? []).flatMap((room) =>
      (room.bookings ?? []).map((b: any) => ({ ...b, meeting_room_id: b.meeting_room_id ?? room.id }))
    );
    return { bookings: bookings as MeetingRoomBooking[] };
  } catch (err: any) {
    return { error: err.message };
  }
}

export interface MeetingRoomSlot {
  id: string;
  start_time: string;
  end_time: string;
}

export async function getMeetingRoomSlotsApi(): Promise<{ slots?: MeetingRoomSlot[]; error?: string }> {
  try {
    // Same route as web (GET /api/meeting-room-slots), ordered by start time.
    const { data, error } = await serverApi.get<{ slots?: MeetingRoomSlot[] }>('/api/meeting-room-slots');

    if (error) throw new Error(routeErrorMessage(error));
    return { slots: (data?.slots ?? []) as MeetingRoomSlot[] };
  } catch (err: any) {
    return { error: err.message };
  }
}

export async function getMeetingRoomCredits(propertyId: string): Promise<{ credit?: MeetingRoomCredit | null; company?: any | null; error?: string }> {
  try {
    const userId = await getCurrentUserId();

    let creditData: MeetingRoomCredit | null = null;
    let companyData: any | null = null;

    if (userId) {
      // Check if user belongs to a company
      const { data: companyMember, error: memberError } = await serverApi.query<any>({
        table: 'company_members',
        action: 'select',
        select: 'company_id',
        filters: [{ op: 'eq', column: 'user_id', value: userId }],
        maybeSingle: true,
      });
      // A failed lookup (network / aborted) must not fall back to the personal credit row: that showed a
      // company member the wrong hours. Only "no single row" (PGRST116) means no company, like web.
      if (memberError && (memberError as any).code !== 'PGRST116') throw new Error(memberError.message || 'Could not load company');

      const filters: any[] = [
        { op: 'eq', column: 'property_id', value: propertyId },
      ];

      if (companyMember?.company_id) {
        filters.push({ op: 'eq', column: 'company_id', value: companyMember.company_id });
      } else {
        filters.push({ op: 'eq', column: 'user_id', value: userId });
      }

      const { data: credit } = await serverApi.query<MeetingRoomCredit>({
        table: 'meeting_room_credits',
        action: 'select',
        select: '*',
        filters,
        maybeSingle: true,
      });

      if (credit) {
        creditData = credit as MeetingRoomCredit;

        // Fetch associated company if credit has company_id
        if ((credit as any).company_id) {
          const { data: company } = await serverApi.query<any>({
            table: 'companies',
            action: 'select',
            select: '*',
            filters: [{ op: 'eq', column: 'id', value: (credit as any).company_id }],
            maybeSingle: true,
          });
          companyData = company ?? null;
        }
      }
    }

    return { credit: creditData, company: companyData };
  } catch (err: any) {
    return { error: err.message };
  }
}

export interface CreateBookingInput {
  meetingRoomId: string;
  propertyId: string;
  date: string;
  startTime: string;
  endTime: string;
  comment?: string;
  attendeeEmail?: string;
  /** Admin only: book for this client company (server ignores it for non-admins). */
  companyId?: string;
}

export async function createMeetingRoomBooking(input: CreateBookingInput): Promise<{ success?: boolean; booking?: MeetingRoomBooking; error?: string }> {
  try {
    const userId = await getCurrentUserId();
    if (!userId) throw new Error('Not authenticated');

    const result = await serverApi.post<any>('/api/meeting-room-bookings', {
      meetingRoomId: input.meetingRoomId,
      propertyId: input.propertyId,
      date: input.date,
      startTime: input.startTime,
      endTime: input.endTime,
      comment: input.comment,
      attendeeEmail: input.attendeeEmail?.trim() || undefined,
      companyId: input.companyId || undefined,
    });

    if (result.error) throw new Error(routeErrorMessage(result.error));
    return { success: true, booking: result.data?.booking || result.data };
  } catch (err: any) {
    return { error: err.message };
  }
}

export async function cancelMeetingRoomBookingApi(bookingId: string): Promise<{ success?: boolean; error?: string }> {
  try {
    // Route refunds credits, logs the activity and notifies property admins, like web.
    const { error } = await serverApi.patch(`/api/meeting-room-bookings/${bookingId}`, { status: 'cancelled' });

    if (error) throw new Error(routeErrorMessage(error));
    return { success: true };
  } catch (err: any) {
    return { error: err.message };
  }
}

export interface CreateMeetingRoomInput {
  name: string;
  propertyId: string;
  location?: string;
  capacity: number;
  size?: number;
  amenities?: string[];
  photo_url?: string;
  status?: string;
  /** Price per hour (web meeting_rooms.hourly_rate); null clears it on update. */
  hourly_rate?: number | null;
}

export async function createMeetingRoomApi(input: CreateMeetingRoomInput): Promise<{ success?: boolean; room?: MeetingRoom; error?: string }> {
  try {
    const { data, error } = await serverApi.post<{ room?: MeetingRoom }>('/api/meeting-rooms', {
      name: input.name,
      propertyId: input.propertyId,
      location: input.location ?? null,
      capacity: input.capacity,
      size: input.size ?? null,
      amenities: input.amenities ?? [],
      photo_url: input.photo_url ?? null,
      status: input.status ?? 'active',
      // Web: only sent when set, so creating rooms works before the hourly_rate migration
      ...(input.hourly_rate !== undefined && input.hourly_rate !== null ? { hourly_rate: input.hourly_rate } : {}),
    });

    if (error) throw new Error(routeErrorMessage(error));
    return { success: true, room: data?.room as MeetingRoom };
  } catch (err: any) {
    return { error: err.message };
  }
}

export async function updateMeetingRoomApi(id: string, input: Partial<CreateMeetingRoomInput>): Promise<{ success?: boolean; room?: MeetingRoom; error?: string }> {
  try {
    const updatePayload: Record<string, any> = {};
    if (input.name !== undefined) updatePayload.name = input.name;
    if (input.location !== undefined) updatePayload.location = input.location;
    if (input.capacity !== undefined) updatePayload.capacity = input.capacity;
    if (input.size !== undefined) updatePayload.size = input.size;
    if (input.amenities !== undefined) updatePayload.amenities = input.amenities;
    if (input.photo_url !== undefined) updatePayload.photo_url = input.photo_url;
    if (input.status !== undefined) updatePayload.status = input.status;
    if (input.propertyId !== undefined) updatePayload.propertyId = input.propertyId;
    if (input.hourly_rate !== undefined) updatePayload.hourly_rate = input.hourly_rate;

    const { data, error } = await serverApi.patch<{ room?: MeetingRoom }>(`/api/meeting-rooms/${id}`, updatePayload);

    if (error) throw new Error(routeErrorMessage(error));
    return { success: true, room: data?.room as MeetingRoom };
  } catch (err: any) {
    return { error: err.message };
  }
}

export async function deleteMeetingRoomApi(id: string): Promise<{ success?: boolean; error?: string }> {
  try {
    // Soft delete: the route sets status to 'inactive'.
    const { error } = await serverApi.delete(`/api/meeting-rooms/${id}`);

    if (error) throw new Error(routeErrorMessage(error));
    return { success: true };
  } catch (err: any) {
    return { error: err.message };
  }
}

export async function uploadMeetingRoomPhoto(photoUri: string): Promise<{ success?: boolean; url?: string; error?: string }> {
  try {
    const filename = photoUri.split('/').pop() || 'photo.jpg';
    const match = /\.(\w+)$/.exec(filename);
    const ext = match ? match[1] : 'jpg';
    const type = `image/${ext}`;

    const fileRes = await fetch(photoUri);
    const blob = await fileRes.blob();
    // Same layout as web /api/meeting-rooms/photos: <userId>/<timestamp>.<ext>. The upload
    // route only accepts meeting-rooms paths under the caller's own user id.
    const userId = await getCurrentUserId();
    if (!userId) throw new Error('Not signed in');
    const path = `${userId}/${Date.now()}.${ext}`;

    const { error: uploadError } = await serverApi.uploadFile('meeting-rooms', path, blob, type);

    if (uploadError) throw new Error(uploadError.message);

    const { data: urlData } = await serverApi.getPublicUrl('meeting-rooms', path);

    return { success: true, url: urlData?.publicUrl ?? '' };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

// ---------------------------------------------------------------------------
// Additional admin helpers
// ---------------------------------------------------------------------------

export async function updateMeetingRoomCreditsApi(payload: any): Promise<{ success?: boolean; credit?: any; error?: string }> {
  try {
    // Route keeps quota/balance consistent, resets the cycle and writes meeting_room_credit_log, like web.
    const { data, error } = await serverApi.post<{ credit?: any }>('/api/meeting-room-credits', {
      propertyId: payload.propertyId ?? payload.property_id,
      userId: payload.userId ?? payload.user_id,
      companyId: payload.companyId ?? payload.company_id,
      monthlyHours: payload.monthlyHours ?? payload.monthly_hours,
      remainingHours: payload.remainingHours ?? payload.remaining_hours,
    });

    if (error) throw new Error(routeErrorMessage(error));
    return { success: true, credit: data?.credit ?? null };
  } catch (err: any) {
    return { error: err.message };
  }
}

export async function getCompaniesWithCreditsApi(propertyId: string): Promise<{ companies?: any[]; error?: string }> {
  try {
    // Route joins each company's credits and members (web CompanyKanban reads the same shape).
    const { data, error } = await serverApi.get<{ companies?: any[] }>(
      `/api/companies?propertyId=${encodeURIComponent(propertyId)}`
    );

    if (error) throw new Error(routeErrorMessage(error));
    const companies = [...(data?.companies ?? [])].sort((a: any, b: any) =>
      String(a?.name ?? '').localeCompare(String(b?.name ?? ''))
    );
    return { companies };
  } catch (err: any) {
    return { error: err.message };
  }
}

// ---------------------------------------------------------------------------
// Predefined slots (web AdminSlotManager)
// ---------------------------------------------------------------------------

/** Times are "HH:MM" or "HH:MM:SS"; the route stores "HH:MM:SS". */
export async function createMeetingRoomSlotApi(startTime: string, endTime: string): Promise<{ success?: boolean; slot?: MeetingRoomSlot; error?: string }> {
  try {
    const { data, error } = await serverApi.post<{ slot?: MeetingRoomSlot }>('/api/meeting-room-slots', {
      start_time: startTime,
      end_time: endTime,
    });
    if (error) throw new Error(routeErrorMessage(error));
    return { success: true, slot: data?.slot };
  } catch (err: any) {
    return { error: err.message };
  }
}

export async function updateMeetingRoomSlotApi(id: string, startTime: string, endTime: string): Promise<{ success?: boolean; slot?: MeetingRoomSlot; error?: string }> {
  try {
    const { data, error } = await serverApi.patch<{ slot?: MeetingRoomSlot }>(`/api/meeting-room-slots/${id}`, {
      start_time: startTime,
      end_time: endTime,
    });
    if (error) throw new Error(routeErrorMessage(error));
    return { success: true, slot: data?.slot };
  } catch (err: any) {
    return { error: err.message };
  }
}

export async function deleteMeetingRoomSlotApi(id: string): Promise<{ success?: boolean; error?: string }> {
  try {
    const { error } = await serverApi.delete(`/api/meeting-room-slots/${id}`);
    if (error) throw new Error(routeErrorMessage(error));
    return { success: true };
  } catch (err: any) {
    return { error: err.message };
  }
}

// ---------------------------------------------------------------------------
// Credits: admin list, tenants, history, refill requests (web AdminCreditsPanel / TenantRoomBooking)
// ---------------------------------------------------------------------------

export interface PropertyTenant {
  id: string;
  full_name: string;
  email: string;
  user_photo_url?: string | null;
}

export interface AdminCreditRecord extends MeetingRoomCredit {
  tenant?: { id: string; full_name: string; email: string } | null;
  company?: { id: string; name: string; logo_url?: string | null } | null;
  assigned_by_user?: { full_name: string } | null;
}

export interface RefillRequest {
  id: string;
  property_id: string;
  user_id: string;
  requested_hours?: number;
  reason: string | null;
  admin_note: string | null;
  status: string;
  hourly_rate?: number | null;
  created_at: string;
  reviewed_at: string | null;
  tenant?: { id: string; full_name: string; email: string } | null;
  reviewer?: { full_name: string } | null;
}

export interface CreditLogEntry {
  id: string;
  action: string;
  hours_changed: number;
  hours_after: number;
  created_at: string;
  notes: string | null;
  performed_by_user: { full_name: string } | null;
  user_id?: string;
  booking_id?: string | null;
  /** The booking a deduction / refund came from (mobile server only). */
  booking?: {
    id: string;
    booking_date: string;
    start_time: string;
    end_time: string;
    status?: string;
    meeting_room?: { name: string } | null;
    tenant?: { full_name: string } | null;
  } | null;
}

export interface BookableProperty {
  id: string;
  name: string;
  room_count: number;
}

/** HR, CRM, IT, Design and Tech org roles book rooms for free across the org's properties (web creditFreeRoles.ts;
 *  'tech' added by web 6e828548 for the Tech console's Meeting Room tab). */
export const CREDIT_FREE_BOOKING_ROLES = ['hr', 'hr_head', 'hr_manager', 'hr_ops', 'bd_rep', 'bd_admin', 'bd_super_admin', 'it', 'design', 'tech'];

export function isCreditFreeBookingRole(role?: string | null): boolean {
  return !!role && CREDIT_FREE_BOOKING_ROLES.includes(String(role).toLowerCase());
}

/** Admin view of every credit record (tenant and company) for a property. */
export async function getAdminMeetingRoomCreditsApi(propertyId: string): Promise<{ credits?: AdminCreditRecord[]; error?: string }> {
  try {
    const { data, error } = await serverApi.get<{ credits?: AdminCreditRecord[] }>(
      `/api/meeting-room-credits?propertyId=${encodeURIComponent(propertyId)}`
    );
    if (error) throw new Error(routeErrorMessage(error));
    return { credits: data?.credits ?? [] };
  } catch (err: any) {
    return { error: err.message };
  }
}

export async function getPropertyTenantsApi(propertyId: string): Promise<{ tenants?: PropertyTenant[]; error?: string }> {
  try {
    const { data, error } = await serverApi.get<{ tenants?: PropertyTenant[] }>(
      `/api/meeting-room-credits/tenants?propertyId=${encodeURIComponent(propertyId)}`
    );
    if (error) throw new Error(routeErrorMessage(error));
    return { tenants: data?.tenants ?? [] };
  } catch (err: any) {
    return { error: err.message };
  }
}

export async function getCreditHistoryApi(params: { propertyId: string; companyId?: string; userId?: string }): Promise<{ logs?: CreditLogEntry[]; error?: string }> {
  try {
    const qs = new URLSearchParams({ propertyId: params.propertyId });
    if (params.companyId) qs.set('companyId', params.companyId);
    else if (params.userId) qs.set('userId', params.userId);
    const { data, error } = await serverApi.get<{ logs?: CreditLogEntry[] }>(`/api/meeting-room-credits/history?${qs.toString()}`);
    if (error) throw new Error(routeErrorMessage(error));
    return { logs: data?.logs ?? [] };
  } catch (err: any) {
    return { error: err.message };
  }
}

/** Admins get every request for the property; everyone else only their own. */
export async function getRefillRequestsApi(propertyId: string, status?: 'pending' | 'approved' | 'rejected'): Promise<{ requests?: RefillRequest[]; error?: string }> {
  try {
    const qs = new URLSearchParams({ propertyId });
    if (status) qs.set('status', status);
    const { data, error } = await serverApi.get<{ requests?: RefillRequest[] }>(`/api/meeting-room-credits/refill-requests?${qs.toString()}`);
    if (error) throw new Error(routeErrorMessage(error));
    return { requests: data?.requests ?? [] };
  } catch (err: any) {
    return { error: err.message };
  }
}

export async function createRefillRequestApi(propertyId: string, reason?: string): Promise<{ success?: boolean; request?: RefillRequest; error?: string }> {
  try {
    const { data, error } = await serverApi.post<{ request?: RefillRequest }>('/api/meeting-room-credits/refill-requests', {
      propertyId,
      reason: reason?.trim() || undefined,
    });
    if (error) throw new Error(routeErrorMessage(error));
    return { success: true, request: data?.request };
  } catch (err: any) {
    return { error: err.message };
  }
}

export async function reviewRefillRequestApi(
  requestId: string,
  action: 'approve' | 'reject',
  hours?: number,
  adminNote?: string
): Promise<{ success?: boolean; error?: string }> {
  try {
    const { error } = await serverApi.patch(`/api/meeting-room-credits/refill-requests/${requestId}`, {
      action,
      hours: hours && hours > 0 ? hours : undefined,
      adminNote: adminNote?.trim() || undefined,
    });
    if (error) throw new Error(routeErrorMessage(error));
    return { success: true };
  } catch (err: any) {
    return { error: err.message };
  }
}

/** HR/CRM only: `forbidden` is true when the caller is not a credit-free booker in the org (route answers 403). */
export async function getBookablePropertiesApi(orgId: string): Promise<{ properties?: BookableProperty[]; forbidden?: boolean; error?: string }> {
  try {
    const { data, error } = await serverApi.get<{ properties?: BookableProperty[] }>(
      `/api/meeting-rooms/bookable-properties?orgId=${encodeURIComponent(orgId)}`
    );
    if (error) {
      if (/^Server error 403/.test(error.message)) return { forbidden: true, properties: [] };
      throw new Error(routeErrorMessage(error));
    }
    return { properties: data?.properties ?? [] };
  } catch (err: any) {
    return { error: err.message };
  }
}


/** One row of the web revenue report (server app/api/meeting-rooms/_lib/revenue.ts). */
export interface MeetingRoomRevenueRoom {
  roomId: string;
  roomName: string;
  hourlyRate: number;
  rateSet: boolean;
  bookingCount: number;
  bookedHours: number;
  creditHours: number;
  exceededHours: number;
  internalHours: number;
  creditValue: number;
  exceededRevenue: number;
  totalValue: number;
}

export interface MeetingRoomRevenueClient {
  key: string;
  category: 'client' | 'internal';
  type: 'company' | 'individual';
  name: string;
  hasCreditPlan: boolean;
  monthlyCreditHours: number;
  bookingCount: number;
  bookedHours: number;
  creditHours: number;
  exceededHours: number;
  internalHours: number;
  unusedCreditHours: number;
  creditValue: number;
  exceededRevenue: number;
  totalValue: number;
  /** Booking lines behind this row (web ClientBookings). */
  bookings?: MeetingRoomRevenueBookingLine[];
}

export interface MeetingRoomRevenueBookingLine {
  bookingId: string;
  date: string;
  startTime: string;
  endTime: string;
  roomId: string;
  roomName: string;
  bookedBy: string;
  comment: string | null;
  clientMatchedFromNote?: boolean;
  hours: number;
  hourlyRate: number;
  creditHours: number;
  exceededHours: number;
  creditValue: number;
  exceededRevenue: number;
  totalValue: number;
}

export type MeetingRoomRevenueView = 'clients' | 'internal' | 'all';

/**
 * GET /api/meeting-rooms/revenue — port of web buildRevenueReport: credit (free) hours from
 * the client's monthly credits first, then billable exceeded hours at each room's rate;
 * internal bookings are never revenue.
 */
export interface MeetingRoomRevenueSummary {
  propertyId: string;
  month: string;
  view: 'clients' | 'internal' | 'all';
  rateColumnMissing?: boolean;
  summary: {
    totalBookings: number;
    totalHours: number;
    creditHours: number;
    exceededHours: number;
    internalHours: number;
    billableRevenue: number;
    creditValue: number;
    totalValue: number;
    roomsCount: number;
  };
  /** Web RevenueReport totals for the chosen view. */
  totals?: {
    bookingCount: number;
    bookedHours: number;
    creditHours: number;
    exceededHours: number;
    internalHours: number;
    creditValue: number;
    exceededRevenue: number;
    totalValue: number;
  };
  internal?: { bookingCount: number; hours: number; bookings: MeetingRoomRevenueBookingLine[] };
  clients: MeetingRoomRevenueClient[];
  rooms: MeetingRoomRevenueRoom[];
  roomsWithoutRate: string[];
}

export async function getMeetingRoomRevenueApi(
  propertyId: string,
  month?: string,
  view: MeetingRoomRevenueView = 'clients'
): Promise<{ data?: MeetingRoomRevenueSummary; error?: string }> {
  try {
    const qs = new URLSearchParams({ propertyId, view });
    if (month) qs.set('month', month);
    const { data, error } = await serverApi.get<MeetingRoomRevenueSummary>(
      `/api/meeting-rooms/revenue?${qs.toString()}`
    );
    if (error) throw new Error(routeErrorMessage(error));
    return { data: (data as any)?.data || data };
  } catch (err: any) {
    return { error: err.message };
  }
}
