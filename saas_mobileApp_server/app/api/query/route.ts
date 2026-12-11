import { NextRequest, NextResponse } from "next/server";
import {
  QueryRequestBody,
  applyQueryFilters,
  applyQueryOrdering,
  getAuthorizedSupabase,
} from "@/lib/mobileClient";
import { checkReadScope } from "@/lib/queryScope";
import { createAdminClient } from "@/lib/supabase/admin";

function buildMutationQuery(client: any, body: QueryRequestBody) {
  const table = client.from(body.table);

  switch (body.action) {
    case "insert": {
      let query = table.insert(body.values as any, body.mutationOptions as any);
      if (body.select) query = query.select(body.select);
      return query;
    }
    case "update": {
      let query = table.update(body.values as any);
      if (body.select) query = query.select(body.select);
      return query;
    }
    case "delete": {
      let query = table.delete();
      if (body.select) query = query.select(body.select);
      return query;
    }
    case "upsert": {
      let query = table.upsert(body.values as any, body.mutationOptions as any);
      if (body.select) query = query.select(body.select);
      return query;
    }
    case "select":
    default:
      return table.select(body.select ?? "*", body.selectOptions as any);
  }
}

/**
 * Generic authenticated Supabase query proxy.
 *
 * For SELECT queries, we use the admin client (service role) to bypass RLS and
 * enforce property scoping manually via getPropertyAccess(). This mirrors how
 * the web app's API routes work.
 *
 * For INSERT/UPDATE/DELETE/UPSERT, we use the anon client so RLS policies can
 * enforce write-level restrictions.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthorizedSupabase(request);
    if (auth.response || !auth.client || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await request.json()) as QueryRequestBody;
    if (!body?.table || !body?.action) {
      return NextResponse.json({ error: "table and action are required" }, { status: 400 });
    }

    // Reads only. Every app write goes through a dedicated route that applies the web
    // app's rules and side effects; generic writes would bypass them.
    if (body.action !== "select") {
      return NextResponse.json(
        { error: "Writes are not allowed through /api/query; use the module's API route" },
        { status: 405 }
      );
    }

    let client = auth.client;

    // ── SELECT: runs on the admin client, so every read must prove its scope ──
    // (lib/queryScope.ts). Unscoped reads used to return any table's rows to any user.
    const scope = await checkReadScope(auth.user.id, body);
    if (!scope.allowed) {
      console.warn(`[saas-mobile-server] /api/query rejected ${body.table} read: ${scope.reason}`);
      return NextResponse.json({ error: `Forbidden: ${scope.reason}` }, { status: 403 });
    }
    client = createAdminClient();

    // ── Execute query ─────────────────────────────────────────────────────
    let query = buildMutationQuery(client, body);
    query = applyQueryFilters(query, body.filters);
    query = applyQueryOrdering(query, body.orders, body.limit, body.offset);

    const result = body.single
      ? await query.single()
      : body.maybeSingle
        ? await query.maybeSingle()
        : await query;

    return NextResponse.json({
      data: result.data ?? null,
      error: result.error
        ? {
            message: result.error.message,
            code: result.error.code,
            details: result.error.details,
            hint: result.error.hint,
          }
        : null,
      count: typeof result.count === "number" ? result.count : null,
    });
  } catch (error) {
    console.error("[saas-mobile-server] /api/query error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
