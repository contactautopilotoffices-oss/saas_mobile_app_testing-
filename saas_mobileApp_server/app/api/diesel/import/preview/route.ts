import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { readFirstSheetRows, parseExcelSerial, type CellValue } from "@/app/api/ppm/_lib/xlsxReader";

const MAX_BYTES = 5 * 1024 * 1024;
const pad = (n: number) => String(n).padStart(2, "0");

/** Quoted CSV -> rows of strings (handles "a,b", "" escapes, CRLF, BOM). */
function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (field !== "" || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
}

/** web parseDate: YYYY-MM-DD, YYYY/MM/DD or DD/MM/YYYY (also "-"), plus Excel serials for .xlsx. */
function parseDate(raw: CellValue): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "number") {
    const p = parseExcelSerial(raw);
    return p ? `${p.y}-${pad(p.m)}-${pad(p.d)}` : null;
  }
  const trimmed = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parts = trimmed.split(/[/-]/);
  if (parts.length === 3 && parts.every((p) => /^\d+$/.test(p))) {
    const [a, b, c] = parts;
    const out = a.length === 4 ? `${a}-${b.padStart(2, "0")}-${c.padStart(2, "0")}` : `${c}-${b.padStart(2, "0")}-${a.padStart(2, "0")}`;
    return /^\d{4}-\d{2}-\d{2}$/.test(out) ? out : null;
  }
  return null;
}

const num = (v: CellValue) => {
  if (v === null || v === undefined || v === "") return 0;
  return typeof v === "number" ? v : parseFloat(String(v).trim());
};

export interface DieselImportRow {
  rowNum: number;
  date: string;
  openingHours: number;
  closingHours: number;
  openingKwh: number;
  closingKwh: number;
  openingLevel: number;
  closingLevel: number;
  addedLitres: number;
  notes: string;
  error?: string;
}

/**
 * POST /api/diesel/import/preview (multipart: propertyId, file) — parse only, nothing is
 * written. Web DieselImportModal parses the CSV in the browser with this exact column
 * order and these validations; the phone can't parse .xlsx locally, so the server does it
 * and the app shows the same valid/error preview, then commits the valid rows through the
 * batch POST /api/diesel/readings (same as web's { readings } POST).
 * Columns: Date, Opening Hours, Closing Hours, Opening kWh, Closing kWh,
 *          Opening Level (L), Closing Level (L), Added Litres, Notes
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
    if (file.size > MAX_BYTES) return NextResponse.json({ error: "File is too large (max 5 MB)" }, { status: 400 });

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const fileName = (file.name || "").toLowerCase();
    const buffer = Buffer.from(await file.arrayBuffer());
    let table: CellValue[][];
    if (fileName.endsWith(".csv")) {
      table = parseCsv(buffer.toString("utf8"));
    } else if (fileName.endsWith(".xlsx")) {
      try {
        table = readFirstSheetRows(buffer);
      } catch {
        return NextResponse.json({ error: "Failed to parse Excel file" }, { status: 400 });
      }
    } else if (fileName.endsWith(".xls")) {
      return NextResponse.json({ error: "Old .xls files are not supported. Save the sheet as .xlsx or .csv and try again." }, { status: 400 });
    } else {
      return NextResponse.json({ error: "Unsupported file format" }, { status: 400 });
    }

    const rows: DieselImportRow[] = [];
    for (let i = 1; i < table.length; i++) {
      const cols = (table[i] || []).map((c) => (typeof c === "string" ? c.trim() : c));
      const rowNum = i + 1;
      // web: skip short or empty lines
      if (cols.every((c) => c === null || c === "")) continue;
      if (cols.length < 8 && fileName.endsWith(".csv")) continue;

      const dateStr = parseDate(cols[0] ?? null);
      const opHours = num(cols[1] ?? null);
      const clHours = num(cols[2] ?? null);
      const opKwh = num(cols[3] ?? null);
      const clKwh = num(cols[4] ?? null);
      const opLevel = num(cols[5] ?? null);
      const clLevel = num(cols[6] ?? null);
      const added = num(cols[7] ?? null);
      const notes = cols[8] === null || cols[8] === undefined ? "" : String(cols[8]);

      let error: string | undefined;
      if (!dateStr) error = `Invalid date format "${cols[0] ?? ""}"`;
      else if (isNaN(opHours)) error = `Invalid opening hours "${cols[1]}"`;
      else if (isNaN(clHours)) error = `Invalid closing hours "${cols[2]}"`;
      else if (clHours < opHours) error = `Closing Hours (${clHours}) < Opening (${opHours})`;
      else if (isNaN(opKwh)) error = `Invalid opening kWh "${cols[3]}"`;
      else if (isNaN(clKwh)) error = `Invalid closing kWh "${cols[4]}"`;
      else if (clKwh < opKwh) error = `Closing kWh (${clKwh}) < Opening (${opKwh})`;
      else if (isNaN(opLevel) || isNaN(clLevel) || isNaN(added)) error = "Invalid diesel level / added litres";
      // The server never stores negative consumption (closing can't exceed opening + added)
      else if (clLevel > opLevel + added) error = `Closing level (${clLevel} L) > opening + added (${opLevel + added} L)`;

      rows.push({
        rowNum,
        date: dateStr || String(cols[0] ?? ""),
        openingHours: opHours,
        closingHours: clHours,
        openingKwh: opKwh,
        closingKwh: clKwh,
        openingLevel: opLevel,
        closingLevel: clLevel,
        addedLitres: added,
        notes,
        error,
      });
    }

    return NextResponse.json({ success: true, rows });
  } catch (error) {
    console.error("[saas-mobile-server] diesel import preview error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
