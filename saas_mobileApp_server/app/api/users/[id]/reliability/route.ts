import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAnonClient } from "@/lib/supabase/client";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/users/[id]/reliability
 * Port of web ReliabilityBadge's reads (frontend/components/dashboard/ReliabilityBadge.tsx):
 * the employee_reliability_scores view and the last 20 strike events for one user.
 *
 * Runs as the caller (their JWT on the anon client), so the same RLS as web applies:
 * the employee themself, or has_electricity_access(org) — org_super_admin / master_admin /
 * ops_super_admin of that organization. Anyone else gets score null and no strikes, which
 * the app renders the same way web does (a clean 100).
 *
 * Contests (web ReliabilityBadge: "Only the subject can see their own contest threads"):
 * when the caller IS the user, their own employee_reliability_contests rows are returned too,
 * read with the caller's token (RLS: user_id = auth.uid()). `is_own_record` tells the app
 * whether to offer the Contest action — web only offers it on the viewer's own record.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user || !auth.token) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id: userId } = await context.params;
    if (!userId || !UUID_RE.test(userId)) {
      return NextResponse.json({ error: "Invalid user id" }, { status: 400 });
    }

    const supabase = createAnonClient(auth.token);

    const { data: score, error: scoreError } = await supabase
      .from("employee_reliability_scores")
      .select("user_id, score, strike_count, last_strike_at")
      .eq("user_id", userId)
      .maybeSingle();

    if (scoreError) {
      // Web fails quiet here (the view may not exist in some environments).
      console.warn("[users/[id]/reliability] score unavailable:", scoreError.message);
    }

    const { data: strikes } = await supabase
      .from("employee_reliability_events")
      .select("id, kind, note, created_at, is_overturned")
      .eq("user_id", userId)
      .eq("kind", "strike")
      .order("created_at", { ascending: false })
      .limit(20);

    const isOwnRecord = auth.user.id === userId;
    let contests: unknown[] = [];
    if (isOwnRecord) {
      const { data: rows, error: contestsError } = await supabase
        .from("employee_reliability_contests")
        .select("id, event_id, status, reason, resolution_note, created_at, reviewed_at")
        .eq("user_id", auth.user.id)
        .order("created_at", { ascending: false })
        .limit(200);
      // Web ignores a failed contests read (the table may not be provisioned yet).
      if (contestsError) console.warn("[users/[id]/reliability] contests unavailable:", contestsError.message);
      else contests = rows ?? [];
    }

    return NextResponse.json({
      score: scoreError ? null : score ?? null,
      strikes: strikes ?? [],
      is_own_record: isOwnRecord,
      contests,
    });
  } catch (error) {
    console.error("[users/[id]/reliability] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
