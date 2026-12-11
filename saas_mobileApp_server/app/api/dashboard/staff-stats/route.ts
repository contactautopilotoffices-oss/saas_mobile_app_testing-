import { NextRequest, NextResponse } from "next/server";
import { createAnonClient } from "@/lib/supabase/client";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";

/**
 * Lightweight numbers for the MST / Staff / Soft-Service dashboards.
 *
 * Replaces, for those dashboards only:
 *  - GET /api/checklist (every template + items + 8–29 days of completions with items and
 *    joins) that was fetched just to count today's daily checklists, and
 *  - three GET /api/tickets calls (full joined rows, count: "exact") fetched just for totals.
 *
 * The rules are the ones those reads applied:
 *  - checklist: property access (getPropertyAccess), admins see every active template, others
 *    only templates open to all or assigned to them (as /api/checklist); a daily template counts
 *    as done when its newest completion for `today` (completion_date = today, or created today
 *    in UTC) that /api/checklist would have returned is "completed" (as the dashboards counted).
 *  - tickets: the caller's RLS-scoped client, as /api/tickets, with the same status lists,
 *    created_at range and "assigned to or raised by me" filter the dashboards passed.
 *
 * Query params: propertyId (required), sections=checklist,tickets (default both),
 * scope=property|my_tasks, dateFrom, dateTo (as /api/tickets), today=YYYY-MM-DD (client's UTC
 * date, so the count matches what the dashboard used to compute).
 */

const ADMIN_ROLES = ["property_admin", "org_admin", "org_super_admin", "master_admin"];
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
// Same short lookback /api/checklist applies to non-weekly templates (daily ones here).
const HISTORY_DAYS = 8;
const OPEN_STATUSES = ["open", "waitlist", "assigned", "in_progress"];
const CLOSED_STATUSES = ["closed", "completed", "resolved", "pending_validation"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

async function getChecklistStats(userId: string, propertyId: string, today: string) {
  const admin = createAdminClient();
  const [{ data: templates, error }, { data: memberships }] = await Promise.all([
    admin
      .from("sop_templates")
      .select("id, frequency, assigned_to")
      .eq("property_id", propertyId)
      .eq("is_active", true),
    admin
      .from("property_memberships")
      .select("role")
      .eq("property_id", propertyId)
      .eq("user_id", userId)
      .eq("is_active", true),
  ]);
  if (error) return null;

  const userRole = String(memberships?.[0]?.role ?? "").toLowerCase();
  const isAdmin = ADMIN_ROLES.includes(userRole);
  const visible = isAdmin
    ? templates ?? []
    : (templates ?? []).filter((t: any) => {
        const assignedTo: string[] = t.assigned_to ?? [];
        return assignedTo.length === 0 || assignedTo.includes(userId);
      });
  const dailyIds = visible.filter((t: any) => String(t.frequency ?? "").toLowerCase() === "daily").map((t: any) => t.id);
  if (dailyIds.length === 0) return { completed: 0, total: 0 };

  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const since = new Date(Date.now() + IST_OFFSET_MS - HISTORY_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  // Newest-first, so the first row per template is the one the dashboards' `find` picked.
  const latestByTemplate = new Map<string, string>();
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data: page, error: completionsError } = await admin
      .from("sop_completions")
      .select("template_id, status, completion_date")
      .in("template_id", dailyIds)
      .or(
        `completion_date.eq.${today},and(created_at.gte."${today}T00:00:00+00:00",created_at.lt."${tomorrow}T00:00:00+00:00")`
      )
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (completionsError) return null;
    for (const c of page ?? []) {
      // Only rows /api/checklist would have returned (open runs, or inside its lookback window).
      const inWindow = c.status === "in_progress" || (!!c.completion_date && String(c.completion_date) >= since);
      if (!inWindow || latestByTemplate.has(c.template_id)) continue;
      latestByTemplate.set(c.template_id, c.status);
    }
    if (!page || page.length < PAGE) break;
  }

  let completed = 0;
  latestByTemplate.forEach((status) => {
    if (status === "completed") completed++;
  });
  return { completed, total: dailyIds.length };
}

async function getTicketCounts(
  token: string,
  userId: string,
  propertyId: string,
  mine: boolean,
  dateFrom: string | null,
  dateTo: string | null
) {
  const supabase = createAnonClient(token);
  const count = (statuses: string[] | null) => {
    let query = supabase.from("tickets").select("id", { count: "exact", head: true }).eq("property_id", propertyId);
    if (statuses) query = query.in("status", statuses);
    if (mine) query = query.or(`assigned_to.eq.${userId},raised_by.eq.${userId}`);
    if (dateFrom) query = query.gte("created_at", dateFrom.includes("T") ? dateFrom : `${dateFrom}T00:00:00+05:30`);
    if (dateTo) query = query.lte("created_at", dateTo.includes("T") ? dateTo : `${dateTo}T23:59:59+05:30`);
    return query;
  };
  const [totalRes, openRes, closedRes] = await Promise.all([count(null), count(OPEN_STATUSES), count(CLOSED_STATUSES)]);
  if (totalRes.error || openRes.error || closedRes.error) {
    console.error("[saas-mobile-server] staff-stats ticket count error:", totalRes.error || openRes.error || closedRes.error);
    return null;
  }
  return { total: totalRes.count ?? 0, open: openRes.count ?? 0, closed: closedRes.count ?? 0 };
}

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user || !auth.token) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;
    const params = request.nextUrl.searchParams;
    const propertyId = params.get("propertyId");
    if (!propertyId || propertyId === "undefined" || propertyId === "null") {
      return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });
    }
    const sections = new Set((params.get("sections") || "checklist,tickets").split(",").map((s) => s.trim()));
    const todayParam = params.get("today");
    const today = todayParam && DATE_RE.test(todayParam) ? todayParam : new Date().toISOString().slice(0, 10);

    const [checklist, tickets] = await Promise.all([
      sections.has("checklist")
        ? getPropertyAccess(userId, propertyId).then((access) =>
            access.authorized ? getChecklistStats(userId, propertyId, today) : null
          )
        : Promise.resolve(undefined),
      sections.has("tickets")
        ? getTicketCounts(
            auth.token,
            userId,
            propertyId,
            params.get("scope") === "my_tasks",
            params.get("dateFrom"),
            params.get("dateTo")
          )
        : Promise.resolve(undefined),
    ]);

    return NextResponse.json({ checklist, tickets });
  } catch (error) {
    console.error("[saas-mobile-server] dashboard staff-stats GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
