import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkPpmWriteAccess } from "../../_lib/ppmShared";

const BUCKET = "ppm-attachments";

/**
 * POST /api/ppm/[id]/attachments
 * Upload a file attachment (photo, doc, or invoice) for a PPM schedule.
 * Aligned with saas_one web app logic.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    const admin = createAdminClient();

    // Verify schedule exists and get property_id
    const { data: schedule } = await admin
      .from("ppm_schedules")
      .select("property_id")
      .eq("id", id)
      .single();

    if (!schedule) {
      return NextResponse.json({ error: "PPM schedule not found" }, { status: 404 });
    }

    const denied = await checkPpmWriteAccess(auth.user.id, schedule.property_id);
    if (denied) return denied;

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json(
        { error: "Expected multipart/form-data with file and attach_type" },
        { status: 400 }
      );
    }
    const file = formData.get("file") as File | null;
    const attachType = formData.get("attach_type") as "photo" | "doc" | "invoice" | null;

    if (!file || !attachType) {
      return NextResponse.json({ error: "file and attach_type are required" }, { status: 400 });
    }
    if (!["photo", "doc", "invoice"].includes(attachType)) {
      return NextResponse.json(
        { error: "attach_type must be photo, doc, or invoice" },
        { status: 400 }
      );
    }

    const ext = (file.name || "").split(".").pop() || "bin";
    const path = `${id}/${attachType}_${Date.now()}.${ext}`;
    const arrayBuffer = await file.arrayBuffer();
    const buffer = new Uint8Array(arrayBuffer);

    // Upload to storage using admin client
    const { error: uploadError } = await admin.storage
      .from(BUCKET)
      .upload(path, buffer, {
        contentType: file.type || "application/octet-stream",
        upsert: true,
      });

    if (uploadError) {
      return NextResponse.json(
        { error: `Storage upload failed: ${uploadError.message}` },
        { status: 500 }
      );
    }

    const { data: urlData } = admin.storage.from(BUCKET).getPublicUrl(path);
    const url = urlData.publicUrl;

    // Store the url in the attachments JSON and the legacy column in ONE update
    // (same as web POST /api/ppm/schedules/[id]/attachments).
    const { data: existing } = await admin
      .from("ppm_schedules")
      .select("attachments, completion_photos, completion_doc_url, invoice_url")
      .eq("id", id)
      .single();

    const currentAttachments: Record<string, any> = existing?.attachments || {};
    const updatePayload: Record<string, unknown> = { updated_at: new Date().toISOString() };

    if (attachType === "photo") {
      const photos: string[] = Array.isArray(currentAttachments.photos)
        ? currentAttachments.photos
        : [];
      currentAttachments.photos = [...photos, url];
      const legacyPhotos: string[] = existing?.completion_photos || [];
      updatePayload.completion_photos = [...legacyPhotos, url];
    } else if (attachType === "doc") {
      currentAttachments.certificate = url;
      updatePayload.completion_doc_url = url;
    } else {
      currentAttachments.invoice = url;
      updatePayload.invoice_url = url;
    }
    updatePayload.attachments = currentAttachments;

    const { error: updateError } = await admin
      .from("ppm_schedules")
      .update(updatePayload)
      .eq("id", id);

    if (updateError) {
      return NextResponse.json(
        { error: `DB update failed: ${updateError.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, url, attachments: currentAttachments });
  } catch (err) {
    console.error("[saas-mobile-server] ppm attachment POST error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * DELETE /api/ppm/[id]/attachments
 * Remove an attachment from a PPM schedule.
 * Query params: url, attach_type (photo | doc | invoice)
 */
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    const admin = createAdminClient();

    const { searchParams } = request.nextUrl;
    const url = searchParams.get("url");
    const attachType = searchParams.get("attach_type") as "photo" | "doc" | "invoice" | null;

    if (!url || !attachType) {
      return NextResponse.json({ error: "url and attach_type are required" }, { status: 400 });
    }

    // Verify schedule exists
    const { data: schedule } = await admin
      .from("ppm_schedules")
      .select("property_id")
      .eq("id", id)
      .single();

    if (!schedule) {
      return NextResponse.json({ error: "PPM schedule not found" }, { status: 404 });
    }

    const denied = await checkPpmWriteAccess(auth.user.id, schedule.property_id);
    if (denied) return denied;

    // Try to remove from storage
    try {
      const urlObj = new URL(url);
      const pathParts = urlObj.pathname.split(`/${BUCKET}/`);
      if (pathParts.length > 1) {
        await admin.storage.from(BUCKET).remove([pathParts[1]]);
      }
    } catch {
      // Non-fatal: continue with DB update even if storage removal fails
    }

    // Update legacy columns
    const { data: existing, error: fetchError } = await admin
      .from("ppm_schedules")
      .select("completion_photos, completion_doc_url, invoice_url, attachments")
      .eq("id", id)
      .single();

    if (fetchError) {
      return NextResponse.json({ error: fetchError.message }, { status: 500 });
    }

    let updatePayload: Record<string, unknown> = { updated_at: new Date().toISOString() };
    const currentAttachments: Record<string, any> = existing?.attachments || {};

    if (attachType === "photo") {
      const existing_photos: string[] = existing?.completion_photos || [];
      updatePayload.completion_photos = existing_photos.filter((p) => p !== url);
      currentAttachments.photos = (currentAttachments.photos || []).filter(
        (p: string) => p !== url
      );
    } else if (attachType === "doc") {
      updatePayload.completion_doc_url = null;
      currentAttachments.certificate = null;
    } else {
      updatePayload.invoice_url = null;
      currentAttachments.invoice = null;
    }

    updatePayload.attachments = currentAttachments;

    const { error: updateError } = await admin
      .from("ppm_schedules")
      .update(updatePayload)
      .eq("id", id);

    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("[saas-mobile-server] ppm attachment DELETE error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * PATCH /api/ppm/[id]/attachments
 * Update attachment fields directly (backward compat). Restricted to
 * attachments.{photos,certificate,invoice}, completion_photos,
 * completion_doc_url and invoice_url.
 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid body" }, { status: 400 });
    }
    const admin = createAdminClient();

    const { data: schedule } = await admin
      .from("ppm_schedules")
      .select("property_id")
      .eq("id", id)
      .maybeSingle();

    if (!schedule) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const denied = await checkPpmWriteAccess(auth.user.id, schedule.property_id);
    if (denied) return denied;

    // Only the attachment fields the web attachments API manages may be written
    // here (no mass assignment of arbitrary ppm_schedules columns).
    const { data: current } = await admin
      .from("ppm_schedules")
      .select("attachments")
      .eq("id", id)
      .single();

    const isStr = (v: unknown) => typeof v === "string" || v === null;
    const isStrArray = (v: unknown) =>
      Array.isArray(v) && v.every((x) => typeof x === "string");

    const updatePayload: Record<string, unknown> = {};
    if (body.completion_photos !== undefined) {
      if (!isStrArray(body.completion_photos)) {
        return NextResponse.json({ error: "completion_photos must be a string array" }, { status: 400 });
      }
      updatePayload.completion_photos = body.completion_photos;
    }
    if (body.completion_doc_url !== undefined) {
      if (!isStr(body.completion_doc_url)) {
        return NextResponse.json({ error: "completion_doc_url must be a string" }, { status: 400 });
      }
      updatePayload.completion_doc_url = body.completion_doc_url;
    }
    if (body.invoice_url !== undefined) {
      if (!isStr(body.invoice_url)) {
        return NextResponse.json({ error: "invoice_url must be a string" }, { status: 400 });
      }
      updatePayload.invoice_url = body.invoice_url;
    }
    if (body.attachments !== undefined) {
      const incoming = body.attachments;
      if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) {
        return NextResponse.json({ error: "attachments must be an object" }, { status: 400 });
      }
      // Merge only photos / certificate / invoice; completion stamps
      // (completed_by, completed_at, ...) stay server-owned.
      const merged: Record<string, any> = { ...((current?.attachments as Record<string, any>) || {}) };
      if (incoming.photos !== undefined) {
        if (!isStrArray(incoming.photos)) {
          return NextResponse.json({ error: "attachments.photos must be a string array" }, { status: 400 });
        }
        merged.photos = incoming.photos;
      }
      if (incoming.certificate !== undefined) {
        if (!isStr(incoming.certificate)) {
          return NextResponse.json({ error: "attachments.certificate must be a string" }, { status: 400 });
        }
        merged.certificate = incoming.certificate;
      }
      if (incoming.invoice !== undefined) {
        if (!isStr(incoming.invoice)) {
          return NextResponse.json({ error: "attachments.invoice must be a string" }, { status: 400 });
        }
        merged.invoice = incoming.invoice;
      }
      updatePayload.attachments = merged;
    }

    if (Object.keys(updatePayload).length === 0) {
      return NextResponse.json({ error: "No updatable attachment fields provided" }, { status: 400 });
    }
    updatePayload.updated_at = new Date().toISOString();

    const { data, error } = await admin
      .from("ppm_schedules")
      .update(updatePayload)
      .eq("id", id)
      .select()
      .single();

    if (error) {
      console.error("[saas-mobile-server] ppm attachments PATCH error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, schedule: data });
  } catch (error) {
    console.error("[saas-mobile-server] ppm attachments PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
