/**
 * HR SLA auto-escalation — port of web saas_one backend/lib/hr/slaEscalation.ts (runAutoSlaEscalation), which web
 * runs (throttled, in the background) from its HR list GET (W app/api/hr/tickets/route.ts:107-112). The mobile list
 * GET calls `maybeRunSlaEscalation(orgId)` after its response is sent.
 *
 * Same rules, order and audit rows as web, with these differences on purpose:
 *   - one org per run (the caller's), with that org's Admin Config (web reads one arbitrary org's config for all)
 *   - every next owner must be an active internal member of the ticket's org (S-H1); otherwise the next fallback
 *   - levels capped at the DB's 1..4 (hr_tickets.current_level CHECK); web allows up to the configured count
 *   - optimistic update guard (status, level, handler unchanged) so two instances never double-escalate
 * Notifications: none here, like web (WhatsApp / email come from the hr_tickets outbox trigger).
 *
 * Throttle: at most one run per org per 5 minutes per server instance (in-memory, best effort), never concurrent
 * for the same org, never throws to the caller.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import {
  type Admin,
  DB_MAX_LEVEL,
  configuredLevels,
  firstAuthority,
  isInternalMember,
  loadHrConfig,
  resolveConfigUserIds,
  stepCandidates,
} from "./core";
import { getTicketPropertyId } from "./levelAssignees";

const SLA_THROTTLE_MS = 5 * 60 * 1000;
const MAX_TICKETS_PER_RUN = 200;
const lastRun = new Map<string, number>();
const running = new Set<string>();

/** Throttled, fire-and-forget entry point for the list GET. Never throws. */
export async function maybeRunSlaEscalation(orgId: string | null | undefined): Promise<void> {
  if (!orgId) return;
  const now = Date.now();
  if (running.has(orgId) || now - (lastRun.get(orgId) || 0) < SLA_THROTTLE_MS) return;
  lastRun.set(orgId, now);
  running.add(orgId);
  try {
    const r = await runAutoSlaEscalation(createAdminClient(), orgId);
    if (r.escalated.length) console.log(`[hr-sla] org ${orgId}: escalated ${r.escalated.length} of ${r.breached} breached ticket(s)`);
  } catch (err) {
    console.error("[hr-sla] auto-escalation failed:", err);
  } finally {
    running.delete(orgId);
  }
}

export async function runAutoSlaEscalation(
  admin: Admin,
  orgId: string
): Promise<{ breached: number; escalated: { id: string; ticket_number: string; newLevel: number; assignedTo: string }[] }> {
  const nowIso = new Date().toISOString();
  const cfg = await loadHrConfig(admin, orgId);

  // Open tickets of this org whose SLA has passed (web: status not resolved/closed/cancelled/pending_acknowledgement)
  const { data: breached, error } = await admin
    .from("hr_tickets")
    .select("*, category:hr_ticket_categories(*)")
    .eq("organization_id", orgId)
    .lt("sla_due_at", nowIso)
    .not("status", "in", '("resolved","closed","cancelled","pending_acknowledgement")')
    .or(`current_level.lt.${DB_MAX_LEVEL},current_level.is.null`)
    .order("sla_due_at", { ascending: true })
    .limit(MAX_TICKETS_PER_RUN);
  if (error) throw new Error(error.message);

  const escalated: { id: string; ticket_number: string; newLevel: number; assignedTo: string }[] = [];

  for (const ticket of (breached || []) as any[]) {
    try {
      const next = await escalateOne(admin, orgId, ticket, cfg);
      if (next) escalated.push(next);
    } catch (err) {
      console.error(`[hr-sla] ticket ${ticket?.id} failed:`, err);
    }
  }
  return { breached: (breached || []).length, escalated };
}

async function escalateOne(admin: Admin, orgId: string, ticket: any, cfg: Awaited<ReturnType<typeof loadHrConfig>>) {
  const ticketType = String(ticket.ticket_type || ticket.category?.ticket_type || "grievance");
  const customFlowLevels = configuredLevels(cfg, ticketType);
  const maxLevelForFlow = Math.min(customFlowLevels.length > 0 ? customFlowLevels.length : 4, DB_MAX_LEVEL);
  const currentLevel = Number(ticket.current_level) || 1;
  if (currentLevel >= maxLevelForFlow) return null; // already at the final level

  const nextLevel = currentLevel + 1;
  const raisedBy: string | null = ticket.raised_by_user_id || null;
  const currentOwner: string | null = ticket.assigned_to_user_id || null;
  const isConfOrAnon =
    Boolean(ticket.is_confidential) ||
    Boolean(ticket.is_anonymous) ||
    ticketType === "confidential_feedback" ||
    ticketType === "anonymous_feedback" ||
    Boolean(ticket.category?.is_confidential) ||
    Boolean(ticket.category?.is_anonymous);

  // Property-aware (web slaEscalation:59): the ticket property's rule people first, then the level's defaults.
  const levelCustomAssignees = stepCandidates(cfg, ticketType, nextLevel, getTicketPropertyId(ticket));
  const hasExplicitCustomAssignees = levelCustomAssignees.length > 0;

  const nextLevelCategorySla = ticket.category ? ticket.category[`l${nextLevel}_sla_days`] : undefined;
  const hasCategoryNextSla = nextLevelCategorySla !== undefined && nextLevelCategorySla !== null && Number(nextLevelCategorySla) > 0;

  // Category explicitly null for this level and no custom assignees → this level is unconfigured (terminal)
  if (ticket.category && nextLevelCategorySla === null && !hasExplicitCustomAssignees) return null;
  // Confidential / anonymous: only escalate into a level configured with assignees or a TAT
  if (isConfOrAnon && !hasExplicitCustomAssignees && !hasCategoryNextSla) return null;

  let nextAssigneeId: string | null = null;

  if (hasExplicitCustomAssignees) {
    // Config order; org members only (resolveConfigUserIds); never the submitter
    const users = await resolveConfigUserIds(admin, levelCustomAssignees, orgId);
    nextAssigneeId = users.find((u) => u !== raisedBy) || null;
  }

  if (!nextAssigneeId) {
    const exclude = [raisedBy, currentOwner];
    if (isConfOrAnon) {
      // Confidential / anonymous tickets go only to a Director
      nextAssigneeId = await firstAuthority(admin, "is_director_authority", orgId, exclude);
      if (!nextAssigneeId) return null;
    } else if (nextLevel === 2) {
      nextAssigneeId =
        (await firstAuthority(admin, "is_hr_manager_authority", orgId, exclude)) ||
        (await firstAuthority(admin, "is_hr_authority", orgId, exclude));
    } else if (nextLevel === 3) {
      nextAssigneeId = await firstAuthority(admin, "is_hr_authority", orgId, exclude);
    } else {
      nextAssigneeId = await firstAuthority(admin, "is_director_authority", orgId, exclude);
    }
  }

  // Standard tickets only: any authority, then an org super admin of THIS org, then the current owner
  if (!nextAssigneeId && !isConfOrAnon) {
    const exclude = [raisedBy, currentOwner];
    nextAssigneeId =
      (await firstAuthority(admin, "is_director_authority", orgId, exclude)) ||
      (await firstAuthority(admin, "is_hr_authority", orgId, exclude)) ||
      (await firstAuthority(admin, "is_hr_manager_authority", orgId, exclude));
    if (!nextAssigneeId) {
      let q = admin
        .from("organization_memberships")
        .select("user_id")
        .eq("organization_id", orgId)
        .eq("is_active", true)
        .in("role", ["org_super_admin", "ops_super_admin"])
        .order("user_id", { ascending: true })
        .limit(5);
      if (raisedBy) q = q.neq("user_id", raisedBy);
      const { data: supers } = await q;
      nextAssigneeId = ((supers || []) as any[]).map((m) => m.user_id).find(Boolean) || null;
      if (!nextAssigneeId && currentOwner && (await isInternalMember(admin, orgId, currentOwner))) {
        nextAssigneeId = currentOwner;
      }
    }
  }

  if (!nextAssigneeId || nextAssigneeId === raisedBy) return null;

  // Next level TAT: default, then the flow level config (sla_days / slaText), then the category's lN_sla_days
  let nextLevelSlaDays = nextLevel === 2 ? 7 : nextLevel === 3 ? 10 : nextLevel === 4 ? 12 : nextLevel * 3;
  const nextLevelObj = customFlowLevels[nextLevel - 1];
  if (nextLevelObj) {
    if (nextLevelObj.sla_days && !isNaN(Number(nextLevelObj.sla_days))) {
      nextLevelSlaDays = Number(nextLevelObj.sla_days);
    } else if (typeof nextLevelObj.slaText === "string") {
      const m = nextLevelObj.slaText.match(/(\d+)\s*working\s*day/i) || nextLevelObj.slaText.match(/(\d+)\s*day/i);
      if (m && m[1]) nextLevelSlaDays = Number(m[1]);
    }
  }
  if (ticket.category) {
    const v = ticket.category[`l${nextLevel}_sla_days`];
    if (v !== undefined && v !== null && !isNaN(Number(v))) nextLevelSlaDays = Number(v);
  }
  const now = new Date();
  const newSla = new Date(now.getTime() + nextLevelSlaDays * 24 * 60 * 60 * 1000);

  const snapshot = { ...(ticket.employee_snapshot || {}) };
  const updatedHistory = [
    ...new Set(
      [
        ...(Array.isArray(ticket.assigned_history) ? ticket.assigned_history : []),
        ...(Array.isArray(snapshot.assigned_history) ? snapshot.assigned_history : []),
        currentOwner,
        nextAssigneeId,
      ].filter((x): x is string => typeof x === "string" && Boolean(x))
    ),
  ];
  snapshot.assigned_history = updatedHistory;

  let upd = admin
    .from("hr_tickets")
    .update({
      current_level: nextLevel,
      assigned_to_user_id: nextAssigneeId,
      status: "escalated",
      employee_snapshot: snapshot,
      assigned_history: updatedHistory,
      sla_due_at: newSla.toISOString(),
      updated_at: now.toISOString(),
    })
    .eq("id", ticket.id)
    .eq("organization_id", orgId)
    .eq("status", ticket.status);
  upd = ticket.current_level === null || ticket.current_level === undefined ? upd.is("current_level", null) : upd.eq("current_level", ticket.current_level);
  upd = currentOwner ? upd.eq("assigned_to_user_id", currentOwner) : upd.is("assigned_to_user_id", null);
  const { data: updated, error } = await upd.select("id").maybeSingle();
  if (error) throw new Error(error.message);
  if (!updated) return null; // changed meanwhile (another instance / a handler) — skip

  // Same audit row as web (no actor → shown as "System")
  const { error: auditErr } = await admin.from("hr_ticket_audit_logs").insert({
    ticket_id: ticket.id,
    action: `AUTO_ESCALATED_SLA_BREACH_L${nextLevel}`,
    old_values: { level: ticket.current_level, status: ticket.status },
    new_values: { level: nextLevel, status: "escalated", assigned_to: nextAssigneeId },
  });
  if (auditErr) console.warn("[hr-sla] audit insert failed:", auditErr.message);

  return { id: String(ticket.id), ticket_number: String(ticket.ticket_number || ""), newLevel: nextLevel, assignedTo: nextAssigneeId };
}
