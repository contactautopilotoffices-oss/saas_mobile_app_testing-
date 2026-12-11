import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { getAuthenticatedUser } from "@/lib/auth";

/**
 * GET /api/electricity/facility-config/template — the same workbook web's
 * FacilityConfigImportModal builds with SheetJS: sheet "Template",
 * header [Sheet Name, Location Group, Meter Name, Unit] + three example rows.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Template");
    sheet.addRow(["Sheet Name", "Location Group", "Meter Name", "Unit"]);
    sheet.addRow(["Floor Panel", "Ground Floor", "AC Panel", "kWh"]);
    sheet.addRow(["Floor Panel", "Ground Floor", "LTP Panel", "kWh"]);
    sheet.addRow(["Transformer", "Main Grid", "TX-1", "kVA"]);

    const buffer = await workbook.xlsx.writeBuffer();
    return new NextResponse(Buffer.from(buffer as ArrayBuffer), {
      headers: {
        "Content-Disposition": 'attachment; filename="Facility_Meters_Template.xlsx"',
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
    });
  } catch (error) {
    console.error("[saas-mobile-server] facility-config template error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
