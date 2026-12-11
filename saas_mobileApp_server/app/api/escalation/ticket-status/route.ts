import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";

const MAX_IDS = 200;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/escalation/ticket-status?ticketIds=a,b,c
 *
 * Escalation state for the ticket badges (web tickets/[ticketId] "Level N Active" /
 * "Paused" and TicketList "Level N Urgency"): current_escalation_level and
 * escalation_paused per ticket. Batched so a list renders with one request.
 *
 * Only tickets on properties the caller can read (getPropertyAccess) are returned;
 * anything else is silently left out, same as a ticket the caller can't open.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const raw = request.nextUrl.searchParams.get("ticketIds") || request.nextUrl.searchParams.get("ticketId") || "";
    const ids = [...new Set(raw.split(",").map((s) => s.trim()).filter((s) => UUID_RE.test(s)))];
    if (ids.length === 0) return NextResponse.json({ statuses: {} });
    if (ids.length > MAX_IDS) {
      return NextResponse.json({ error: `At most ${MAX_IDS} tickets per request` }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data, error } = await admin
      .from("tickets")
      .select("id, property_id, current_escalation_level, escalation_paused, hierarchy_id")
      .in("id", ids);
    if (error) return NextResponse.json({ error: "Failed to load escalation state" }, { status: 500 });

    const rows = (data ?? []) as {
      id: string;
      property_id: string | null;
      current_escalation_level: number | null;
      escalation_paused: boolean | null;
      hierarchy_id: string | null;
    }[];

    const propertyIds = [...new Set(rows.map((r) => r.property_id).filter(Boolean))] as string[];
    const allowed = new Set<string>();
    await Promise.all(
      propertyIds.map(async (pid) => {
        const access = await getPropertyAccess(auth.user!.id, pid);
        if (access.authorized) allowed.add(pid);
      })
    );

    const statuses: Record<string, { level: number; paused: boolean; hasHierarchy: boolean }> = {};
    for (const r of rows) {
      if (!r.property_id || !allowed.has(r.property_id)) continue;
      statuses[r.id] = {
        level: r.current_escalation_level ?? 0,
        paused: !!r.escalation_paused,
        hasHierarchy: !!r.hierarchy_id,
      };
    }
    return NextResponse.json({ statuses });
  } catch (error) {
    console.error("[saas-mobile-server] escalation ticket-status GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
