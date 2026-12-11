import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
import { getAuthenticatedUser } from "@/lib/auth";
import { canManageOrganization, canManageProperty } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";

const BUCKET_NAME = "property-photos";

async function ensureBucket(admin: ReturnType<typeof createAdminClient>) {
  try {
    const { data: bucket } = await admin.storage.getBucket(BUCKET_NAME);
    if (!bucket) {
      await admin.storage.createBucket(BUCKET_NAME, { public: true });
    }
  } catch {
    await admin.storage.createBucket(BUCKET_NAME, { public: true }).catch(() => {});
  }
}

/**
 * POST /api/properties/upload-image
 * Port of web app/api/properties/upload-image: multipart `file` (or a `base64` data URL),
 * compressed to WebP (max 1200px, q85) and stored in the public property-photos bucket.
 * Returns { success, url, path }; the caller then saves `url` as the property's image_url.
 *
 * Web only requires a signed-in user. Here the caller must also send `propertyId` (and
 * manage that property) or `organizationId` (and manage that org, for a property being created).
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const formData = await request.formData();
    const propertyId = (formData.get("propertyId") as string | null) || null;
    const organizationId = (formData.get("organizationId") as string | null) || null;

    const allowed = propertyId
      ? await canManageProperty(auth.user.id, propertyId)
      : organizationId
      ? await canManageOrganization(auth.user.id, organizationId)
      : false;
    if (!allowed) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const file = formData.get("file") as File | null;
    const base64Data = formData.get("base64") as string | null;

    let buffer: Buffer;
    let originalName = "property-image";

    if (file && typeof file !== "string") {
      if (file.type && !file.type.startsWith("image/")) {
        return NextResponse.json({ error: "Only image files are supported" }, { status: 400 });
      }
      buffer = Buffer.from(await file.arrayBuffer());
      originalName = file.name || "property-image";
    } else if (base64Data && base64Data.startsWith("data:image/")) {
      const matches = base64Data.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
      if (!matches || matches.length !== 3) {
        return NextResponse.json({ error: "Invalid base64 image data" }, { status: 400 });
      }
      buffer = Buffer.from(matches[2], "base64");
    } else {
      return NextResponse.json({ error: "File or base64 image data is required" }, { status: 400 });
    }

    // Same compression as web
    let compressedBuffer: Buffer;
    try {
      compressedBuffer = await sharp(buffer)
        .resize({ width: 1200, height: 1200, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 85 })
        .toBuffer();
    } catch (sharpErr) {
      console.warn("[PropertyImageUpload] Sharp compression failed, using original buffer:", sharpErr);
      compressedBuffer = buffer;
    }

    const admin = createAdminClient();
    await ensureBucket(admin);

    const timestamp = Date.now();
    const safeName = originalName.replace(/[^a-zA-Z0-9.-]/g, "_");
    const filePath = `${timestamp}-${safeName}.webp`;

    const { error: uploadError } = await admin.storage.from(BUCKET_NAME).upload(filePath, compressedBuffer, {
      contentType: "image/webp",
      cacheControl: "3600",
      upsert: true,
    });

    if (uploadError) {
      console.error("[PropertyImageUpload] Upload error:", uploadError);
      return NextResponse.json({ error: uploadError.message }, { status: 500 });
    }

    const {
      data: { publicUrl },
    } = admin.storage.from(BUCKET_NAME).getPublicUrl(filePath);

    return NextResponse.json({ success: true, url: publicUrl, path: filePath });
  } catch (err: any) {
    console.error("[PropertyImageUpload] Internal error:", err);
    return NextResponse.json({ error: err?.message || "Internal server error" }, { status: 500 });
  }
}
