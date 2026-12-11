/**
 * Snag intake helpers shared by the bulk-import / override / bulk-assign routes.
 * `_lib` is a private folder, so nothing here is routed.
 *
 * Ports of the parsing helpers in web saas_one app/api/tickets/bulk-import/route.ts
 * (parseDateDDMMYYYY, extractFloorNumber, extractLocation, parseCSV, parseExcel),
 * plus the access rule the mobile routes enforce.
 */
import { getPropertyAccess } from "@/lib/auth";
import { getOrganizationRole, getPropertyOrganizationId, getPropertyRole, getUserProfile } from "@/lib/authorization";
import { classifyTicket } from "@/lib/ticketing";
import { readFirstSheetRows, parseExcelSerial, type CellValue } from "@/app/api/ppm/_lib/xlsxReader";

// ─────────────────────────────────────────────────────────────────────────────
// Access
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Web's intake page and routes only require a signed-in user (plus RLS). The page is
 * reached from ImportReportsView ("bulk snag import"), which web renders on the
 * PropertyAdminDashboard and OrgAdminDashboard Reports tab, and the snag_imports insert
 * policy allows property_admin and org_super_admin / master_admin. Because this server
 * writes with explicit checks, the same audience is required here: property access AND
 * master admin, or one of these roles at the property or its organization.
 */
const INTAKE_PROPERTY_ROLES = ["property_admin", "org_admin", "org_super_admin", "ops_super_admin", "master_admin", "owner"];
const INTAKE_ORG_ROLES = ["org_super_admin", "org_admin", "ops_super_admin", "master_admin", "owner"];

export type SnagIntakeAccess =
  | { allowed: true; organizationId: string | null }
  | { allowed: false; status: 403 | 404; error: string; organizationId?: string | null };

export async function getSnagIntakeAccess(userId: string, propertyId: string): Promise<SnagIntakeAccess> {
  const access = await getPropertyAccess(userId, propertyId);
  if (!access.authorized) return { allowed: false, status: 403, error: "Forbidden" };

  const organizationId = await getPropertyOrganizationId(propertyId);

  const profile = await getUserProfile(userId);
  if (profile?.is_master_admin) return { allowed: true, organizationId };

  const propertyRole = String((await getPropertyRole(userId, propertyId)) ?? "").toLowerCase();
  if (INTAKE_PROPERTY_ROLES.includes(propertyRole)) return { allowed: true, organizationId };

  if (organizationId) {
    const orgRole = String((await getOrganizationRole(userId, organizationId)) ?? "").toLowerCase();
    if (INTAKE_ORG_ROLES.includes(orgRole)) return { allowed: true, organizationId };
  }

  return {
    allowed: false,
    status: 403,
    error: "Only property or organisation admins can import snags",
    organizationId,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Parsing (web bulk-import helpers)
// ─────────────────────────────────────────────────────────────────────────────

export interface SnagRow {
  rowNum: number;
  issue_description: string;
  issue_date: string;
  skill_group?: string;
  issue_code?: string | null;
  confidence?: string;
  // Owner 2026-11-15 (web c9b88976): filled when the AI sorted the row (null when the keyword rules did)
  priority?: string | null;
  risk_flag?: string | null;
  llm_reasoning?: string | null;
  confidence_score?: number | null;
  classification_source?: string;
  isValid?: boolean;
  validationErrors?: string[];
}

export interface ParsedSnags {
  rows: SnagRow[];
  errors: string[];
}

/** Parse DD-MM-YYYY to an ISO date string (web parseDateDDMMYYYY, unchanged). */
export function parseDateDDMMYYYY(dateStr: string): string | null {
  const parts = dateStr.split("-");
  if (parts.length !== 3) return null;

  const day = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  const year = parseInt(parts[2], 10);

  if (isNaN(day) || isNaN(month) || isNaN(year)) return null;
  if (day < 1 || day > 31 || month < 1 || month > 12) return null;

  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Web bulk-import extractFloorNumber, unchanged. */
export function extractFloorNumber(description: string): number | null {
  const lowerDesc = description.toLowerCase();

  if (
    lowerDesc.includes("ground floor") ||
    lowerDesc.includes("grourd floor") ||
    lowerDesc.includes("groud floor") ||
    lowerDesc.includes("floor 0") ||
    lowerDesc.includes("level 0")
  ) {
    return 0;
  }

  if (lowerDesc.includes("basement") || lowerDesc.includes("b1")) return -1;
  if (lowerDesc.includes("b2")) return -2;

  const floorPatterns = [/(\d+)(?:st|nd|rd|th)\s*floor/i, /floor\s*(\d+)/i, /(\d+)\s*floor/i, /level\s*(\d+)/i];
  for (const pattern of floorPatterns) {
    const match = description.match(pattern);
    if (match) return parseInt(match[1], 10);
  }
  return null;
}

/** Web bulk-import extractLocation, unchanged. */
export function extractLocation(description: string): string | null {
  const locations: Record<string, string[]> = {
    Cafeteria: ["cafeteria", "canteen", "pantry", "kitchen", "mess"],
    Reception: ["lobby", "reception", "front desk", "entrance"],
    Parking: ["parking", "basement", "garage"],
    Terrace: ["terrace", "roof", "rooftop"],
    Washroom: ["washroom", "restroom", "toilet", "bathroom", "loo"],
    "Conference Room": ["conference", "meeting room", "board room"],
    Cabin: ["cabin", "cubicle", "desk", "workstation"],
    "Server Room": ["server room", "data center", "hub room"],
    "Electrical Room": ["electrical room", "ups room", "dg room"],
  };

  const lowerDesc = description.toLowerCase();
  for (const [loc, keywords] of Object.entries(locations)) {
    for (const keyword of keywords) {
      const regex = new RegExp(`\\b${keyword}\\b`, "i");
      if (regex.test(lowerDesc)) return loc;
    }
  }
  return null;
}

/** Quoted CSV -> rows of strings (handles "a,b", "" escapes, CRLF, BOM). */
function parseCsvTable(text: string): string[][] {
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

// Web: Papa transformHeader = lower-case, trim, spaces -> "_"
const normalizeHeader = (h: string) => h.toLowerCase().trim().replace(/\s+/g, "_");

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Header row + data rows -> validated, classified snag rows (web parseCSV body).
 * `dateCell` turns an .xlsx date serial into DD-MM-YYYY text, which is what web's
 * sheet_to_csv gives for a DD-MM-YYYY formatted date cell.
 */
function buildRows(table: CellValue[][]): ParsedSnags {
  const rows: SnagRow[] = [];
  const errors: string[] = [];
  if (table.length === 0) return { rows, errors };

  const headers = (table[0] || []).map((h) => normalizeHeader(h === null || h === undefined ? "" : String(h)));
  const descIdx = headers.indexOf("issue_description");
  const dateIdx = headers.indexOf("issue_date");

  for (let i = 1; i < table.length; i++) {
    const cells = table[i] || [];
    // Papa skipEmptyLines: blank lines are not rows (a row of empty cells is treated the same)
    if (cells.every((c) => c === null || c === undefined || String(c).trim() === "")) continue;

    const rowNum = i + 1; // header is row 1
    const validationErrors: string[] = [];

    const rawDesc = descIdx >= 0 ? cells[descIdx] : null;
    const rawDate = dateIdx >= 0 ? cells[dateIdx] : null;
    const issueDescription = rawDesc === null || rawDesc === undefined ? "" : String(rawDesc).trim();
    let issueDate = "";
    if (typeof rawDate === "number") {
      const p = parseExcelSerial(rawDate);
      issueDate = p ? `${pad(p.d)}-${pad(p.m)}-${p.y}` : String(rawDate);
    } else if (rawDate !== null && rawDate !== undefined) {
      issueDate = String(rawDate).trim();
    }

    if (!issueDescription) validationErrors.push("Missing issue_description");
    if (!issueDate) validationErrors.push("Missing issue_date");
    else if (!parseDateDDMMYYYY(issueDate)) validationErrors.push("Invalid date format (expected DD-MM-YYYY)");

    let classification: { issue_code: string | null; skill_group: string; confidence: string } = {
      issue_code: null,
      skill_group: "technical",
      confidence: "low",
    };
    if (issueDescription) classification = classifyTicket(issueDescription);

    rows.push({
      rowNum,
      issue_description: issueDescription,
      issue_date: issueDate,
      skill_group: classification.skill_group,
      issue_code: classification.issue_code,
      confidence: classification.confidence,
      isValid: validationErrors.length === 0,
      validationErrors,
    });

    if (validationErrors.length > 0) errors.push(`Row ${rowNum}: ${validationErrors.join(", ")}`);
  }

  return { rows, errors };
}

export type ParseOutcome = { ok: true; data: ParsedSnags } | { ok: false; error: string };

/** Parse an uploaded snag list by file extension (web: .csv via Papa, .xlsx/.xls via SheetJS). */
export function parseSnagFile(fileName: string, buffer: Buffer): ParseOutcome {
  const name = fileName.toLowerCase();
  if (name.endsWith(".csv")) {
    return { ok: true, data: buildRows(parseCsvTable(buffer.toString("utf8"))) };
  }
  if (name.endsWith(".xlsx")) {
    try {
      return { ok: true, data: buildRows(readFirstSheetRows(buffer)) };
    } catch {
      return { ok: false, error: "Failed to parse Excel file" };
    }
  }
  if (name.endsWith(".xls")) {
    return { ok: false, error: "Old .xls files are not supported. Save the sheet as .xlsx or .csv and try again." };
  }
  return { ok: false, error: "Unsupported file type. Use CSV or Excel." };
}
