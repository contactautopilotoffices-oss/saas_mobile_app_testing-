import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { isMonthString, nextMonthStart } from "../_shared";

/**
 * GET /api/water/export?propertyId=&month=YYYY-MM — port of web
 * properties/[propertyId]/water/export. Same sheet ("Water Management"), same
 * layout: a "Total Monthly" row, then per active source (3 columns each, from
 * column B) name / "Monthly Expense" / total, then Date / Jars|Loads / Expense,
 * then one row per day of the month with the stored quantity and cost (0 when
 * nothing was logged). Columns 15 wide, centred.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const propertyId = searchParams.get("propertyId");
    const month = searchParams.get("month");

    if (!propertyId || propertyId === "undefined" || propertyId === "null") {
      return NextResponse.json({ error: "propertyId is required" }, { status: 400 });
    }
    if (!month) return NextResponse.json({ error: "Month parameter is required" }, { status: 400 });
    if (!isMonthString(month)) return NextResponse.json({ error: "Invalid month" }, { status: 400 });

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const startDate = `${month}-01`;
    const endDateStr = nextMonthStart(month);
    const [year, monthNum] = month.split("-").map(Number);
    const daysInMonth = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();

    const admin = createAdminClient();
    const { data: sources, error: sourceErr } = await admin
      .from("water_sources")
      .select("id, name, source_type")
      .eq("property_id", propertyId)
      .eq("is_active", true)
      .order("created_at", { ascending: true });
    if (sourceErr) return NextResponse.json({ error: sourceErr.message }, { status: 500 });

    const sourceList = sources ?? [];
    type Row = { source_id: string; reading_date: string; quantity: number | null; computed_cost: number | null };
    let readings: Row[] = [];
    if (sourceList.length > 0) {
      const { data, error: readErr } = await admin
        .from("water_readings")
        .select("source_id, reading_date, quantity, computed_cost")
        .in("source_id", sourceList.map((s) => s.id))
        .gte("reading_date", startDate)
        .lt("reading_date", endDateStr);
      if (readErr) return NextResponse.json({ error: readErr.message }, { status: 500 });
      readings = (data ?? []) as Row[];
    }

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Water Management");

    let totalMonthlyExpense = 0;
    const sourceExpenses: Record<string, number> = {};
    sourceList.forEach((s) => {
      sourceExpenses[s.id] = readings
        .filter((r) => r.source_id === s.id)
        .reduce((sum, r) => sum + (Number(r.computed_cost) || 0), 0);
      totalMonthlyExpense += sourceExpenses[s.id];
    });

    // Top row (Total Monthly)
    const topRow = sheet.addRow([]);
    topRow.getCell(sourceList.length * 3 + 2).value = "Total Monthly";
    topRow.getCell(sourceList.length * 3 + 2).font = { bold: true, size: 14 };
    topRow.getCell(sourceList.length * 3 + 3).value = totalMonthlyExpense;
    topRow.getCell(sourceList.length * 3 + 3).font = { bold: true, size: 16 };

    // Header row 1
    const h1 = sheet.addRow([""]);
    sourceList.forEach((s, idx) => {
      const colStart = idx * 3 + 2;
      h1.getCell(colStart).value = s.name;
      h1.getCell(colStart).font = { bold: true };
      h1.getCell(colStart + 1).value = "Monthly Expense";
      h1.getCell(colStart + 1).font = { bold: true };
      h1.getCell(colStart + 2).value = sourceExpenses[s.id];
      h1.getCell(colStart + 2).font = { bold: true };
    });

    // Header row 2
    const h2 = sheet.addRow(["Date"]);
    h2.getCell(1).font = { bold: true };
    sourceList.forEach((s, idx) => {
      const colStart = idx * 3 + 2;
      h2.getCell(colStart).value = "Date";
      h2.getCell(colStart).font = { bold: true };
      h2.getCell(colStart + 1).value = s.source_type === "jar" ? "Jars" : "Loads";
      h2.getCell(colStart + 1).font = { bold: true };
      h2.getCell(colStart + 2).value = "Expense";
      h2.getCell(colStart + 2).font = { bold: true };
    });

    // Data rows
    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${month}-${String(day).padStart(2, "0")}`;
      const row = sheet.addRow([day]);
      sourceList.forEach((s, idx) => {
        const reading = readings.find((r) => r.source_id === s.id && r.reading_date === dateStr);
        const colStart = idx * 3 + 2;
        row.getCell(colStart).value = dateStr;
        row.getCell(colStart + 1).value = Number(reading?.quantity) || 0;
        row.getCell(colStart + 2).value = Number(reading?.computed_cost) || 0;
      });
    }

    (sheet.columns || []).forEach((column) => {
      column.width = 15;
      column.alignment = { horizontal: "center" };
    });

    const buffer = await workbook.xlsx.writeBuffer();
    return new NextResponse(Buffer.from(buffer as ArrayBuffer), {
      headers: {
        "Content-Disposition": `attachment; filename="Water_Report_${month}.xlsx"`,
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
    });
  } catch (error) {
    console.error("[saas-mobile-server] water export error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
