import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * GET /api/diesel/export?propertyId=&startDate=&endDate=&generatorId= — port of web
 * GET /api/properties/[propertyId]/diesel-export (DG-2 format). Same sheet
 * ("Diesel Readings"), same columns, widths and filename: Date (DD/MM), DG,
 * Opening (H), Added (L), Closing (H), Run Time ("Nh" or "-"), Consumption (L)
 * ("-" when 0), Notes. Web builds it with SheetJS; ExcelJS writes the same cells.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const sp = request.nextUrl.searchParams;
    const propertyId = sp.get("propertyId");
    const startDate = sp.get("startDate");
    const endDate = sp.get("endDate");
    const generatorId = sp.get("generatorId");

    if (!propertyId || propertyId === "undefined" || propertyId === "null") {
      return NextResponse.json({ error: "propertyId is required" }, { status: 400 });
    }
    if ((startDate && !YMD_RE.test(startDate)) || (endDate && !YMD_RE.test(endDate))) {
      return NextResponse.json({ error: "startDate / endDate must be YYYY-MM-DD" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    let query = admin
      .from("diesel_readings")
      .select(
        "reading_date, opening_hours, diesel_added_litres, closing_hours, computed_run_hours, computed_consumed_litres, notes, generator:generators(name)",
      )
      .eq("property_id", propertyId)
      .order("reading_date", { ascending: true });
    if (startDate) query = query.gte("reading_date", startDate);
    if (endDate) query = query.lte("reading_date", endDate);
    if (generatorId) query = query.eq("generator_id", generatorId);

    const { data, error } = await query;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const { data: property } = await admin.from("properties").select("name").eq("id", propertyId).maybeSingle();

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Diesel Readings");
    sheet.columns = [
      { header: "Date", key: "date", width: 10 },
      { header: "DG", key: "dg", width: 8 },
      { header: "Opening (H)", key: "opening", width: 12 },
      { header: "Added (L)", key: "added", width: 10 },
      { header: "Closing (H)", key: "closing", width: 12 },
      { header: "Run Time", key: "run", width: 10 },
      { header: "Consumption (L)", key: "consumption", width: 15 },
      { header: "Notes", key: "notes", width: 25 },
    ];

    for (const row of (data ?? []) as any[]) {
      const gen = Array.isArray(row.generator) ? row.generator[0] : row.generator;
      // web: toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' }) of the stored date
      const [, mm, dd] = String(row.reading_date).split("-");
      sheet.addRow({
        date: `${dd}/${mm}`,
        dg: gen?.name || "Unknown",
        opening: row.opening_hours,
        added: row.diesel_added_litres,
        closing: row.closing_hours,
        run: row.computed_run_hours ? `${row.computed_run_hours}h` : "-",
        consumption: row.computed_consumed_litres || "-",
        notes: row.notes || "",
      });
    }

    const propertyName = property?.name?.replace(/\s+/g, "_") || "Property";
    const dateStr = new Date().toISOString().split("T")[0];
    const filename = `Diesel_Report_${propertyName}_${dateStr}.xlsx`.replace(/[^\w.\-]/g, "_");

    const buffer = await workbook.xlsx.writeBuffer();
    return new NextResponse(Buffer.from(buffer as ArrayBuffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    console.error("[saas-mobile-server] diesel export error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
