import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAnonClient } from "@/lib/supabase/client";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Contesting a reliability strike — port of web saas_one/app/api/reliability/contests/route.ts.
 *
 *   GET   /api/reliability/contests?scope=mine              — the caller's own contests
 *   GET   /api/reliability/contests?scope=queue&org_id=…    — the org's open queue (super admins)
 *   POST  /api/reliability/contests                         — the subject contests one strike
 *   PATCH /api/reliability/contests                         — a super admin upholds or overturns it
 *
 * Permission rules (identical to web):
 *  - Anyone may contest their OWN strike (no role needed); nobody contests on someone else's behalf.
 *  - A strike already overturned cannot be contested; one contest per strike (unique on event_id).
 *  - Only an org super admin (org_super_admin / ops_super_admin of the strike's organization,
 *    or users.is_master_admin) may read the queue or decide a contest — and never their own.
 *
 * Reads/writes: "mine" runs as the caller (their JWT, RLS: user_id = auth.uid()). Everything
 * else uses the service role exactly where web does (web writes contests/events/notifications
 * with supabaseAdmin — there is no INSERT/UPDATE RLS policy), behind the explicit checks above.
 */

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isMissingRelation(error: { code?: string } | null): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

async function isOrgSuperAdmin(userId: string, organizationId: string): Promise<boolean> {
  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("users").select("is_master_admin").eq("id", userId).maybeSingle();
  if (profile?.is_master_admin) return true;

  const { data } = await admin
    .from("organization_memberships")
    .select("role")
    .eq("user_id", userId)
    .eq("organization_id", organizationId);

  return (data || []).some((m: { role: string | null }) =>
    ["org_super_admin", "ops_super_admin"].includes(m.role || ""));
}

export async function GET(request: NextRequest) {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user || !auth.token) {
    return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const user = auth.user;

  const scope = request.nextUrl.searchParams.get("scope") || "mine";
  const orgId = request.nextUrl.searchParams.get("org_id");

  try {
    let result;
    if (scope === "queue") {
      if (!orgId || !UUID_RE.test(orgId)) {
        return NextResponse.json({ error: "org_id required for the review queue" }, { status: 400 });
      }
      if (!(await isOrgSuperAdmin(user.id, orgId))) {
        return NextResponse.json({ error: "Forbidden: only super admins review contests" }, { status: 403 });
      }
      result = await createAdminClient()
        .from("employee_reliability_contests")
        .select("*")
        .eq("organization_id", orgId)
        .eq("status", "open")
        .order("created_at", { ascending: false })
        .limit(200);
    } else {
      // Own contests: the caller's token, so RLS (user_id = auth.uid()) applies.
      result = await createAnonClient(auth.token)
        .from("employee_reliability_contests")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(200);
    }

    const { data, error } = result;
    if (error) {
      if (isMissingRelation(error)) return NextResponse.json({ provisioned: false, contests: [] });
      throw new Error(error.message);
    }
    return NextResponse.json({ provisioned: true, contests: data || [] });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Could not load contests";
    console.error("[api/reliability/contests GET]", message);
    return NextResponse.json({ error: "Could not load contests" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user) {
    return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const user = auth.user;

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const eventId = typeof body.event_id === "string" ? body.event_id : "";
  const reason = String(body.reason || "").trim();

  if (!eventId) return NextResponse.json({ error: "event_id is required" }, { status: 400 });
  if (!UUID_RE.test(eventId)) return NextResponse.json({ error: "No such reliability event" }, { status: 404 });
  if (reason.length < 10) {
    return NextResponse.json({ error: "Please describe what happened (at least 10 characters)" }, { status: 400 });
  }

  try {
    const admin = createAdminClient();
    const { data: event, error: evErr } = await admin
      .from("employee_reliability_events")
      .select("id, organization_id, user_id, kind, is_overturned")
      .eq("id", eventId)
      .maybeSingle();

    if (evErr) {
      if (isMissingRelation(evErr)) {
        return NextResponse.json({ error: "Reliability tables are not provisioned yet" }, { status: 503 });
      }
      throw new Error(evErr.message);
    }
    if (!event) return NextResponse.json({ error: "No such reliability event" }, { status: 404 });

    // The subject, and only the subject, opens a contest (web).
    if (event.user_id !== user.id) {
      return NextResponse.json({ error: "Forbidden: you can only contest your own record" }, { status: 403 });
    }
    if (event.is_overturned) {
      return NextResponse.json({ error: "This strike has already been overturned" }, { status: 409 });
    }

    const { data, error } = await admin
      .from("employee_reliability_contests")
      .insert({
        organization_id: event.organization_id,
        event_id: event.id,
        user_id: user.id,
        reason,
        attachments: Array.isArray(body.attachments) ? body.attachments : [],
      })
      .select("*")
      .single();

    if (error) {
      if (error.code === "23505") {
        return NextResponse.json({ error: "You have already contested this strike" }, { status: 409 });
      }
      throw new Error(error.message);
    }

    // Best-effort, as on web: a notification failure must not swallow the contest.
    await notifyReviewers(event.organization_id, user.id).catch((e) =>
      console.error("[api/reliability/contests] reviewer notify failed:", e?.message));

    return NextResponse.json({ contest: data });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Could not file the contest";
    console.error("[api/reliability/contests POST]", message);
    return NextResponse.json({ error: "Could not file the contest" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user) {
    return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const user = auth.user;

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const contestId = typeof body.contest_id === "string" ? body.contest_id : "";
  const decision = typeof body.status === "string" ? body.status : "";

  if (!contestId || !["upheld", "overturned"].includes(decision)) {
    return NextResponse.json({ error: "contest_id and status (upheld|overturned) are required" }, { status: 400 });
  }
  if (!UUID_RE.test(contestId)) return NextResponse.json({ error: "No such contest" }, { status: 404 });

  try {
    const admin = createAdminClient();
    const { data: contest, error: cErr } = await admin
      .from("employee_reliability_contests")
      .select("id, organization_id, user_id, event_id, status")
      .eq("id", contestId)
      .maybeSingle();

    if (cErr) {
      if (isMissingRelation(cErr)) {
        return NextResponse.json({ error: "Reliability tables are not provisioned yet" }, { status: 503 });
      }
      throw new Error(cErr.message);
    }
    if (!contest) return NextResponse.json({ error: "No such contest" }, { status: 404 });
    if (contest.status !== "open") {
      return NextResponse.json({ error: `This contest is already ${contest.status}` }, { status: 409 });
    }
    if (!(await isOrgSuperAdmin(user.id, contest.organization_id))) {
      return NextResponse.json({ error: "Forbidden: only super admins decide contests" }, { status: 403 });
    }
    // Nobody clears their own strike, whatever role they hold.
    if (contest.user_id === user.id) {
      return NextResponse.json({ error: "You cannot decide a contest about your own record" }, { status: 403 });
    }

    const { error: upErr } = await admin
      .from("employee_reliability_contests")
      .update({
        status: decision,
        reviewed_by: user.id,
        reviewed_at: new Date().toISOString(),
        resolution_note: typeof body.resolution_note === "string" && body.resolution_note ? body.resolution_note : null,
      })
      .eq("id", contestId);
    if (upErr) throw new Error(upErr.message);

    // Overturning marks the event (never deletes it); the score view excludes overturned events.
    if (decision === "overturned") {
      const { error: evErr } = await admin
        .from("employee_reliability_events")
        .update({ is_overturned: true, overturned_at: new Date().toISOString() })
        .eq("id", contest.event_id);
      if (evErr) console.error("[api/reliability/contests] overturn flag failed:", evErr.message);
    }

    await notifySubject(contest.organization_id, contest.user_id, decision).catch((e) =>
      console.error("[api/reliability/contests] subject notify failed:", e?.message));

    return NextResponse.json({ ok: true, status: decision });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Could not decide the contest";
    console.error("[api/reliability/contests PATCH]", message);
    return NextResponse.json({ error: "Could not decide the contest" }, { status: 500 });
  }
}

/** Web: in-app notification rows for the org's super admins (not the subject). */
async function notifyReviewers(organizationId: string, subjectId: string) {
  const admin = createAdminClient();
  const { data: admins } = await admin
    .from("organization_memberships")
    .select("user_id, role")
    .eq("organization_id", organizationId)
    .in("role", ["org_super_admin", "ops_super_admin"]);

  const recipients = Array.from(new Set(
    (admins || []).map((a: { user_id: string | null }) => a.user_id).filter((id): id is string => !!id && id !== subjectId),
  ));
  if (recipients.length === 0) return;

  const { error } = await admin.from("notifications").insert(recipients.map((recipient_id) => ({
    recipient_id,
    organization_id: organizationId,
    title: "Reliability strike contested",
    message: "An employee has contested a reliability strike and is waiting on a decision.",
    type: "reliability_contest",
  })));
  if (error) throw new Error(error.message);
}

/** Web: one in-app notification row for the subject with the outcome. */
async function notifySubject(organizationId: string, userId: string, decision: string) {
  const { error } = await createAdminClient().from("notifications").insert({
    recipient_id: userId,
    organization_id: organizationId,
    title: decision === "overturned" ? "Your strike was removed" : "Your contest was reviewed",
    message: decision === "overturned"
      ? "The strike you contested has been overturned and no longer counts against your reliability score."
      : "The strike you contested has been reviewed and upheld. The reviewer left a note on your record.",
    type: "reliability_contest",
  });
  if (error) throw new Error(error.message);
}
