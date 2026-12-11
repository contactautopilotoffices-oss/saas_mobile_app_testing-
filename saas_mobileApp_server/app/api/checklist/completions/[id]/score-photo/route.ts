import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { scoreCompletionItem } from "@/lib/sop/scorePhoto";

// Vision calls (engy.ai glm-5.3-flash → kimi-k3.1-pro at 25 s each, then Groq at 10 s) plus image prep.
// Web sets 300; this server keeps 60 (hosting limit decision is the owner's).
export const maxDuration = 60;
export const runtime = "nodejs";

/**
 * POST /api/checklist/completions/[id]/score-photo
 * Port of web POST /api/properties/[propertyId]/sop/completions/[completionId]/score-photo.
 * Body: { completionItemId, force? }
 * Web only checks sign-in (and that the completion belongs to the URL's property); here the caller
 * must also have access to the completion's property.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    if (!body?.completionItemId) {
      return NextResponse.json({ error: "completionItemId is required" }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: completion } = await admin.from("sop_completions").select("id, property_id").eq("id", id).maybeSingle();
    if (!completion) return NextResponse.json({ error: "Completion not found for this property" }, { status: 404 });

    const access = await getPropertyAccess(auth.user.id, completion.property_id);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const result = await scoreCompletionItem({
      completionId: id,
      propertyId: completion.property_id,
      completionItemId: String(body.completionItemId),
      force: !!body.force,
    });
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    console.error("[saas-mobile-server] checklist score-photo error:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
