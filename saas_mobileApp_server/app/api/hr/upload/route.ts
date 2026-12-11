/**
 * POST /api/hr/upload — attachment for an HR ticket or reply (port of web app/api/hr/upload, which had no auth).
 *
 * multipart: `file` (required), `anonymous` ('true' for anonymous feedback).
 * Bucket `hr-ticket-attachments` (public, as on web). Paths never contain a user id:
 *   - normal:    tickets/{ts}_{rand}_{sanitisedName}     (web format)
 *   - anonymous: tickets/{randomUUID}.{ext}              (no time, no user id, no original file name — owner decision 2)
 * Caller must be an organization employee. Size/type limits added (web had none).
 */
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { HR_BUCKET, isCallerError, jsonError, resolveHrCaller } from "@/lib/hr/core";

// multipart also accepts `organization_id` (or query `orgId`): it must be one of the caller's orgs (403).

const MAX_BYTES = 15 * 1024 * 1024;

const EXT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  gif: "image/gif",
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain",
  csv: "text/csv",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  mov: "video/quicktime",
};

export async function POST(request: NextRequest) {
  try {
    const caller = await resolveHrCaller(request, { selector: new URL(request.url).searchParams.get("orgId") });
    if (isCallerError(caller)) return caller;

    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return jsonError("Expected multipart/form-data with a file", 400);
    }
    const formOrg = form.get("organization_id");
    if (typeof formOrg === "string" && formOrg && !caller.orgIds.includes(formOrg)) {
      return jsonError("You are not a member of that organization.", 403);
    }
    const file = form.get("file");
    if (!file || typeof file === "string") return jsonError("No file provided", 400);
    if (file.size <= 0) return jsonError("The file is empty", 400);
    if (file.size > MAX_BYTES) return jsonError("File is too large (max 15 MB)", 413);

    const originalName = String(file.name || "attachment");
    const ext = (originalName.includes(".") ? originalName.split(".").pop() || "" : "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const contentType = EXT_TYPES[ext];
    if (!contentType) return jsonError("This file type is not supported. Use an image, PDF, Office document, text, audio or video file.", 400);

    const anonymous = String(form.get("anonymous") || "") === "true";
    const path = anonymous
      ? `tickets/${crypto.randomUUID()}.${ext}`
      : `tickets/${Date.now()}_${Math.random().toString(36).substring(2, 8)}_${originalName.replace(/[^a-zA-Z0-9.-]/g, "_").slice(-80)}`;

    const admin = createAdminClient();
    const buffer = new Uint8Array(await file.arrayBuffer());
    const { error } = await admin.storage.from(HR_BUCKET).upload(path, buffer, { contentType, upsert: false });
    if (error) {
      console.error("[hr/upload] storage error:", error.message);
      return jsonError("Could not upload the file", 500);
    }
    const { data } = admin.storage.from(HR_BUCKET).getPublicUrl(path);
    return NextResponse.json({ success: true, url: data.publicUrl, fileName: anonymous ? `attachment.${ext}` : originalName });
  } catch (err) {
    console.error("[hr/upload] unexpected error:", err);
    return jsonError("Upload failed", 500);
  }
}
