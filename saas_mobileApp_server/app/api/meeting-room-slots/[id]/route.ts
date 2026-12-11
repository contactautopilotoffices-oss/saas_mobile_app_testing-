import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAnonClient } from "@/lib/supabase/client";
import { canManageMeetingRoomSlots, normaliseSlotTime } from "../_lib/slotRules";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * PUT /api/meeting-room-slots/[id] (PATCH is accepted too; the mobile client has no PUT helper).
 * Same permission rule as web; the update runs through the caller's own client so RLS applies as on web.
 */
async function updateSlot(request: NextRequest, context: RouteContext) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user || !auth.token) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));
    const startTime = normaliseSlotTime(body?.start_time);
    const endTime = normaliseSlotTime(body?.end_time);
    if (!id || !startTime || !endTime || endTime <= startTime) {
      return NextResponse.json({ error: "Valid start_time and end_time required (end after start)" }, { status: 400 });
    }

    if (!(await canManageMeetingRoomSlots(auth.user.id))) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions" }, { status: 403 });
    }

    const supabase = createAnonClient(auth.token);
    const { data: slot, error } = await supabase
      .from("meeting_room_slots")
      .update({ start_time: startTime, end_time: endTime })
      .eq("id", id)
      .select("*")
      .single();

    if (error) {
      console.error("[saas-mobile-server] meeting-room-slots/[id] update error:", error);
      return NextResponse.json({ error: "Failed to update slot" }, { status: 500 });
    }

    return NextResponse.json({ success: true, slot });
  } catch (error) {
    console.error("[saas-mobile-server] meeting-room-slots/[id] update error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function PUT(request: NextRequest, context: RouteContext) {
  return updateSlot(request, context);
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  return updateSlot(request, context);
}

/** DELETE /api/meeting-room-slots/[id] */
export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user || !auth.token) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    if (!id) {
      return NextResponse.json({ error: "Slot id required" }, { status: 400 });
    }

    if (!(await canManageMeetingRoomSlots(auth.user.id))) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions" }, { status: 403 });
    }

    const supabase = createAnonClient(auth.token);
    const { error } = await supabase.from("meeting_room_slots").delete().eq("id", id);

    if (error) {
      console.error("[saas-mobile-server] meeting-room-slots/[id] DELETE error:", error);
      return NextResponse.json({ error: "Failed to delete slot" }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[saas-mobile-server] meeting-room-slots/[id] DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
