import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { sendPushNotification } from "@/lib/notificationService";
import { isChecklistAdminRole } from "../../../_lib";

/**
 * POST /api/checklist/completions/[id]/rate
 * Port of web POST /api/properties/[propertyId]/sop/completions/[completionId]/rate.
 * Body: { completionItemId, rating: 1 | 2 | 3 }. Admins only; notifies the completer.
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
    const rating = Number(body?.rating);
    if (!completionItemId || ![1, 2, 3].includes(rating)) {
      return NextResponse.json({ error: "completionItemId and rating (1-3) are required" }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: completion } = await admin
      .from("sop_completions")
      .select("id, property_id, organization_id, completed_by, template:sop_templates(title)")
      .eq("id", completionId)
      .maybeSingle();
    if (!completion) return NextResponse.json({ error: "Checklist completion not found" }, { status: 404 });

    const access = await getPropertyAccess(auth.user.id, completion.property_id);
    if (!access.authorized || !isChecklistAdminRole(access.role)) {
      return NextResponse.json({ error: "Forbidden: only admins can rate items" }, { status: 403 });
    }

    const { data: updated, error: updateError } = await admin
      .from("sop_completion_items")
      .update({
        satisfaction_rating: rating,
        satisfaction_by: auth.user.id,
        satisfaction_at: new Date().toISOString(),
      })
      .eq("id", completionItemId)
      .eq("completion_id", completionId)
      .select("id, satisfaction_rating, satisfaction_by, satisfaction_at")
      .maybeSingle();
    if (updateError) {
      console.error("[saas-mobile-server] checklist rate error:", updateError);
      return NextResponse.json({ error: "Failed to save rating" }, { status: 500 });
    }
    if (!updated) return NextResponse.json({ error: "Checklist item not found" }, { status: 404 });

    // Same message as web NotificationService.afterSOPItemRated, sent to the person who completed it.
    // Non-blocking: a notification failure must not fail the rating.
    if (completion.completed_by) {
      const tpl: any = Array.isArray((completion as any).template) ? (completion as any).template[0] : (completion as any).template;
      const templateTitle = tpl?.title || "Checklist";
      void (async () => {
        try {
          const { data: rater } = await admin.from("users").select("full_name").eq("id", auth.user!.id).maybeSingle();
          await sendPushNotification({
            userId: completion.completed_by,
            propertyId: completion.property_id,
            organizationId: completion.organization_id ?? undefined,
            type: "SOP_RATED",
            title: "Checklist Rated ⭐",
            message: `"${templateTitle}" was rated ${rating}/3 by ${rater?.full_name || "Supervisor"}.`,
            deepLink: `/property/${completion.property_id}/checklist`,
          });
        } catch (err) {
          console.error("[saas-mobile-server] checklist rate notification error:", err);
        }
      })();
    }

    return NextResponse.json({ success: true, item: updated });
  } catch (error) {
    console.error("[saas-mobile-server] checklist rate POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
