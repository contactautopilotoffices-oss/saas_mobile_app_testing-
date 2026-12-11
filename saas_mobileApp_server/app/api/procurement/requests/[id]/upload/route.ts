import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

const BUCKET = "procurement_quotations";

/**
 * POST /api/procurement/requests/[id]/upload — mirrors web: multipart `file` stored in the
 * procurement_quotations bucket under <requestId>/, returns { url }. Used for delivery photos.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    const admin = createAdminClient();

    const { data: mRequest } = await admin.from("material_requests").select("id, property_id").eq("id", id).maybeSingle();
    if (!mRequest) return NextResponse.json({ error: "Request not found" }, { status: 404 });
    if (mRequest.property_id) {
      const access = await getPropertyAccess(auth.user.id, mRequest.property_id);
      if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { error: bucketErr } = await admin.storage.getBucket(BUCKET);
    if (bucketErr && ((bucketErr as any).code === "404" || String((bucketErr as any).statusCode) === "404")) {
      await admin.storage.createBucket(BUCKET, { public: true });
    }

    const form = await request.formData();
    const file = form.get("file") as File | null;
    if (!file) return NextResponse.json({ error: "File is required" }, { status: 400 });

    const filePath = `${id}/${Date.now()}_${file.name}`;
    const buffer = Buffer.from(await file.arrayBuffer());
    const { data: uploadData, error: uploadError } = await admin.storage
      .from(BUCKET)
      .upload(filePath, buffer, { upsert: false, contentType: file.type });
    if (uploadError) {
      console.error("[procurement/requests/[id]/upload] error:", uploadError);
      return NextResponse.json({ error: "Upload failed", details: uploadError.message }, { status: 500 });
    }

    const publicUrl = admin.storage.from(BUCKET).getPublicUrl(uploadData.path).data.publicUrl;
    return NextResponse.json({ url: publicUrl });
  } catch (error) {
    console.error("[procurement/requests/[id]/upload] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
