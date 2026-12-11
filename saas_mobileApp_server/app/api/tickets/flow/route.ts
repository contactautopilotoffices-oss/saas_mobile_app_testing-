import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * GET /api/tickets/flow?property_id=<uuid>&date=YYYY-MM-DD
 *
 * Port of web GET /api/tickets/flow (Flow Map V2): tickets grouped into a waitlist
 * lane and one group per MST, plus header stats.
 *
 * Same data as web:
 *  - tickets: active (waitlist/open/assigned/in_progress) plus tickets finished
 *    (resolved/completed/closed) on the selected date, by updated_at
 *  - MST lanes: active property_memberships with role staff/mst, enriched with
 *    resolver_stats (is_checked_in, is_available, skill group). team = skill_group.code,
 *    else users.team, else 'technical'
 *  - tickets assigned to someone outside that list get a fallback lane ('Field Ops',
 *    off shift), like web
 *
 * Differences from web, on purpose:
 *  - property_id is required. Web's component never fetches without one; the
 *    organization-only mode has no screen on mobile.
 *  - Web relies on the user-scoped client; this server uses the admin client, so the
 *    caller's property access is checked explicitly.
 *  - The "completed on" day is an IST day (web uses the UTC date).
 *  - `viewer` tells the app whether this user may assign (requester roles cannot).
 */

// Roles that raise requests rather than service them. Same list the mobile board
// (/api/properties/[id]/flow-map) and web use. They see the map read-only.
const REQUESTER_ROLES = ["tenant", "super_tenant", "client", "guest"];

const ACTIVE_STATUSES = ["waitlist", "open", "assigned", "in_progress"];
const DONE_STATUSES = ["resolved", "completed", "closed"];

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function todayInIst(): string {
  return new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function one<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const params = request.nextUrl.searchParams;
    const propertyId = params.get("property_id");
    if (!propertyId) {
      return NextResponse.json({ error: "property_id is required" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const dateParam = params.get("date");
    if (dateParam && !/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
      return NextResponse.json({ error: "date must be YYYY-MM-DD" }, { status: 400 });
    }
    const date = dateParam || todayInIst();
    const dayStart = new Date(`${date}T00:00:00+05:30`);
    if (Number.isNaN(dayStart.getTime())) {
      return NextResponse.json({ error: "Invalid date" }, { status: 400 });
    }
    const dayStartIso = dayStart.toISOString();
    const dayEndIso = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000).toISOString();

    const admin = createAdminClient();

    const [ticketsResult, membersResult, statsResult, propertyResult] = await Promise.all([
      // 1. Tickets with MST information (same columns as web, plus ticket_number)
      admin
        .from("tickets")
        .select(`
          id,
          ticket_number,
          title,
          description,
          status,
          priority,
          skill_group_id,
          assigned_to,
          assigned_at,
          accepted_at,
          resolved_at,
          created_at,
          updated_at,
          skill_group:skill_groups(id, name, code),
          mst:users!tickets_assigned_to_fkey(
            id,
            full_name,
            user_photo_url,
            online_status,
            last_seen_at,
            team
          )
        `)
        .eq("property_id", propertyId)
        .or(
          `status.in.(${ACTIVE_STATUSES.join(",")}),` +
            `and(status.in.(${DONE_STATUSES.join(",")}),updated_at.gte.${dayStartIso},updated_at.lt.${dayEndIso})`
        )
        .order("updated_at", { ascending: false }),

      // 2. MSTs of this property (roles staff/mst, PRD 3.2)
      admin
        .from("property_memberships")
        .select(`
          role,
          property_id,
          user:users!inner(
            id,
            full_name,
            user_photo_url,
            online_status,
            last_seen_at,
            team
          )
        `)
        .eq("property_id", propertyId)
        .eq("is_active", true)
        .in("role", ["staff", "mst"]),

      // 3. Shift state + skill group
      admin
        .from("resolver_stats")
        .select(`
          user_id,
          is_available,
          is_checked_in,
          skill_group_id,
          skill_group:skill_groups(id, name, code)
        `)
        .eq("property_id", propertyId),

      admin.from("properties").select("name").eq("id", propertyId).maybeSingle(),
    ]);

    const { data: tickets, error: ticketError } = ticketsResult;
    if (ticketError) {
      console.error("[tickets/flow] ticket query error:", ticketError);
      if (ticketError.message?.includes("column") || ticketError.code === "42703") {
        return NextResponse.json(
          {
            error: "Database migration required",
            message: "Some required columns for Flow Map V2 are missing.",
            code: "MIGRATION_REQUIRED",
          },
          { status: 400 }
        );
      }
      return NextResponse.json({ error: "Failed to fetch tickets" }, { status: 500 });
    }

    if (membersResult.error) console.error("[tickets/flow] MST query error:", membersResult.error);
    if (statsResult.error) console.error("[tickets/flow] resolver_stats error:", statsResult.error);

    const statsByUser = new Map<string, any>();
    (statsResult.data ?? []).forEach((rs: any) => {
      if (!statsByUser.has(rs.user_id)) statsByUser.set(rs.user_id, rs);
    });

    // Enrich MSTs with shift status and skill group code for team grouping (web logic)
    const seen = new Set<string>();
    const allMsts: any[] = [];
    (membersResult.data ?? []).forEach((pm: any) => {
      const user = one(pm.user);
      if (!user?.id || seen.has(user.id)) return;
      seen.add(user.id);
      const stats = statsByUser.get(user.id);
      const skillGroup = one(stats?.skill_group) as any;
      allMsts.push({
        ...user,
        team: skillGroup?.code || user.team || "technical",
        is_checked_in: stats?.is_checked_in ?? false,
        is_available: stats?.is_available ?? true,
        skill_group_id: stats?.skill_group_id ?? null,
        skill_group_name: skillGroup?.name ?? null,
      });
    });

    const normalizedTickets = (tickets ?? []).map((t: any) => ({
      ...t,
      skill_group: one(t.skill_group),
      mst: one(t.mst),
    }));

    const waitlist = normalizedTickets.filter((t: any) => t.status === "waitlist" || t.status === "open");

    const mstGroups: Record<string, { mst: any; tickets: any[] }> = {};
    allMsts.forEach((mst) => {
      mstGroups[mst.id] = { mst, tickets: [] };
    });

    // Like web, a waitlist ticket that already has an assignee also shows in that
    // MST's W zone.
    normalizedTickets.forEach((ticket: any) => {
      if (!ticket.assigned_to) return;
      if (mstGroups[ticket.assigned_to]) {
        mstGroups[ticket.assigned_to].tickets.push(ticket);
        return;
      }
      // Fallback for assignees outside the property's MST list (web behaviour)
      const fallbackMst: any = { ...(ticket.mst || { id: ticket.assigned_to, full_name: "Unknown" }) };
      if (!fallbackMst.team) fallbackMst.team = "Field Ops";
      fallbackMst.is_checked_in = false;
      fallbackMst.is_available = false;
      mstGroups[ticket.assigned_to] = { mst: fallbackMst, tickets: [ticket] };
    });

    const stats = {
      totalActive: normalizedTickets.filter((t: any) => t.status !== "resolved").length,
      waitlistCount: waitlist.length,
      onlineMsts: allMsts.filter((m) => m.online_status === "online").length,
      checkedInMsts: allMsts.filter((m) => m.is_checked_in).length,
      resolvedToday: normalizedTickets.filter((t: any) => t.status === "resolved").length,
    };

    const viewerRole = String(access.role ?? "").toLowerCase();

    return NextResponse.json({
      success: true,
      waitlist,
      mstGroups: Object.values(mstGroups),
      stats,
      date,
      propertyName: propertyResult.data?.name ?? "Property",
      viewer: {
        id: auth.user.id,
        role: viewerRole,
        canAssign: !REQUESTER_ROLES.includes(viewerRole),
      },
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[tickets/flow] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
