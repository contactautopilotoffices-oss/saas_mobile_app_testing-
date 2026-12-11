import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { canWritePropertyMemberData } from "@/lib/authorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { readFirstSheetRows, parseExcelSerial, type CellValue } from "@/app/api/ppm/_lib/xlsxReader";
import { invalidateWaterAnalytics, parseCsv } from "../_shared";

const MAX_BYTES = 5 * 1024 * 1024;

const pad = (n: number) => String(n).padStart(2, "0");

function validYmd(y: number, m: number, d: number): string | null {
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/**
 * The "Date" cell as YYYY-MM-DD. Web stores whatever the sheet holds (Excel
 * serials are converted with SSF.parse_date_code); here an Excel serial,
 * YYYY-MM-DD or DD/MM/YYYY (DD-MM-YYYY) is accepted and anything else skips
 * the row instead of failing the whole upsert.
 */
function normalizeDate(value: CellValue): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") {
    const p = parseExcelSerial(value);
    return p ? validYmd(p.y, p.m, p.d) : null;
  }
  const s = String(value).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
  if (m) return validYmd(Number(m[1]), Number(m[2]), Number(m[3]));
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) return validYmd(Number(m[3]), Number(m[2]), Number(m[1]));
  if (/^\d+(\.\d+)?$/.test(s)) {
    const p = parseExcelSerial(Number(s));
    return p ? validYmd(p.y, p.m, p.d) : null;
  }
  return null;
}

/** Header row + data rows -> objects keyed by trimmed header (sheet_to_json, defval ''). */
function toObjects(rows: CellValue[][]): Record<string, CellValue>[] {
  if (rows.length === 0) return [];
  const headers = rows[0].map((h) => (h === null || h === undefined ? "" : String(h).trim()));
  return rows.slice(1).map((r) => {
    const obj: Record<string, CellValue> = {};
    headers.forEach((h, i) => {
      if (h) obj[h] = r[i] ?? "";
    });
    return obj;
  });
}

/**
 * POST /api/water/import (multipart: propertyId, file) — port of web
 * properties/[propertyId]/water/import. Columns: "Date" plus one column per
 * water source name holding the quantity. Each value is priced with the tariff
 * effective on its date (0 / null when none) and upserted on
 * (source_id, reading_date), exactly like the web route.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json({ error: "Expected a multipart upload" }, { status: 400 });
    }

    const propertyId = String(formData.get("propertyId") || formData.get("property_id") || "");
    const file = formData.get("file") as File | null;
    if (!propertyId) return NextResponse.json({ error: "propertyId is required" }, { status: 400 });
    if (!file || typeof (file as any).arrayBuffer !== "function") {
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json({ error: "File is too large (max 5 MB)" }, { status: 400 });
    }

    if (!(await canWritePropertyMemberData(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const fileName = (file.name || "").toLowerCase();
    const buffer = Buffer.from(await file.arrayBuffer());
    let rows: Record<string, CellValue>[];

    if (fileName.endsWith(".csv")) {
      rows = toObjects(parseCsv(buffer.toString("utf8")));
    } else if (fileName.endsWith(".xlsx")) {
      try {
        rows = toObjects(readFirstSheetRows(buffer));
      } catch {
        return NextResponse.json({ error: "Failed to parse Excel file" }, { status: 400 });
      }
    } else if (fileName.endsWith(".xls")) {
      return NextResponse.json(
        { error: "Old .xls files are not supported. Save the sheet as .xlsx or .csv and try again." },
        { status: 400 }
      );
    } else {
      return NextResponse.json({ error: "Unsupported file format" }, { status: 400 });
    }

    const admin = createAdminClient();

    // Web matches columns against every source of the property (not only active ones).
    const { data: sources, error: sourcesError } = await admin
      .from("water_sources")
      .select("id, name")
      .eq("property_id", propertyId);
    if (sourcesError) {
      console.error("[saas-mobile-server] water import sources error:", sourcesError);
      return NextResponse.json({ error: sourcesError.message }, { status: 500 });
    }
    if (!sources || sources.length === 0) {
      return NextResponse.json({ error: "No water sources configured for this property" }, { status: 400 });
    }

    const tariffCache = new Map<string, { id: string | null; rate: number }>();
    const tariffFor = async (sourceId: string, date: string) => {
      const key = `${sourceId}|${date}`;
      const cached = tariffCache.get(key);
      if (cached) return cached;
      const { data, error } = await admin
        .from("water_tariffs")
        .select("id, rate_per_unit")
        .eq("source_id", sourceId)
        .lte("effective_from", date)
        .order("effective_from", { ascending: false })
        .limit(1);
      if (error) throw new Error(`Tariff query failed: ${error.message}`);
      const t = (data ?? [])[0] as { id: string; rate_per_unit: number } | undefined;
      const result = { id: t?.id ?? null, rate: Number(t?.rate_per_unit) || 0 };
      tariffCache.set(key, result);
      return result;
    };

    const nowIso = new Date().toISOString();
    // Keyed by source+date so a duplicated row in the file cannot make the upsert
    // hit the same conflict target twice (Postgres rejects that); last one wins.
    const toSave = new Map<string, Record<string, unknown>>();
    let skippedRows = 0;

    for (const row of rows) {
      const rawDate = row["Date"] ?? row["date"] ?? row["DATE"];
      if (rawDate === undefined || rawDate === null || rawDate === "") continue;
      const date = normalizeDate(rawDate);
      if (!date) {
        skippedRows++;
        continue;
      }

      for (const source of sources) {
        const key = Object.keys(row).find((k) => k.toLowerCase() === String(source.name).trim().toLowerCase());
        if (!key) continue;
        const cell = row[key];
        if (cell === undefined || cell === null || cell === "") continue;
        const quantity = Number(typeof cell === "string" ? cell.replace(/,/g, "").trim() : cell);
        if (!Number.isFinite(quantity) || quantity < 0) continue;

        const tariff = await tariffFor(source.id, date);
        toSave.set(`${source.id}|${date}`, {
          source_id: source.id,
          reading_date: date,
          quantity,
          tariff_id: tariff.id,
          tariff_rate_used: tariff.rate,
          computed_cost: quantity * tariff.rate,
          created_by: auth.user.id,
          updated_by: auth.user.id,
          updated_at: nowIso,
        });
      }
    }

    const readings = Array.from(toSave.values());
    if (readings.length > 0) {
      const { error } = await admin
        .from("water_readings")
        .upsert(readings, { onConflict: "source_id,reading_date" });
      if (error) {
        console.error("[saas-mobile-server] water import upsert error:", error);
        return NextResponse.json({ error: `Upsert failed: ${error.message}` }, { status: 500 });
      }
      await invalidateWaterAnalytics(propertyId);
    }

    return NextResponse.json({ success: true, count: readings.length, skippedRows });
  } catch (error: any) {
    console.error("[saas-mobile-server] water import error:", error);
    return NextResponse.json({ error: error?.message || "Internal server error" }, { status: 500 });
  }
}
