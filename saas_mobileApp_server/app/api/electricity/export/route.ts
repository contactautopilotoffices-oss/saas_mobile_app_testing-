import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";

const isYmd = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** CSV cell: quote when it holds a comma, quote or newline. */
function cell(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * GET /api/electricity/export?propertyId=&startDate=&endDate=[&meterId=]
 * Port of web properties/[propertyId]/electricity-export: same columns, same
 * filename, CSV. (Web joins cells with bare commas after swapping commas in notes
 * for ';'; here notes keep the ';' swap and every cell is CSV-quoted when needed.)
 * "Logged At" is rendered in IST.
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
    const meterId = sp.get("meterId");
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });
    if ((startDate && !isYmd(startDate)) || (endDate && !isYmd(endDate))) {
      return NextResponse.json({ error: "Dates must be YYYY-MM-DD" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    const { data: property } = await admin.from("properties").select("name, code").eq("id", propertyId).maybeSingle();

    let query = admin
      .from("electricity_readings")
      .select(
        "reading_date, opening_reading, closing_reading, computed_units, final_units, peak_load_kw, notes, alert_status, created_at, meter:electricity_meters(name, meter_number, meter_type)",
      )
      .eq("property_id", propertyId)
      .order("reading_date", { ascending: false });
    if (startDate) query = query.gte("reading_date", startDate);
    if (endDate) query = query.lte("reading_date", endDate);
    if (meterId) query = query.eq("meter_id", meterId);

    const { data, error } = await query;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const headers = [
      "Date",
      "Meter Name",
      "Meter Number",
      "Meter Type",
      "Opening Reading (Auto)",
      "Closing Reading",
      "Units Consumed (Multiplied)",
      "Peak Load (kW)",
      "Notes",
      "Alert Status",
      "Logged At",
    ];
    const rows = (data ?? []).map((r: any) => {
      const meter = Array.isArray(r.meter) ? r.meter[0] : r.meter;
      return [
        r.reading_date,
        meter?.name || "",
        meter?.meter_number || "",
        meter?.meter_type || "",
        r.opening_reading,
        r.closing_reading,
        r.final_units ?? r.computed_units,
        r.peak_load_kw || "",
        String(r.notes || "").replace(/,/g, ";"),
        r.alert_status,
        r.created_at ? new Date(r.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "",
      ];
    });
    const csv = [headers.join(","), ...rows.map((row) => row.map(cell).join(","))].join("\n");
    const filename = `electricity_${property?.code || "export"}_${startDate || "all"}_to_${endDate || "now"}.csv`;

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    console.error("[saas-mobile-server] electricity export error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
