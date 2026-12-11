/**
 * GET   /api/hr/tickets/[id] — detail + comments + timeline + permissions (web TD:49-698), masked per viewer.
 * PATCH /api/hr/tickets/[id] — one lifecycle action (web TD:700-1074), actor = bearer user:
 *   in_progress | resolve (note) | force_close (note) | acknowledge (submitter) | reopen | escalate | reassign
 */
import { NextRequest, NextResponse, after } from "next/server";
import {
  ANON_NAME,
  DB_MAX_LEVEL,
  DEFAULT_LEVEL_OWNER_TYPES,
  type Admin,
  configOwnerNames,
  configuredLevels,
  configuredMaxLevel,
  designatedIds,
  firstAuthority,
  historyOf,
  isInternalAudit,
  isUuid,
  jsonError,
  maxLevelFor,
  manualEscalationOn,
  resolveConfigUserIds,
  resolveOwnerTypeUserId,
  shapeAudit,
  shapeComment,
  shapeTicket,
  stepAssignees,
  stepCandidates,
  submitterCommentIds,
  ticketKinds,
} from "@/lib/hr/core";
import { loadTicketContext } from "@/lib/hr/ticketContext";
import { getTicketPropertyId } from "@/lib/hr/levelAssignees";
import {
  afterHrTicketAcknowledged,
  afterHrTicketEscalated,
  afterHrTicketReassigned,
  afterHrTicketStatusUpdated,
} from "@/lib/hr/notifications";

type Ctx = { params: Promise<{ id: string }> };

const nameOf = (u: any) => u?.full_name || u?.email || null;

async function userNames(admin: Admin, ids: (string | null)[]): Promise<Map<string, string>> {
  const clean = [...new Set(ids.filter((x): x is string => isUuid(x)))];
  const out = new Map<string, string>();
  if (!clean.length) return out;
  const { data } = await admin.from("users").select("id, full_name, email").in("id", clean);
  (data || []).forEach((u: any) => out.set(u.id, nameOf(u) || "User"));
  return out;
}

function profileDetail(p: any, u: any, fallbackId: string | null) {
  const loc = p?.location && String(p.location).toLowerCase() !== "hidden" ? p.location : "Head Office";
  return {
    id: p?.user_id || fallbackId,
    full_name: u?.full_name || u?.email || `${p?.first_name || ""} ${p?.last_name || ""}`.trim() || "Assigned User",
    email: u?.email || p?.email || "",
    phone: p?.phone || u?.phone || "",
    photo_url: u?.user_photo_url || null,
    employee_code: p?.employee_code || "N/A",
    department: p?.department || "Operations",
    designation: p?.designation || "Level Owner",
    location: loc,
  };
}

export async function GET(request: NextRequest, context: Ctx) {
  try {
    const { id } = await context.params;
    const ctx = await loadTicketContext(request, id);
    if (ctx instanceof NextResponse) return ctx;
    const { admin, caller, ticket: t, cfg, access } = ctx;
    const { isAnon, confOrAnon } = ticketKinds(t);
    const type = String(t.ticket_type || "grievance");
    const level = Number(t.current_level) || 1;

    const [commentsRes, auditRes, ownerNames] = await Promise.all([
      admin
        .from("hr_ticket_comments")
        .select("*, sender:users!sender_user_id(id, full_name, email, user_photo_url)")
        .eq("ticket_id", t.id)
        .order("created_at", { ascending: true }),
      admin
        .from("hr_ticket_audit_logs")
        .select("*, actor:users!actor_user_id(id, full_name, email)")
        .eq("ticket_id", t.id)
        .order("created_at", { ascending: false })
        .limit(300),
      configOwnerNames(admin, cfg),
    ]);

    // Anonymous submitter's own replies (stored without a sender id) are tagged in their audit rows (L8).
    const submitterReplies = isAnon && access.isSubmitter ? submitterCommentIds(auditRes.data || []) : undefined;
    const comments = (commentsRes.data || [])
      .filter((c: any) => access.canViewInternal || !c.is_internal)
      .map((c: any) => shapeComment(c, t, caller, submitterReplies));
    const auditLogs = (auditRes.data || [])
      .filter((l: any) => access.canViewInternal || !isInternalAudit(l))
      .map((l: any) => shapeAudit(l, t));

    // Handler of the ticket (web TD:418-496)
    let assignedToDetails: any = null;
    if (t.assigned_to_user_id) {
      const { data: hp } = await admin
        .from("employee_profiles")
        .select("id, user_id, organization_id, employee_code, first_name, last_name, email, phone, department, designation, location")
        .eq("user_id", t.assigned_to_user_id)
        .limit(5);
      const prof = (hp || []).find((p: any) => p.organization_id === t.organization_id) || (hp || [])[0] || null;
      assignedToDetails = profileDetail(prof, t.assigned_to, t.assigned_to_user_id);
    }

    // Everyone configured at the current level co-owns the ticket (web TD:498-541), property-aware (web TD:499)
    const levelIds = stepAssignees(cfg, type, level, t);
    const levelUsers: any[] = [];
    if (levelIds.length) {
      const userIds = await resolveConfigUserIds(admin, levelIds, t.organization_id);
      if (userIds.length) {
        const { data: lp } = await admin
          .from("employee_profiles")
          .select("id, user_id, organization_id, employee_code, first_name, last_name, email, phone, department, designation, location, user:users!employee_profiles_user_id_fkey(full_name, email, user_photo_url)")
          .in("user_id", userIds);
        for (const uid of userIds) {
          const p = (lp || []).find((r: any) => r.user_id === uid && r.organization_id === t.organization_id) || (lp || []).find((r: any) => r.user_id === uid);
          if (!p) continue;
          levelUsers.push({ ...profileDetail(p, (p as any).user, uid), is_primary_handler: uid === t.assigned_to_user_id });
        }
      }
    }
    if (!levelUsers.length && assignedToDetails) levelUsers.push({ ...assignedToDetails, is_primary_handler: true });

    // Escalation stepper (web TD:302-416), org-scoped owner lookup, capped at the DB's 4 levels
    const maxLevel = maxLevelFor(cfg, type);
    const levelsMeta = configuredLevels(cfg, type);
    const [hrMgr, hrHead, director] = await Promise.all([
      firstAuthority(admin, "is_hr_manager_authority", t.organization_id).then(async (x) => x || firstAuthority(admin, "is_hr_authority", t.organization_id)),
      firstAuthority(admin, "is_hr_authority", t.organization_id),
      firstAuthority(admin, "is_director_authority", t.organization_id),
    ]);
    const authNames = await userNames(admin, [hrMgr, hrHead, director]);
    const managerName =
      !confOrAnon && t.employee_snapshot?.manager_name && t.employee_snapshot.manager_name !== "N/A" ? t.employee_snapshot.manager_name : null;

    // Past level handlers from the audit logs & assigned_history (web 3b962b6c), so a completed step shows who
    // actually handled it instead of the current assignee or the config owner. Same reading as web: the CREATED row
    // (or the first assigned_history entry) is L1; each ESCALAT* row maps new/old level → assignee; the live level is
    // the current handler. Logs are read newest-first, as web's query orders them.
    const pastLevelAssigneeIds: Record<number, string> = {};
    const rawAudit: any[] = auditRes.data || [];
    const createdLog = rawAudit.find((l: any) => l.action === "CREATED");
    if (createdLog?.new_values?.assigned_to) {
      pastLevelAssigneeIds[1] = createdLog.new_values.assigned_to;
    } else if (Array.isArray(t.assigned_history) && t.assigned_history.length > 0) {
      pastLevelAssigneeIds[1] = t.assigned_history[0];
    }
    for (const log of rawAudit) {
      const act = String(log.action || "").toUpperCase();
      if (act.includes("ESCALAT")) {
        const lvl = Number(log.new_values?.level || log.new_values?.current_level || act.match(/L(\d+)/)?.[1]);
        const assignedId = log.new_values?.assigned_to || log.new_values?.assigned_to_user_id;
        if (lvl && assignedId) pastLevelAssigneeIds[lvl] = assignedId;
        const oldLvl = Number(log.old_values?.level || log.old_values?.current_level);
        const oldAssigned = log.old_values?.assigned_to || log.old_values?.assigned_to_user_id;
        if (oldLvl && oldAssigned && !pastLevelAssigneeIds[oldLvl]) pastLevelAssigneeIds[oldLvl] = oldAssigned;
      }
    }
    if (t.current_level && t.assigned_to_user_id) pastLevelAssigneeIds[t.current_level] = t.assigned_to_user_id;

    const historyUserMap = new Map<string, string>();
    const neededUserIds = Array.from(new Set(Object.values(pastLevelAssigneeIds).filter(Boolean)));
    if (neededUserIds.length > 0) {
      try {
        const { data: histUsers } = await admin.from("users").select("id, full_name, email").in("id", neededUserIds);
        (histUsers || []).forEach((u: any) => {
          historyUserMap.set(u.id, u.full_name || u.email || "Handler");
        });
      } catch (err) {
        console.warn("[hr/tickets/[id]] history users for escalation flow:", err);
      }
    }

    const escalationFlow = [];
    for (let i = 1; i <= maxLevel; i++) {
      let assignee = "";
      // A. The active level: its current handler.
      if (i === t.current_level && t.assigned_to?.full_name) assignee = t.assigned_to.full_name;
      // B. A past, completed level: the actual handler from the audit history.
      if (!assignee && i < t.current_level) {
        const pastUid = pastLevelAssigneeIds[i];
        if (pastUid && historyUserMap.has(pastUid)) assignee = historyUserMap.get(pastUid)!;
      }
      // C. Users configured for this level.
      if (!assignee) {
        const names = [...new Set(stepAssignees(cfg, type, i, t).map((cid) => ownerNames.get(cid)).filter(Boolean))];
        assignee = names.join(" & ");
      }
      if (!assignee && i === level && t.assigned_to) assignee = nameOf(t.assigned_to) || "";
      if (!assignee) {
        const meta = levelsMeta.find((l: any) => Number(l?.level) === i) || levelsMeta[i - 1];
        const ownerType = meta?.ownerType || DEFAULT_LEVEL_OWNER_TYPES[type]?.[i - 1];
        if (ownerType === "reporting_manager") assignee = managerName || "Reporting Manager";
        else if (ownerType === "hr") assignee = (hrMgr && authNames.get(hrMgr)) || "HR Ops";
        else if (ownerType === "hr_head") assignee = (hrHead && authNames.get(hrHead)) || "HR Head";
        else if (ownerType === "director" || ownerType === "super_admin") assignee = (director && authNames.get(director)) || "Director";
        else assignee = `Level ${i} Authority`;
      }
      escalationFlow.push({ level: i, label: levelLabel(levelsMeta, i), assignee });
    }

    // Submitter card (web TD:574-632): anonymous is always the masked card
    const snap = t.employee_snapshot || {};
    const submitterDetails = isAnon
      ? {
          id: null,
          full_name: ANON_NAME,
          email: "hidden",
          phone: "hidden",
          photo_url: null,
          employee_code: "Hidden",
          department: "Confidential",
          location: "Hidden",
          designation: "Confidential",
          manager_name: "Hidden",
          is_anonymous: true,
        }
      : {
          id: t.raised_by_user_id,
          full_name: snap.name || nameOf(t.raised_by) || "Employee",
          email: t.raised_by?.email || "",
          phone: t.raised_by?.phone || "",
          photo_url: t.raised_by?.user_photo_url || null,
          employee_code: snap.code || "N/A",
          department: snap.department || "Operations",
          location: snap.location || "Head Office",
          designation: snap.designation || "Staff",
          manager_name: confOrAnon ? "Hidden" : snap.manager_name || "N/A",
          is_anonymous: false,
        };

    const data = {
      ...shapeTicket(t, access, cfg, ownerNames),
      comments,
      audit_logs: auditLogs,
      escalation_flow: escalationFlow,
      assigned_level_users: levelUsers,
      assigned_to_details: assignedToDetails,
      submitter_details: submitterDetails,
      resolved_by: t.resolved_by ? { id: t.resolved_by.id, full_name: nameOf(t.resolved_by) || "HR Handler" } : null,
      permissions: {
        is_submitter: access.isSubmitter,
        is_current_handler: access.isCurrentHandler,
        can_view_internal: access.canViewInternal,
        can_comment: access.canComment,
        can_add_internal_note: access.canAddInternalNote,
        can_start: access.canStart,
        can_resolve: access.canResolve,
        can_force_close: access.canForceClose,
        can_escalate: access.canEscalate,
        can_reassign: access.canReassign,
        can_acknowledge_resolution: access.canAcknowledgeResolution,
        can_reopen: access.canReopen,
      },
    };
    return NextResponse.json({ success: true, data }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[hr/tickets/:id] GET unexpected error:", err);
    return jsonError("Internal server error", 500);
  }
}

function levelLabel(levelsMeta: any[], i: number): string {
  const m = levelsMeta.find((l: any) => Number(l?.level) === i) || levelsMeta[i - 1];
  const label = typeof m?.label === "string" && m.label.trim() ? m.label.trim() : "";
  return label ? `Level ${i} · ${label}` : `Level ${i}`;
}

// ── PATCH ───────────────────────────────────────────────────────────────────

type Action = "in_progress" | "resolve" | "force_close" | "acknowledge" | "reopen" | "escalate" | "reassign";

function readAction(body: Record<string, unknown>): Action | null {
  const a = typeof body.action === "string" ? body.action : "";
  if (["in_progress", "resolve", "force_close", "acknowledge", "reopen", "escalate", "reassign"].includes(a)) return a as Action;
  // Web request shapes (DM): {status:'in_progress'}, {status:'reopened'}, {force_close:true}, {escalate:true}
  if (body.escalate === true) return "escalate";
  if (body.force_close === true) return "force_close";
  if (body.status === "in_progress") return "in_progress";
  if (body.status === "reopened") return "reopen";
  if (body.status === "pending_acknowledgement" || body.status === "resolved") return "resolve";
  return null;
}

const text = (v: unknown, max = 2000) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function PATCH(request: NextRequest, context: Ctx) {
  try {
    const { id } = await context.params;
    const ctx = await loadTicketContext(request, id, "*");
    if (ctx instanceof NextResponse) return ctx;
    const { admin, caller, ticket: t, cfg, access } = ctx;

    const body = ((await request.json().catch(() => null)) || {}) as Record<string, unknown>;
    const action = readAction(body);
    if (!action) return jsonError("Unknown action", 400);

    const { isAnon, confOrAnon } = ticketKinds(t);
    const me = caller.userId;
    const now = new Date().toISOString();
    const level = Number(t.current_level) || 1;
    const type = String(t.ticket_type || "grievance");
    const snapshot = { ...(t.employee_snapshot || {}) };
    const updates: Record<string, unknown> = { updated_at: now };
    const audit: Record<string, unknown> = {};
    let auditAction = "STATUS_UPDATE";
    // On anonymous tickets the submitter is never linked to a new row (owner decision 2).
    const actorId = isAnon && access.isSubmitter ? null : me;
    let notify: (() => Promise<void>) | null = null;

    const submitterBlocked = () =>
      jsonError(
        "Ticket submitters cannot resolve, advance status, or force close their own tickets. Resolution must be completed by the assigned handler or HR.",
        403
      );
    const notHandler = () => jsonError("Only the current level assignee (or HR authority) can resolve or advance it.", 403);
    const closedAlready = () => jsonError("This ticket is no longer open.", 400);

    switch (action) {
      case "in_progress": {
        if (access.isSubmitter) return submitterBlocked();
        if (!access.canStart) {
          if (["pending_acknowledgement", "resolved", "closed", "cancelled"].includes(t.status)) return closedAlready();
          if (t.status === "in_progress") return jsonError("This ticket is already acknowledged.", 400);
          return notHandler();
        }
        updates.status = "in_progress";
        audit.status = "in_progress";
        notify = () => afterHrTicketStatusUpdated(t.id, "in_progress");
        break;
      }
      case "resolve": {
        if (access.isSubmitter) return submitterBlocked();
        if (!access.canResolve) return ["pending_acknowledgement", "resolved", "closed", "cancelled"].includes(t.status) ? closedAlready() : notHandler();
        const note = text(body.note ?? body.resolution_note);
        if (!note) return jsonError("A resolution note is strictly mandatory before resolving this ticket.", 400);
        Object.assign(updates, { status: "pending_acknowledgement", resolved_at: now, resolved_by_user_id: me, resolution_note: note });
        Object.assign(audit, { status: "pending_acknowledgement", resolution_note: note });
        auditAction = `RESOLVED_L${level}`;
        notify = () => afterHrTicketStatusUpdated(t.id, "pending_acknowledgement");
        break;
      }
      case "force_close": {
        if (access.isSubmitter) return jsonError("Ticket submitters cannot force close their own tickets.", 403);
        if (!access.canForceClose) {
          if (["pending_acknowledgement", "resolved", "closed", "cancelled"].includes(t.status)) return closedAlready();
          return jsonError(
            "Only HR roles (e.g. HR, HR Head, HR Manager) have permission to force close tickets. Super Admins and other administrative roles cannot force close tickets.",
            403
          );
        }
        const note = text(body.note ?? body.force_close_note ?? body.resolution_note);
        if (!note) return jsonError("A reason note is strictly mandatory to force close this ticket.", 400);
        Object.assign(snapshot, { force_closed: true, force_closed_at: now, force_closed_by_user_id: me, force_close_note: note });
        Object.assign(updates, {
          status: "pending_acknowledgement",
          resolved_at: now,
          resolved_by_user_id: me,
          resolution_note: note,
          employee_snapshot: snapshot,
        });
        Object.assign(audit, { status: "pending_acknowledgement", force_close_note: note });
        auditAction = "FORCE_CLOSED_BY_HR";
        notify = () => afterHrTicketStatusUpdated(t.id, "pending_acknowledgement");
        break;
      }
      case "acknowledge": {
        if (!access.canAcknowledgeResolution) {
          return access.isSubmitter
            ? jsonError("Only a resolved ticket can be acknowledged.", 400)
            : jsonError("Only the person who raised this ticket can acknowledge its resolution.", 403);
        }
        const note = text(body.note ?? body.acknowledgement_note, 1000) || "Confirmed & Acknowledged by Submitter";
        Object.assign(snapshot, { acknowledged_at: now, acknowledged_by_user_id: actorId, acknowledgement_note: note });
        Object.assign(updates, { status: "closed", closed_at: now, employee_snapshot: snapshot });
        Object.assign(audit, { status: "closed", acknowledgement_note: note });
        auditAction = "ACKNOWLEDGED_BY_CREATOR";
        notify = () => afterHrTicketAcknowledged(t.id);
        break;
      }
      case "reopen": {
        if (!access.canReopen) {
          return ["pending_acknowledgement", "resolved", "closed"].includes(t.status)
            ? jsonError("You cannot reopen this ticket.", 403)
            : jsonError("Only a resolved or closed ticket can be reopened.", 400);
        }
        Object.assign(updates, { status: "reopened", reopened_count: (Number(t.reopened_count) || 0) + 1 });
        audit.status = "reopened";
        auditAction = "REOPENED";
        notify = () => afterHrTicketStatusUpdated(t.id, "reopened");
        break;
      }
      case "escalate": {
        if (!manualEscalationOn(cfg, type)) {
          return jsonError("Manual escalation is not enabled for this ticket type in Admin Config.", 403);
        }
        if (!access.isCurrentHandler || access.isSubmitter) return jsonError("Only the current handler of this ticket can escalate it.", 403);
        if (["resolved", "closed", "pending_acknowledgement", "cancelled"].includes(t.status)) {
          return jsonError("Resolved or closed tickets cannot be escalated.", 400);
        }
        const nextLevel = level + 1;
        if (level >= configuredMaxLevel(cfg, type)) return jsonError("Ticket is already at the final escalation level.", 400);
        if (nextLevel > DB_MAX_LEVEL) {
          return jsonError(`Level ${DB_MAX_LEVEL} is the highest escalation level supported. Please resolve the ticket at this level.`, 400);
        }
        const exclude = [t.raised_by_user_id, t.assigned_to_user_id].filter(Boolean) as string[];
        // Property-aware (web TD:1004): the ticket property's rule people first, then the level's defaults.
        const candidates = stepCandidates(cfg, type, nextLevel, getTicketPropertyId(t));
        const stepUsers = (await resolveConfigUserIds(admin, candidates, t.organization_id)).filter(
          (u) => !exclude.includes(u)
        );
        let next: string | null = stepUsers[0] || null;
        if (!next) {
          const levelsMeta = configuredLevels(cfg, type);
          const ownerType = levelsMeta[nextLevel - 1]?.ownerType || DEFAULT_LEVEL_OWNER_TYPES[type]?.[nextLevel - 1];
          next = await resolveOwnerTypeUserId(admin, ownerType, t, exclude);
        }
        if (!next) {
          return jsonError(`No owner is configured for Level ${nextLevel}. Assign one in Admin Config → Escalation Tree.`, 409);
        }
        let slaDays = nextLevel === 2 ? 7 : nextLevel === 3 ? 10 : 12;
        if (t.category_id) {
          const { data: cat } = await admin.from("hr_ticket_categories").select("*").eq("id", t.category_id).maybeSingle();
          const v = (cat as any)?.[`l${nextLevel}_sla_days`];
          if (v !== undefined && v !== null && !isNaN(Number(v))) slaDays = Number(v);
        }
        const reason = text(body.reason ?? body.escalation_reason, 1000);
        Object.assign(updates, {
          current_level: nextLevel,
          status: "escalated",
          assigned_to_user_id: next,
          sla_due_at: new Date(Date.now() + slaDays * 86400000).toISOString(),
        });
        Object.assign(audit, { status: "escalated", current_level: nextLevel, assigned_to: next, ...(reason ? { escalation_reason: reason } : {}) });
        auditAction = `ESCALATED_L${nextLevel}`;
        notify = () => afterHrTicketEscalated(t.id, nextLevel);
        break;
      }
      case "reassign": {
        if (!access.canReassign) return jsonError("Only HR or an Org Super Admin can reassign an open ticket.", 403);
        const target = body.assigned_to_user_id;
        if (!isUuid(target)) return jsonError("Choose who should handle this ticket.", 400);
        if (target === t.raised_by_user_id) return jsonError("A ticket cannot be assigned to the person who raised it.", 400);
        if (target === t.assigned_to_user_id) return jsonError("This person already handles the ticket.", 400);
        const { data: mems } = await admin
          .from("organization_memberships")
          .select("role")
          .eq("user_id", target)
          .eq("organization_id", t.organization_id)
          .eq("is_active", true);
        const roles = (mems || []).map((m: any) => String(m.role || "").toLowerCase()).filter((r) => !/tenant|vendor/.test(r));
        if (!roles.length) return jsonError("That person is not an employee of this organization.", 400);
        // Every ticket type (web TD:777-812): only someone configured anywhere in this type's chain (default people
        // or any property rule), or an HR / HR-manager / director authority of this org. Confidential / anonymous
        // stay stricter (owner decision 3: normal HR may not open them): configured handlers or a Director only.
        const allowed = new Set(await resolveConfigUserIds(admin, [...designatedIds(cfg, type)], t.organization_id));
        if (!allowed.has(target)) {
          const { data: dp } = await admin
            .from("employee_profiles")
            .select("is_hr_authority, is_hr_manager_authority, is_director_authority, organization_id")
            .eq("user_id", target)
            .limit(5);
          const isAuthority = (dp || []).some(
            (p: any) =>
              (p.is_director_authority || (!confOrAnon && (p.is_hr_authority || p.is_hr_manager_authority))) &&
              (!p.organization_id || p.organization_id === t.organization_id)
          );
          if (!isAuthority) {
            return jsonError(
              confOrAnon
                ? "Confidential and anonymous tickets can only be assigned to a handler configured in Admin Config or a Director."
                : "Ticket can only be assigned to a designated handler configured in Admin Config (or an HR / director authority).",
              403
            );
          }
        }
        const note = text(body.note, 1000);
        updates.assigned_to_user_id = target;
        Object.assign(audit, { assigned_to: target, ...(note ? { note } : {}) });
        auditAction = "REASSIGNED";
        notify = () => afterHrTicketReassigned(t.id);
        break;
      }
    }

    // Keep assigned_history (root + snapshot) in step with a new handler (web TD:1007-1020)
    if (typeof updates.assigned_to_user_id === "string" && updates.assigned_to_user_id !== t.assigned_to_user_id) {
      const history = [...new Set([...historyOf(t), ...(Array.isArray(snapshot.assigned_history) ? snapshot.assigned_history : []), t.assigned_to_user_id, updates.assigned_to_user_id].filter(Boolean))];
      snapshot.assigned_history = history;
      updates.assigned_history = history;
      updates.employee_snapshot = snapshot;
    }

    // Optimistic guard: the row must still be in the state the checks ran against — status, level AND handler (L2).
    let guarded = admin.from("hr_tickets").update(updates).eq("id", t.id).eq("status", t.status);
    guarded = t.current_level === null || t.current_level === undefined ? guarded.is("current_level", null) : guarded.eq("current_level", t.current_level);
    guarded = t.assigned_to_user_id ? guarded.eq("assigned_to_user_id", t.assigned_to_user_id) : guarded.is("assigned_to_user_id", null);
    const { data: updated, error: updErr } = await guarded.select("id, status, current_level, assigned_to_user_id").maybeSingle();
    if (updErr) {
      console.error("[hr/tickets/:id] PATCH update error:", updErr.message);
      return jsonError("Could not update the ticket", 500);
    }
    if (!updated) return jsonError("This ticket was just updated by someone else. Refresh and try again.", 409);

    const { error: auditErr } = await admin.from("hr_ticket_audit_logs").insert({
      ticket_id: t.id,
      actor_user_id: actorId,
      action: auditAction,
      old_values: { status: t.status, level: t.current_level, assigned_to: t.assigned_to_user_id },
      new_values: audit,
    });
    if (auditErr) console.warn("[hr/tickets/:id] audit insert failed:", auditErr.message);

    if (notify) {
      const run = notify;
      after(() => run().catch((e) => console.error("[hr/tickets/:id] notify error:", e)));
    }

    return NextResponse.json({ success: true, data: updated });
  } catch (err) {
    console.error("[hr/tickets/:id] PATCH unexpected error:", err);
    return jsonError("Internal server error", 500);
  }
}
