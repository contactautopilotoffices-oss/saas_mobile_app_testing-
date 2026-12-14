import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendPushNotification } from "@/lib/notificationService";
import { getBookingDateTimeIST, isCreditExemptBooker } from "../_lib/bookingRules";

const BOOKING_ADMIN_ROLES = new Set(["property_admin", "org_super_admin", "org_admin"]);
const TECHNICAL_STAFF_ROLES = new Set(["staff", "mst"]);

function calculateDurationHours(startTime: string, endTime: string) {
  const [startHour, startMinute] = startTime.split(":").map(Number);
  const [endHour, endMinute] = endTime.split(":").map(Number);
  return (endHour * 60 + endMinute - startHour * 60 - startMinute) / 60;
}

async function canCancelBooking(userId: string, booking: any): Promise<{ allowed: boolean; error?: string }> {
  if (booking.user_id === userId) return { allowed: true };

  const admin = createAdminClient();
  const { data: profile } = await admin.from("users").select("is_master_admin").eq("id", userId).maybeSingle();
  if (profile?.is_master_admin) return { allowed: true };

  const { data: membership } = await admin
    .from("property_memberships")
    .select("role")
    .eq("user_id", userId)
    .eq("property_id", booking.property_id)
    .eq("is_active", true)
    .maybeSingle();
  if (!membership?.role) return { allowed: false, error: "Forbidden" };

  const role = String(membership.role).toLowerCase();
  if (BOOKING_ADMIN_ROLES.has(role)) return { allowed: true };
  if (TECHNICAL_STAFF_ROLES.has(role)) {
    const { data: skill } = await admin
      .from("mst_skills")
      .select("id")
      .eq("user_id", userId)
      .eq("skill_code", "technical")
      .maybeSingle();
    return skill ? { allowed: true } : { allowed: false, error: "Only technical staff or admins can cancel bookings" };
  }
  return { allowed: false, error: "Forbidden" };
}

// In-app/push part of web NotificationService.afterRoomCancelled (email/WhatsApp go through the DB outbox).
async function notifyPropertyAdminsOfCancellation(booking: any) {
  const admin = createAdminClient();
  const { data: members } = await admin
    .from("property_memberships")
    .select("user_id")
    .eq("property_id", booking.property_id)
    .in("role", ["property_admin"]);

  const recipients = Array.from(new Set((members ?? []).map((m: any) => String(m.user_id)).filter(Boolean)));
  if (recipients.length === 0) return;

  const bookerName = booking.users?.full_name || "A tenant";
  const roomName = booking.meeting_rooms?.name || "a meeting room";
  await sendPushNotification({
    userIds: recipients,
    propertyId: booking.property_id,
    organizationId: booking.organization_id ?? undefined,
    bookingId: booking.id,
    type: "ROOM_CANCELLED",
    title: "Room Booking Cancelled",
    message: `${bookerName} has cancelled the booking for "${roomName}" on ${booking.booking_date}.`,
    deepLink: `/property/${booking.property_id}/rooms`
  });
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));
    if (!id || (body.status && body.status !== "cancelled")) {
      return NextResponse.json({ error: "Only cancellation is supported via this endpoint" }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: booking, error: bookingError } = await admin
      .from("meeting_room_bookings")
      .select("*, meeting_rooms(name), users(full_name, email)")
      .eq("id", id)
      .single();

    if (bookingError || !booking) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 });
    }

    if (booking.status === "cancelled") {
      return NextResponse.json({ error: "Booking is already cancelled" }, { status: 400 });
    }

    const bookingStart = getBookingDateTimeIST(booking.booking_date, booking.start_time);
    if (isNaN(bookingStart.getTime()) || bookingStart <= new Date()) {
      return NextResponse.json({ error: "Cannot cancel a past or already started booking" }, { status: 400 });
    }

    // Speed (owner 2026-12-14: "cancel takes so much time"): the two checks are independent reads, so run
    // them together instead of one after the other.
    const [permission, bookerIsCreditExempt] = await Promise.all([
      canCancelBooking(auth.user.id, booking),
      isCreditExemptBooker(booking.user_id, booking.organization_id),
    ]);
    if (!permission.allowed) {
      return NextResponse.json({ error: permission.error || "Forbidden" }, { status: 403 });
    }

    const durationHours = calculateDurationHours(booking.start_time, booking.end_time);
    if (!bookerIsCreditExempt) {
      // Same RPC as web: locks the credit row and writes the 'refunded' credit log entry.
      const { error: refundError } = await admin.rpc("refund_meeting_room_credit", {
        p_property_id: booking.property_id,
        p_user_id: booking.user_id,
        p_company_id: booking.company_id,
        p_hours: durationHours,
        p_booking_id: id,
        p_performed_by: auth.user.id,
        p_notes: "Credit refund on booking cancellation"
      });
      if (refundError) {
        console.error("[saas-mobile-server] meeting-room-bookings/[id] credit refund RPC error:", refundError);
      }
    }

    // A status change (not a delete) fires the outbox trigger that sends the cancellation email/WhatsApp.
    const { data: updatedBooking, error: updateError } = await admin
      .from("meeting_room_bookings")
      .update({ status: "cancelled", updated_at: new Date().toISOString() })
      .eq("id", id)
      .select("*")
      .single();

    if (updateError || !updatedBooking) {
      return NextResponse.json({ error: "Failed to cancel booking" }, { status: 500 });
    }

    // Activity log after the reply, like the admin notification below: the person does not wait for it.
    const performedBy = auth.user.id;
    void (async () => {
      try {
        let organizationId = booking.organization_id as string | null | undefined;
        if (!organizationId) {
          const { data: property } = await admin
            .from("properties")
            .select("organization_id")
            .eq("id", booking.property_id)
            .maybeSingle();
          organizationId = property?.organization_id;
        }
        await admin.from("property_activities").insert({
          organization_id: organizationId,
          property_id: booking.property_id,
          created_by: performedBy,
          type: "booking_cancelled",
          status: "completed"
        });
      } catch (activityError) {
        console.error("[saas-mobile-server] meeting-room-bookings/[id] activity log failed:", activityError);
      }
    })();

    notifyPropertyAdminsOfCancellation(booking).catch((err) => {
      console.error("[saas-mobile-server] meeting-room-bookings/[id] notification error:", err);
    });

    return NextResponse.json({
      success: true,
      booking: updatedBooking,
      message: "Booking cancelled and credits refunded successfully"
    });
  } catch (error) {
    console.error("[saas-mobile-server] meeting-room-bookings/[id] PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
