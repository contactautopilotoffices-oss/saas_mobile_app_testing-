import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAnonClient } from "@/lib/supabase/client";
import { canManageMeetingRoomSlots, normaliseSlotTime } from "./_lib/slotRules";

/**
 * GET /api/meeting-room-slots
 * Predefined meeting room slots (same as saas_one: any signed-in user, read through the caller's own client).
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user || !auth.token) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const supabase = createAnonClient(auth.token);
    const { data, error } = await supabase
      .from("meeting_room_slots")
      .select("*")
      .order("start_time", { ascending: true });

    if (error) {
      console.error("[saas-mobile-server] meeting-room-slots GET error:", error);
      return NextResponse.json({ error: "Failed to fetch slots" }, { status: 500 });
    }

    return NextResponse.json({ slots: data ?? [] });
  } catch (error) {
    console.error("[saas-mobile-server] meeting-room-slots GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * POST /api/meeting-room-slots
 * Create a slot. Same permission rule as web; the insert runs through the caller's own client so
 * the table's RLS applies exactly as it does on web.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user || !auth.token) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    if (!body?.start_time || !body?.end_time) {
      return NextResponse.json({ error: "Missing required fields: start_time, end_time" }, { status: 400 });
    }

    const startTime = normaliseSlotTime(body.start_time);
    const endTime = normaliseSlotTime(body.end_time);
    if (!startTime || !endTime || endTime <= startTime) {
      return NextResponse.json({ error: "End time must be after start time" }, { status: 400 });
    }

    if (!(await canManageMeetingRoomSlots(auth.user.id))) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions" }, { status: 403 });
    }

    const supabase = createAnonClient(auth.token);
    const { data: slot, error } = await supabase
      .from("meeting_room_slots")
      .insert({ start_time: startTime, end_time: endTime })
      .select("*")
      .single();

    if (error) {
      console.error("[saas-mobile-server] meeting-room-slots POST error:", error);
      return NextResponse.json({ error: "Failed to create slot" }, { status: 500 });
    }

    return NextResponse.json({ success: true, slot }, { status: 201 });
  } catch (error) {
    console.error("[saas-mobile-server] meeting-room-slots POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
