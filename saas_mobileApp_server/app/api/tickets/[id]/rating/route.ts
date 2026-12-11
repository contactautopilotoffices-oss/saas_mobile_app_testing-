import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * /api/tickets/[id]/rating
 *
 * POST mirrors web saas_one app/api/tickets/[id]/rating/route.ts:
 *   - rating 1–5 required ("Rating must be between 1 and 5")
 *   - ticket must be resolved or closed ("Can only rate resolved tickets")
 *   - only the person who raised it ("Only ticket creator can rate")
 *   - writes tickets.rating + updated_at, and a 'rated' activity row "<n>/5 - <comment>"
 * Web checks `created_by`, which ticket creation never fills (it writes `raised_by`); here the
 * raiser is `raised_by` (the column web and mobile both create tickets with).
 *
 * GET (mobile only, web has no GET): the saved rating, the comment from the latest 'rated'
 * activity row, and whether the caller may rate now. Raiser, or anyone with property access.
 */

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;
    const { id: ticketId } = await context.params;

    const admin = createAdminClient();
    const { data: ticket } = await admin
      .from("tickets")
      .select("id, property_id, status, raised_by, rating")
      .eq("id", ticketId)
      .maybeSingle();
    if (!ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    const isRaiser = ticket.raised_by === userId;
    if (!isRaiser) {
      const access = await getPropertyAccess(userId, ticket.property_id);
      if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { data: rated } = await admin
      .from("ticket_activity_log")
      .select("new_value, created_at, user_id")
      .eq("ticket_id", ticketId)
      .eq("action", "rated")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    // new_value is "<n>/5" or "<n>/5 - <comment>"
    const text = typeof rated?.new_value === "string" ? rated.new_value : "";
    const sep = text.indexOf(" - ");
    const comment = sep !== -1 ? text.slice(sep + 3) : null;

    return NextResponse.json({
      success: true,
      rating: ticket.rating ?? null,
      comment,
      rated_at: rated?.created_at ?? null,
      can_rate: isRaiser && ["resolved", "closed"].includes(ticket.status),
    });
  } catch (error) {
    console.error("Rating fetch error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;
    const { id: ticketId } = await context.params;

    const body = await request.json().catch(() => ({}));
    const rating = Number(body?.rating);
    const comment = typeof body?.comment === "string" ? body.comment.trim() : "";

    if (!rating || !Number.isInteger(rating) || rating < 1 || rating > 5) {
      return NextResponse.json({ error: "Rating must be between 1 and 5" }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: ticket } = await admin
      .from("tickets")
      .select("id, status, raised_by")
      .eq("id", ticketId)
      .maybeSingle();

    if (!ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    if (!["resolved", "closed"].includes(ticket.status)) {
      return NextResponse.json({ error: "Can only rate resolved tickets" }, { status: 400 });
    }

    if (ticket.raised_by !== userId) {
      return NextResponse.json({ error: "Only ticket creator can rate" }, { status: 403 });
    }

    const { data: updated, error } = await admin
      .from("tickets")
      .update({ rating, updated_at: new Date().toISOString() })
      .eq("id", ticketId)
      .select()
      .single();

    if (error) {
      console.error("[tickets/[id]/rating] update error:", error);
      return NextResponse.json({ error: "Failed to save rating" }, { status: 500 });
    }

    await admin.from("ticket_activity_log").insert({
      ticket_id: ticketId,
      user_id: userId,
      action: "rated",
      new_value: `${rating}/5${comment ? ` - ${comment}` : ""}`,
    });

    return NextResponse.json({ success: true, ticket: updated });
  } catch (error) {
    console.error("Rating error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
