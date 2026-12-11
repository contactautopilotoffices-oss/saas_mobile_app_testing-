import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canReviewChecklist } from "@/lib/sop/checklistAiReview";

const STEP_STATUSES = ["approved", "rejected", "pending"];

/**
 * POST /api/checklist/completions/[id]/approve-step
 * Port of web POST /api/properties/[propertyId]/sop/completions/[completionId]/approve-step.
 * Body: { completionItemId, step_approval_status, step_approval_notes }
 * (also accepts { status, notes }, which is what the web detail screen actually sends).
 *
 * Who may approve: web's rule since 7708bdb2 (canReviewChecklist: property / org admins or the
 * checker assigned in checklist_property_settings). The caller must also have access to the property.
 * A decision other than "pending" clears the AI "needs review" flag (ai_needs_review), as on web.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id: completionId } = await params;
    const body = await request.json().catch(() => ({}));
    const completionItemId = body?.completionItemId;
    const status = body?.step_approval_status ?? body?.status;
    const notes = body?.step_approval_notes !== undefined ? body.step_approval_notes : body?.notes;

    if (!completionItemId) return NextResponse.json({ error: "completionItemId is required" }, { status: 400 });
    if (!STEP_STATUSES.includes(status)) return NextResponse.json({ error: "Invalid step_approval_status" }, { status: 400 });

    const admin = createAdminClient();
    const { data: completion } = await admin
      .from("sop_completions")
      .select("id, property_id, approval_status")
      .eq("id", completionId)
      .maybeSingle();
    if (!completion) return NextResponse.json({ error: "Completion not found" }, { status: 404 });

    const access = await getPropertyAccess(auth.user.id, completion.property_id);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const { allowed } = await canReviewChecklist(auth.user.id, completion.property_id);
    if (!allowed) {
      return NextResponse.json({ error: "Only the assigned checker or a property admin can approve steps" }, { status: 403 });
    }

    const nowIso = new Date().toISOString();
    const updatePayload: Record<string, any> = {
      step_approval_status: status,
      step_approved_by: auth.user.id,
      step_approved_at: nowIso,
    };
    if (notes !== undefined) updatePayload.step_approval_notes = notes;

    // A checker decision resolves the AI "needs review" flag
    if (status !== "pending") {
      updatePayload.ai_needs_review = false;
    }

    const runUpdate = () =>
      admin
        .from("sop_completion_items")
        .update(updatePayload)
        .eq("id", completionItemId)
        .eq("completion_id", completionId)
        .select("id, step_approval_status, step_approval_notes, step_approved_by, step_approved_at")
        .maybeSingle();

    let { data: updatedItem, error: itemError } = await runUpdate();
    if (itemError && "ai_needs_review" in updatePayload) {
      // ai_needs_review column not migrated yet (web does the same retry)
      delete updatePayload.ai_needs_review;
      ({ data: updatedItem, error: itemError } = await runUpdate());
    }
    if (itemError) {
      console.error("[saas-mobile-server] approve-step item error:", itemError);
      return NextResponse.json({ error: "Failed to update step approval" }, { status: 500 });
    }
    if (!updatedItem) return NextResponse.json({ error: "Checklist item not found" }, { status: 404 });

    // Same roll-up as web: any rejection → rejected, all approved → approved, otherwise pending
    const { data: allItems } = await admin
      .from("sop_completion_items")
      .select("id, step_approval_status")
      .eq("completion_id", completionId);

    let overallApprovalStatus = "pending";
    let approvedAt: string | null = null;
    if (allItems && allItems.length > 0) {
      if (allItems.some((it: any) => it.step_approval_status === "rejected")) overallApprovalStatus = "rejected";
      else if (allItems.every((it: any) => it.step_approval_status === "approved")) overallApprovalStatus = "approved";
      approvedAt = overallApprovalStatus === "approved" ? nowIso : null;
      const { error: compError } = await admin
        .from("sop_completions")
        .update({ approval_status: overallApprovalStatus, approver_id: auth.user.id, approved_at: approvedAt })
        .eq("id", completionId);
      if (compError) console.error("[saas-mobile-server] approve-step completion error:", compError);
    }

    return NextResponse.json({
      success: true,
      item: updatedItem,
      overallApprovalStatus,
      approved_at: approvedAt,
      // Flat field web returns since 7708bdb2 (the screen clears its "needs review" badge from it)
      ai_needs_review: "ai_needs_review" in updatePayload ? false : undefined,
    });
  } catch (error) {
    console.error("[saas-mobile-server] approve-step POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
