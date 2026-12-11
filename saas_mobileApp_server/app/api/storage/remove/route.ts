import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkStoragePath } from "../_lib/storageScope";

const MAX_PATHS = 50;

/**
 * Delete an object from Supabase Storage.
 *
 * Counterpart to /api/storage/upload. The mobile client (serverApi.removeFile)
 * issues a DELETE with a JSON body of { bucket, path } and expects the standard
 * { data, error } envelope back.
 *
 * Deletes follow the same bucket allow-list and path rules as uploads
 * (_lib/storageScope.ts), so a caller can only remove objects under their own prefix.
 */
export async function DELETE(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const bucket = body?.bucket;
    const path = body?.path;

    if (!bucket || !path) {
      return NextResponse.json(
        { data: null, error: { message: "Missing required fields: bucket or path" } },
        { status: 400 }
      );
    }

    // Accept a single path or an array of paths.
    const paths: unknown[] = Array.isArray(path) ? path : [path];
    if (paths.length === 0 || paths.length > MAX_PATHS) {
      return NextResponse.json(
        { data: null, error: { message: `Provide between 1 and ${MAX_PATHS} paths` } },
        { status: 400 }
      );
    }

    for (const p of paths) {
      const scope = await checkStoragePath(auth.user.id, bucket, p);
      if (!scope.ok) {
        return NextResponse.json({ data: null, error: { message: scope.error } }, { status: scope.status });
      }
    }

    const admin = createAdminClient();
    const { data, error } = await admin.storage.from(bucket).remove(paths as string[]);

    if (error) {
      console.error("[storage/remove] error:", error);
      return NextResponse.json(
        { data: null, error: { message: "Remove failed: " + error.message } },
        { status: 500 }
      );
    }

    return NextResponse.json({ data, error: null });
  } catch (error) {
    console.error("[storage/remove] error:", error);
    return NextResponse.json(
      { data: null, error: { message: "Internal server error" } },
      { status: 500 }
    );
  }
}
