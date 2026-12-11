/**
 * Loads an HR ticket for a route: authenticates the caller, evaluates roles in the ticket's org, loads the
 * org's Admin Config and computes access. Returns a 401/403/404 response when the caller may not view it.
 */
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  type Admin,
  type HrCaller,
  type HrConfig,
  type TicketAccess,
  callerForOrg,
  computeAccess,
  isCallerError,
  isUuid,
  jsonError,
  loadHrConfig,
  loadTeam,
  resolveHrCaller,
  ticketKinds,
} from "./core";

export const DETAIL_SELECT = `
  *,
  category:hr_ticket_categories(*),
  raised_by:users!raised_by_user_id(id, email, full_name, phone, user_photo_url),
  assigned_to:users!assigned_to_user_id(id, email, full_name, phone, user_photo_url),
  resolved_by:users!resolved_by_user_id(id, email, full_name, user_photo_url)
`;

/** Loads the ticket, the caller (roles in the ticket's org), config and access. */
export async function loadTicketContext(
  request: NextRequest,
  id: string,
  select = DETAIL_SELECT
): Promise<NextResponse | { admin: Admin; caller: HrCaller; ticket: any; cfg: HrConfig; access: TicketAccess }> {
  const base = await resolveHrCaller(request);
  if (isCallerError(base)) return base;
  if (!isUuid(id)) return jsonError("Ticket not found", 404);

  const admin = createAdminClient();
  const { data: ticket, error } = await admin.from("hr_tickets").select(select).eq("id", id).maybeSingle();
  if (error) {
    console.error("[hr/tickets/:id] load error:", error.message);
    return jsonError("Could not load the ticket", 500);
  }
  if (!ticket) return jsonError("Ticket not found", 404);

  const caller = await callerForOrg(base, (ticket as any).organization_id);
  const cfg = await loadHrConfig(admin, (ticket as any).organization_id);
  const t: any = ticket;
  const needsTeam = t.ticket_type === "grievance" && !ticketKinds(t).confOrAnon && caller.orgIds.includes(t.organization_id);
  const team = needsTeam ? await loadTeam(admin, caller) : null;
  const access = computeAccess(caller, t, cfg, team);

  if (!access.canView) {
    const { isAnon, isConf } = ticketKinds(t);
    const msg = isAnon
      ? "Anonymous feedback tickets are restricted to Org Super Admin, assigned users, and the submitter."
      : isConf
        ? "Confidential tickets are restricted to Org Super Admin, Director, and assigned users."
        : t.ticket_type === "grievance"
          ? "You are not authorized to view this grievance ticket."
          : "You are not authorized to view this ticket.";
    return jsonError(msg, 403);
  }
  return { admin, caller, ticket: t, cfg, access };
}

