import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendPushNotification } from "@/lib/notificationService";
import { canViewAllBookings, getBookingDateTimeIST, isCreditExemptBooker } from "./_lib/bookingRules";

function formatHours(hours: number): string {
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  if (h === 0) return `${m} minute${m !== 1 ? "s" : ""}`;
  if (m === 0) return `${h} hour${h !== 1 ? "s" : ""}`;
  return `${h} hour${h !== 1 ? "s" : ""} ${m} minute${m !== 1 ? "s" : ""}`;
}

// In-app/push part of web NotificationService.afterRoomBooked. Email and WhatsApp are sent by the
// meeting_room_bookings outbox trigger, so they are not sent from here.
async function notifyPropertyAdminsOfBooking(booking: any, organizationId: string | null | undefined) {
  const admin = createAdminClient();
  const [{ data: details }, { data: members }] = await Promise.all([
    admin
      .from("meeting_room_bookings")
      .select("meeting_rooms(name), users(full_name)")
      .eq("id", booking.id)
      .maybeSingle(),
    admin
      .from("property_memberships")
      .select("user_id")
      .eq("property_id", booking.property_id)
      .in("role", ["property_admin"])
  ]);

  const recipients = Array.from(new Set((members ?? []).map((m: any) => String(m.user_id)).filter(Boolean)));
  if (recipients.length === 0) return;

  const bookerName = (details as any)?.users?.full_name || "A tenant";
  const roomName = (details as any)?.meeting_rooms?.name || "a meeting room";
  await sendPushNotification({
    userIds: recipients,
    propertyId: booking.property_id,
    organizationId: organizationId ?? undefined,
    bookingId: booking.id,
    type: "ROOM_BOOKED",
    title: "New Room Booking",
    message: `${bookerName} has booked "${roomName}" for ${booking.booking_date} (${booking.start_time} - ${booking.end_time}).`,
    deepLink: `/property/${booking.property_id}/rooms`
  });
}

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const searchParams = request.nextUrl.searchParams;
    const propertyId = searchParams.get("propertyId");
    const tenantId = searchParams.get("tenantId");
    const status = searchParams.get("status");

    if (!propertyId || propertyId === 'undefined' || propertyId === 'null') {
      return NextResponse.json({ error: 'propertyId is required' }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // scope=company (owner 2026-12-08, mobile only; web has no tenant view of this): the bookings of the caller's own
    // company at this property, so colleagues can see who has a room and what the shared credits went on. Read-only and
    // narrow: only the caller's own company, booking times and booker names, never other companies' bookings or
    // colleagues' guest emails and notes.
    if (searchParams.get("scope") === "company") {
      const admin = createAdminClient();
      const { data: memberships, error: memberError } = await admin
        .from("company_members")
        .select("company_id, company:companies(id, name, property_id)")
        .eq("user_id", auth.user.id);
      if (memberError) {
        return NextResponse.json({ error: "Failed to fetch bookings" }, { status: 500 });
      }
      const mine: any = (memberships ?? []).find((m: any) => m.company?.property_id === propertyId);
      if (!mine) return NextResponse.json({ bookings: [], company: null });

      const { data: members } = await admin.from("company_members").select("user_id").eq("company_id", mine.company_id);
      const ids = Array.from(new Set((members ?? []).map((m: any) => String(m.user_id)).filter(Boolean)));
      const uuid = /^[0-9a-f-]{36}$/i;
      const safeIds = ids.filter((id) => uuid.test(id));
      const orFilter = [`company_id.eq.${mine.company_id}`, safeIds.length ? `user_id.in.(${safeIds.join(",")})` : ""]
        .filter(Boolean)
        .join(",");

      const { data, error } = await admin
        .from("meeting_room_bookings")
        .select(
          "id, meeting_room_id, user_id, company_id, booking_date, start_time, end_time, status, created_at, meeting_room:meeting_rooms(name, photo_url, location), tenant:users!user_id(full_name)"
        )
        .eq("property_id", propertyId)
        .or(orFilter)
        .order("booking_date", { ascending: false })
        .limit(300);
      if (error) {
        return NextResponse.json({ error: "Failed to fetch bookings" }, { status: 500 });
      }
      return NextResponse.json({
        bookings: (data ?? []).map((b: any) => ({ ...b, tenant: b.tenant || { full_name: "Colleague" } })),
        company: { id: mine.company.id, name: mine.company.name },
      });
    }

    // Same rule as web: only property admins, ops super admins, org super admins and master admins
    // see every booking. Everyone else gets their own bookings, whatever tenantId they ask for.
    const canViewAll = await canViewAllBookings(auth.user.id, propertyId);

    const admin = createAdminClient();
    let query = admin
      .from("meeting_room_bookings")
      .select("*, meeting_room:meeting_rooms(name, photo_url, location), tenant:users!user_id(full_name, email)")
      .eq("property_id", propertyId)
      .order("created_at", { ascending: false });

    if (!canViewAll) query = query.eq("user_id", auth.user.id);
    else if (tenantId) query = query.eq("user_id", tenantId);
    if (status) query = query.eq("status", status);

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ error: "Failed to fetch bookings" }, { status: 500 });
    }

    const bookings = (data ?? []).map((b: any) => ({
      ...b,
      tenant: b.tenant || { full_name: "User", email: "" }
    }));

    return NextResponse.json({ bookings, canViewAll });
  } catch (error) {
    console.error("[saas-mobile-server] meeting-room-bookings GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const meetingRoomId = body.meetingRoomId;
    const propertyId = body.propertyId;
    const date = body.date;
    const startTime = body.startTime;
    const endTime = body.endTime;
    const comment = body.comment || null;
    const attendeeEmail = typeof body.attendeeEmail === "string" ? body.attendeeEmail.trim() || null : null;
    // Admin booking on behalf of a client company (web meeting-room-bookings POST companyId)
    const requestedCompanyId = typeof body.companyId === "string" && body.companyId.trim() ? body.companyId.trim() : null;

    if (!meetingRoomId || !propertyId || !date || !startTime || !endTime) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Booking date/time are IST wall-clock values; compare in IST like web.
    const cleanDate = String(date).split("T")[0];
    const bookingDateTime = getBookingDateTimeIST(cleanDate, startTime);
    if (isNaN(bookingDateTime.getTime()) || bookingDateTime < new Date()) {
      return NextResponse.json({ error: "Cannot book for a past date/time" }, { status: 400 });
    }

    const [startHour, startMinute] = startTime.split(":").map(Number);
    const [endHour, endMinute] = endTime.split(":").map(Number);
    const durationHours = (endHour * 60 + endMinute - startHour * 60 - startMinute) / 60;

    if (durationHours <= 0) {
      return NextResponse.json({ error: "Invalid booking duration" }, { status: 400 });
    }

    const admin = createAdminClient();

    const { data: property } = await admin.from("properties").select("organization_id, name").eq("id", propertyId).maybeSingle();

    // HR and CRM users book for free, so they never touch a credit record (no deduction, no refund on cancel).
    const creditExempt = await isCreditExemptBooker(auth.user.id, property?.organization_id);

    const { data: companyMember } = await admin
      .from("company_members")
      .select("company_id")
      .eq("user_id", auth.user.id)
      .maybeSingle();

    // Web (PR #164 / 0dfcf14c): only people who see every booking at the property (property /
    // org admins) may attach a client company; that company's credits are then charged. Anyone
    // else books as their own company membership, never an arbitrary company from the request.
    const isAdminBooker = requestedCompanyId ? await canViewAllBookings(auth.user.id, propertyId) : false;
    const effectiveCompanyId: string | null =
      isAdminBooker && requestedCompanyId ? requestedCompanyId : companyMember?.company_id || null;

    let credit: { id: string; remaining_hours: number | null; company_id: string | null; user_id: string | null } | null = null;
    if (effectiveCompanyId) {
      // Web: a company booking always checks that company's credits
      const { data } = await admin
        .from("meeting_room_credits")
        .select("id, remaining_hours, company_id, user_id")
        .eq("property_id", propertyId)
        .eq("company_id", effectiveCompanyId)
        .maybeSingle();
      credit = data;
    } else if (!creditExempt) {
      const { data } = await admin
        .from("meeting_room_credits")
        .select("id, remaining_hours, company_id, user_id")
        .eq("property_id", propertyId)
        .eq("user_id", auth.user.id)
        .maybeSingle();
      credit = data;
    }

    // Only enforce credits if a record exists (users without a record can still book), like web.
    if (credit) {
      const remaining = Number(credit.remaining_hours ?? 0);
      if (remaining < durationHours) {
        return NextResponse.json(
          {
            error: `Insufficient ${credit.company_id ? "company " : ""}meeting room credits. You need ${formatHours(durationHours)} but only have ${formatHours(remaining)} remaining.`
          },
          { status: 402 }
        );
      }
    }

    const { data: overlaps, error: overlapError } = await admin
      .from("meeting_room_bookings")
      .select("id")
      .eq("meeting_room_id", meetingRoomId)
      .eq("booking_date", cleanDate)
      .eq("status", "confirmed")
      .lt("start_time", endTime)
      .gt("end_time", startTime);

    if (overlapError) {
      return NextResponse.json({ error: "Failed to validate availability" }, { status: 500 });
    }

    if (overlaps?.length) {
      return NextResponse.json({ error: "Room is already booked for this time slot" }, { status: 409 });
    }

    const insertPayload: Record<string, any> = {
      meeting_room_id: meetingRoomId,
      property_id: propertyId,
      organization_id: property?.organization_id || null,
      user_id: auth.user.id,
      company_id: effectiveCompanyId, // the chosen client company for admin bookings
      booking_date: cleanDate,
      start_time: startTime,
      end_time: endTime,
      comment,
      attendee_email: attendeeEmail,
      status: "confirmed"
    };

    let bookingResult = await admin.from("meeting_room_bookings").insert(insertPayload).select("*").single();

    // Same graceful fallback as web if the attendee_email column is not present yet.
    if (
      bookingResult.error &&
      (bookingResult.error.message?.includes("attendee_email") || bookingResult.error.code === "PGRST204" || bookingResult.error.code === "42703")
    ) {
      console.warn("[saas-mobile-server] attendee_email column missing, retrying booking insert without it");
      delete insertPayload.attendee_email;
      bookingResult = await admin.from("meeting_room_bookings").insert(insertPayload).select("*").single();
    }

    const { data: booking, error: insertError } = bookingResult;
    if (insertError || !booking) {
      return NextResponse.json({ error: "Failed to create booking" }, { status: 500 });
    }

    if (credit) {
      const { data: deductionResult, error: deductionError } = await admin.rpc("deduct_meeting_room_credit", {
        p_credit_id: credit.id,
        p_hours: durationHours,
        p_booking_id: booking.id,
        p_user_id: auth.user.id,
        p_notes: `Booking deduction (${credit.company_id ? "Company" : "Individual"}): ${durationHours}h`
      });

      if (deductionError || !deductionResult) {
        await admin.from("meeting_room_bookings").delete().eq("id", booking.id);
        return NextResponse.json({ error: "Failed to deduct meeting room credits" }, { status: 402 });
      }
    }

    notifyPropertyAdminsOfBooking(booking, property?.organization_id).catch((err) => {
      console.error("[saas-mobile-server] meeting-room-bookings POST notification error:", err);
    });

    return NextResponse.json({ success: true, booking }, { status: 201 });
  } catch (error) {
    console.error("[saas-mobile-server] meeting-room-bookings POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
