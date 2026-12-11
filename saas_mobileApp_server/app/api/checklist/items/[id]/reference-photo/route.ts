import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";
import { canManageProperty } from "@/lib/authorization";

/**
 * Clean-standard reference photos for a checklist step.
 * Port of web /api/properties/[propertyId]/sop/checklist-items/[itemId]/reference-photo
 * (POST upload, DELETE ?photoId, PATCH rename). Same bucket, path and reference_photos shape.
 * Web checks only sign-in; here the caller must be able to manage the step's property
 * (the same gate as editing the template).
 *
 * POST body (JSON, as the app's other uploads): { fileBase64, fileName?, contentType?, label? }
 * Web re-encodes to WebP with sharp; the app sends a compressed JPEG instead and it is stored as-is.
 */

const BUCKET = "sop-reference-photos";
const MAX_BYTES = 8 * 1024 * 1024;

async function loadItem(itemId: string) {
  const admin = createAdminClient();
  const { data } = await admin
    .from("sop_checklist_items")
    .select("id, reference_photos, reference_photo_url, template:sop_templates!inner(property_id)")
    .eq("id", itemId)
    .maybeSingle();
  if (!data) return null;
  const tpl: any = Array.isArray((data as any).template) ? (data as any).template[0] : (data as any).template;
  return { item: data as any, propertyId: (tpl?.property_id as string) || null };
}

async function authorize(request: NextRequest, itemId: string) {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user) {
    return { error: auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const loaded = await loadItem(itemId);
  if (!loaded || !loaded.propertyId) return { error: NextResponse.json({ error: "Checklist item not found" }, { status: 404 }) };
  if (!(await canManageProperty(auth.user.id, loaded.propertyId))) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { user: auth.user, item: loaded.item, propertyId: loaded.propertyId };
}

function existingPhotos(item: any, fallbackLabel: string): any[] {
  if (Array.isArray(item?.reference_photos)) return item.reference_photos;
  return item?.reference_photo_url ? [{ id: "ref_1", label: fallbackLabel, url: item.reference_photo_url, source: "uploaded" }] : [];
}

async function ensureBucket() {
  const admin = createAdminClient();
  try {
    const { data: bucket } = await admin.storage.getBucket(BUCKET);
    if (!bucket) await admin.storage.createBucket(BUCKET, { public: true });
  } catch {
    await admin.storage.createBucket(BUCKET, { public: true }).catch(() => {});
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: itemId } = await params;
    const ctx = await authorize(request, itemId);
    if ("error" in ctx) return ctx.error;

    const body = await request.json().catch(() => ({}));
    const contentType = String(body?.contentType || "image/jpeg");
    if (!body?.fileBase64) return NextResponse.json({ error: "File is required" }, { status: 400 });
    if (!contentType.startsWith("image/")) return NextResponse.json({ error: "Only image files are supported" }, { status: 400 });
    const buffer = Buffer.from(String(body.fileBase64), "base64");
    if (buffer.length === 0) return NextResponse.json({ error: "File is required" }, { status: 400 });
    if (buffer.length > MAX_BYTES) return NextResponse.json({ error: "Image is too large" }, { status: 413 });

    const ext = contentType === "image/png" ? "png" : contentType === "image/webp" ? "webp" : "jpg";
    const timestamp = Date.now();
    const filePath = `sop-reference-photos/${ctx.propertyId}/${itemId}-${timestamp}.${ext}`;

    await ensureBucket();
    const admin = createAdminClient();
    const { error: uploadError } = await admin.storage.from(BUCKET).upload(filePath, buffer, { contentType, upsert: false });
    if (uploadError) {
      console.error("[saas-mobile-server] reference photo upload error:", uploadError);
      return NextResponse.json({ error: "Failed to upload reference photo" }, { status: 500 });
    }
    const { data: publicData } = admin.storage.from(BUCKET).getPublicUrl(filePath);

    // Re-read so two quick uploads do not drop each other's entry
    const latest = await loadItem(itemId);
    const fileLabel = body?.fileName ? String(body.fileName).replace(/\.[^/.]+$/, "") : "";
    const label = (typeof body?.label === "string" && body.label.trim()) || fileLabel || "Clean Standard";
    const updatedPhotos = [
      ...existingPhotos(latest?.item, "Primary Standard"),
      { id: `ref_${timestamp}`, label, url: publicData.publicUrl, source: "uploaded", created_at: new Date().toISOString() },
    ];

    const { error: updateError } = await admin
      .from("sop_checklist_items")
      .update({
        reference_photo_url: updatedPhotos[0]?.url || publicData.publicUrl,
        reference_photos: updatedPhotos,
        reference_photo_source: "uploaded",
      })
      .eq("id", itemId);
    if (updateError) return NextResponse.json({ error: "Failed to save reference photo" }, { status: 500 });

    return NextResponse.json(
      { success: true, referencePhotoUrl: publicData.publicUrl, referencePhotos: updatedPhotos },
      { status: 201 }
    );
  } catch (error) {
    console.error("[saas-mobile-server] reference photo POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: itemId } = await params;
    const ctx = await authorize(request, itemId);
    if ("error" in ctx) return ctx.error;
    const photoId = request.nextUrl.searchParams.get("photoId");

    // Same as web: with photoId remove that one; without it clear them all
    const remaining = photoId
      ? existingPhotos(ctx.item, "Primary Standard").filter((p: any) => p.id !== photoId && p.url !== photoId)
      : [];
    const newPrimaryUrl = remaining.length > 0 ? remaining[0].url : null;

    const admin = createAdminClient();
    const { error } = await admin
      .from("sop_checklist_items")
      .update({
        reference_photo_url: newPrimaryUrl,
        reference_photos: remaining,
        reference_photo_source: remaining.length > 0 ? "uploaded" : null,
      })
      .eq("id", itemId);
    if (error) return NextResponse.json({ error: "Failed to remove reference photo" }, { status: 500 });

    return NextResponse.json({ success: true, referencePhotos: remaining, referencePhotoUrl: newPrimaryUrl });
  } catch (error) {
    console.error("[saas-mobile-server] reference photo DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: itemId } = await params;
    const ctx = await authorize(request, itemId);
    if ("error" in ctx) return ctx.error;
    const body = await request.json().catch(() => ({}));
    const photoId = body?.photoId;
    const label = typeof body?.label === "string" ? body.label.trim() : "";
    if (!photoId || !label) return NextResponse.json({ error: "photoId and label are required" }, { status: 400 });

    const updatedPhotos = existingPhotos(ctx.item, "Primary Standard").map((p: any) =>
      p.id === photoId || p.url === photoId ? { ...p, label } : p
    );
    const admin = createAdminClient();
    const { error } = await admin.from("sop_checklist_items").update({ reference_photos: updatedPhotos }).eq("id", itemId);
    if (error) return NextResponse.json({ error: "Failed to rename reference photo" }, { status: 500 });
    return NextResponse.json({ success: true, referencePhotos: updatedPhotos });
  } catch (error) {
    console.error("[saas-mobile-server] reference photo PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
