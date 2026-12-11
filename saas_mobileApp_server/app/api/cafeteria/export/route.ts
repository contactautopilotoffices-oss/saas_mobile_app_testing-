import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveVendorScope } from "../_shared";

const COLUMNS = [
  { header: "Date", width: 15 },
  { header: "Vendor", width: 20 },
  { header: "Shop Name", width: 20 },
  { header: "Property", width: 20 },
  { header: "Revenue", width: 15 },
  { header: "Commission %", width: 12 },
  { header: "Commission Amount", width: 18 },
];

const csvCell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const isYmd = (v: string | null) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * GET /api/cafeteria/export?propertyId=&vendorId=&startDate=&endDate=&format=xlsx|csv
 * Port of web properties/[propertyId]/vendor-export: same columns, formatting
 * and file name, and an export_logs row per export. Vendor / food_vendor users
 * can only export their own shops.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const propertyId = searchParams.get("propertyId");
    const vendorId = searchParams.get("vendorId");
    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");
    const format = searchParams.get("format") === "csv" ? "csv" : "xlsx";

    if (!propertyId || propertyId === "undefined" || propertyId === "null") {
      return NextResponse.json({ error: "propertyId is required" }, { status: 400 });
    }
    if ((startDate && !isYmd(startDate)) || (endDate && !isYmd(endDate))) {
      return NextResponse.json({ error: "Invalid date" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const admin = createAdminClient();
    const allowedVendorIds = await resolveVendorScope(admin, access.role, auth.user.id, propertyId);
    if (allowedVendorIds && vendorId && !allowedVendorIds.includes(vendorId)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    let rows: any[] = [];
    if (!allowedVendorIds || allowedVendorIds.length > 0) {
      const run = (vendorCols: string) => {
        let query = admin
          .from("vendor_daily_revenue")
          .select(`revenue_date, revenue_amount, vendor:vendors(${vendorCols})`)
          .eq("property_id", propertyId)
          .order("revenue_date", { ascending: true });
        if (vendorId) query = query.eq("vendor_id", vendorId);
        else if (allowedVendorIds) query = query.in("vendor_id", allowedVendorIds);
        if (startDate) query = query.gte("revenue_date", startDate);
        if (endDate) query = query.lte("revenue_date", endDate);
        return query;
      };

      // Web selects vendors.owner_name; the generated types do not list that
      // column, so fall back (Vendor column "-") if this database lacks it.
      let { data, error } = await run("shop_name, owner_name, commission_rate");
      if (error && /owner_name/.test(error.message || "")) {
        ({ data, error } = await run("shop_name, commission_rate"));
      }
      if (error) {
        console.error("[saas-mobile-server] cafeteria export error:", error);
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
      rows = data ?? [];
    }

    const { data: property } = await admin.from("properties").select("name").eq("id", propertyId).maybeSingle();

    const { error: logError } = await admin.from("export_logs").insert({
      user_id: auth.user.id,
      user_role: access.role ?? null,
      export_type: "vendor_revenue",
      date_range_start: startDate || null,
      date_range_end: endDate || null,
      property_scope: [propertyId],
      file_format: format,
    } as any);
    if (logError) console.error("[saas-mobile-server] cafeteria export log error:", logError);

    const records = rows.map((row: any) => {
      const rate = row.vendor?.commission_rate || 10;
      const commissionAmount = ((Number(row.revenue_amount) * rate) / 100).toFixed(2);
      return [
        new Date(row.revenue_date).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }),
        row.vendor?.owner_name || "-",
        row.vendor?.shop_name || "Unknown",
        property?.name || "-",
        `₹${Number(row.revenue_amount).toLocaleString("en-IN")}`,
        `${rate}%`,
        `₹${Number(commissionAmount).toLocaleString("en-IN")}`,
      ];
    });

    let body: Buffer;
    if (format === "csv") {
      const lines = [COLUMNS.map((c) => c.header), ...records].map((r) => r.map((v) => csvCell(String(v))).join(","));
      body = Buffer.from(lines.join("\n"), "utf8");
    } else {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet("Vendor Revenue");
      sheet.columns = COLUMNS.map((c) => ({ header: c.header, key: c.header, width: c.width }));
      records.forEach((r) => sheet.addRow(r));
      body = Buffer.from((await workbook.xlsx.writeBuffer()) as ArrayBuffer);
    }

    const propertyName = property?.name?.replace(/\s+/g, "_").replace(/[^\w.-]/g, "") || "Property";
    const dateStr = new Date().toISOString().split("T")[0];
    const filename = `Vendor_Revenue_${propertyName}_${dateStr}.${format}`;

    return new NextResponse(new Uint8Array(body), {
      headers: {
        "Content-Type":
          format === "csv" ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    console.error("[saas-mobile-server] cafeteria export error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
