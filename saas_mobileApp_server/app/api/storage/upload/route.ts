import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkStoragePath } from "../_lib/storageScope";

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const { bucket, path, fileBase64, contentType } = body ?? {};

    if (!bucket || !path || !fileBase64 || typeof fileBase64 !== "string") {
      return NextResponse.json({ error: "Missing required fields: bucket, path, or fileBase64" }, { status: 400 });
    }

    // Allow-listed bucket, path inside the caller's own scope (see _lib/storageScope.ts).
    const scope = await checkStoragePath(auth.user.id, bucket, path);
    if (!scope.ok) {
      return NextResponse.json({ error: scope.error }, { status: scope.status });
    }

    const admin = createAdminClient();
    const buffer = Buffer.from(fileBase64, 'base64');

    const { error: uploadError } = await admin.storage
      .from(bucket)
      .upload(path, buffer, {
        upsert: scope.upsert,
        contentType: contentType || "application/octet-stream",
      });

    // With upsert off, a client retry of an upload that already landed hits "already exists".
    // Paths are unique per upload and inside the caller's own scope, so that file is theirs.
    const alreadyExists =
      !!uploadError &&
      (String((uploadError as any).statusCode ?? "") === "409" || /already exists|duplicate/i.test(uploadError.message));

    if (uploadError && !alreadyExists) {
      console.error("[storage/upload] error:", uploadError);
      return NextResponse.json({ error: "Upload failed: " + uploadError.message }, { status: 500 });
    }

    return NextResponse.json({
      data: {
        path: path,
      }
    });
  } catch (error) {
    console.error("[storage/upload] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
