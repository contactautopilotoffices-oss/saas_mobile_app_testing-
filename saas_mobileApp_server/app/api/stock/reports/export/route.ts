import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { getPropertyStockSource, liveItems, movementsForItems, toItemSource } from "../../_lib/stockSource";

/**
 * GET /api/stock/reports/export?propertyId=X&range=today|7d|30d|this_month|all|custom
 *     [&start=YYYY-MM-DD&end=YYYY-MM-DD][&source=legacy]
 *
 * Excel stock report, the same workbook web StockReportView.handleExport builds in the
 * browser: an optional summary sheet for multi-day ranges, then one sheet per day
 * (dd.MM.yyyy), each grouped by the five report categories with
 * "Unit Utilized / Per Unit Cost / Total Cost" columns and a yellow total row.
 *
 * Days are IST business days (web uses the browser's local day, which is IST for
 * every site), so the sheets match what web users get.
 */

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Guard against a runaway "All" / custom range building thousands of sheets. */
const MAX_DAY_SHEETS = 731;

type RangeKind = "today" | "7d" | "30d" | "this_month" | "all" | "custom";

interface ReportItem {
  id: string;
  name: string;
  category?: string | null;
  per_unit_cost?: number | null;
  item_source?: string | null;
}

interface ReportMovement {
  id: string;
  item_id: string | null;
  action: string;
  quantity_change: number;
  created_at: string;
}

/** IST calendar date (YYYY-MM-DD) of an instant. */
function istYmd(date: Date): string {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Instant at which an IST day starts. */
function istDayStart(ymd: string): Date {
  return new Date(`${ymd}T00:00:00+05:30`);
}

function addDaysYmd(ymd: string, days: number): string {
  return istYmd(new Date(istDayStart(ymd).getTime() + days * DAY_MS));
}

function isYmd(value: string | null): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(istDayStart(value).getTime());
}

/** dd.MM.yyyy, the sheet/file date format web uses. */
function dmy(ymd: string): string {
  const [y, m, d] = ymd.split("-");
  return `${d}.${m}.${y}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Same fixed name -> category map and category order as web StockReportView.
const ITEM_CATEGORY_MAP: Record<string, string> = {
  "Urnial Pad": "HK Material Equipment",
  "Scotch Bright": "HK Material Equipment",
  "Wet Mop Stick": "HK Material Equipment",
  "Wet Mop Refill": "HK Material Equipment",
  "Wet Mop Clip": "HK Material Equipment",
  "Dry Mop Stick": "HK Material Equipment",
  "Dry Mop Refill": "HK Material Equipment",
  Duster: "HK Material Equipment",
  "Garbage Bag Small 19*21": "HK Material Equipment",
  "Garbage Bag Big 29*39": "HK Material Equipment",
  "Toilet Choke Up Pump": "HK Material Equipment",
  "Soft Broom": "HK Material Equipment",
  "Hard Room": "HK Material Equipment",
  "Ceiling Broom": "HK Material Equipment",
  "Feather Brush": "HK Material Equipment",
  "Hand Hard Brush": "HK Material Equipment",
  "Toilet Brush Hockey": "HK Material Equipment",
  "Toilet Brush Round": "HK Material Equipment",
  Wiper: "HK Material Equipment",
  "Dambar Goli": "HK Material Equipment",
  "Colour Goli": "HK Material Equipment",
  "Dust Pan": "HK Material Equipment",
  Bucket: "HK Material Equipment",
  Mug: "HK Material Equipment",
  "Spray Bottle": "HK Material Equipment",
  "Multi Purpose Cleaner (R2)": "HK Chemical",
  "Glass Cleaning Liquid (R3)": "HK Chemical",
  "Furniture Polish (R4)": "HK Chemical",
  "Air Freshner (R5)": "HK Chemical",
  "Toilet Cleaning Liquid (R6)": "HK Chemical",
  "Steal Polish (R7)": "HK Chemical",
  "Dish Wash Liquid": "HK Chemical",
  "Hand Washing Liquid": "HK Chemical",
  "Carpet Spot Cleaning Liquid": "HK Chemical",
  "Carpet Shampooing Liquid": "HK Chemical",
  Sanitizer: "HK Chemical",
  R1: "HK Chemical",
  "20 Litre Water Bottle": "Mineral Water Expenses Sources",
  "500 Ml Water Bottle": "Mineral Water Expenses Sources",
  "250 Ml Water Bottle": "Mineral Water Expenses Sources",
  "Milk in litre": "Tea and Coffee Expenses",
  "Pre Mix Tea per cup": "Tea and Coffee Expenses",
  "Pre Mix Coffee per cup": "Tea and Coffee Expenses",
  "Pre Mix Lemon per cup": "Tea and Coffee Expenses",
  "Paper Cups 70ml": "Tea and Coffee Expenses",
  "M Fold Tissue": "Tissue Paper Expenses",
  "Toilet Rolls": "Tissue Paper Expenses",
  "Table Top": "Tissue Paper Expenses",
};

const CATEGORIES = [
  "HK Material Equipment",
  "HK Chemical",
  "Mineral Water Expenses Sources",
  "Tea and Coffee Expenses",
  "Tissue Paper Expenses",
];

const THIN = { style: "thin" as const };
const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN };

/** One sheet, laid out exactly like web buildSheet(). */
function buildSheet(worksheet: ExcelJS.Worksheet, items: ReportItem[], sheetMovements: ReportMovement[], isSummary: boolean) {
  worksheet.columns = [{ width: 35 }, { width: 25 }, { width: 15 }, { width: 15 }, { width: 25 }];

  CATEGORIES.forEach((category) => {
    const groupItems = items.filter((item) => (ITEM_CATEGORY_MAP[item.name] || item.category) === category);
    if (groupItems.length === 0) return;

    let unitHeader = "Unit Utilized";
    let costHeader = "Per Unit Cost";
    let totalHeader = isSummary ? "Total Cost for the Period" : "Total Cost for the Day";

    if (category === "Mineral Water Expenses Sources") {
      unitHeader = "Bottle Utilized";
      costHeader = "Per bottle Cost";
      totalHeader = isSummary ? "Total Mineral Water Cost for the Period" : "Total Mineral Water Cost for the Day";
    } else if (category === "HK Chemical") {
      costHeader = "Per Litre Cost";
    }

    const headerRow = worksheet.addRow([category, "Average Monthly Consumption", unitHeader, costHeader, totalHeader]);
    headerRow.eachCell((cell) => {
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "DDEBF7" } };
      cell.font = { bold: true };
      cell.border = BORDER;
    });

    let groupTotal = 0;
    groupItems.forEach((item) => {
      const utilized = sheetMovements
        .filter((m) => m.item_id === item.id && m.action === "remove")
        .reduce((sum, m) => sum + Math.abs(Number(m.quantity_change) || 0), 0);
      const costPerUnit = Number(item.per_unit_cost) || 0;
      const totalCost = utilized * costPerUnit;
      groupTotal += totalCost;

      const row = worksheet.addRow([item.name, "-", utilized || 0, costPerUnit, totalCost || 0]);
      row.eachCell((cell) => {
        cell.border = BORDER;
      });
    });

    const totalRowLabel = `Total ${category.replace(" Expenses Sources", "").replace(" Expenses", "")} Expenses`;
    const totalRow = worksheet.addRow([totalRowLabel, "", "", "", groupTotal]);
    worksheet.mergeCells(`A${totalRow.number}:D${totalRow.number}`);
    totalRow.eachCell((cell) => {
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFF00" } };
      cell.font = { bold: true };
      cell.border = BORDER;
      cell.alignment = { horizontal: "center", vertical: "middle" };
    });
    const totalValueCell = totalRow.getCell(5);
    totalValueCell.value = groupTotal;
    totalValueCell.alignment = { horizontal: "right" };

    worksheet.addRow([]);
  });
}

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const params = request.nextUrl.searchParams;
    const propertyId = params.get("propertyId");
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const rawRange = params.get("range") || "30d";
    const range: RangeKind = (["today", "7d", "30d", "this_month", "all", "custom"] as const).includes(rawRange as RangeKind)
      ? (rawRange as RangeKind)
      : "30d";
    const requestedSource = params.get("source");
    const source = requestedSource ? toItemSource(requestedSource) : await getPropertyStockSource(propertyId);

    const today = istYmd(new Date());
    let startYmd = today;
    let endYmd = today;
    if (range === "7d") startYmd = addDaysYmd(today, -6);
    else if (range === "30d") startYmd = addDaysYmd(today, -29);
    else if (range === "this_month") startYmd = `${today.slice(0, 7)}-01`;
    else if (range === "custom") {
      const s = params.get("start");
      const e = params.get("end");
      if (!isYmd(s) || !isYmd(e)) {
        return NextResponse.json({ error: "start and end must be YYYY-MM-DD" }, { status: 400 });
      }
      if (s > e) return NextResponse.json({ error: "Start date must be before end date" }, { status: 400 });
      startYmd = s;
      endYmd = e;
    }

    const admin = createAdminClient();
    const { data: property } = await admin.from("properties").select("name").eq("id", propertyId).maybeSingle();

    const { data: allItems, error: itemsError } = await admin
      .from("stock_items")
      .select("*")
      .eq("property_id", propertyId)
      .order("name");
    if (itemsError) return NextResponse.json({ error: itemsError.message }, { status: 500 });
    const items = liveItems((allItems || []) as ReportItem[], source);

    // Movements: like web, "All" is the newest 1000; a dated range is read in full.
    const rows: ReportMovement[] = [];
    if (range === "all") {
      const { data, error } = await admin
        .from("stock_movements")
        .select("id, item_id, action, quantity_change, created_at")
        .eq("property_id", propertyId)
        .order("created_at", { ascending: false })
        .limit(1000);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      rows.push(...((data || []) as ReportMovement[]));
    } else {
      const from = istDayStart(startYmd).toISOString();
      const to = istDayStart(addDaysYmd(endYmd, 1)).toISOString();
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await admin
          .from("stock_movements")
          .select("id, item_id, action, quantity_change, created_at")
          .eq("property_id", propertyId)
          .gte("created_at", from)
          .lt("created_at", to)
          .order("created_at", { ascending: false })
          .range(offset, offset + 999);
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        rows.push(...((data || []) as ReportMovement[]));
        if (!data || data.length < 1000) break;
      }
    }
    const movements = movementsForItems(rows, new Set(items.map((i) => i.id)), source);

    if (range === "all") {
      startYmd = movements.length > 0
        ? istYmd(new Date(Math.min(...movements.map((m) => new Date(m.created_at).getTime()))))
        : addDaysYmd(today, -29);
    }

    const dayCount = Math.round((istDayStart(endYmd).getTime() - istDayStart(startYmd).getTime()) / DAY_MS) + 1;
    if (dayCount > MAX_DAY_SHEETS) {
      return NextResponse.json({ error: `Pick a range of at most ${MAX_DAY_SHEETS} days` }, { status: 400 });
    }

    const workbook = new ExcelJS.Workbook();

    // Summary sheet first for multi-day ranges (web: every range except Today).
    if (range !== "today") {
      let summarySheetName: string;
      if (range === "this_month") {
        summarySheetName = `${MONTHS[Number(startYmd.slice(5, 7)) - 1]} ${startYmd.slice(0, 4)} Summary`;
      } else if (range === "7d") summarySheetName = "Weekly Summary";
      else if (range === "30d") summarySheetName = "Monthly Summary";
      else summarySheetName = "Summary";
      buildSheet(workbook.addWorksheet(summarySheetName), items, movements, true);
    }

    // One sheet per day in the range.
    const byDay = new Map<string, ReportMovement[]>();
    for (const m of movements) {
      const key = istYmd(new Date(m.created_at));
      if (!byDay.has(key)) byDay.set(key, []);
      byDay.get(key)!.push(m);
    }
    for (let day = startYmd; day <= endYmd; day = addDaysYmd(day, 1)) {
      buildSheet(workbook.addWorksheet(dmy(day)), items, byDay.get(day) || [], false);
    }

    const propertyName = property?.name || "";
    const filename = propertyName
      ? `${propertyName.replace(/\s+/g, "_")}_Stock_Report_${dmy(startYmd)}_to_${dmy(endYmd)}.xlsx`
      : `Stock_Report_${dmy(startYmd)}_to_${dmy(endYmd)}.xlsx`;
    const safeFilename = filename.replace(/[^\w.\-]+/g, "_");

    const buffer = await workbook.xlsx.writeBuffer();
    return new NextResponse(Buffer.from(buffer as ArrayBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${safeFilename}"`,
        "X-Filename": safeFilename,
        "Access-Control-Expose-Headers": "Content-Disposition, X-Filename",
      },
    });
  } catch (error) {
    console.error("[saas-mobile-server] stock report export error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
