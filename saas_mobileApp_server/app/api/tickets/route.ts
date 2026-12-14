import { NextRequest, NextResponse } from "next/server";
import { createAnonClient } from "@/lib/supabase/client";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { logClassification, resolveClassification } from "@/lib/ticketing";
import { deleteCache } from "@/lib/cache";
import { processIntelligentAssignment } from "@/lib/ticketing/assignment";
import { generateNextTicketNumber } from "@/lib/ticketing/ticketNumber";
import { slaHoursFor } from "@/lib/ticketing/categorySla";
import { cannotCreateInternalTicket, isTicketStaff, loadTicketCaller } from "@/lib/ticketing/staffAccess";

function extractFloorNumber(description: string): number | null {
  const lowerDesc = description.toLowerCase();
  if (
    lowerDesc.includes("ground floor") ||
    lowerDesc.includes("grourd floor") ||
    lowerDesc.includes("groud floor") ||
    lowerDesc.includes("floor 0") ||
    lowerDesc.includes("level 0")
  ) {
    return 0;
  }
  if (lowerDesc.includes("basement") || lowerDesc.includes("b1")) return -1;
  if (lowerDesc.includes("b2")) return -2;

  const floorPatterns = [/(\d+)(?:st|nd|rd|th)\s*floor/i, /floor\s*(\d+)/i, /(\d+)\s*floor/i, /level\s*(\d+)/i];
  for (const pattern of floorPatterns) {
    const match = description.match(pattern);
    if (match) return parseInt(match[1], 10);
  }
  return null;
}

function extractLocation(description: string): string | null {
  const locations: Record<string, string[]> = {
    Cafeteria: ["cafeteria", "canteen", "pantry", "kitchen", "mess"],
    Reception: ["lobby", "reception", "front desk", "entrance"],
    Parking: ["parking", "basement", "garage"],
    Terrace: ["terrace", "roof", "rooftop"],
    Washroom: ["washroom", "restroom", "toilet", "bathroom", "loo"],
    "Conference Room": ["conference", "meeting room", "board room"],
    Cabin: ["cabin", "cubicle", "desk", "workstation"],
    "Server Room": ["server room", "data center", "hub room"],
    "Electrical Room": ["electrical room", "ups room", "dg room"]
  };

  const lowerDesc = description.toLowerCase();
  for (const [location, keywords] of Object.entries(locations)) {
    for (const keyword of keywords) {
      const regex = new RegExp(`\\b${keyword}\\b`, "i");
      if (regex.test(lowerDesc)) return location;
    }
  }
  return null;
}

export async function GET(request: NextRequest) {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user || !auth.token) {
    return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = createAnonClient(auth.token);
  const searchParams = request.nextUrl.searchParams;
  const propertyId = searchParams.get("propertyId") || searchParams.get("property_id");
  const organizationId = searchParams.get("organizationId") || searchParams.get("organization_id");
  const status = searchParams.get("status");
  const assignedTo = searchParams.get("assignedTo");
  const raisedBy = searchParams.get("raisedBy") || searchParams.get("raised_by");
  const userId = searchParams.get("userId") || searchParams.get("user_id");
  const limitParam = searchParams.get("limit");
  const offsetParam = searchParams.get("offset");
  const internalOnly = searchParams.get("internalOnly") === "true";
  const excludeInternal = searchParams.get("excludeInternal") === "true";
  const materialsRequired = searchParams.get("materialsRequired") === "true";
  const slaBreached = searchParams.get("slaBreached");
  const dateFrom = searchParams.get("dateFrom");
  const dateTo = searchParams.get("dateTo");
  const search = searchParams.get("search");
  const raisedByRole = searchParams.get("raisedByRole");
  const vendorTagged = searchParams.get("vendorTagged");

  // Same as web GET /api/tickets: the caller's roles decide what may be seen. Tenants and vendors never see internal
  // tickets; a vendor (who is not also admin / staff) only sees tickets assigned to them.
  const admin = createAdminClient();
  const [orgMemsRes, propMemsRes] = await Promise.all([
    admin.from("organization_memberships").select("role, organization_id, is_active").eq("user_id", auth.user.id),
    admin.from("property_memberships").select("role, property_id").eq("user_id", auth.user.id).eq("is_active", true)
  ]);
  const orgRoles = (orgMemsRes.data || []).map((m: { role: string | null }) => (m.role || "").toLowerCase().trim());
  const propRoles = (propMemsRes.data || []).map((m: { role: string | null }) => (m.role || "").toLowerCase().trim());
  const isOrgSuperAdmin = orgRoles.some((r) => ["org_super_admin", "master_admin", "super_admin", "ops_super_admin"].includes(r));
  const isPropertyAdmin = propRoles.some((r) => ["property_admin", "ops_super_admin"].includes(r));
  const isStaffOrMst = propRoles.some((r) => ["mst", "staff", "tech", "soft_service_manager", "soft_service_supervisor"].includes(r));
  const isVendor = propRoles.some((r) => ["vendor", "maintenance_vendor"].includes(r)) || orgRoles.some((r) => ["vendor", "maintenance_vendor"].includes(r));
  const isTenant = propRoles.some((r) => ["tenant", "super_tenant"].includes(r)) && !isOrgSuperAdmin && !isPropertyAdmin && !isStaffOrMst;

  let query = supabase
    .from("tickets")
    .select(
      `
      id, ticket_number, title, description, status, priority, created_at, internal, raised_by, assigned_to,
      resolved_at, property_id, organization_id, photo_before_url, photo_after_url,
      sla_paused, sla_paused_at, needs_vendor_procurement, vendor_procurement_status, vendor_tagged_at,
      category:issue_categories(id, code, name),
      skill_group:skill_groups(id, code, name),
      creator:users!raised_by(id, full_name, email, user_photo_url, property_memberships!property_memberships_user_id_fkey(role, property_id)),
      assignee:users!assigned_to(id, full_name, email, user_photo_url),
      property:properties(id, name, code),
      ticket_escalation_logs(from_level, to_level, escalated_at, from_employee:users!from_employee_id(full_name, user_photo_url), to_employee:users!to_employee_id(full_name, user_photo_url))
      `,
      { count: "exact" }
    )
    .order("created_at", { ascending: false })
    .range(
      offsetParam ? parseInt(offsetParam, 10) : 0,
      (offsetParam ? parseInt(offsetParam, 10) : 0) + (limitParam ? parseInt(limitParam, 10) : 100) - 1
    );

  if (propertyId) query = query.eq("property_id", propertyId);
  if (organizationId) query = query.eq("organization_id", organizationId);
  if (status) query = status.includes(",") ? query.in("status", status.split(",").map((value) => value.trim())) : query.eq("status", status);
  // Internal tickets isolation (web): tenants and vendors can NEVER access internal tickets
  if (isTenant || isVendor) {
    query = query.eq("internal", false);
  } else {
    if (internalOnly) query = query.eq("internal", true);
    if (excludeInternal) query = query.neq("internal", true);
  }
  // Vendor scoping (web): vendors only see tickets assigned to them
  if (isVendor && !isOrgSuperAdmin && !isPropertyAdmin && !isStaffOrMst) {
    query = query.eq("assigned_to", auth.user.id);
  } else if (assignedTo) {
    query = query.eq("assigned_to", assignedTo);
  }
  if (raisedBy) query = query.eq("raised_by", raisedBy);
  if (userId) query = query.or(`assigned_to.eq.${userId},raised_by.eq.${userId}`);
  if (vendorTagged === "true") {
    query = query.eq("needs_vendor_procurement", true);
  } else if (vendorTagged === "false") {
    query = query.eq("needs_vendor_procurement", false);
  }

  if (slaBreached === 'true') {
    // Past the deadline OR flagged as breached, excluding paused tickets (web 1758ab41)
    query = query
      .or(`sla_deadline.lt.${new Date().toISOString()},sla_breached.eq.true`)
      .neq('sla_paused', true)
      .not('status', 'in', '("resolved","closed")');
  } else if (slaBreached === 'false') {
    query = query.or(`sla_deadline.gte.${new Date().toISOString()},sla_deadline.is.null,status.in.("resolved","closed")`);
  }

  if (dateFrom) {
    const fromStr = dateFrom.includes('T') ? dateFrom : `${dateFrom}T00:00:00+05:30`;
    query = query.gte('created_at', fromStr);
  }
  if (dateTo) {
    const toStr = dateTo.includes('T') ? dateTo : `${dateTo}T23:59:59+05:30`;
    query = query.lte('created_at', toStr);
  }

  if (search) {
    query = query.or(`ticket_number.ilike.%${search}%,title.ilike.%${search}%`);
  }

  if (raisedByRole) {
    let membershipQuery;
    if (propertyId) {
      membershipQuery = supabase
        .from('property_memberships')
        .select('user_id')
        .eq('property_id', propertyId)
        .eq('role', raisedByRole)
        .or('is_active.eq.true,is_active.is.null');
    } else if (organizationId) {
      membershipQuery = supabase
        .from('property_memberships')
        .select('user_id, properties!inner(organization_id)')
        .eq('properties.organization_id', organizationId)
        .eq('role', raisedByRole)
        .or('is_active.eq.true,is_active.is.null');
    } else {
      membershipQuery = supabase
        .from('property_memberships')
        .select('user_id')
        .eq('role', raisedByRole)
        .or('is_active.eq.true,is_active.is.null');
    }

    const { data: members, error: memberError } = await membershipQuery;
    if (memberError) {
      console.error('[saas-mobile-server] Error fetching members by role:', memberError);
    } else if (members && members.length > 0) {
      const userIds = [...new Set(members.map((m: any) => m.user_id))];
      query = query.in('raised_by', userIds);
    } else {
      return NextResponse.json({ tickets: [], total: 0 });
    }
  }

  const { data, error, count } = await query;
  if (error) {
    console.error("[saas-mobile-server] ticket list error:", error);
    return NextResponse.json({ error: "Failed to fetch tickets" }, { status: 500 });
  }

  return NextResponse.json({
    tickets: data ?? [],
    total: typeof count === "number" ? count : (data?.length ?? 0)
  });
}

export async function POST(request: NextRequest) {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user || !auth.token) {
    return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = createAnonClient(auth.token);
  const admin = createAdminClient();
  const body = await request.json();
  const description = body.description;
  const title = body.title;
  const propertyId = body.property_id || body.propertyId;
  const organizationId = body.organization_id || body.organizationId;
  const isInternal = body.is_internal ?? body.isInternal ?? false;
  const explicitPriority = body.priority ?? null;
  const assignedTo = body.assignedTo ?? body.assigned_to ?? null;

  if (!description || !propertyId || !organizationId) {
    return NextResponse.json(
      { error: "Missing required fields: description, propertyId, organizationId" },
      { status: 400 }
    );
  }

  const access = await getPropertyAccess(auth.user.id, propertyId);
  if (!access.authorized) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // Same as web (PR #208): tenants / super tenants / clients can never create internal tickets
  const effectiveInternal = (await cannotCreateInternalTicket(auth.user.id, propertyId, organizationId))
    ? false
    : Boolean(isInternal);

  // 1. Owner 2026-11-15 (web c9b88976): the AI sorts every ticket (title AND description), choosing from this
  //    property's categories; the keyword rules only decide when every model fails (lib/ticketing/resolver.ts).
  let categoryId: string | null = null;
  let skillGroupId: string | null = null;
  let priority = "medium";
  let slaHours = 24;

  const ticketText = [title, description]
    .map((s) => String(s ?? "").trim())
    .filter(Boolean)
    .filter((s, i, all) => all.indexOf(s) === i)
    .join("\n");
  // Web ae2d0123 (2026-12): the default escalation hierarchy is looked up alongside the sorting and saved on insert.
  const [resolution, hierarchyRes] = await Promise.all([
    resolveClassification(ticketText, { propertyId, organizationId }),
    admin
      .from("escalation_hierarchies")
      .select("id, property_id")
      .eq("organization_id", organizationId)
      .eq("is_default", true)
      .eq("is_active", true)
      .or(`property_id.eq.${propertyId},property_id.is.null`),
  ]);
  const hierarchies = (hierarchyRes.data || []) as Array<{ id: string; property_id: string | null }>;
  const defaultHierarchy = hierarchies.find((h) => h.property_id === propertyId) || hierarchies.find((h) => !h.property_id);

  // 2. The chosen category's row (this property's own first, then the shared one): its team, usual priority, SLA.
  if (resolution.issue_code) {
    const { data: catRows, error: catError } = await admin
      .from("issue_categories")
      .select("id, skill_group_id, priority, sla_hours, property_id")
      .eq("code", resolution.issue_code)
      .limit(50);
    if (catError) {
      console.error("[saas-mobile-server] category lookup error:", catError);
    }
    const rows = (catRows ?? []) as Array<{ id: string; skill_group_id: string | null; priority: string | null; sla_hours: number | null; property_id: string | null }>;
    const category = rows.find((c) => propertyId && c.property_id === propertyId) ?? rows.find((c) => !c.property_id) ?? rows[0];

    if (category) {
      categoryId = category.id;
      skillGroupId = category.skill_group_id;
      priority = category.priority || "medium";
      slaHours = category.sla_hours || slaHours;
    } else {
      console.warn("[saas-mobile-server] issue code not found in issue_categories:", resolution.issue_code);
    }
  }

  if (!skillGroupId) {
    const { data: fallbackSkillGroup } = await admin
      .from("skill_groups")
      .select("id, code")
      .eq("code", resolution.skill_group)
      .limit(1)
      .maybeSingle();

    if (fallbackSkillGroup) {
      skillGroupId = fallbackSkillGroup.id;
    }
  }

  const floorNumber = extractFloorNumber(description);
  const location = extractLocation(description);

  // Ticket number ORG-PROP-NNN, computed exactly like web (lib/ticketing/ticketNumber.ts).
  // Read with the admin client so the property's full ticket history is visible.
  const ticketNumber = await generateNextTicketNumber(admin, propertyId, organizationId);

  // The AI may only raise the category's usual priority ('critical' counts as the top, never lowered);
  // a priority chosen by a person always wins.
  const priorityRank: Record<string, number> = { low: 0, medium: 1, high: 2, urgent: 3, critical: 3 };
  const groqPriority = resolution.priority?.toLowerCase() || '';
  // Use explicit priority if provided, otherwise compare groq vs rule-based
  const finalPriority = explicitPriority
    ? explicitPriority
    : (priorityRank[groqPriority] ?? -1) > (priorityRank[priority] ?? -1)
      ? groqPriority
      : priority;

  // Web e340307e: a category can have a different SLA per priority (Brain → Categories & SLAs); otherwise the
  // category's one time, as before.
  const slaHoursVal = await slaHoursFor(admin, categoryId, finalPriority, slaHours || 24);

  // Same as web: vague when the sorting says so (the AI's "vague", or the keyword rules' low confidence)
  const isVague = resolution.confidence === 'low';

  // The AI's own 0–100 rating (shown as "72% (Medium)"); the keyword rules keep the old fixed 100 (web c9b88976)
  const confidenceScore = resolution.confidenceScore ?? 100;

  const insertPayload = {
    ticket_number: ticketNumber,
    property_id: propertyId,
    organization_id: organizationId,
    title: title || description.slice(0, 100),
    description,
    category_id: categoryId,
    skill_group_id: skillGroupId,
    priority: finalPriority,
    status: assignedTo ? 'assigned' : 'open',
    assigned_to: assignedTo || undefined,
    raised_by: auth.user.id,
    internal: effectiveInternal,
    is_internal: effectiveInternal,
    is_vague: isVague,
    sla_hours: slaHoursVal,
    floor_number: floorNumber ?? undefined,
    location: location ?? undefined,
    issue_code: resolution.issue_code,
    skill_group_code: resolution.skill_group,
    confidence: resolution.confidence,
    secondary_category_code: resolution.secondary_category_code ?? undefined,
    risk_flag: resolution.risk_flag ?? undefined,
    llm_reasoning: resolution.llm_reasoning ?? undefined,
    classification_source: resolution.decisionSource,
    confidence_score: confidenceScore,
    // Escalation hierarchy attached on insert (web ae2d0123: saves a separate update and re-fetch)
    hierarchy_id: defaultHierarchy?.id,
    current_escalation_level: defaultHierarchy ? 0 : undefined,
    escalation_last_action_at: defaultHierarchy ? new Date().toISOString() : undefined,
  };

  const { data: ticket, error } = await supabase.from("tickets").insert(insertPayload).select("*").single();
  if (error || !ticket) {
    console.error("[saas-mobile-server] ticket create error:", error);
    return NextResponse.json({ error: error?.message || "Failed to create ticket" }, { status: 500 });
  }

  // ── Same post-create steps as web POST /api/tickets (web ae2d0123: no re-fetches; the hierarchy went in on insert) ──
  const finalTicket = ticket;

  // 2. Auto-assign to a resolver if nobody was picked
  // 2026-12-14: also when the DB insert trigger (auto_assign_ticket) found no on-duty resolver and set "waitlist".
  // Before, only "open" went on, so such a ticket stayed unassigned although the property had resolvers
  // (AP-ED-2770, ETPL plumbing, 8 active resolvers). processIntelligentAssignment only waitlists when there is
  // no resolver at all. Web has the same gap (saas_one app/api/tickets/route.ts) — reported to the owner.
  if (!assignedTo && !finalTicket.assigned_to && (finalTicket.status === "open" || finalTicket.status === "waitlist")) {
    try {
      const assignmentResult = await processIntelligentAssignment(
        admin,
        [{ id: finalTicket.id, property_id: propertyId, skill_group_code: resolution.skill_group, title: finalTicket.title, description: finalTicket.description }],
        propertyId,
      );
      const assignment = assignmentResult?.results?.[0];
      if (assignment?.assignedTo) {
        finalTicket.status = assignment.status;
        finalTicket.assigned_to = assignment.assignedTo;
        finalTicket.assigned_at = new Date().toISOString();
        // The trigger left a waitlisted ticket's SLA unstarted; start it now, as the trigger does when it assigns.
        if (!finalTicket.sla_started) {
          const sla = { sla_started: true, sla_deadline: new Date(Date.now() + Number(finalTicket.sla_hours || 24) * 3_600_000).toISOString() };
          const { error: slaErr } = await admin.from("tickets").update(sla).eq("id", ticket.id).eq("sla_started", false);
          if (slaErr) console.error("[saas-mobile-server] SLA start after assignment failed:", slaErr.message);
          else Object.assign(finalTicket, sla);
        }
      }
    } catch (assignErr) {
      console.error("[saas-mobile-server] ticket auto-assignment error:", assignErr);
    }
  }

  await logClassification(ticket.id, resolution);

  // 3. Ticket push/in-app now come from the DB outbox (web b762d246; Settings -> Notifications -> Tickets matrix), not from this route.

  // Invalidate cache for dashboard
  await deleteCache(`dashboard:${propertyId}:${auth.user.id}`);

  return NextResponse.json(
    {
      success: true,
      ticket: finalTicket,
      classification: {
        issue_code: resolution.issue_code,
        skill_group: resolution.skill_group,
        confidence: resolution.confidence,
        confidence_score: confidenceScore,
        decision_source: resolution.decisionSource,
        priority: finalPriority,
        risk_flag: resolution.risk_flag ?? null,
        reasoning: resolution.llm_reasoning ?? null,
        is_vague: isVague,
        secondary_category_code: resolution.secondary_category_code ?? null,
        floor_number: floorNumber,
        location,
        // The stored number (a DB trigger could still rewrite it), not the one we computed
        ticket_number: finalTicket.ticket_number ?? ticketNumber,
        sla_hours: slaHoursVal,
      }
    },
    { status: 201 }
  );
}

export async function PATCH(request: NextRequest) {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user || !auth.token) {
    return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = createAnonClient(auth.token);
  const body = await request.json();
  const ticketIds = body.ticketIds;
  const assignedTo = body.assignedTo;

  if (!ticketIds || !Array.isArray(ticketIds) || ticketIds.length === 0 || !assignedTo) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  }

  // Changing the assignee is staff work (web PR #191): the caller must be staff at every
  // ticket's property / organisation.
  const { data: targetTickets } = await createAdminClient()
    .from("tickets")
    .select("id, property_id, organization_id")
    .in("id", ticketIds);
  const caller = await loadTicketCaller(auth.user.id);
  const notStaff = (targetTickets || []).some(
    (t: any) => !isTicketStaff(caller, t.property_id, t.organization_id ?? null)
  );
  if (notStaff) {
    return NextResponse.json({ error: "Only staff can change a ticket's status, assignee or priority" }, { status: 403 });
  }

  const { error } = await supabase
    .from("tickets")
    .update({ assigned_to: assignedTo, updated_at: new Date().toISOString() })
    .in("id", ticketIds);

  if (error) {
    console.error("[saas-mobile-server] ticket bulk update error:", error);
    return NextResponse.json({ error: "Failed to bulk update tickets" }, { status: 500 });
  }

  return NextResponse.json({ success: true }, { status: 200 });
}
