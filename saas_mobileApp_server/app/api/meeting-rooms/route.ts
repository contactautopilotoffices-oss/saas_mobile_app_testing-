import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canManageMeetingRooms } from "./_lib/permissions";

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const propertyId = request.nextUrl.searchParams.get("propertyId") || request.nextUrl.searchParams.get("property_id");
    const status = request.nextUrl.searchParams.get("status");
    if (!propertyId) {
      return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();
    let query = admin.from("meeting_rooms").select("*").eq("property_id", propertyId).order("name", { ascending: true });
    if (status) query = query.eq("status", status);

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ error: "Failed to fetch meeting rooms" }, { status: 500 });
    }

    return NextResponse.json({ rooms: data ?? [] });
  } catch (error) {
    console.error("[saas-mobile-server] meeting-rooms GET error:", error);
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
    const { name, photo_url, propertyId, location, capacity, size, amenities, status = "active", hourly_rate } = body;
    if (!name || !photo_url || !propertyId || !capacity) {
      return NextResponse.json({ error: "Missing required fields: name, photo_url, propertyId, capacity" }, { status: 400 });
    }

    if (!(await canManageMeetingRooms(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Web: price per hour is optional, only sent when set, so creating rooms keeps working
    // even before the hourly_rate migration (20261104000002) is applied.
    let hourlyRate: number | null = null;
    if (hourly_rate !== undefined && hourly_rate !== null && hourly_rate !== "") {
      hourlyRate = typeof hourly_rate === "number" || typeof hourly_rate === "string" ? Number(hourly_rate) : NaN;
      if (!Number.isFinite(hourlyRate) || hourlyRate < 0) {
        return NextResponse.json({ error: "Price per hour must be a number of 0 or more" }, { status: 400 });
      }
    }

    const admin = createAdminClient();
    const { data: property } = await admin.from("properties").select("organization_id").eq("id", propertyId).maybeSingle();
    const { data: room, error } = await admin
      .from("meeting_rooms")
      .insert({
        name,
        photo_url,
        property_id: propertyId,
        organization_id: property?.organization_id || null,
        location,
        capacity,
        size,
        amenities: amenities || [],
        status,
        created_by: auth.user.id,
        ...(hourlyRate !== null ? { hourly_rate: hourlyRate } : {})
      })
      .select("*")
      .single();

    if (error) {
      return NextResponse.json({ error: "Failed to create meeting room" }, { status: 500 });
    }

    return NextResponse.json({ success: true, room }, { status: 201 });
  } catch (error) {
    console.error("[saas-mobile-server] meeting-rooms POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
