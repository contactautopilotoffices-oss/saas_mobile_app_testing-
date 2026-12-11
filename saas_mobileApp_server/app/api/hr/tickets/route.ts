/**
 * GET  /api/hr/tickets — tickets the caller may see in their org (web T:105-614, tiers §2.2), masked + tagged.
 * POST /api/hr/tickets — raise a ticket (web T:616-939): 4 types, org-checked category, status `new`,
 *                        L1 routing per type, SLA = now + category l1_sla_days (calendar days).
 *
 * Identity, role and org come from the bearer token + memberships only (hr.md HR1, owner decisions 1 & 6).
 */
import { NextRequest, NextResponse, after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  ANON_NAME,
  DEFAULT_LEVEL_OWNER_TYPES,
  HR_PRIORITIES,
  HR_TICKET_TYPES,
  type HrTicketType,
  computeAccess,
  configOwnerNames,
  configuredLevels,
  hasListRelation,
  isInternalMember,
  firstAuthority,
  isCallerError,
  isUuid,
  jsonError,
  loadHrConfig,
  loadTeam,
  pgq,
  resolveConfigUserIds,
  resolveHrCaller,
  shapeTicket,
  stepCandidates,
  validAttachmentUrls,
} from "@/lib/hr/core";
import { isPropertyRoutedTicketType, pickTicketPropertyId } from "@/lib/hr/levelAssignees";
import { afterHrTicketCreated } from "@/lib/hr/notifications";
import { maybeRunSlaEscalation } from "@/lib/hr/slaEscalation";

const LIST_SELECT = `
  *,
  category:hr_ticket_categories(id, category_name, sub_category_name, ticket_type),
  raised_by:users!raised_by_user_id(id, email, full_name, user_photo_url),
  assigned_to:users!assigned_to_user_id(id, email, full_name, user_photo_url)
`;

const NON_CONF = "is_anonymous.not.is.true,is_confidential.not.is.true,ticket_type.not.in.(anonymous_feedback,confidential_feedback,confidential)";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const caller = await resolveHrCaller(request, { selector: searchParams.get("orgId") });
    if (isCallerError(caller)) return caller;

    const type = searchParams.get("type");
    const status = searchParams.get("status");
    const admin = createAdminClient();
    const [cfg, team] = await Promise.all([loadHrConfig(admin, caller.orgId), loadTeam(admin, caller)]);

    let query = admin
      .from("hr_tickets")
      .select(LIST_SELECT)
      .eq("organization_id", caller.orgId)
      .order("created_at", { ascending: false })
      .limit(1000);

    // Admin Config designation alone does not list a ticket (web: detail only, S-M3); the designated person sees
    // a ticket here only when they are or were its owner/handler (assigned_to / assigned_history).
    if (caller.isSuperAdmin) {
      // Tier 1: the whole org (anonymous still masked below).
    } else if (caller.isHr) {
      // Tier 2 (web T:206-221): every non-conf/anon ticket + conf/anon ones I handle/handled or raised.
      const conds = [`and(${NON_CONF})`];
      for (const id of caller.myIds) {
        conds.push(`assigned_to_user_id.eq.${id}`, `assigned_history.cs.["${id}"]`, `raised_by_user_id.eq.${id}`);
      }
      query = query.or(conds.join(","));
    } else {
      // Tier 3 (web T:222-334): mine, handled by me, my reportees' (non-conf) tickets, tickets I manage.
      const conds: string[] = [];
      for (const id of caller.myIds) {
        conds.push(
          `assigned_to_user_id.eq.${id}`,
          `assigned_history.cs.["${id}"]`,
          `raised_by_user_id.eq.${id}`,
          `and(${NON_CONF},manager_user_id.eq.${id})`,
          `and(${NON_CONF},employee_snapshot->>manager_user_id.eq.${id})`
        );
      }
      const code = caller.profile?.employee_code;
      if (code) conds.push(`and(${NON_CONF},employee_snapshot->>manager_code.eq.${pgq(String(code))})`);
      const teamIds = [...team.ids].filter(isUuid).slice(0, 80);
      if (teamIds.length) {
        const list = teamIds.join(",");
        conds.push(
          `and(${NON_CONF},assigned_to_user_id.in.(${list}))`,
          `and(${NON_CONF},manager_user_id.in.(${list}))`,
          `and(${NON_CONF},raised_by_user_id.in.(${list}))`
        );
      }
      const teamCodes = [...team.codes].slice(0, 80);
      if (teamCodes.length) conds.push(`and(${NON_CONF},employee_snapshot->>code.in.(${teamCodes.map(pgq).join(",")}))`);
      query = query.or(conds.join(","));
    }

    if (type && (HR_TICKET_TYPES as readonly string[]).includes(type)) query = query.eq("ticket_type", type);
    if (status && /^[a-z_]{2,40}$/.test(status)) query = query.eq("status", status);

    // ?propertyId (web T:156-190): the frozen ticket property, the property name in the snapshot, or a ticket
    // raised by an active member of that property. Only a property of the caller's org; never matches an
    // anonymous ticket by its submitter (that would reveal who raised it).
    const propertyId = searchParams.get("propertyId");
    if (propertyId && propertyId !== "all") {
      if (!isUuid(propertyId)) return jsonError("Invalid property", 400);
      const [{ data: prop }, { data: members }] = await Promise.all([
        admin.from("properties").select("name, organization_id").eq("id", propertyId).maybeSingle(),
        admin.from("property_memberships").select("user_id").eq("property_id", propertyId).eq("is_active", true).limit(500),
      ]);
      if (!prop || (prop as any).organization_id !== caller.orgId) return jsonError("Property not found in this organization", 404);
      const orFilters = [`employee_snapshot->>property_id.eq.${propertyId}`];
      const cleanName = String((prop as any).name || "").replace(/[,()"\\*%]/g, " ").trim();
      if (cleanName) {
        orFilters.push(`employee_snapshot->>property_name.ilike.*${cleanName}*`, `employee_snapshot->>location.ilike.*${cleanName}*`);
      }
      const memberIds = [...new Set((members || []).map((m: any) => m.user_id).filter(isUuid))].slice(0, 100);
      if (memberIds.length) orFilters.push(`and(is_anonymous.not.is.true,raised_by_user_id.in.(${memberIds.join(",")}))`);
      query = query.or(orFilters.join(","));
    }

    const { data, error } = await query;
    if (error) {
      console.error("[hr/tickets] GET error:", error.message);
      return jsonError("Failed to fetch HR tickets", 500);
    }

    const ownerNames = await configOwnerNames(admin, cfg);
    const out = [];
    for (const t of data || []) {
      const access = computeAccess(caller, t, cfg, team);
      if (!access.canView) continue; // web post-filter T:452-480, same rules as the detail view
      // Every listed ticket carries a relation flag (mine / assigned / involved / team / org-wide) — S-M3 / A-M2.
      if (!hasListRelation(access)) continue;
      out.push(shapeTicket(t, access, cfg, ownerNames));
    }

    // SLA auto-escalation for this org (web runs it on its list GET, T:107-112) — after the response, throttled.
    const slaOrgId = caller.orgId;
    after(() => maybeRunSlaEscalation(slaOrgId));

    return NextResponse.json(
      {
        success: true,
        data: out,
        viewer: {
          user_id: caller.userId,
          organization_id: caller.orgId,
          is_super_admin: caller.isSuperAdmin,
          is_hr: caller.isHr,
          is_director: caller.isDirector,
          can_view_org_wide: caller.isSuperAdmin || caller.isHr,
          has_team: team.ids.size > 0,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[hr/tickets] GET unexpected error:", err);
    return jsonError("Internal server error", 500);
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    // Explicit org (A-M3): body organization_id or query orgId, honoured only for one of the caller's orgs (403).
    const bodyOrg = body && typeof body === "object" ? body.organization_id : undefined;
    if (bodyOrg !== undefined && bodyOrg !== null && bodyOrg !== "" && typeof bodyOrg !== "string") {
      return jsonError("Invalid organization", 400);
    }
    const selector = (typeof bodyOrg === "string" && bodyOrg) || new URL(request.url).searchParams.get("orgId");
    const caller = await resolveHrCaller(request, { selector });
    if (isCallerError(caller)) return caller;
    if (!body || typeof body !== "object") return jsonError("Invalid request body", 400);

    const subject = typeof body.subject === "string" ? body.subject.trim() : "";
    const description = typeof body.description === "string" ? body.description.trim() : "";
    const categoryId = body.category_id;
    if (!isUuid(categoryId) || !subject || !description) {
      return jsonError("Category, subject, and description are required", 400);
    }
    if (subject.length > 300 || description.length > 10000) return jsonError("Subject or description is too long", 400);

    let requestedType = typeof body.ticket_type === "string" ? body.ticket_type : null;
    if (requestedType && !(HR_TICKET_TYPES as readonly string[]).includes(requestedType)) {
      return jsonError("Invalid ticket type", 400);
    }
    if (body.is_anonymous === true) requestedType = "anonymous_feedback";
    else if (body.is_confidential === true && requestedType !== "anonymous_feedback") requestedType = "confidential_feedback";

    const priority = body.priority === undefined || body.priority === null ? "medium" : String(body.priority);
    if (!(HR_PRIORITIES as readonly string[]).includes(priority)) return jsonError("Invalid priority", 400);

    const attachmentUrls = validAttachmentUrls(body.attachment_urls);
    if (!attachmentUrls) return jsonError("Attachments must be files uploaded through HR upload", 400);

    const admin = createAdminClient();
    const orgId = caller.orgId;

    // 1. Category: active, and belonging to the caller's org (or a global default)
    const { data: category } = await admin.from("hr_ticket_categories").select("*").eq("id", categoryId).maybeSingle();
    if (!category || category.is_active === false || (category.organization_id && category.organization_id !== orgId)) {
      return jsonError("Invalid category", 404);
    }

    // 2. Type (web T:698-700 + CM:87-104 category match)
    let ticketType: HrTicketType = (requestedType as HrTicketType) || category.ticket_type;
    if (category.is_anonymous) ticketType = "anonymous_feedback";
    const typeMatches =
      category.ticket_type === ticketType ||
      (ticketType === "confidential_feedback" && category.is_confidential) ||
      (ticketType === "anonymous_feedback" && category.is_anonymous);
    if (!typeMatches) return jsonError("This category does not belong to the selected request type", 400);
    const isAnonymous = ticketType === "anonymous_feedback";
    const isConfidential = !isAnonymous && (ticketType === "confidential_feedback" || Boolean(category.is_confidential));
    if (isConfidential) ticketType = "confidential_feedback";
    const confOrAnon = isAnonymous || isConfidential;
    if (isAnonymous && !validAttachmentUrls(attachmentUrls, true)) {
      return jsonError("Attachments on anonymous feedback must be uploaded anonymously. Please attach the files again.", 400);
    }

    const me = caller.userId;
    // Requester snapshot / routing: linked profile, else the email-matched unlinked one (S-M1: never authority).
    const emp = caller.requesterProfile;
    const empLocation = emp?.location || "Head Office";

    // 3. Ticket number (web T:678-695). Anonymous: no location, so the number carries no location initials (L4).
    let ticketNumber = "";
    try {
      const { data: gen, error: rpcErr } = await admin.rpc("generate_hr_ticket_number", {
        p_org_id: orgId,
        p_property_id: null,
        p_location: isAnonymous ? null : empLocation,
      });
      if (!rpcErr && typeof gen === "string") ticketNumber = gen;
    } catch {
      // fall back below
    }
    if (!ticketNumber) {
      const loc = isAnonymous
        ? "GEN"
        : empLocation.split(" ").map((w) => w[0] || "").join("").substring(0, 2).toUpperCase() || "HO";
      ticketNumber = `HR-${loc}-${new Date().getFullYear()}-${Math.floor(10000 + Math.random() * 90000)}`;
    }

    // 4. L1 routing (web T:702-838): never the submitter, and only active internal members of this org (S-H1).
    const cfg = await loadHrConfig(admin, orgId);

    // Property frozen on the ticket for property-wise escalation (web T:775-801, Grievance & HR Query only): the
    // submitter's single active property membership in this org, else the org primary property from Admin Config.
    let routingPropertyId: string | null = null;
    let routingPropertyName: string | null = null;
    if (isPropertyRoutedTicketType(ticketType)) {
      try {
        const { data: pms } = await admin
          .from("property_memberships")
          .select("property_id, property:properties(organization_id)")
          .eq("user_id", me)
          .eq("is_active", true);
        const orgPropertyIds = ((pms || []) as any[])
          .filter((m) => m.property_id && (!m.property?.organization_id || m.property.organization_id === orgId))
          .map((m) => String(m.property_id));
        const primary = typeof cfg.raw.primary_property_id === "string" ? cfg.raw.primary_property_id : null;
        routingPropertyId = pickTicketPropertyId(orgPropertyIds, primary);
        if (routingPropertyId) {
          const { data: rp } = await admin.from("properties").select("name, organization_id").eq("id", routingPropertyId).maybeSingle();
          const rpOrg = (rp as any)?.organization_id || null;
          if (!rp || (rpOrg && rpOrg !== orgId)) routingPropertyId = null; // deleted / other-org property: default chain
          else routingPropertyName = (rp as any).name || null;
        }
      } catch (e) {
        console.warn("[hr/tickets] could not resolve the routing property:", e);
      }
    }

    // Property-rule people first, then the level's default people (web getLevelAssigneeCandidates).
    const configuredL1 = (await resolveConfigUserIds(admin, stepCandidates(cfg, ticketType, 1, routingPropertyId), orgId)).filter(
      (u) => u !== me
    );
    let firstOwner: string | null = configuredL1[0] || null;
    let routingMode = configuredL1.length ? "custom_admin_config" : "direct_reporting_manager";
    // No L1 people: the owner type of the flow's Level 1 in Admin Config (web T:838-844), else the type's default.
    const ownerType = String(configuredLevels(cfg, ticketType)[0]?.ownerType || DEFAULT_LEVEL_OWNER_TYPES[ticketType]?.[0] || "");
    const managerUserId: string | null = emp?.reporting_manager_id || emp?.alternate_manager_id || null;
    const orgMember = async (uid: unknown): Promise<string | null> =>
      typeof uid === "string" && uid && uid !== me && (await isInternalMember(admin, orgId, uid)) ? uid : null;
    const defaultOwner = await orgMember(category.default_hr_owner_id);

    if (!firstOwner) {
      if (confOrAnon || ownerType === "director" || ownerType === "super_admin") {
        routingMode = "director_channel";
        firstOwner = await firstAuthority(admin, "is_director_authority", orgId, [me]);
      } else if (ownerType === "hr_head") {
        routingMode = "hr_direct";
        firstOwner = (await firstAuthority(admin, "is_hr_authority", orgId, [me])) || defaultOwner;
      } else if (ownerType === "hr" || ownerType !== "reporting_manager") {
        // "hr", or "custom" with nobody configured: HR (category default HR owner first, as before).
        routingMode = "hr_direct";
        firstOwner =
          defaultOwner ||
          (await firstAuthority(admin, "is_hr_manager_authority", orgId, [me])) ||
          (await firstAuthority(admin, "is_hr_authority", orgId, [me]));
      } else {
        firstOwner = await orgMember(managerUserId);
        if (!firstOwner && emp?.reporting_manager_code) {
          const { data: mgr } = await admin
            .from("employee_profiles")
            .select("user_id")
            .eq("organization_id", orgId)
            .eq("employee_code", String(emp.reporting_manager_code).trim())
            .not("user_id", "is", null)
            .limit(1)
            .maybeSingle();
          firstOwner = await orgMember(mgr?.user_id);
        }
        if (!firstOwner) {
          routingMode = "hr_fallback_no_manager";
          firstOwner =
            (await firstAuthority(admin, "is_hr_authority", orgId, [me])) ||
            (await firstAuthority(admin, "is_hr_manager_authority", orgId, [me])) ||
            defaultOwner;
          if (!firstOwner) {
            const { data: hrMember } = await admin
              .from("organization_memberships")
              .select("user_id")
              .eq("organization_id", orgId)
              .eq("is_active", true)
              .in("role", ["hr", "hr_head", "hr_manager", "hr_ops", "org_super_admin"])
              .neq("user_id", me)
              .limit(1);
            firstOwner = (hrMember as any)?.[0]?.user_id || null;
          }
        }
      }
      if (!firstOwner && defaultOwner) firstOwner = defaultOwner;
    }

    // 5. SLA (web T:851-853: calendar days from the category's L1 TAT)
    const slaDays = Number(category.l1_sla_days) > 0 ? Number(category.l1_sla_days) : 3;
    const slaDueAt = new Date(Date.now() + slaDays * 24 * 60 * 60 * 1000).toISOString();

    // 6. Snapshot (web T:855-885); conf/anon bypass the manager, anonymous hides the submitter
    let managerName = emp?.reporting_manager_code || "N/A";
    if (managerUserId && !confOrAnon) {
      const { data: mu } = await admin.from("users").select("full_name, email").eq("id", managerUserId).maybeSingle();
      managerName = (mu as any)?.full_name || (mu as any)?.email || managerName;
    }
    // Only a manager who belongs to this org is linked to the ticket (S-H1: manager_user_id grants detail access).
    const effectiveManagerUserId = confOrAnon ? null : await orgMember(managerUserId);
    const submitterName = `${emp?.first_name || ""} ${emp?.last_name || ""}`.trim() || caller.fullName;
    const assignedHistory = [...new Set([firstOwner, ...configuredL1].filter((x): x is string => Boolean(x)))];

    const snapshot = {
      name: isAnonymous ? ANON_NAME : submitterName,
      code: isAnonymous ? "Hidden" : emp?.employee_code || "N/A",
      department: isAnonymous ? "Confidential" : emp?.department || "General",
      designation: isAnonymous ? "Confidential" : emp?.designation || "Staff",
      location: isAnonymous ? "Hidden" : routingPropertyName || empLocation,
      // Grievance / HR Query: the routing property frozen above (drives property-wise escalation for the ticket's life).
      property_id: isPropertyRoutedTicketType(ticketType) ? routingPropertyId : isAnonymous ? null : (emp as any)?.property_id || null,
      ...(isPropertyRoutedTicketType(ticketType) && routingPropertyName ? { property_name: routingPropertyName } : {}),
      manager_name: confOrAnon ? "Hidden" : managerName,
      manager_code: confOrAnon ? null : emp?.reporting_manager_code || null,
      manager_user_id: effectiveManagerUserId,
      assigned_history: assignedHistory,
      routing_mode: routingMode,
    };

    // 7. Insert
    const insertRow = {
      organization_id: orgId,
      ticket_number: ticketNumber,
      ticket_type: ticketType,
      category_id: category.id,
      raised_by_user_id: me,
      anonymous_token: isAnonymous ? `anon_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}` : null,
      employee_snapshot: snapshot,
      manager_user_id: effectiveManagerUserId,
      assigned_history: assignedHistory,
      subject,
      description,
      attachment_urls: attachmentUrls,
      current_level: 1,
      assigned_to_user_id: firstOwner,
      status: "new",
      priority,
      sla_due_at: slaDueAt,
      is_confidential: isConfidential,
      is_anonymous: isAnonymous,
    };
    const { data: created, error: insertErr } = await admin.from("hr_tickets").insert(insertRow).select(LIST_SELECT).single();
    if (insertErr || !created) {
      console.error("[hr/tickets] POST insert error:", insertErr?.message);
      return jsonError("Failed to create HR ticket", 500);
    }

    // 8. Audit (anonymous: no actor, web T:925)
    const { error: auditErr } = await admin.from("hr_ticket_audit_logs").insert({
      ticket_id: created.id,
      actor_user_id: isAnonymous ? null : me,
      action: "CREATED",
      new_values: { ticket_number: ticketNumber, status: "new", assigned_to: firstOwner },
    });
    if (auditErr) console.warn("[hr/tickets] audit insert failed:", auditErr.message);

    // 9. In-app + push (WhatsApp/email come from trg_hr_tickets_outbox)
    after(() => afterHrTicketCreated(created.id).catch((e) => console.error("[hr/tickets] notify error:", e)));

    const access = computeAccess(caller, created, cfg, null);
    return NextResponse.json({ success: true, data: shapeTicket(created, access, cfg) });
  } catch (err) {
    console.error("[hr/tickets] POST unexpected error:", err);
    return jsonError("Internal server error", 500);
  }
}
