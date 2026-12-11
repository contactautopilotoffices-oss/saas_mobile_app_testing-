import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { buildPpmReport, PPM_REPORT_DATE_RE } from "../_lib/ppmReport";

/**
 * GET /api/ppm/reports?propertyId=&from_date=YYYY-MM-DD&to_date=YYYY-MM-DD&location=
 * `location` (optional, 'all' = no filter) and the `locations` list in the
 * response follow web 1774f85b / 042da57d.
 * Port of web GET /api/ppm/reports (used by PPMReports and PPMCompliance):
 * summary counts, by-system and by-month breakdowns, and the raw tasks.
 * Property-scoped: the caller must have access to the property.
 * The Excel version of this report is GET /api/ppm/reports/export.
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
    const location = searchParams.get("location");

    if (!propertyId || !fromDate || !toDate) {
      return NextResponse.json({ error: "propertyId, from_date, to_date are required" }, { status: 400 });
    }
    if (!PPM_REPORT_DATE_RE.test(fromDate) || !PPM_REPORT_DATE_RE.test(toDate)) {
      return NextResponse.json({ error: "Dates must be YYYY-MM-DD" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const result = await buildPpmReport(propertyId, fromDate, toDate, location);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 500 });

    return NextResponse.json(result.report);
  } catch (err) {
    console.error("[saas-mobile-server] ppm reports error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
