import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { readFirstSheetRows, parseExcelSerial, type CellValue } from "@/app/api/ppm/_lib/xlsxReader";
import { parseCsv } from "@/app/api/water/_shared";

const MAX_BYTES = 5 * 1024 * 1024;
const pad = (n: number | string) => String(n).padStart(2, "0");

/**
 * Web ElectricityImportModal parseDate: YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY,
 * DD/MM/YY (20YY). Added for .xlsx: Excel date serials.
 */
function parseDate(raw: CellValue): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "number") {
    const p = parseExcelSerial(raw);
    return p ? `${p.y}-${pad(p.m)}-${pad(p.d)}` : null;
  }
  const trimmed = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const iso = trimmed.match(/^(\d{4}-\d{2}-\d{2})[T\s]/);
  if (iso) return iso[1];
  const parts = trimmed.split(/[/-]/);
  if (parts.length === 3) {
    const [a, b, c] = parts;
    if (a.length === 4) return `${a}-${pad(b)}-${pad(c)}`;
    let year = c;
    if (year.length === 2) year = `20${year}`;
    else if (year.length !== 4 && a.length === 2) return `20${a}-${pad(b)}-${pad(c)}`;
    return `${year}-${pad(b)}-${pad(a)}`;
  }
  return null;
}

/** A parsed date must also be a real calendar day. */
function validYmd(ymd: string | null): string | null {
  if (!ymd) return null;
  const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3])
    ? ymd
    : null;
}

const text = (v: CellValue) => (v === null || v === undefined ? "" : String(v).trim());

interface ParsedReadingRow {
  rowNum: number;
  date: string;
  openingReading: number;
  closingReading: number;
  notes: string;
  error?: string;
}

/** Web parseCSV, per row: columns Date, Opening, Closing, Notes (header row skipped). */
function parseReadingRows(rows: CellValue[][]): ParsedReadingRow[] {
  const out: ParsedReadingRow[] = [];
  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i] ?? [];
    if (cols.length < 3 || cols.every((c) => text(c) === "")) continue;
    const dateStr = validYmd(parseDate(typeof cols[0] === "number" ? cols[0] : text(cols[0])));
    const openingRaw = text(cols[1]).replace(/,/g, "");
    const closingRaw = text(cols[2]).replace(/,/g, "");
    const opening = parseFloat(openingRaw);
    const closing = parseFloat(closingRaw);
    const notes = text(cols[3]);

    let error: string | undefined;
    if (!dateStr) error = `Invalid date format "${text(cols[0])}"`;
    else if (openingRaw !== "" && isNaN(opening)) error = `Invalid opening reading "${text(cols[1])}"`;
    else if (closingRaw !== "" && isNaN(closing)) error = `Invalid closing reading "${text(cols[2])}"`;
    else if (!isNaN(closing) && !isNaN(opening) && closing < opening) error = `Closing (${closing}) < Opening (${opening})`;

    out.push({
      rowNum: i + 1,
      date: dateStr || text(cols[0]),
      openingReading: isNaN(opening) ? 0 : opening,
      closingReading: isNaN(closing) ? 0 : closing,
      notes,
      error,
    });
  }
  return out;
}

/** Web FacilityConfigImportModal: [Sheet Name, Location Group, Meter Name, Unit] -> hierarchy. */
function parseFacilityHierarchy(rows: CellValue[][]) {
  const dataRows = rows.slice(1).filter((r) => r && r.length > 0 && text(r[0]) !== "");
  const sheets = new Map<string, Map<string, { name: string; unit: string; meterConstant: number }[]>>();
  for (const r of dataRows) {
    const sheetName = text(r[0]) || "Unnamed Sheet";
    const locationGroup = text(r[1]) || "Default Group";
    const meterName = text(r[2]) || "Unknown Meter";
    const unit = text(r[3]) || "kWh";
    if (!sheets.has(sheetName)) sheets.set(sheetName, new Map());
    const groups = sheets.get(sheetName)!;
    if (!groups.has(locationGroup)) groups.set(locationGroup, []);
    groups.get(locationGroup)!.push({ name: meterName, unit, meterConstant: 1.0 });
  }
  return [...sheets.entries()].map(([sheetName, groups]) => ({
    sheetName,
    groups: [...groups.entries()].map(([locationName, meters]) => ({ locationName, meters })),
  }));
}

/**
 * POST /api/electricity/import/parse  (multipart: propertyId, kind = readings | facility, file)
 * Server-side stand-in for the browser parsing web does in ElectricityImportModal (CSV)
 * and FacilityConfigImportModal (XLSX via SheetJS). Nothing is written: the app shows
 * the preview, then submits the valid rows to POST /api/electricity/readings (batch)
 * or the hierarchy to POST /api/electricity/facility-config, exactly like web.
 * Both kinds accept .csv and .xlsx.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return NextResponse.json({ error: "Expected a multipart upload" }, { status: 400 });
    }
    const propertyId = String(form.get("propertyId") || "");
    const kind = String(form.get("kind") || "readings");
    const file = form.get("file") as File | null;
    if (!propertyId) return NextResponse.json({ error: "propertyId is required" }, { status: 400 });
    if (kind !== "readings" && kind !== "facility") return NextResponse.json({ error: "kind must be readings or facility" }, { status: 400 });
    if (!file || typeof (file as any).arrayBuffer !== "function") return NextResponse.json({ error: "No file provided" }, { status: 400 });
    if (file.size > MAX_BYTES) return NextResponse.json({ error: "File is too large (max 5 MB)" }, { status: 400 });

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const name = (file.name || "").toLowerCase();
    const buffer = Buffer.from(await file.arrayBuffer());
    let rows: CellValue[][];
    if (name.endsWith(".csv")) {
      rows = parseCsv(buffer.toString("utf8").replace(/^﻿/, ""));
    } else if (name.endsWith(".xlsx")) {
      try {
        rows = readFirstSheetRows(buffer);
      } catch {
        return NextResponse.json({ error: "Failed to parse Excel file" }, { status: 400 });
      }
    } else if (name.endsWith(".xls")) {
      return NextResponse.json({ error: "Old .xls files are not supported. Save the sheet as .xlsx or .csv and try again." }, { status: 400 });
    } else {
      return NextResponse.json({ error: "Unsupported file format" }, { status: 400 });
    }

    if (kind === "readings") {
      return NextResponse.json({ success: true, rows: parseReadingRows(rows) });
    }
    if (rows.length < 2) return NextResponse.json({ error: "File is empty or invalid format." }, { status: 400 });
    return NextResponse.json({ success: true, hierarchy: parseFacilityHierarchy(rows) });
  } catch (error) {
    console.error("[saas-mobile-server] electricity import parse error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
