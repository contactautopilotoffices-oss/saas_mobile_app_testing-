import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Same buckets as the mobile ticket list (values match the web app).
const OPEN_STATUSES = ["open", "assigned", "in_progress", "waitlist", "blocked", "paused", "work_started"];
const CLOSED_STATUSES = ["completed", "resolved", "closed"];

/** created_at bound: an ISO timestamp (the app sends IST day boundaries). */
function validBound(value: string | null): string | null {
  if (!value) return null;
  return Number.isNaN(Date.parse(value)) ? null : value;
}

/**
 * GET /api/tickets/counts
 *
 * The ticket list's status-tab counts in one request (it used to be 7 separate
 * `/api/query` head counts, each re-authenticating and re-checking scope).
 *
 * Query params:
 *   propertyId=<uuid>            single property, or
 *   propertyIds=<uuid,uuid,...>  the "all properties" view
 *   gte, lte                     optional created_at bounds (same values the list uses)
 *   excludeInternal=1            hide internal tickets (tenant callers)
 *
 * Access: the caller must have property access to every listed property, exactly
 * like the /api/query property scope. Tenant callers never count internal tickets.
 *
 * Returns { counts: { all, mine, open, waitlist, pending, sla, closed } }.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = auth.user.id;

    const params = request.nextUrl.searchParams;
    const single = params.get("propertyId");
    const many = params.get("propertyIds");
    const propertyIds = Array.from(
      new Set(
        (single ? [single] : (many ?? "").split(","))
          .map((s) => s.trim())
          .filter(Boolean)
      )
    );
    if (propertyIds.length === 0 || propertyIds.some((p) => !UUID_RE.test(p))) {
      return NextResponse.json({ error: "propertyId or propertyIds is required" }, { status: 400 });
    }

    const accesses = await Promise.all(propertyIds.map((p) => getPropertyAccess(userId, p)));
    if (!accesses.every((a) => a.authorized)) {
      return NextResponse.json({ error: "Forbidden: you do not have access to this property" }, { status: 403 });
    }

    const gte = validBound(params.get("gte"));
    const lte = validBound(params.get("lte"));
    // The app asks for this for tenants. For a single property a tenant role there
    // forces it too (same rule the list uses: the property role is 'tenant').
    const excludeInternal =
      params.get("excludeInternal") === "1" || (!!single && (accesses[0] as any)?.role === "tenant");

    const admin = createAdminClient();
    const nowIso = new Date().toISOString();

    const count = async (extra?: (q: any) => any): Promise<number> => {
      let q: any = admin.from("tickets").select("id", { count: "exact", head: true });
      q = propertyIds.length === 1 && single ? q.eq("property_id", propertyIds[0]) : q.in("property_id", propertyIds);
      if (gte) q = q.gte("created_at", gte);
      if (lte) q = q.lte("created_at", lte);
      if (excludeInternal) q = q.neq("internal", true);
      if (extra) q = extra(q);
      const { count: n, error } = await q;
      if (error) console.error("[tickets/counts] count error:", error.message);
      return typeof n === "number" ? n : 0;
    };

    const [all, mine, open, waitlist, pending, sla, closed] = await Promise.all([
      count(),
      count((q) => q.or(`assigned_to.eq.${userId},raised_by.eq.${userId}`)),
      count((q) => q.in("status", OPEN_STATUSES)),
      count((q) => q.eq("status", "waitlist")),
      count((q) => q.eq("status", "pending_validation")),
      count((q) =>
        // Web 1758ab41: a paused SLA (material request / vendor tagged) is not breached.
        q.or(`sla_deadline.lt.${nowIso},sla_breached.eq.true`).not("sla_paused", "is", true).not("status", "in", "(resolved,closed,completed)")
      ),
      count((q) => q.in("status", CLOSED_STATUSES)),
    ]);

    return NextResponse.json({ counts: { all, mine, open, waitlist, pending, sla, closed } });
  } catch (error) {
    console.error("[saas-mobile-server] tickets/counts GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
