import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  addMissingRequisitionItems,
  canManageStockSettings,
  countRealOldItems,
  isMissingSchemaError,
  toItemSource,
} from "@/app/api/stock/_lib/stockSource";

/**
 * GET/PUT /api/organizations/[id]/stock/settings
 * Port of web app/api/organizations/[orgId]/stock/settings (Stock Settings panel):
 * the per-property switch between a property's own old stock list ('legacy') and
 * its monthly requisition items ('catalog').
 *
 * Same people as web: procurement, org super admin or master admin membership in the
 * org, or users.is_master_admin (canManageStockSettings).
 */

const MISSING_STOCK_SCHEMA =
  "The stock switch has not been applied to this database yet. Run the pending Supabase migration 20261026100001 and try again.";

async function requireManager(request: NextRequest, orgId: string) {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user) {
    return { error: auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  if (!(await canManageStockSettings(auth.user.id, orgId))) {
    return {
      error: NextResponse.json(
        { error: "Only procurement, org super admins or master admins can change stock settings" },
        { status: 403 }
      ),
    };
  }
  return { user: auth.user };
}

/** Every property of the org with the stock list it uses. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: orgId } = await params;
    const auth = await requireManager(request, orgId);
    if (auth.error) return auth.error;

    const admin = createAdminClient();
    const { data: properties, error: propError } = await admin
      .from("properties")
      .select("id, name, code")
      .eq("organization_id", orgId)
      .order("name");
    if (propError) return NextResponse.json({ error: propError.message }, { status: 500 });

    const { data: settings, error: settingsError } = await admin
      .from("property_stock_settings")
      .select("property_id, item_source, switched_at, switched_by_user:users!switched_by(full_name)")
      .eq("organization_id", orgId);
    const schemaMissing = isMissingSchemaError(settingsError);
    if (settingsError && !schemaMissing) return NextResponse.json({ error: settingsError.message }, { status: 500 });

    type SettingRow = {
      property_id: string;
      item_source?: string;
      switched_at?: string | null;
      switched_by_user?: { full_name?: string | null } | { full_name?: string | null }[] | null;
    };
    const byProperty = new Map(((settings || []) as unknown as SettingRow[]).map((s) => [s.property_id, s]));

    // Same rule as the property's own Old Stock tab (countRealOldItems), and a
    // head-only count for requisition rows, so nothing is capped at 1000 rows.
    const counts = new Map<string, { old: number; requisition: number }>();
    if (!schemaMissing) {
      await Promise.all(
        (properties || []).map(async (p) => {
          const [old, requisition] = await Promise.all([
            countRealOldItems(p.id),
            admin
              .from("stock_items")
              .select("id", { count: "exact", head: true })
              .eq("property_id", p.id)
              .eq("item_source", "catalog"),
          ]);
          if (requisition.error) throw requisition.error;
          counts.set(p.id, { old, requisition: requisition.count || 0 });
        })
      );
    }

    return NextResponse.json({
      success: true,
      schema_ready: !schemaMissing,
      properties: (properties || []).map((p) => {
        const s = byProperty.get(p.id);
        const switchedBy = Array.isArray(s?.switched_by_user) ? s?.switched_by_user[0] : s?.switched_by_user;
        const c = counts.get(p.id) || { old: 0, requisition: 0 };
        return {
          id: p.id,
          name: p.name,
          code: p.code,
          item_source: toItemSource(s?.item_source),
          switched_at: s?.switched_at || null,
          switched_by: switchedBy?.full_name || null,
          old_item_count: c.old,
          requisition_item_count: c.requisition,
        };
      }),
    });
  } catch (err) {
    console.error("[saas-mobile-server] org stock settings GET error:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Internal server error" }, { status: 500 });
  }
}

/**
 * Switch one property between its old list and the requisition item list.
 * Body: { property_id, item_source: 'legacy' | 'catalog' }
 *
 * Switching to 'catalog' adds a stock row at quantity 0 for every item the property
 * sees in its monthly requisition. Old items are never changed, so switching back
 * shows them exactly as they were.
 */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: orgId } = await params;
    const auth = await requireManager(request, orgId);
    if (auth.error) return auth.error;

    const body = await request.json().catch(() => null);
    const propertyId = String(body?.property_id || "");
    if (!["legacy", "catalog"].includes(body?.item_source)) {
      return NextResponse.json({ error: "item_source must be 'legacy' or 'catalog'" }, { status: 400 });
    }
    const itemSource = toItemSource(body.item_source);

    const admin = createAdminClient();
    const { data: property } = await admin
      .from("properties")
      .select("id, organization_id, code")
      .eq("id", propertyId)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (!property) return NextResponse.json({ error: "Property not found in this organization" }, { status: 404 });

    // Rows first, then the switch: if adding rows fails, the property stays on the
    // list it had and nobody sees a half-built one.
    let added = 0;
    if (itemSource === "catalog") {
      const result = await addMissingRequisitionItems({
        organizationId: orgId,
        propertyId,
        propertyCode: property.code,
        userId: auth.user.id,
      });
      added = result.added;
      if (result.total === 0) {
        return NextResponse.json(
          {
            error:
              "This property has no items on its monthly requisition list yet. Assign items to it in Manage Items Master first.",
          },
          { status: 409 }
        );
      }
    }

    const now = new Date().toISOString();
    const { error: upsertError } = await admin.from("property_stock_settings").upsert(
      {
        property_id: propertyId,
        organization_id: orgId,
        item_source: itemSource,
        switched_at: now,
        switched_by: auth.user.id,
        updated_at: now,
      } as any,
      { onConflict: "property_id" }
    );

    if (upsertError) {
      const missing = isMissingSchemaError(upsertError);
      return NextResponse.json({ error: missing ? MISSING_STOCK_SCHEMA : upsertError.message }, { status: missing ? 503 : 500 });
    }

    return NextResponse.json({ success: true, item_source: itemSource, added });
  } catch (err) {
    const error = err as { code?: string; message?: string };
    if (isMissingSchemaError(error)) {
      return NextResponse.json({ error: MISSING_STOCK_SCHEMA }, { status: 503 });
    }
    console.error("[saas-mobile-server] org stock settings PUT error:", err);
    return NextResponse.json({ error: error?.message || "Internal server error" }, { status: 500 });
  }
}
