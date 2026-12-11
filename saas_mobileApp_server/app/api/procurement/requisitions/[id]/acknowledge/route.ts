import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";
import { getRequisitionActor, isRequisitionSubmitter, isValidUuid } from "../../../_lib/requisitionApproval";

/**
 * PATCH /api/procurement/requisitions/[id]/acknowledge — mirror of web (same update and
 * response). Web has no auth and takes user_id from the body; mobile uses the
 * authenticated user and requires master admin or a procurement / admin org role in
 * the requisition's organization.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Missing required parameters: id" }, { status: 400 });

    const admin = createAdminClient();
    const { data: existing } = await admin.from("property_monthly_requisitions").select("id, organization_id").eq("id", id).maybeSingle();
    if (!existing) return NextResponse.json({ error: "Requisition not found" }, { status: 404 });

    const actor = await getRequisitionActor(admin, auth.user.id, existing.organization_id);
    if (actor.deleted || !isRequisitionSubmitter(actor)) {
      return NextResponse.json({ error: "Procurement or administrator access is required." }, { status: 403 });
    }

    const now = new Date().toISOString();
    const { data, error } = await admin
      .from("property_monthly_requisitions")
      .update({ status: "acknowledged", acknowledged_by: auth.user.id, acknowledged_at: now, updated_at: now })
      .eq("id", id)
      .select(`
        *,
        property:properties!property_id(id, name),
        uploader:users!uploaded_by(id, full_name, email),
        acknowledger:users!acknowledged_by(id, full_name, email)
      `)
      .single();
    if (error) {
      console.error("[Requisition Acknowledge Error]:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ success: true, requisition: data });
  } catch (err: any) {
    console.error("[saas-mobile-server] requisition acknowledge error:", err);
    return NextResponse.json({ error: "Internal server error", details: err?.message }, { status: 500 });
  }
}
