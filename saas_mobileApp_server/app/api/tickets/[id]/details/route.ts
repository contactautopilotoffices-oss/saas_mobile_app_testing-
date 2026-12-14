import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Roles that raise requests rather than service them (same list the mobile/web use).
const REQUESTER_ROLES = ["tenant", "super_tenant", "client", "guest"];

/**
 * Old/new values of an activity row. The table stores them in `old_value` /
 * `new_value` (what the web writes); older mobile rows packed them into a JSON
 * `details` string, so both are read. Same rule as the mobile ticket screen.
 */
function activityValues(act: any): { old_value?: string | null; new_value?: string | null } | null {
  if (act?.details) {
    try {
      return JSON.parse(act.details);
    } catch {
      return null;
    }
  }
  if (act?.old_value != null || act?.new_value != null) {
    return { old_value: act.old_value ?? null, new_value: act.new_value ?? null };
  }
  return null;
}

/**
 * GET /api/tickets/[id]/details?propertyId=<uuid>
 *
 * Everything the mobile ticket detail screen needs in ONE request (it used to make
 * 13 `/api/query` calls, each re-authenticating and re-checking scope):
 * ticket + joins, comments, activity (with actor names), escalation logs, the
 * caller's property role and profile, ticket_validation feature, assignable staff,
 * procurement activity logs, price-visibility settings and linked asset events.
 *
 * Material requests are NOT here: they come from /api/procurement/requests, which
 * redacts prices for callers who may not see them.
 *
 * Access is the same as the reads it replaces: the caller must have property access
 * to the ticket's property (and, when given, `propertyId` must be that property).
 * Internal tickets are refused for tenant / super-tenant callers (the screen used
 * to receive them and bounce client-side; now the data never leaves the server).
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;

    const { id } = await context.params;
    if (!id) return NextResponse.json({ error: "Missing ticket id" }, { status: 400 });

    const propertyParam = request.nextUrl.searchParams.get("propertyId");
    const scopedPropertyId = propertyParam && UUID_RE.test(propertyParam) ? propertyParam : null;

    const admin = createAdminClient();

    const fetchRole = (propertyId: string) =>
      admin
        .from("property_memberships")
        .select("role")
        .eq("user_id", userId)
        .eq("property_id", propertyId)
        .eq("is_active", true)
        .maybeSingle()
        .then(({ data }: any) => (data?.role as string | undefined) ?? null);

    let ticketQuery = admin
      .from("tickets")
      .select(`
        *,
        category:issue_categories(id, code, name),
        skill_group:skill_groups(id, code, name),
        assignee:users!assigned_to(id, full_name, user_photo_url, property_memberships!property_memberships_user_id_fkey(role, property_id)),
        creator:users!raised_by(id, full_name, email, user_photo_url, property_memberships!property_memberships_user_id_fkey(role, property_id))
      `)
      .eq("id", id);
    if (scopedPropertyId) ticketQuery = ticketQuery.eq("property_id", scopedPropertyId);

    // Wave 0: ticket, access and the caller's role together (when the property is known).
    const [ticketRes, earlyAccess, earlyRole] = await Promise.all([
      ticketQuery.maybeSingle(),
      scopedPropertyId ? getPropertyAccess(userId, scopedPropertyId) : Promise.resolve(null),
      scopedPropertyId ? fetchRole(scopedPropertyId) : Promise.resolve(null),
    ]);

    // Access is checked before existence, like the /api/query scope check it replaces.
    if (earlyAccess && !earlyAccess.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const ticket: any = ticketRes.data;
    if (ticketRes.error || !ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    const propertyId: string = ticket.property_id;
    const access = earlyAccess ?? (await getPropertyAccess(userId, propertyId));
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const userRole: string | null = scopedPropertyId ? earlyRole : await fetchRole(propertyId);

    // Internal tickets are never shown to tenants.
    const isTenant = userRole === "tenant" || userRole === "super_tenant";
    if ((ticket.internal || ticket.is_internal) && isTenant) {
      return NextResponse.json(
        { error: "This is an internal maintenance ticket and is not visible to tenants.", code: "internal_ticket" },
        { status: 403 }
      );
    }

    const ticketOrgId: string | null = ticket.organization_id ?? null;

    // ── Wave 1: every independent read at once ─────────────────────────────
    const commentsP = admin
      .from("ticket_comments")
      .select("*, user:users(full_name, user_photo_url)")
      .eq("ticket_id", id)
      .order("created_at", { ascending: true });

    const activitiesP = admin
      .from("ticket_activity_log")
      .select("*")
      .eq("ticket_id", id)
      .order("created_at", { ascending: true });

    const escalationP = admin
      .from("ticket_escalation_logs")
      .select(`*, from_employee:users!from_employee_id(full_name), to_employee:users!to_employee_id(full_name)`)
      .eq("ticket_id", id)
      .order("escalated_at", { ascending: true });

    const featureP = admin
      .from("property_features")
      .select("feature_key, is_enabled")
      .eq("property_id", propertyId)
      .eq("feature_key", "ticket_validation");

    const mstP = admin
      .from("property_memberships")
      .select("role, user:users!user_id(id, full_name)")
      .eq("property_id", propertyId)
      .eq("is_active", true);

    // Price visibility is org-scoped. Property access implies membership of the
    // property's organization, so only the ticket's own org (when it is the
    // property's org) is read.
    const visibilityP = ticketOrgId
      ? Promise.all([
          admin.from("properties").select("organization_id").eq("id", propertyId).maybeSingle(),
          admin
            .from("procurement_price_visibility")
            .select("property_id, roles, users")
            .eq("organization_id", ticketOrgId),
        ]).then(([propRes, visRes]: any[]) => {
          if (propRes.data?.organization_id !== ticketOrgId) return { data: [], error: null };
          return visRes;
        })
      : Promise.resolve({ data: [], error: null });

    const profileP = admin.from("users").select("is_master_admin, role").eq("id", userId).maybeSingle();

    // "Asset(s) Worked On" — same read as GET /api/tickets/[id]/assets.
    const assetsP = admin
      .from("asset_events")
      .select(`
        id, title, description, occurred_at,
        created_by_user:users!asset_events_created_by_fkey(id, full_name),
        asset:assets(id, asset_code, name, qr_token, floor, location,
          category:asset_categories(name, color))
      `)
      .eq("ticket_id", id)
      .eq("event_type", "ticket_work")
      .order("occurred_at", { ascending: false });

    // Procurement activity for this ticket's material requests (the same set
    // /api/procurement/requests returns: property + ticket).
    const procurementLogsP = admin
      .from("material_requests")
      .select("id")
      .eq("property_id", propertyId)
      .eq("ticket_id", id)
      .then(async ({ data: reqRows, error: reqError }: any) => {
        if (reqError) return { data: [], error: reqError };
        const ids = (reqRows ?? []).map((r: any) => r.id).filter(Boolean);
        if (ids.length === 0) return { data: [], error: null };
        return admin
          .from("procurement_activity_log")
          .select(
            `*, user:users!user_id(full_name), material_request:material_requests!inner(ticket_id, ticket:tickets(ticket_number, title))`
          )
          .in("material_request_id", ids)
          .order("created_at", { ascending: false });
      });

    // Actor names depend only on activity + staff, so resolve them as soon as those
    // two land, concurrently with the rest of the wave.
    const namesP = Promise.all([activitiesP, mstP]).then(async ([activityRes, mstRes]: any[]) => {
      const activityData: any[] = activityRes.data ?? [];
      const msts = (mstRes.data ?? [])
        .filter((m: any) => !REQUESTER_ROLES.includes(m.role))
        .map((m: any) => ({ id: m.user?.id, full_name: m.user?.full_name, role: m.role ?? null, open_count: 0 }))
        .filter((u: any) => u.id && u.full_name);
      // Workload for the reassign sheet (Figma 16 "N open"): this property's active tickets per person.
      const staffIds = msts.map((m: any) => m.id);
      if (staffIds.length) {
        const { data: openRows } = await admin
          .from("tickets")
          .select("assigned_to")
          .eq("property_id", propertyId)
          .in("assigned_to", staffIds)
          .in("status", ["open", "assigned", "in_progress", "paused", "waitlist", "blocked"])
          .limit(5000);
        const counts = new Map<string, number>();
        for (const r of (openRows ?? []) as any[]) counts.set(r.assigned_to, (counts.get(r.assigned_to) ?? 0) + 1);
        for (const m of msts as any[]) m.open_count = counts.get(m.id) ?? 0;
      }

      const nameMap: Record<string, string> = {};
      activityData.forEach((act: any) => {
        if (act.performed_by && UUID_RE.test(act.performed_by)) nameMap[act.performed_by] = act.performed_by;
        if (act.user_id && UUID_RE.test(act.user_id)) nameMap[act.user_id] = act.user_id;
        const detailObj = activityValues(act);
        if (act.action === "assigned" || act.action === "reassigned") {
          if (detailObj?.new_value && UUID_RE.test(detailObj.new_value)) nameMap[detailObj.new_value] = detailObj.new_value;
          if (detailObj?.old_value && UUID_RE.test(detailObj.old_value)) nameMap[detailObj.old_value] = detailObj.old_value;
        }
      });
      if (ticket.assignee?.id && ticket.assignee?.full_name) nameMap[ticket.assignee.id] = ticket.assignee.full_name;
      if (ticket.creator?.id && ticket.creator?.full_name) nameMap[ticket.creator.id] = ticket.creator.full_name;
      msts.forEach((m: { id: string; full_name: string }) => {
        if (nameMap[m.id] === m.id) nameMap[m.id] = m.full_name;
      });

      const unresolvedIds = Object.keys(nameMap).filter((k) => nameMap[k] === k && UUID_RE.test(k));
      if (unresolvedIds.length > 0) {
        const { data: userRows } = await admin.from("users").select("id, full_name").in("id", unresolvedIds);
        (userRows ?? []).forEach((u: { id: string; full_name: string }) => {
          nameMap[u.id] = u.full_name;
        });
      }

      const populatedActivities = activityData.map((act: any) => {
        const actorId = act.performed_by || act.user_id;
        if (actorId && nameMap[actorId] && nameMap[actorId] !== actorId) {
          return { ...act, user: { full_name: nameMap[actorId] } };
        }
        return act;
      });

      return { msts, nameMap, populatedActivities, activityError: activityRes.error };
    });

    // Web abcdbba3 (people-roles route): the real roles of who raised it and who is servicing it — the active property
    // role, else the active organisation role. Only role names; the caller already passed the ticket access check.
    const roleOf = async (userId: string | null | undefined): Promise<string | null> => {
      if (!userId) return null;
      if (ticket.property_id) {
        const { data } = await admin.from("property_memberships").select("role").eq("user_id", userId).eq("property_id", ticket.property_id).eq("is_active", true).limit(1);
        if (data?.[0]?.role) return data[0].role;
      }
      const orgId = ticket.organization_id;
      if (orgId) {
        const { data } = await admin.from("organization_memberships").select("role").eq("user_id", userId).eq("organization_id", orgId).eq("is_active", true).limit(1);
        if (data?.[0]?.role) return data[0].role;
      }
      return null;
    };
    const peopleRolesP = Promise.all([roleOf(ticket.raised_by), roleOf(ticket.assigned_to)]);

    const [commentsRes, escalationRes, featureRes, visibilityRes, profileRes, assetsRes, procurementLogsRes, names, peopleRoles]: any[] =
      await Promise.all([commentsP, escalationP, featureP, visibilityP, profileP, assetsP, procurementLogsP, namesP, peopleRolesP]);

    if (commentsRes.error) console.error("[tickets/[id]/details] Comments error:", commentsRes.error);
    if (names.activityError) console.error("[tickets/[id]/details] Activity error:", names.activityError);
    if (escalationRes.error) console.error("[tickets/[id]/details] Escalation error:", escalationRes.error);
    if (visibilityRes.error) console.error("[tickets/[id]/details] Price visibility error:", visibilityRes.error);
    if (procurementLogsRes.error) console.error("[tickets/[id]/details] Procurement logs error:", procurementLogsRes.error);
    if (assetsRes.error) console.warn("[tickets/[id]/details] Linked assets error:", assetsRes.error.message);

    // Same rule as before: exactly one ticket_validation row decides; otherwise on.
    const featureRows: any[] = featureRes.data ?? [];
    const validationEnabled = featureRows.length === 1 ? featureRows[0].is_enabled === true : true;

    return NextResponse.json({
      success: true,
      ticket,
      currentUserRole: userRole,
      creatorRole: peopleRoles[0],
      assigneeRole: peopleRoles[1],
      comments: commentsRes.data ?? [],
      activities: names.populatedActivities,
      escalationLogs: escalationRes.data ?? [],
      validationEnabled,
      userNameMap: names.nameMap,
      availableMSTs: names.msts,
      procurementLogs: procurementLogsRes.data ?? [],
      priceVisibilitySettings: visibilityRes.data ?? [],
      userProfile: profileRes.data ?? null,
      linkedAssets: assetsRes.error ? [] : assetsRes.data ?? [],
    });
  } catch (error) {
    console.error("[saas-mobile-server] tickets/[id]/details GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
