import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";
import { canManageProperty } from "@/lib/authorization";
import { sanitizeStepParams } from "../../_lib";

async function getTemplatePropertyId(id: string) {
  const admin = createAdminClient();
  const { data } = await admin.from("sop_templates").select("property_id").eq("id", id).maybeSingle();
  return data?.property_id ?? null;
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    const body = await request.json();
    const admin = createAdminClient();
    const { data: template } = await admin.from("sop_templates").select("property_id").eq("id", id).maybeSingle();
    const actualPropertyId = template?.property_id ?? null;
    if (!actualPropertyId) return NextResponse.json({ error: "Template not found" }, { status: 404 });
    if (!(await canManageProperty(auth.user.id, actualPropertyId))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const updates: Record<string, any> = {};
    for (const key of ["title", "description", "category", "frequency", "assigned_to", "is_running", "is_active", "start_time", "end_time"]) {
      if (key in body) updates[key] = body[key];
    }
    // Same as web: resuming the schedule records when it went live, so missed slots
    // during a pause are not counted
    if (body.is_running === true) updates.started_at = new Date().toISOString();
    const { error } = await admin.from("sop_templates").update(updates).eq("id", id);
    if (error) return NextResponse.json({ error: "Failed to update template" }, { status: 500 });

    if (Array.isArray(body.items)) {
      // Same approach as the web PUT route: update kept items in place so their ids (and the
      // completion records that reference them) survive, insert new ones, delete only removed ones.
      // Only the fields mobile edits are written, so web-only fields (reference photos, CAD area)
      // set on web are left untouched. Step checkpoints (parameters) are written when sent,
      // sanitized like web PUT sop/templates/[templateId].
      const { data: existingItems } = await admin.from("sop_checklist_items").select("id").eq("template_id", id);
      const existingIds = new Set((existingItems || []).map((i: any) => i.id));
      const submittedIds = new Set(body.items.map((i: any) => i.id).filter(Boolean));

      const toInsert: Record<string, any>[] = [];
      for (const item of body.items) {
        const itemData: Record<string, any> = {
          template_id: id,
          title: item.title,
          description: item.description ?? null,
          type: item.type,
          requires_photo: item.requires_photo ?? false,
          requires_comment: item.requires_comment ?? false,
          is_optional: item.is_optional ?? false,
          order_index: item.order_index ?? 0,
          start_time: item.start_time ?? null,
          end_time: item.end_time ?? null,
        };
        if (item.parameters !== undefined) itemData.parameters = sanitizeStepParams(item.parameters);
        if (item.id && existingIds.has(item.id)) {
          const { error: updateError } = await admin.from("sop_checklist_items").update(itemData).eq("id", item.id);
          if (updateError) console.error(`[saas-mobile-server] checklist item ${item.id} update error:`, updateError);
        } else {
          toInsert.push(itemData);
        }
      }

      if (toInsert.length > 0) {
        const { error: itemsError } = await admin.from("sop_checklist_items").insert(toInsert);
        if (itemsError) return NextResponse.json({ error: "Failed to update checklist items" }, { status: 500 });
      }

      const toDeleteIds = Array.from(existingIds).filter((itemId) => !submittedIds.has(itemId));
      if (toDeleteIds.length > 0) {
        const { error: delErr } = await admin.from("sop_checklist_items").delete().in("id", toDeleteIds);
        if (delErr) console.warn("[saas-mobile-server] could not delete removed checklist items:", delErr.message);
      }
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[saas-mobile-server] checklist template PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
