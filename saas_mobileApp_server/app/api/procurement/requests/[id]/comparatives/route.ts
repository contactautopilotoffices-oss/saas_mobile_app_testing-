import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { getOrganizationRole, getUserProfile } from "@/lib/authorization";
import { canActOnComparative, getComparativeActor } from "../../../_lib/comparatives";

/**
 * POST /api/procurement/requests/[id]/comparatives — port of web POST (upload a comparative).
 * Body: { file_url?, total_cost?, vendor_details?, notes?, approver_uid? } — web baf5ef6f: a file OR a note
 * is enough to send the request for approval.
 *
 * Same rule as web: only the request's assignee or an org_super_admin / master_admin may
 * upload (mobile also accepts a master-admin profile, and requires the assignee to still
 * have access to the property). Inserts a 'pending_approval' comparative and moves the
 * request to 'pending_approval'.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: requestId } = await params;
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;

    const body = await request.json().catch(() => ({}));
    const { file_url, total_cost, vendor_details, notes, approver_uid } = body ?? {};
    const trimmedNotes = typeof notes === "string" ? notes.trim() : "";

    // Allow sending for approval with either an attachment OR notes (web baf5ef6f)
    if (!file_url && !trimmedNotes) {
      return NextResponse.json({ error: "Please attach a file or provide a note explaining the request" }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: mRequest } = await admin
      .from("material_requests")
      .select("assignee_uid, organization_id, property_id, ticket:tickets(organization_id)")
      .eq("id", requestId)
      .maybeSingle();
    if (!mRequest) return NextResponse.json({ error: "Request not found" }, { status: 404 });

    const ticket: any = Array.isArray(mRequest.ticket) ? mRequest.ticket[0] : mRequest.ticket;
    const orgId: string | null = ticket?.organization_id ?? mRequest.organization_id ?? null;
    const [profile, orgRole, access] = await Promise.all([
      getUserProfile(userId),
      orgId ? getOrganizationRole(userId, orgId) : Promise.resolve(null),
      mRequest.property_id ? getPropertyAccess(userId, mRequest.property_id) : Promise.resolve({ authorized: false as const }),
    ]);
    const isAdmin =
      !!profile?.is_master_admin || ["org_super_admin", "master_admin"].includes(String(orgRole || "").toLowerCase());
    const isAssignee = mRequest.assignee_uid === userId && access.authorized;
    if (!isAssignee && !isAdmin) {
      return NextResponse.json({ error: "Only the assigned procurement user can upload a comparative" }, { status: 403 });
    }

    const parsedCost =
      total_cost !== undefined && total_cost !== null && total_cost !== "" ? parseFloat(total_cost) : null;
    const { data: comparative, error: insertError } = await admin
      .from("material_request_comparatives")
      .insert({
        request_id: requestId,
        file_url: file_url || null,
        total_cost: Number.isFinite(parsedCost as number) ? parsedCost : null,
        vendor_details: vendor_details ?? null,
        notes: trimmedNotes || null,
        approver_uid: approver_uid || null,
        status: "pending_approval",
        created_by: userId,
      })
      .select()
      .single();
    if (insertError) {
      console.error("[saas-mobile-server] comparative insert error:", insertError);
      return NextResponse.json({ error: "Failed to upload comparative" }, { status: 500 });
    }

    const { error: statusError } = await admin
      .from("material_requests")
      .update({ status: "pending_approval", updated_at: new Date().toISOString() })
      .eq("id", requestId);
    if (statusError) console.error("[saas-mobile-server] comparative request status error:", statusError);

    return NextResponse.json({ success: true, comparative });
  } catch (error) {
    console.error("[saas-mobile-server] comparatives POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * PATCH /api/procurement/requests/[id]/comparatives
 * Port of web PATCH /api/procurement/requests/[id]/comparatives (approve / reject a comparative).
 *
 * Body: { comparative_id, status: 'approved' | 'rejected' | 'negotiating', approver_comment? }
 *
 * The comparative gets the status; the parent request becomes 'approved' when approved and
 * 'negotiating' otherwise; a ticket comment and a ticket activity entry are written.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: requestId } = await params;
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const user = auth.user;

    const body = await request.json();
    const { comparative_id, status, approver_comment } = body ?? {};
    if (!comparative_id || !status || !["approved", "rejected", "negotiating"].includes(status)) {
      return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: comparative } = await admin
      .from("material_request_comparatives")
      .select("id, request_id, total_cost, approver_uid, request:material_requests(id, ticket_id, organization_id, property_id, ticket:tickets(organization_id, property_id))")
      .eq("id", comparative_id)
      .maybeSingle();

    if (!comparative) return NextResponse.json({ error: "Comparative not found" }, { status: 404 });
    // The comparative must belong to the request in the URL, or the wrong request would be updated.
    if (comparative.request_id !== requestId) {
      return NextResponse.json({ error: "Comparative not found" }, { status: 404 });
    }

    const reqObj: any = Array.isArray(comparative.request) ? comparative.request[0] : comparative.request;
    const ticketObj: any = Array.isArray(reqObj?.ticket) ? reqObj.ticket[0] : reqObj?.ticket;
    const ticketId: string | null = reqObj?.ticket_id ?? null;
    const orgId: string | null = ticketObj?.organization_id ?? reqObj?.organization_id ?? null;
    const propId: string | null = ticketObj?.property_id ?? reqObj?.property_id ?? null;

    const [actor, actorRes, assignedApproverRes] = await Promise.all([
      getComparativeActor(user.id, orgId, propId),
      admin.from("users").select("full_name").eq("id", user.id).maybeSingle(),
      comparative.approver_uid
        ? admin.from("users").select("full_name").eq("id", comparative.approver_uid).maybeSingle()
        : Promise.resolve({ data: null as { full_name?: string } | null }),
    ]);
    const actorName = actorRes.data?.full_name || "Admin";
    const assignedApproverName = assignedApproverRes.data?.full_name || null;

    if (!canActOnComparative(user.id, comparative, actor)) {
      return NextResponse.json(
        {
          error: `Only the assigned approver (${assignedApproverName || "Designated Approver"}) or an Org Super Admin can approve or negotiate this comparative.`,
        },
        { status: 403 }
      );
    }

    const isOverride = !!comparative.approver_uid && comparative.approver_uid !== user.id && actor.isOrgAdmin;

    const compUpdate: Record<string, unknown> = {
      status,
      action_by: user.id,
      action_at: new Date().toISOString(),
    };
    if (approver_comment !== undefined) compUpdate.approver_comment = approver_comment;

    const { error: updateError } = await admin
      .from("material_request_comparatives")
      .update(compUpdate)
      .eq("id", comparative_id);
    if (updateError) {
      console.error("[saas-mobile-server] comparative update error:", updateError);
      return NextResponse.json({ error: "Failed to update comparative" }, { status: 500 });
    }

    // Sync status back to the request
    const requestStatus = status === "approved" ? "approved" : "negotiating";
    await admin
      .from("material_requests")
      .update({ status: requestStatus, updated_at: new Date().toISOString() })
      .eq("id", requestId);

    if (ticketId) {
      const actionText = status === "approved" ? "APPROVED" : "REJECTED/NEGOTIATION REQUESTED";
      const costFormatted = comparative.total_cost ? ` (₹${Number(comparative.total_cost).toLocaleString()})` : "";
      const overrideContext = isOverride && assignedApproverName ? ` (Override for assigned approver ${assignedApproverName})` : "";
      const commentNote = approver_comment ? ` | Note: "${approver_comment}"` : "";

      const [{ error: commentError }, { error: logError }] = await Promise.all([
        admin.from("ticket_comments").insert({
          ticket_id: ticketId,
          user_id: user.id,
          comment: `Comparative quote${costFormatted} was ${actionText} by ${actorName}${overrideContext}${commentNote}.`,
          is_internal: false,
        }),
        admin.from("ticket_activity_log").insert({
          ticket_id: ticketId,
          user_id: user.id,
          action: status === "approved" ? "comparative_approved" : "comparative_rejected",
          new_value: `Comparative ${status} by ${actorName}${costFormatted}${overrideContext}${commentNote}`,
        }),
      ]);
      if (commentError) console.error("[saas-mobile-server] comparative comment log error:", commentError.message);
      if (logError) console.error("[saas-mobile-server] comparative activity log error:", logError.message);
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[saas-mobile-server] comparatives PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
