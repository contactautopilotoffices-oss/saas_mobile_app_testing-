import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";

// Bucket name - visitor-photos (with hyphen, matching Supabase bucket)
const BUCKET_NAME = "visitor-photos";

// Max file size: 100KB after on-device compression (matches web /api/vms/[propertyId]/photos)
const MAX_FILE_SIZE = 100 * 1024;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_TYPES = ["image/jpeg", "image/jpg", "image/png", "image/webp", "image/heic", "image/heif"];

/**
 * POST /api/visitors/photos?propertyId=...
 * Upload a visitor photo to Supabase Storage and set visitor_logs.photo_url.
 *
 * Body: multipart/form-data { file, visitor_id } (same as web), or legacy JSON
 * { visitor_id, fileBase64, contentType }. visitor_id may be the human visitor ID
 * (e.g. "PROP-VIS-00123", as web sends) or the visitor_logs row UUID.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const propertyId = request.nextUrl.searchParams.get("propertyId");
    if (!propertyId) {
      return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    let rawVisitorId: string | null = null;
    let fileBody: Blob | Buffer | null = null;
    let fileSize = 0;
    let contentType = "image/jpeg";

    const requestType = request.headers.get("content-type") || "";
    if (requestType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const file = formData.get("file");
      rawVisitorId = (formData.get("visitor_id") as string | null) ?? null;
      if (file && typeof file !== "string") {
        fileBody = file;
        fileSize = file.size;
        contentType = file.type || "image/jpeg";
      }
    } else {
      const body = await request.json();
      rawVisitorId = body.visitor_id ?? null;
      contentType = body.contentType || "image/jpeg";
      if (body.fileBase64) {
        const buffer = Buffer.from(body.fileBase64, "base64");
        fileBody = buffer;
        fileSize = buffer.length;
      }
    }

    const visitorKey = typeof rawVisitorId === "string" ? rawVisitorId.trim() : "";
    if (!fileBody) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    }
    if (!visitorKey) {
      return NextResponse.json({ error: "visitor_id required" }, { status: 400 });
    }
    if (!ALLOWED_TYPES.includes(contentType)) {
      return NextResponse.json({ error: "Only image files allowed." }, { status: 400 });
    }
    if (fileSize > MAX_FILE_SIZE) {
      return NextResponse.json({ error: "File too large. Max 100KB" }, { status: 400 });
    }

    const admin = createAdminClient();

    // Resolve the visitor row in this property (by UUID or human visitor_id)
    let findQuery = admin.from("visitor_logs").select("id, visitor_id").eq("property_id", propertyId);
    findQuery = UUID_RE.test(visitorKey) ? findQuery.eq("id", visitorKey) : findQuery.eq("visitor_id", visitorKey);
    const { data: visitor, error: findError } = await findQuery.maybeSingle();
    if (findError || !visitor) {
      return NextResponse.json({ error: "Visitor not found" }, { status: 404 });
    }

    // Path: {propertyId}/{visitor_id}.{ext} (web naming)
    const fileExt = contentType === "image/webp" ? "webp" : contentType === "image/png" ? "png" : "jpg";
    const filePath = `${propertyId}/${visitor.visitor_id}.${fileExt}`;

    const { error: uploadError } = await admin.storage
      .from(BUCKET_NAME)
      .upload(filePath, fileBody, {
        cacheControl: "3600",
        upsert: true,
        contentType,
      });

    if (uploadError) {
      console.error("[visitors/photos] Upload error:", uploadError);
      return NextResponse.json({ error: "Failed to upload photo" }, { status: 500 });
    }

    const { data: urlData } = admin.storage.from(BUCKET_NAME).getPublicUrl(filePath);

    const { error: updateError } = await admin
      .from("visitor_logs")
      .update({ photo_url: urlData.publicUrl })
      .eq("id", visitor.id);

    if (updateError) {
      // Photo uploaded but DB not updated - still return success with URL (web behaviour)
      console.error("[visitors/photos] Update error:", updateError);
    }

    return NextResponse.json({
      success: true,
      url: urlData.publicUrl,
      path: filePath,
    });
  } catch (error) {
    console.error("[visitors/photos] Photo upload error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
