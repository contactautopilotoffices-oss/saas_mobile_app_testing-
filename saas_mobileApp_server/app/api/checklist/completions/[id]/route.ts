import { NextRequest, NextResponse, after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { scoreUnscoredItemsForCompletion } from "@/lib/sop/scorePhoto";

// Background AI scoring on submit runs after the response (see after() below)
export const maxDuration = 60;

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    const body = await request.json();
    const admin = createAdminClient();
    const { data: existing } = await admin.from("sop_completions").select("id, property_id, completed_by").eq("id", id).maybeSingle();
    if (!existing) return NextResponse.json({ error: "Checklist completion not found" }, { status: 404 });
    const access = await getPropertyAccess(auth.user.id, existing.property_id);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    // Allow admins to edit any completion; staff can only edit their own
    const canAdmin = access.role && ["property_admin", "org_admin", "org_super_admin", "master_admin"].includes(access.role);
    if (existing.completed_by && existing.completed_by !== auth.user.id && !canAdmin) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Update completion main record
    const updatePayload: Record<string, any> = {};
    if (body.status !== undefined) {
      updatePayload.status = body.status;
      if (body.status === "completed" && !existing.completed_by) {
        updatePayload.completed_by = auth.user.id;
      }
    }
    if (body.completed_at !== undefined) updatePayload.completed_at = body.completed_at;
    if (body.is_late !== undefined) updatePayload.is_late = body.is_late;
    if (body.notes !== undefined) updatePayload.notes = body.notes;

    let completionData = existing;
    if (Object.keys(updatePayload).length > 0) {
      const { data, error } = await admin
        .from("sop_completions")
        .update(updatePayload)
        .eq("id", id)
        .select("*, user:users!completed_by(id, full_name)")
        .single();
      if (error) return NextResponse.json({ error: "Failed to update checklist completion" }, { status: 500 });
      completionData = data;
    }

    // Update completion item if provided
    if (body.item) {
      const itemUpdate: Record<string, any> = {};
      if (body.item.is_checked !== undefined) itemUpdate.is_checked = body.item.is_checked;
      if (body.item.comment !== undefined) itemUpdate.comment = body.item.comment;
      if (body.item.value !== undefined) itemUpdate.value = body.item.value;
      // Same rules as web completion PATCH: photos[] is the source of truth and photo_url follows
      // its first entry, so a photo changed on mobile shows on web too
      const photos = body.item.photos;
      if (photos !== undefined) itemUpdate.photos = photos;
      if (body.item.photo_url !== undefined) {
        itemUpdate.photo_url = body.item.photo_url;
      } else if (Array.isArray(photos)) {
        itemUpdate.photo_url = photos.length > 0 ? (typeof photos[0] === "string" ? photos[0] : photos[0]?.url || null) : null;
      }
      if (body.item.video_url !== undefined) itemUpdate.video_url = body.item.video_url;
      if (body.item.parameter_values !== undefined) itemUpdate.parameter_values = body.item.parameter_values;
      if (body.item.checked_at !== undefined) itemUpdate.checked_at = body.item.checked_at;
      if (body.item.is_checked) {
        if (!itemUpdate.checked_at) itemUpdate.checked_at = new Date().toISOString();
        itemUpdate.checked_by = auth.user.id;
      }

      if (Object.keys(itemUpdate).length > 0) {
        let itemQuery = admin.from("sop_completion_items").update(itemUpdate);
        if (body.item.completionItemId) {
          itemQuery = itemQuery.eq("id", body.item.completionItemId);
        } else if (body.item.checklist_item_id) {
          itemQuery = itemQuery.eq("checklist_item_id", body.item.checklist_item_id);
        } else {
          return NextResponse.json({ error: "Missing completion item identifier" }, { status: 400 });
        }
        const { error: itemError } = await itemQuery.eq("completion_id", id);
        if (itemError) {
          // Web returns 500 here too; never report success when the step was not saved.
          console.error("[saas-mobile-server] completion item update error:", itemError);
          return NextResponse.json(
            { error: "Failed to save this checklist step. Please try again." },
            { status: 500 }
          );
        }
      }
    }

    // AI scoring for photo steps that have no score yet, once the run is submitted. Web tries this
    // by calling its own score-photo URL without auth (always 401); here the scoring core is called
    // directly after the response is sent, so the submit never waits. scoreUnscoredItemsForCompletion
    // checks the property's settings like web (advanced mode or ai_scoring_enabled, else nothing runs)
    // and never throws.
    if (updatePayload.status === "completed") {
      const propertyIdForScoring = existing.property_id;
      after(() => scoreUnscoredItemsForCompletion(id, propertyIdForScoring));
    }

    return NextResponse.json({ success: true, completion: completionData });
  } catch (error) {
    console.error("[saas-mobile-server] checklist completion PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
