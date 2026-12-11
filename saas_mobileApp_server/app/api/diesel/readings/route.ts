import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { canManageDiesel } from "../_lib/access";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkReadings } from "@/lib/utilities/readingRules";
import { buildDieselReading, propertyGeneratorIds, saveDieselReading, type DieselReadingRow } from "../_lib/readings";

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const propertyId = searchParams.get("propertyId");

    if (!propertyId || propertyId === 'undefined' || propertyId === 'null') {
      return NextResponse.json({ error: 'propertyId is required' }, { status: 400 });
    }
    const generatorId = searchParams.get("generatorId");
    const fromDate = searchParams.get("fromDate");
    const toDate = searchParams.get("toDate");

    if (!propertyId) {
      return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();
    let query = admin.from("diesel_readings").select("*, user:users(full_name), generator:generators(name, make, tank_capacity_litres)").eq("property_id", propertyId);

    if (generatorId) query = query.eq("generator_id", generatorId);
    if (fromDate) query = query.gte("reading_date", fromDate);
    if (toDate) query = query.lte("reading_date", toDate);

    query = query.order("reading_date", { ascending: false }).order("created_at", { ascending: false });

    const { data: readings, error } = await query;

    if (error) {
      console.error("[saas-mobile-server] diesel readings GET error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, readings: readings ?? [] });
  } catch (error) {
    console.error("[saas-mobile-server] diesel readings GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

const MAX_BATCH = 500;

/**
 * POST /api/diesel/readings
 *  - single: { property_id, generator_id, reading_date, ... }
 *  - batch:  { property_id, readings: [{ generator_id, reading_date, ... }] } — web's
 *    batch path (import / spreadsheet / scan quick-log): every row is priced with the
 *    tariff active on its date and upserted on (generator_id, reading_date). Rows that
 *    fail validation are skipped and reported in `errors` instead of failing the batch.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    if (!body) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    const propertyId = body.property_id || body.propertyId;
    const isBatch = Array.isArray(body.readings);

    if (!propertyId || (!isBatch && (!body.generator_id || !body.reading_date))) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    // Web diesel-readings POST uses guardProperty (saas_one app/api/properties/[propertyId]/diesel-readings/route.ts:75):
    // master admin or an internal (not tenant / vendor / client) member of the property or its organisation.
    if (!(await canManageDiesel(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Web runs the shared reading rules on every diesel POST (single and batch) before saving.
    {
      const invalid = checkReadings("diesel", isBatch ? body.readings : [body]);
      if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
    }

    const admin = createAdminClient();
    const generatorIds = await propertyGeneratorIds(admin, propertyId);

    if (isBatch) {
      const raw: any[] = body.readings;
      if (raw.length === 0) return NextResponse.json({ error: "readings must be a non-empty array" }, { status: 400 });
      if (raw.length > MAX_BATCH) {
        return NextResponse.json({ error: `At most ${MAX_BATCH} readings per request` }, { status: 400 });
      }

      const errors: { index: number; reading_date?: string; error: string }[] = [];
      const rows: DieselReadingRow[] = [];
      const seen = new Set<string>();
      const tariffCache = new Map<string, { id: string | null; rate: number }>();
      for (let i = 0; i < raw.length; i++) {
        const r = raw[i];
        if (!r?.generator_id || !generatorIds.has(r.generator_id)) {
          errors.push({ index: i, reading_date: r?.reading_date, error: "Generator not found in this property" });
          continue;
        }
        const built = await buildDieselReading(admin, propertyId, auth.user.id, r, tariffCache);
        if ("error" in built) {
          errors.push({ index: i, reading_date: r?.reading_date, error: built.error });
          continue;
        }
        // Postgres rejects an upsert that touches the same key twice; the last row wins.
        const key = `${built.row.generator_id}::${built.row.reading_date}`;
        if (seen.has(key)) {
          const at = rows.findIndex((x) => `${x.generator_id}::${x.reading_date}` === key);
          rows[at] = built.row;
        } else {
          seen.add(key);
          rows.push(built.row);
        }
      }

      if (rows.length === 0) {
        return NextResponse.json({ error: errors[0]?.error || "No valid readings", errors }, { status: 400 });
      }

      const { data, error } = await admin
        .from("diesel_readings")
        .upsert(rows, { onConflict: "generator_id,reading_date", ignoreDuplicates: false })
        .select("*");

      if (!error) {
        return NextResponse.json({ success: true, readings: data ?? [], saved: data?.length ?? rows.length, errors }, { status: 201 });
      }

      // Same fallback as web: no usable unique index -> update or insert row by row.
      console.warn("[saas-mobile-server] diesel batch upsert fallback:", error.message);
      const saved: any[] = [];
      let lastErr: string | null = null;
      for (const row of rows) {
        const res = await saveDieselReading(admin, row);
        if (res.error) {
          lastErr = res.error.message;
          errors.push({ index: -1, reading_date: row.reading_date, error: res.error.message });
        } else if (res.data) {
          saved.push(res.data);
        }
      }
      if (saved.length === 0) {
        return NextResponse.json({ error: lastErr || "Failed to save readings", errors }, { status: 500 });
      }
      return NextResponse.json({ success: true, readings: saved, saved: saved.length, errors }, { status: 201 });
    }

    if (!generatorIds.has(body.generator_id)) {
      return NextResponse.json({ error: "Generator not found in this property" }, { status: 404 });
    }

    const built = await buildDieselReading(admin, propertyId, auth.user.id, body);
    if ("error" in built) return NextResponse.json({ error: built.error }, { status: 400 });

    const { data, error } = await saveDieselReading(admin, built.row);

    if (error) {
      console.error("[saas-mobile-server] diesel readings POST error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, reading: data }, { status: 201 });
  } catch (error) {
    console.error("[saas-mobile-server] diesel readings POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * DELETE /api/diesel/readings?propertyId=&ids=a,b,c — bulk delete (web DieselHistoryModal /
 * DieselRegisterView loop DELETE ?id= per row; one scoped request here). Same gate as
 * DELETE /api/diesel/readings/[id]. Carry-forward is derived on read, so nothing else changes.
 */
export async function DELETE(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const propertyId = request.nextUrl.searchParams.get("propertyId");
    const ids = (request.nextUrl.searchParams.get("ids") || "")
      .split(",").map((s) => s.trim()).filter(Boolean);
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });
    if (ids.length === 0) return NextResponse.json({ error: "ids is required" }, { status: 400 });
    if (ids.length > 500) return NextResponse.json({ error: "At most 500 ids per request" }, { status: 400 });
    if (ids.some((id) => !UUID_RE.test(id))) return NextResponse.json({ error: "ids must be uuids" }, { status: 400 });
    if (!(await canManageDiesel(auth.user.id, propertyId))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    const { data, error } = await admin
      .from("diesel_readings")
      .delete()
      .eq("property_id", propertyId)
      .in("id", ids)
      .select("id");
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const deleted = data?.length ?? 0;
    return NextResponse.json({ success: true, deleted, failed: ids.length - deleted });
  } catch (error) {
    console.error("[saas-mobile-server] diesel readings bulk DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
