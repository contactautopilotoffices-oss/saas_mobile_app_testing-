import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { isInternalPropertyMember } from "@/lib/authorization";
import { notifyUser } from "@/lib/whatsapp/whatsappService";
import { checkReadings } from "@/lib/utilities/readingRules";
import {
  computeReadingRow,
  loadPropertyMeterNames,
  recalibrateLastReading,
  storeReadingRow,
  syncFacilityReadings,
  type ReadingInput,
  type ReadingRow,
} from "../_lib/readings";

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
    const meterId = searchParams.get("meterId");
    const fromDate = searchParams.get("fromDate");
    const toDate = searchParams.get("toDate");
    const ocrStatus = searchParams.get("ocrStatus");

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    // Web guardProperty: tenants, clients, residents and vendors are refused (saas_one backend/lib/auth/callerAccess.ts).
    if (!(await isInternalPropertyMember(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();
    let query = admin
      .from("electricity_readings")
      .select("*, meter:electricity_meters(*), user:users(full_name)")
      .eq("property_id", propertyId);

    if (meterId) query = query.eq("meter_id", meterId);
    if (fromDate) query = query.gte("reading_date", fromDate);
    if (toDate) query = query.lte("reading_date", toDate);
    if (ocrStatus) query = query.eq("ocr_status", ocrStatus);

    query = query.order("reading_date", { ascending: false });

    const { data: readings, error } = await query;

    if (error) {
      console.error("[saas-mobile-server] electricity readings GET error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, readings: readings ?? [] });
  } catch (error) {
    console.error("[saas-mobile-server] electricity readings GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

const MAX_BATCH = 500;

/**
 * POST /api/electricity/readings
 * - Single reading: { propertyId, meter_id, reading_date, opening_reading, closing_reading, ... }
 * - Batch ("Submit all meters" / CSV import): { propertyId, readings: [...] }
 * Port of web electricity-readings POST: same multiplier/tariff/cost derivation,
 * lookup-then-update on (meter_id, reading_date), facility_meter_readings dual-write,
 * meter last_reading refresh. Photo / OCR fields are stored like web.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = await request.json();
    const propertyId = body.propertyId || body.property_id;
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });
    const isBatch = Array.isArray(body.readings);
    if (!isBatch && (!body.meter_id || !body.reading_date)) {
      return NextResponse.json({ error: "Missing reading fields" }, { status: 400 });
    }
    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    // Web guardProperty: tenants, clients, residents and vendors are refused (saas_one backend/lib/auth/callerAccess.ts).
    if (!(await isInternalPropertyMember(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    // Web reading rules (no negatives / non-numbers; single reading: no future date, closing >= opening
    // when closing > 0). Same call and messages as saas_one
    // app/api/properties/[propertyId]/electricity-readings/route.ts:179-182.
    {
      const invalid = checkReadings("electricity", isBatch ? body.readings : [body]);
      if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
    }

    const admin = createAdminClient();
    const meterNames = await loadPropertyMeterNames(admin, propertyId);
    const inputs: ReadingInput[] = isBatch ? body.readings : [body];
    if (inputs.length === 0) return NextResponse.json({ error: "No readings to submit" }, { status: 400 });
    if (inputs.length > MAX_BATCH) {
      return NextResponse.json({ error: `At most ${MAX_BATCH} readings per request` }, { status: 400 });
    }

    // Validate + derive everything first so a bad row can't leave the batch half-written.
    const rows: ReadingRow[] = [];
    for (let i = 0; i < inputs.length; i++) {
      const { row, error } = await computeReadingRow(admin, propertyId, inputs[i], auth.user.id, meterNames);
      if (error || !row) {
        if (!isBatch && error === "Meter not found in this property") return NextResponse.json({ error }, { status: 404 });
        return NextResponse.json({ error: isBatch ? `Row ${i + 1}: ${error}` : error }, { status: 400 });
      }
      rows.push(row);
    }
    // One row per (meter, date): the last occurrence wins, same as web's sequential upserts.
    const byKey = new Map<string, ReadingRow>();
    for (const r of rows) byKey.set(`${r.meter_id}::${r.reading_date}`, r);
    const uniqueRows = [...byKey.values()];

    let lastStored: any = null;
    let created = 0;
    let updated = 0;
    for (const row of uniqueRows) {
      const res = await storeReadingRow(admin, row);
      if (res.error) {
        console.error("[saas-mobile-server] electricity readings store error:", res.error);
        return NextResponse.json(
          {
            error: isBatch
              ? `Failed to save readings (${created + updated} of ${uniqueRows.length} saved): ${res.error}`
              : "Failed to save electricity reading",
          },
          { status: 500 },
        );
      }
      lastStored = res.data;
      if (res.created) created++;
      else updated++;
    }

    await syncFacilityReadings(admin, propertyId, uniqueRows, auth.user.id, meterNames);
    for (const meterId of new Set(uniqueRows.map((r) => r.meter_id))) {
      await recalibrateLastReading(admin, propertyId, meterId);
    }

    if (isBatch) {
      return NextResponse.json({ success: true, count: uniqueRows.length, created, updated }, { status: 201 });
    }
    return NextResponse.json({ success: true, reading: lastStored }, { status: updated ? 200 : 201 });
  } catch (error) {
    console.error("[saas-mobile-server] electricity readings POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

const PATCHABLE = [
  "closing_reading",
  "opening_reading",
  "notes",
  "ocr_status",
  "multiplier_id",
  "multiplier_value_used",
  "alert_status",
  "photo_url",
];

/**
 * PATCH /api/electricity/readings  { propertyId, id, ...updates }
 * Verification / manual override (web electricity-readings PATCH): merge, re-derive
 * units and cost, store, dual-write. ocr_status 'verified' refreshes the meter's
 * last_reading; 'retake' WhatsApps the person who logged the reading.
 */
export async function PATCH(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = (await request.json()) ?? {};
    const { id, propertyId: rawPropertyId, property_id, ...updates } = body;
    const propertyId = rawPropertyId || property_id;
    if (!id) return NextResponse.json({ error: "Reading ID is required" }, { status: 400 });
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });
    // Web lets any authenticated member PATCH (RLS: active property members).
    if (!(await isInternalPropertyMember(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();
    const { data: current } = await admin
      .from("electricity_readings")
      .select("*")
      .eq("id", id)
      .eq("property_id", propertyId)
      .maybeSingle();
    if (!current) return NextResponse.json({ error: "Reading not found" }, { status: 404 });

    // Only reading fields may change; the meter and the date stay put.
    const merged: any = { ...current };
    for (const k of PATCHABLE) if (updates[k] !== undefined) merged[k] = updates[k];
    // A newly picked multiplier version without an explicit value re-derives from that version.
    if (updates.multiplier_id !== undefined && updates.multiplier_value_used === undefined) merged.multiplier_value_used = null;

    const meterNames = await loadPropertyMeterNames(admin, propertyId);
    const { row, error } = await computeReadingRow(
      admin,
      propertyId,
      { ...merged, reading_date: current.reading_date },
      // Web re-stamps created_by with the editor; the original logger is kept here so the
      // retake notice (and the staff retake task) stays with the person who took the photo.
      current.created_by || auth.user.id,
      meterNames,
    );
    if (error || !row) return NextResponse.json({ error }, { status: 400 });

    const { data, error: updError } = await admin.from("electricity_readings").update(row).eq("id", id).select("*").single();
    if (updError) return NextResponse.json({ error: updError.message }, { status: 500 });

    if (updates.ocr_status === "verified") {
      await recalibrateLastReading(admin, propertyId, current.meter_id);
    } else if (updates.ocr_status === "retake" && current.created_by) {
      const [{ data: adminUser }, { data: meter }] = await Promise.all([
        admin.from("users").select("full_name").eq("id", auth.user.id).maybeSingle(),
        admin.from("electricity_meters").select("name").eq("id", current.meter_id).maybeSingle(),
      ]);
      const adminName = adminUser?.full_name || "An Administrator";
      const meterName = meter?.name || "A meter";
      const readingDate = new Date(`${current.reading_date}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC" });
      const message = `⚠️ *Action Required: Retake Meter Reading*\n\n${adminName} has requested a photo re-capture for the electricity reading you submitted for *${meterName}* on ${readingDate}.\n\nThe photo provided was either blurry, unreadable, or mismatched with the entered value. Please navigate to the property dashboard and re-take the reading photograph.`;
      // Fire & forget, like web
      notifyUser(current.created_by, message).catch((err) =>
        console.error("[saas-mobile-server] retake WhatsApp error:", err),
      );
    }

    await syncFacilityReadings(admin, propertyId, [row], auth.user.id, meterNames);

    return NextResponse.json({ success: true, reading: data });
  } catch (error) {
    console.error("[saas-mobile-server] electricity readings PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
