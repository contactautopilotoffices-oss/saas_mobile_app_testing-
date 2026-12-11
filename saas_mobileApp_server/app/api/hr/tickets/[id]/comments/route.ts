/**
 * GET  /api/hr/tickets/[id]/comments — discussion the caller may see (web TC:9-163).
 * POST /api/hr/tickets/[id]/comments — reply or internal note (web TC:165-301) with the stricter HR15 checks:
 *   - only people who may view the ticket can post
 *   - `is_internal` only for staff who may see internal notes (never the submitter)
 *   - anonymous ticket: anyone who is not a handler (incl. the submitter) is stored as "Anonymous Employee"
 *     with no sender id; the audit row has no actor either
 * Column is `content`; `sender_name` is NOT NULL (M/20260910000001:150-159).
 */
import { NextRequest, NextResponse, after } from "next/server";
import {
  ANON_NAME,
  SUBMITTER_REPLY_KEY,
  anonHandlerIds,
  jsonError,
  shapeComment,
  submitterCommentIds,
  ticketKinds,
  validAttachmentUrls,
} from "@/lib/hr/core";
import { loadTicketContext } from "@/lib/hr/ticketContext";
import { afterHrTicketCommentAdded } from "@/lib/hr/notifications";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: Ctx) {
  try {
    const { id } = await context.params;
    const ctx = await loadTicketContext(request, id, "*");
    if (ctx instanceof NextResponse) return ctx;
    const { admin, caller, ticket, access } = ctx;

    const includeInternal = new URL(request.url).searchParams.get("includeInternal") !== "false";
    let query = admin
      .from("hr_ticket_comments")
      .select("*, sender:users!sender_user_id(id, full_name, email, user_photo_url)")
      .eq("ticket_id", ticket.id)
      .order("created_at", { ascending: true });
    if (!(includeInternal && access.canViewInternal)) query = query.eq("is_internal", false);

    const { data, error } = await query;
    if (error) {
      console.error("[hr/comments] GET error:", error.message);
      return jsonError("Could not load the discussion", 500);
    }
    // Anonymous submitter: their own replies are stored without a sender id; the reply audit rows tag them (L8).
    let submitterReplies: ReturnType<typeof submitterCommentIds> | undefined;
    if (ticketKinds(ticket).isAnon && access.isSubmitter) {
      const { data: logs } = await admin
        .from("hr_ticket_audit_logs")
        .select("new_values")
        .eq("ticket_id", ticket.id)
        .in("action", ["PUBLIC_REPLY_ADDED", "INTERNAL_NOTE_ADDED"])
        .limit(1000);
      submitterReplies = submitterCommentIds(logs || []);
    }
    return NextResponse.json({
      success: true,
      data: (data || []).map((c: any) => shapeComment(c, ticket, caller, submitterReplies)),
    });
  } catch (err) {
    console.error("[hr/comments] GET unexpected error:", err);
    return jsonError("Internal server error", 500);
  }
}

export async function POST(request: NextRequest, context: Ctx) {
  try {
    const { id } = await context.params;
    const ctx = await loadTicketContext(request, id, "*");
    if (ctx instanceof NextResponse) return ctx;
    const { admin, caller, ticket, access } = ctx;

    const body = ((await request.json().catch(() => null)) || {}) as Record<string, unknown>;
    const content = typeof body.content === "string" ? body.content.trim() : (typeof body.message === "string" ? body.message.trim() : "");
    if (!content) return jsonError("Comment content is required", 400);
    if (content.length > 5000) return jsonError("Comment is too long (max 5000 characters)", 400);
    const isInternal = body.is_internal === true;
    const attachmentUrls = validAttachmentUrls(body.attachment_urls);
    if (!attachmentUrls) return jsonError("Attachments must be files uploaded through HR upload", 400);

    if (!access.canComment) return jsonError("You cannot reply on this ticket.", 403);
    if (isInternal && !access.canAddInternalNote) {
      return jsonError("Only HR handlers can add internal notes.", 403);
    }

    const { isAnon } = ticketKinds(ticket);
    const me = caller.userId;
    let senderId: string | null = me;
    let senderName = caller.fullName || "Handler / Support";
    if (isAnon) {
      // Web TC:236-244 keeps super admins' identity; owner decision 2 masks everyone but handlers.
      const handler = anonHandlerIds(ticket).has(me);
      if (!handler) {
        senderId = null;
        senderName = ANON_NAME;
        if (!validAttachmentUrls(attachmentUrls, true)) {
          return jsonError("Attachments on anonymous tickets must be uploaded anonymously. Please attach the files again.", 400);
        }
      }
    }

    const { data: comment, error } = await admin
      .from("hr_ticket_comments")
      .insert({
        ticket_id: ticket.id,
        sender_user_id: senderId,
        sender_name: senderName,
        content,
        attachment_urls: attachmentUrls,
        is_internal: isInternal,
      })
      .select("*")
      .single();
    if (error || !comment) {
      console.error("[hr/comments] POST insert error:", error?.message);
      return jsonError("Could not post the reply", 500);
    }

    const { error: auditErr } = await admin.from("hr_ticket_audit_logs").insert({
      ticket_id: ticket.id,
      actor_user_id: senderId,
      action: isInternal ? "INTERNAL_NOTE_ADDED" : "PUBLIC_REPLY_ADDED",
      // comment_id + by_submitter let the anonymous submitter recognise their own replies later (L8); both keys are
      // stripped from every timeline response (shapeAudit whitelist), so no one else learns who wrote what.
      new_values: {
        sender_name: senderName,
        is_internal: isInternal,
        content_snippet: content.substring(0, 50),
        comment_id: comment.id,
        [SUBMITTER_REPLY_KEY]: access.isSubmitter,
      },
    });
    if (auditErr) console.warn("[hr/comments] audit insert failed:", auditErr.message);

    const senderIsSubmitter = access.isSubmitter;
    after(() =>
      afterHrTicketCommentAdded(ticket.id, { content, sender_name: senderName, is_internal: isInternal }, me, senderIsSubmitter).catch(
        (e) => console.error("[hr/comments] notify error:", e)
      )
    );

    // The caller wrote it: is_mine true even when stored without a sender id.
    return NextResponse.json({ success: true, data: { ...shapeComment(comment, ticket, caller), is_mine: true } });
  } catch (err) {
    console.error("[hr/comments] POST unexpected error:", err);
    return jsonError("Internal server error", 500);
  }
}
