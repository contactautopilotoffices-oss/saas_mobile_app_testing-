import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { CREDIT_FREE_BOOKING_ROLES, canViewAllBookings } from "../../meeting-room-bookings/_lib/bookingRules";
import {
  buildRevenueReport,
  monthRange,
  type RevenueBooking,
  type RevenueCredit,
  type RevenueRoom,
  type RevenueView,
} from "../_lib/revenue";
import { buildRevenueWorkbook } from "../_lib/revenueWorkbook";

/**
 * GET /api/meeting-rooms/revenue?propertyId=&month=YYYY-MM[&view=clients|internal|all][&format=xlsx]
 *
 * Port of web GET /api/meeting-rooms/revenue (PRs #161/#164/#176). Per client: free hours
 * drawn from the company's (or individual's) monthly meeting_room_credits first, then
 * billable "exceeded" hours at each room's hourly_rate; internal teams' and staff bookings
 * are never revenue; a staff booking whose note names a property company counts for that
 * company. Split rules live in ../_lib/revenue.ts (verbatim copy of web).
 *
 * Response: { success, data: { property, month, rateColumnMissing, view, totals, clients,
 * rooms, internal, roomsWithoutRate, summary } } — the web report inside the mobile envelope,
 * plus a small `summary` for the app card. format=xlsx returns the web workbook.
 *
 * Access: same as web — people who can see every booking at the property
 * (property admin, ops super admin, org super admin, master admin).
 */

export const dynamic = "force-dynamic";

const PAGE = 1000;
const VIEWS: RevenueView[] = ["clients", "internal", "all"];
// A booker with one of these roles is a client even without a company.
const TENANT_ROLES = ["tenant", "super_tenant"];
// Ids per .in() call, so the request URL stays well under PostgREST and proxy limits.
const IN_CHUNK = 200;

type QueryResult<T> = PromiseLike<{ data: T[] | null; error: unknown }>;

/** Reads every row of a query page by page. Throws on the first error. */
async function fetchAllPages<T>(page: (from: number, to: number) => QueryResult<T>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE) return rows;
  }
}

/** Runs an .in() lookup in chunks of ids and joins the results. Throws on the first error. */
async function fetchInChunks<T>(ids: string[], query: (chunk: string[]) => QueryResult<T>): Promise<T[]> {
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const { data, error } = await query(ids.slice(i, i + IN_CHUNK));
    if (error) throw error;
    rows.push(...(data || []));
  }
  return rows;
}

const isCreditFreeBookingRole = (role?: string | null) =>
  !!role && CREDIT_FREE_BOOKING_ROLES.includes(String(role).toLowerCase());

const currentMonthIST = () => new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 7);

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = request.nextUrl;
    const propertyId = searchParams.get("propertyId");
    // Web requires month; older app builds omit it, so default to the current IST month.
    const month = searchParams.get("month") || currentMonthIST();
    const format = searchParams.get("format");
    const viewParam = searchParams.get("view") || "clients";
    if (!VIEWS.includes(viewParam as RevenueView)) {
      return NextResponse.json({ error: "view must be clients, internal or all" }, { status: 400 });
    }
    const view = viewParam as RevenueView;

    if (!propertyId) return NextResponse.json({ error: "propertyId is required" }, { status: 400 });
    const range = monthRange(month);
    if (!range) return NextResponse.json({ error: "month must be YYYY-MM" }, { status: 400 });

    if (!(await canViewAllBookings(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Service role: access was checked above, and every query below is filtered by this
    // property (or its organization), or by ids taken from its bookings.
    const admin = createAdminClient();
    const { data: property, error: propError } = await admin
      .from("properties")
      .select("id, name, organization_id")
      .eq("id", propertyId)
      .maybeSingle();
    if (propError) throw propError;
    if (!property) return NextResponse.json({ error: "Property not found" }, { status: 404 });

    // Rooms with their price. Before the hourly_rate migration is applied the column is
    // missing; fall back so the report still loads, with every room flagged "rate not set".
    let rateColumnMissing = false;
    let rooms: RevenueRoom[] = [];
    const roomsRes = await admin.from("meeting_rooms").select("id, name, hourly_rate").eq("property_id", propertyId);
    if (roomsRes.error) {
      const code = roomsRes.error.code;
      if (code === "42703" || code === "PGRST204" || roomsRes.error.message?.includes("hourly_rate")) {
        rateColumnMissing = true;
        const fallback = await admin.from("meeting_rooms").select("id, name").eq("property_id", propertyId);
        if (fallback.error) throw fallback.error;
        rooms = (fallback.data || []).map((r: any) => ({ ...r, hourly_rate: null }));
      } else {
        throw roomsRes.error;
      }
    } else {
      rooms = (roomsRes.data || []) as RevenueRoom[];
    }

    // Confirmed bookings in the month, paged so a busy property is never cut off at 1000 rows.
    const bookings = await fetchAllPages<RevenueBooking>((from, to) =>
      admin
        .from("meeting_room_bookings")
        .select("id, meeting_room_id, user_id, company_id, booking_date, start_time, end_time, comment")
        .eq("property_id", propertyId)
        .eq("status", "confirmed")
        .gte("booking_date", range.start)
        .lte("booking_date", range.end)
        .order("booking_date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to) as any
    );

    const companyIds = Array.from(new Set(bookings.map((b) => b.company_id).filter((v): v is string => !!v)));
    const userIds = Array.from(new Set(bookings.map((b) => b.user_id).filter((v): v is string => !!v)));
    const orgId = (property as any).organization_id as string | null;

    const [credits, propertyCompaniesRes, users, orgMembers, propertyTenants] = await Promise.all([
      fetchAllPages<RevenueCredit>((from, to) =>
        admin
          .from("meeting_room_credits")
          .select("company_id, user_id, monthly_hours")
          .eq("property_id", propertyId)
          .order("id", { ascending: true })
          .range(from, to) as any
      ),
      admin.from("companies").select("id, name").eq("property_id", propertyId),
      fetchInChunks<{ id: string; full_name: string | null; email: string | null }>(userIds, (ids) =>
        admin.from("users").select("id, full_name, email").in("id", ids) as any
      ),
      orgId
        ? fetchInChunks<{ user_id: string; role: string }>(userIds, (ids) =>
            admin
              .from("organization_memberships")
              .select("user_id, role")
              .eq("organization_id", orgId)
              .eq("is_active", true)
              .in("user_id", ids) as any
          )
        : Promise.resolve([] as { user_id: string; role: string }[]),
      fetchInChunks<{ user_id: string; role: string }>(userIds, (ids) =>
        admin
          .from("property_memberships")
          .select("user_id, role")
          .eq("property_id", propertyId)
          .eq("is_active", true)
          .in("role", TENANT_ROLES)
          .in("user_id", ids) as any
      ),
    ]);

    const propCompanies: { id: string; name: string }[] = (propertyCompaniesRes.data || []) as any[];
    const missingCompanyIds = companyIds.filter((id) => !propCompanies.some((c) => c.id === id));
    let extraCompanies: { id: string; name: string }[] = [];
    if (missingCompanyIds.length > 0) {
      extraCompanies = await fetchInChunks<{ id: string; name: string }>(missingCompanyIds, (ids) =>
        admin.from("companies").select("id, name").in("id", ids) as any
      );
    }
    const allCompanies = [...propCompanies, ...extraCompanies];

    const companyNames: Record<string, string> = {};
    allCompanies.forEach((c) => {
      companyNames[c.id] = c.name;
    });
    const userNames: Record<string, string> = {};
    users.forEach((u) => {
      userNames[u.id] = u.full_name || u.email || "User";
    });
    // Same source as the booking API (isCreditExemptBooker): organization roles only.
    const internalUserIds = new Set(orgMembers.filter((m) => isCreditFreeBookingRole(m.role)).map((m) => m.user_id));
    // Tenant role at this property, or super tenant on the organization (stored on org memberships).
    const tenantUserIds = new Set([
      ...propertyTenants.map((m) => m.user_id),
      ...orgMembers.filter((m) => TENANT_ROLES.includes(String(m.role).toLowerCase())).map((m) => m.user_id),
    ]);

    const report = buildRevenueReport({
      rooms,
      bookings,
      credits,
      companies: allCompanies,
      companyNames,
      userNames,
      internalUserIds,
      tenantUserIds,
      view,
    });

    if (format === "xlsx") {
      const buffer = await buildRevenueWorkbook(report, (property as any).name, month);
      const safeName = String((property as any).name).replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
      return new NextResponse(buffer as any, {
        headers: {
          "Content-Disposition": `attachment; filename="MeetingRoomRevenue-${safeName}-${month}${view === "clients" ? "" : `-${view}`}.xlsx"`,
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Cache-Control": "no-store",
        },
      });
    }

    return NextResponse.json({
      success: true,
      data: {
        property: { id: (property as any).id, name: (property as any).name },
        propertyId,
        month,
        rateColumnMissing,
        ...report,
        // App card headline. Billable revenue = exceeded hours x room rate (web "Exceeded revenue").
        summary: {
          totalBookings: report.totals.bookingCount,
          totalHours: report.totals.bookedHours,
          creditHours: report.totals.creditHours,
          exceededHours: report.totals.exceededHours,
          internalHours: report.totals.internalHours,
          billableRevenue: report.totals.exceededRevenue,
          creditValue: report.totals.creditValue,
          totalValue: report.totals.totalValue,
          roomsCount: report.rooms.length,
        },
      },
    });
  } catch (err: any) {
    console.error("[saas-mobile-server] meeting-rooms/revenue GET error:", err);
    return NextResponse.json({ error: "Failed to build the revenue report" }, { status: 500 });
  }
}
