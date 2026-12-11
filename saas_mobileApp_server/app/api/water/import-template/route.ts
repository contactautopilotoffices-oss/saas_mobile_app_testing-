import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * GET /api/water/import-template?propertyId= — port of web
 * properties/[propertyId]/water/import-template: one sheet "Template" with the
 * header row Date + every source name and one example row (2026-06-15, 10 ...).
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const propertyId = new URL(request.url).searchParams.get("propertyId");
    if (!propertyId || propertyId === "undefined" || propertyId === "null") {
      return NextResponse.json({ error: "propertyId is required" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();
    const { data: sources, error } = await admin
      .from("water_sources")
      .select("name")
      .eq("property_id", propertyId);

    if (error) {
      console.error("[saas-mobile-server] water import-template error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (!sources || sources.length === 0) {
      return NextResponse.json({ error: "No water sources found. Configure sources first." }, { status: 400 });
    }

    const names = sources.map((s) => String(s.name));
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Template");
    sheet.addRow(["Date", ...names]);
    sheet.addRow(["2026-06-15", ...names.map(() => 10)]);

    const buffer = await workbook.xlsx.writeBuffer();
    return new NextResponse(Buffer.from(buffer as ArrayBuffer), {
      headers: {
        "Content-Disposition": 'attachment; filename="Water_Import_Template.xlsx"',
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
    });
  } catch (error) {
    console.error("[saas-mobile-server] water import-template error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
