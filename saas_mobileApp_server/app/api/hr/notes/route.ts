/**
 * GET /api/hr/notes — HR Notes Tracker (port of web saas_one app/api/hr/notes/route.ts).
 *
 * Query: type = all | internal | public, search, includeSubmitter = true (also accepts orgId when the caller is a
 * member of it). Returns the last 200 comments of the caller's org with their ticket.
 *
 * Who: HR tier, org super admin or a director (web shows the tab to HR roles, incl. director). Identity from the
 * bearer token only.
 * Confidential / anonymous tickets (web): only org super admin, a director, or a current/past handler.
 * Stricter than web:
 *   - org filter is applied in the query (web takes 200 rows from every org and then filters)
 *   - internal notes on a ticket the caller raised are hidden from them (web TD:635-649 rule)
 *   - on anonymous tickets every non-handler author is masked, not just the submitter fields
 */
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  ANON_NAME,
  anonHandlerIds,
  historyOf,
  isCallerError,
  jsonError,
  resolveHrCaller,
  ticketKinds,
} from "@/lib/hr/core";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const caller = await resolveHrCaller(request, { selector: searchParams.get("orgId") });
    if (isCallerError(caller)) return caller;
    if (!caller.isSuperAdmin && !caller.isHr && !caller.isDirector) {
      return jsonError("The notes tracker is available to HR, Directors and Org Super Admins only.", 403);
    }

    const noteType = searchParams.get("type") || "all";
    const search = (searchParams.get("search") || "").trim().toLowerCase().slice(0, 200);
    const includeSubmitter = searchParams.get("includeSubmitter") === "true";

    const admin = createAdminClient();
    let query = admin
      .from("hr_ticket_comments")
      .select(
        `id, ticket_id, sender_user_id, sender_name, content, attachment_urls, is_internal, created_at,
         sender:users!sender_user_id(id, email, full_name, user_photo_url),
         ticket:hr_tickets!ticket_id!inner(
           id, ticket_number, organization_id, subject, status, ticket_type, current_level, is_confidential,
           is_anonymous, employee_snapshot, raised_by_user_id, assigned_to_user_id, assigned_history,
           category:hr_ticket_categories!category_id(category_name),
           raised_by:users!raised_by_user_id(id, email, full_name)
         )`
      )
      .eq("ticket.organization_id", caller.orgId)
      .order("created_at", { ascending: false })
      .limit(200);
    if (noteType === "internal") query = query.eq("is_internal", true);
    else if (noteType === "public") query = query.eq("is_internal", false);

    const { data: comments, error } = await query;
    if (error) {
      console.error("[hr/notes] query failed:", error.message);
      return jsonError("Could not load HR notes", 500);
    }

    // Author designation / photo from employee_profiles (web 56-70), this org only.
    const authorIds = [...new Set((comments || []).map((c: any) => c.sender_user_id).filter(Boolean))] as string[];
    const authors = new Map<string, any>();
    if (authorIds.length) {
      const { data: profs } = await admin
        .from("employee_profiles")
        .select("user_id, designation, first_name, last_name")
        .eq("organization_id", caller.orgId)
        .in("user_id", authorIds);
      (profs || []).forEach((p: any) => p.user_id && authors.set(p.user_id, p));
    }

    const out: any[] = [];
    for (const c of (comments || []) as any[]) {
      const t = c.ticket;
      if (!t || t.organization_id !== caller.orgId) continue;
      const { isAnon, confOrAnon } = ticketKinds(t);
      const isSubmitter = Boolean(t.raised_by_user_id && caller.myIds.includes(t.raised_by_user_id));
      const isHandler = caller.myIds.some((id) => id === t.assigned_to_user_id || historyOf(t).includes(id));

      // Conf / anon: super admin, director, or a current / past handler (web 95-104).
      if (confOrAnon && !(caller.isSuperAdmin || caller.isDirector || isHandler)) continue;
      // Internal notes never reach the ticket's own submitter (unless super admin).
      if (c.is_internal && isSubmitter && !caller.isSuperAdmin) continue;

      // Anonymous: only handlers keep their identity (lib/hr/core shapeComment rule).
      const handlerIds = isAnon ? anonHandlerIds(t) : null;
      const authorMasked = isAnon && !(c.sender_user_id && handlerIds!.has(c.sender_user_id));

      // Submitter-side replies are hidden unless asked for (web 87-93). On anonymous tickets the submitter's
      // replies have no sender, so a masked public reply counts as the submitter's.
      if (!includeSubmitter && !c.is_internal) {
        const bySubmitter = isAnon
          ? authorMasked
          : Boolean(
              (c.sender_user_id && t.raised_by_user_id && c.sender_user_id === t.raised_by_user_id) ||
                (c.sender?.email && t.raised_by?.email && String(c.sender.email).toLowerCase() === String(t.raised_by.email).toLowerCase())
            );
        if (bySubmitter) continue;
      }

      const author = c.sender_user_id ? authors.get(c.sender_user_id) : null;
      const snap = t.employee_snapshot || {};
      const authorName = authorMasked
        ? ANON_NAME
        : c.sender?.full_name || (author ? `${author.first_name || ""} ${author.last_name || ""}`.trim() : "") || c.sender_name || "HR Handler";

      out.push({
        id: c.id,
        ticket_id: t.id,
        ticket_number: t.ticket_number || "",
        ticket_subject: t.subject || "",
        ticket_type: t.ticket_type,
        ticket_status: t.status,
        ticket_level: Number(t.current_level) || 1,
        ticket_category: t.category?.category_name || "HR Request",
        is_confidential: Boolean(t.is_confidential),
        is_anonymous: isAnon,
        submitter_name: isAnon ? ANON_NAME : snap.name || t.raised_by?.full_name || "Employee",
        submitter_department: isAnon ? "Confidential" : snap.department || "Operations",
        submitter_location: isAnon ? "Hidden" : snap.location || "Head Office",
        author_id: authorMasked ? null : c.sender_user_id ?? null,
        author_name: authorName,
        author_photo: authorMasked ? null : c.sender?.user_photo_url || null,
        author_role: authorMasked ? "Employee" : author?.designation || (c.is_internal ? "HR Handler (Internal)" : "HR Team"),
        content: c.content || "",
        attachment_urls: Array.isArray(c.attachment_urls) ? c.attachment_urls : [],
        is_internal: Boolean(c.is_internal),
        is_mine: Boolean(!authorMasked && c.sender_user_id && c.sender_user_id === caller.userId),
        created_at: c.created_at,
      });
    }

    const results = search
      ? out.filter((n) =>
          [n.content, n.ticket_number, n.ticket_subject, n.author_name, n.submitter_name, n.ticket_category].some((v) =>
            String(v || "").toLowerCase().includes(search)
          )
        )
      : out;

    return NextResponse.json({ success: true, total: results.length, data: results }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    console.error("[hr/notes] unexpected error:", err);
    return jsonError("Internal server error", 500);
  }
}
