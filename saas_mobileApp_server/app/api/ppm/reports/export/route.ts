import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { buildPpmReport, PPM_REPORT_DATE_RE } from "../../_lib/ppmReport";

/**
 * GET /api/ppm/reports/export?propertyId=&from_date=YYYY-MM-DD&to_date=YYYY-MM-DD
 *
 * Excel version of the PPM report — same workbook web PPMReports.tsx
 * exportExcel builds client-side with SheetJS: sheets "Summary", "By System",
 * "All Tasks" with the same rows/columns, filename
 * Maintenance_Report_<from>_to_<to>.xlsx. Same access rule as GET /api/ppm/reports.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = request.nextUrl;
    const propertyId = searchParams.get("propertyId") || searchParams.get("property_id");
    const fromDate = searchParams.get("from_date");
    const toDate = searchParams.get("to_date");

    if (!propertyId || !fromDate || !toDate) {
      return NextResponse.json({ error: "propertyId, from_date, to_date are required" }, { status: 400 });
    }
    if (!PPM_REPORT_DATE_RE.test(fromDate) || !PPM_REPORT_DATE_RE.test(toDate)) {
      return NextResponse.json({ error: "Dates must be YYYY-MM-DD" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const result = await buildPpmReport(propertyId, fromDate, toDate);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 500 });
    const report = result.report;

    const workbook = new ExcelJS.Workbook();

    // Sheet 1: Summary
    const summary = workbook.addWorksheet("Summary");
    summary.addRows([
      ["Metric", "Value"],
      ["Total Tasks", report.summary.total],
      ["Done", report.summary.done],
      ["Pending", report.summary.pending],
      ["Postponed", report.summary.postponed],
      ["Skipped", report.summary.skipped],
      ["Compliance %", `${report.summary.compliance_pct}%`],
      ["From Date", fromDate],
      ["To Date", toDate],
    ]);

    // Sheet 2: System Breakdown
    const bySystem = workbook.addWorksheet("By System");
    bySystem.addRow(["System Name", "Total", "Done", "Pending", "Postponed", "Skipped", "Compliance %"]);
    for (const s of report.by_system) {
      bySystem.addRow([s.system_name, s.total, s.done, s.pending, s.postponed, s.skipped, `${s.compliance_pct}%`]);
    }

    // Sheet 3: All Raw Tasks
    const allTasks = workbook.addWorksheet("All Tasks");
    allTasks.addRow(["SI No", "System", "Detail", "Scope", "Vendor", "Location", "Planned Date", "Done Date", "Status", "Remark"]);
    report.tasks.forEach((t: any, i: number) => {
      allTasks.addRow([
        t.si_no || i + 1,
        t.system_name ?? "",
        t.detail_name || "",
        t.scope_of_work || "",
        t.vendor_name || "",
        t.location || "",
        t.planned_date ?? "",
        t.done_date || "",
        t.status ?? "",
        t.remark || "",
      ]);
    });

    const filename = `Maintenance_Report_${fromDate}_to_${toDate}.xlsx`;
    const buffer = await workbook.xlsx.writeBuffer();
    return new NextResponse(Buffer.from(buffer as ArrayBuffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (err) {
    console.error("[saas-mobile-server] ppm reports export error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
