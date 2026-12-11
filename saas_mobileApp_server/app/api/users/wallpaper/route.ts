import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Per-user wallpaper preference, stored on users.metadata exactly like web
 * app/api/crm/wallpaper (crm_background_url / crm_background_opacity / crm_background_accent),
 * so a wallpaper set on web shows in the app and vice versa.
 *
 * GET  -> { url, opacity, accent } for the caller.
 * POST -> JSON { url, opacity, accent } (same as web), or multipart `file`: the image is
 *         stored where web stores it (user-photos/<uid>/crm-wallpaper.jpg, cache-busted URL)
 *         and saved as the url. A multipart upload keeps the saved opacity.
 */

const DEFAULT_OPACITY = 0.25; // web DEFAULT_WALLPAPER_OPACITY

function readPref(meta: Record<string, unknown>) {
  return {
    url: typeof meta.crm_background_url === "string" ? meta.crm_background_url : "",
    opacity: typeof meta.crm_background_opacity === "number" ? meta.crm_background_opacity : null,
    accent: typeof meta.crm_background_accent === "string" ? meta.crm_background_accent : "",
  };
}

export async function GET(request: NextRequest) {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user) {
    return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data } = await admin.from("users").select("metadata").eq("id", auth.user.id).maybeSingle();
  return NextResponse.json(readPref((data?.metadata || {}) as Record<string, unknown>));
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;
    const admin = createAdminClient();

    const { data: row } = await admin.from("users").select("metadata").eq("id", userId).maybeSingle();
    const meta = (row?.metadata || {}) as Record<string, unknown>;
    const current = readPref(meta);

    let url: string;
    let accent: string;
    let opacity: number;

    const contentType = request.headers.get("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const file = formData.get("file") as File | null;
      if (!file || typeof file === "string") {
        return NextResponse.json({ error: "No file provided" }, { status: 400 });
      }
      if (file.type && !file.type.startsWith("image/")) {
        return NextResponse.json({ error: "Only image files are supported" }, { status: 400 });
      }

      const raw = Buffer.from(await file.arrayBuffer());
      // Web compresses to JPEG, max 2560px, before uploading to the same path
      let buffer: Buffer;
      try {
        buffer = await sharp(raw)
          .rotate()
          .resize({ width: 2560, height: 2560, fit: "inside", withoutEnlargement: true })
          .jpeg({ quality: 85 })
          .toBuffer();
      } catch (sharpErr) {
        console.warn("[users/wallpaper] sharp failed, uploading original:", sharpErr);
        buffer = raw;
      }

      const path = `${userId}/crm-wallpaper.jpg`;
      const { error: upErr } = await admin.storage
        .from("user-photos")
        .upload(path, buffer, { upsert: true, contentType: "image/jpeg" });
      if (upErr) {
        console.error("[users/wallpaper] upload error:", upErr);
        return NextResponse.json({ error: "Upload failed" }, { status: 500 });
      }
      const { data: pub } = admin.storage.from("user-photos").getPublicUrl(path);
      url = `${pub.publicUrl}?v=${Date.now()}`;
      // Web derives the accent colour in the browser; the app cannot, so it is cleared
      accent = "";
      opacity = current.opacity ?? DEFAULT_OPACITY;
    } else {
      const body = await request.json().catch(() => null);
      if (!body) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
      url = typeof body.url === "string" ? body.url : "";
      accent = typeof body.accent === "string" ? body.accent : "";
      opacity =
        typeof body.opacity === "number" && isFinite(body.opacity)
          ? Math.max(0, Math.min(1, body.opacity))
          : DEFAULT_OPACITY;
    }

    // Merge into metadata without clobbering other keys (same as web)
    const nextMeta = {
      ...meta,
      crm_background_url: url,
      crm_background_opacity: opacity,
      crm_background_accent: accent,
    };
    const { error } = await admin.from("users").update({ metadata: nextMeta }).eq("id", userId);
    if (error) {
      console.error("[users/wallpaper] save failed:", error);
      return NextResponse.json({ error: "Failed to save wallpaper" }, { status: 500 });
    }
    return NextResponse.json({ success: true, url, opacity, accent });
  } catch (err: any) {
    console.error("[users/wallpaper] error:", err);
    return NextResponse.json({ error: err?.message || "Internal server error" }, { status: 500 });
  }
}
