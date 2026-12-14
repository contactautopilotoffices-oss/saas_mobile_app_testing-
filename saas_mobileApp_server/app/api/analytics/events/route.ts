import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/analytics/events — batched usage events from the mobile app (lib/analytics.ts).
 * Body: { session_id, platform, app_version, is_dev, events: [{ name, screen?, property_id?, props?, ts }] }
 * The user is taken from the bearer token, never from the body. Personal-looking props are dropped.
 * Table: public.mobile_app_events (sql/20261214_mobile_app_events.sql). If the table is not there yet the events are
 * accepted and discarded (202) so phones don't keep retrying.
 */
const MAX_EVENTS = 100;
const NAME_RE = /^[a-z][a-z0-9_.]{1,63}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERSONAL_KEY = /(email|phone|mobile|name|password|token|otp|address|description|comment|note|message|text)/i;

function cleanProps(raw: unknown): Record<string, string | number | boolean> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 20)) {
    if (!/^[a-z][a-z0-9_]{0,39}$/i.test(k) || PERSONAL_KEY.test(k)) continue;
    if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    else if (typeof v === "boolean") out[k] = v;
    else if (typeof v === "string") out[k] = v.slice(0, 80);
  }
  return out;
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const events = Array.isArray(body?.events) ? body.events.slice(0, MAX_EVENTS) : [];
    if (!events.length) return NextResponse.json({ stored: 0 });

    const sessionId = String(body?.session_id ?? "").slice(0, 64) || "unknown";
    const platform = String(body?.platform ?? "").slice(0, 16) || null;
    const appVersion = String(body?.app_version ?? "").slice(0, 32) || null;
    const isDev = body?.is_dev === true;
    const now = Date.now();

    const rows = events
      .map((e: any) => {
        const name = String(e?.name ?? "");
        if (!NAME_RE.test(name)) return null;
        const ts = Number(e?.ts);
        // Clock sanity: events up to 7 days old (offline queue) and not from the future.
        const occurred = Number.isFinite(ts) && ts > now - 7 * 864e5 && ts < now + 5 * 6e4 ? ts : now;
        const pid = typeof e?.property_id === "string" && UUID_RE.test(e.property_id) ? e.property_id : null;
        return {
          user_id: auth.user!.id,
          session_id: sessionId,
          name,
          screen: typeof e?.screen === "string" ? e.screen.slice(0, 120) : null,
          property_id: pid,
          props: cleanProps(e?.props),
          platform,
          app_version: appVersion,
          is_dev: isDev,
          occurred_at: new Date(occurred).toISOString(),
        };
      })
      .filter(Boolean);

    if (!rows.length) return NextResponse.json({ stored: 0 });

    const admin = createAdminClient();
    const { error } = await admin.from("mobile_app_events").insert(rows);
    if (error) {
      // 42P01 = table missing (SQL not run yet): accept so the app doesn't retry forever.
      if (error.code === "42P01" || /mobile_app_events/.test(error.message ?? "")) {
        return NextResponse.json({ stored: 0, reason: "table_missing" }, { status: 202 });
      }
      console.error("[saas-mobile-server] analytics/events insert:", error.message);
      return NextResponse.json({ error: "Failed to store events" }, { status: 500 });
    }
    return NextResponse.json({ stored: rows.length });
  } catch (error) {
    console.error("[saas-mobile-server] analytics/events error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
