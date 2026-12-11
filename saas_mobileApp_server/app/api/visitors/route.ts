import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { getISTDateBounds } from "@/lib/timezone";
import {
  UUID_RE,
  attachCreators,
  getUserFullName,
  getVisitorAccess,
  isOwnVisitor,
  sanitizeOrTerm,
} from "./_lib/vmsShared";

// Mirrors web: optional columns missing in the PostgREST schema cache.
const isSchemaCacheError = (err: any) =>
  !!err &&
  (err.code === "PGRST204" ||
    err.message?.includes("schema cache") ||
    err.message?.includes("created_by") ||
    err.message?.includes("approval_status"));

const isDuplicateError = (err: any) =>
  !!err && (err.code === "23505" || err.message?.includes("unique constraint"));

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const sp = request.nextUrl.searchParams;
    const propertyId = sp.get("propertyId");
    const status = sp.get("status");
    const rawSearch = sp.get("search");
    const search = rawSearch ? sanitizeOrTerm(rawSearch) : "";
    const date = sp.get("date"); // 'today' | 'yesterday' | 'week' | 'month' | 'all' | 'all_time' | custom date
    const approvalStatus = sp.get("approval_status"); // 'pending' | 'approved' | 'rejected' | 'all'
    const rawHostId = sp.get("host_id") || sp.get("host_user_id") || sp.get("user_id");
    let hostId = rawHostId && UUID_RE.test(rawHostId) ? rawHostId : null;
    const rawHostName = sp.get("host_name");
    let hostName = rawHostName ? sanitizeOrTerm(rawHostName) : "";
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });

    // Web visitorAccess (vms/[propertyId]/route.ts:189-201): internal staff see the whole
    // log; a tenant / vendor (or other outside member) sees only visitors coming to see them.
    const access = await getVisitorAccess(auth.user.id, propertyId);
    if (access === "none") return NextResponse.json({ error: "Forbidden: no access to this property" }, { status: 403 });
    let callerName: string | null = null;
    if (access === "host") {
      // Forced to the caller: any host filter in the request is ignored
      callerName = await getUserFullName(auth.user.id);
      hostId = auth.user.id;
      hostName = callerName ? sanitizeOrTerm(callerName) : "";
    } else if (rawHostId && !hostId) {
      return NextResponse.json({ error: "Invalid host_id" }, { status: 400 });
    }

    const admin = createAdminClient();

    // Apply common filters (date, search, host, approval) to any query — mirrors web
    const applyCommonFilters = (q: any) => {
      let filteredQ = q;

      // Date filter ('all' / 'all_time' = no date filter)
      if (date && date !== "all_time" && date !== "all") {
        let filterType: "today" | "yesterday" | "week" | "month" | "custom" = date as any;
        let customStr = undefined;
        if (!["today", "yesterday", "week", "month"].includes(date)) {
          filterType = "custom";
          customStr = date;
        }
        const bounds = getISTDateBounds(filterType, customStr);
        filteredQ = filteredQ.gte("checkin_time", bounds.start).lte("checkin_time", bounds.end);
      }

      // Search filter
      if (search) {
        const term = `%${search}%`;
        filteredQ = filteredQ.or(`visitor_id.ilike.${term},name.ilike.${term},mobile.ilike.${term},whom_to_meet.ilike.${term}`);
      }

      // Host user filter (web: host_id / whom_to_meet_uid / whom_to_meet name)
      if (hostId && hostName) {
        filteredQ = filteredQ.or(`host_id.eq.${hostId},whom_to_meet_uid.eq.${hostId},whom_to_meet.ilike.%${hostName}%`);
      } else if (hostId) {
        filteredQ = filteredQ.or(`host_id.eq.${hostId},whom_to_meet_uid.eq.${hostId}`);
      } else if (hostName) {
        filteredQ = filteredQ.ilike("whom_to_meet", `%${hostName}%`);
      }

      // Approval status filter (not 'all')
      if (approvalStatus && approvalStatus !== "all") {
        filteredQ = filteredQ.eq("approval_status", approvalStatus);
      }

      return filteredQ;
    };

    // 1. Visitors list
    let listQuery = admin
      .from("visitor_logs")
      .select("*")
      .eq("property_id", propertyId)
      .order("checkin_time", { ascending: false });

    // Status filter applies to the list only
    if (status && status !== "all") {
      listQuery = listQuery.eq("status", status);
    }

    listQuery = applyCommonFilters(listQuery);

    const { data, error } = await listQuery.limit(100);
    if (error) return NextResponse.json({ error: "Failed to fetch visitors" }, { status: 500 });

    const rows: any[] = data ?? [];
    if (rows.length > 0 && access === "host") {
      // Host: web PATCH rule — only their own visitors (all rows here are, by the filter
      // above, except loose whom_to_meet name matches, which the exact rule re-checks)
      await attachCreators(rows);
      for (const v of rows) v.can_approve = isOwnVisitor(v, auth.user.id, callerName);
    } else if (rows.length > 0) {
      // Web: creator { id, full_name, email } from created_by ("Logged by").
      // can_approve follows the web server approval rule (saas_one app/api/vms/[propertyId]/route.ts:364-374):
      // staff (internal member) may approve / reject any visitor at the property.
      await attachCreators(rows);
      for (const v of rows) v.can_approve = true;
    }

    // 2. Stats with the same filters
    const statsTotalQuery = admin
      .from("visitor_logs")
      .select("*", { count: "exact", head: true })
      .eq("property_id", propertyId);

    // Web: "checked in" excludes entries still pending or rejected
    const statsInQuery = admin
      .from("visitor_logs")
      .select("*", { count: "exact", head: true })
      .eq("property_id", propertyId)
      .eq("status", "checked_in")
      .neq("approval_status", "pending")
      .neq("approval_status", "rejected");

    const statsOutQuery = admin
      .from("visitor_logs")
      .select("*", { count: "exact", head: true })
      .eq("property_id", propertyId)
      .eq("status", "checked_out");

    const [
      { count: totalCount },
      { count: checkedInCount },
      { count: checkedOutCount },
    ] = await Promise.all([
      applyCommonFilters(statsTotalQuery),
      applyCommonFilters(statsInQuery),
      applyCommonFilters(statsOutQuery),
    ]);

    return NextResponse.json({
      visitors: rows,
      stats: {
        total_today: totalCount || 0,
        checked_in: checkedInCount || 0,
        checked_out: checkedOutCount || 0,
      },
    });
  } catch (error) {
    console.error("[saas-mobile-server] visitors GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = await request.json();
    const propertyId = body.propertyId || body.property_id;
    if (!propertyId || !body.name || !body.category) {
      return NextResponse.json({ error: "Missing visitor fields" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    const { data: property, error: propError } = await admin
      .from("properties")
      .select("organization_id, code")
      .eq("id", propertyId)
      .single();
    if (propError || !property) {
      return NextResponse.json({ error: "Property not found" }, { status: 404 });
    }

    // Use the provided visitor ID or generate one (web: RPC failure is a hard 500)
    let visitorId: string | null =
      typeof body.visitor_id === "string" && body.visitor_id.trim() ? body.visitor_id.trim() : null;
    if (!visitorId) {
      const { data: generatedId, error: idError } = await admin.rpc("generate_visitor_id", { p_property_id: propertyId });
      if (idError || !generatedId) {
        console.error("[saas-mobile-server] Error generating visitor ID:", idError);
        return NextResponse.json({ error: "Failed to generate visitor ID" }, { status: 500 });
      }
      visitorId = generatedId as string;
    }

    // Host: web sends host_id; older mobile builds send whom_to_meet_uid
    const rawHostId = body.host_id || body.whom_to_meet_uid || null;
    const hostId = typeof rawHostId === "string" && UUID_RE.test(rawHostId) ? rawHostId : null;

    const rawHost = String(body.whom_to_meet || "").trim().toLowerCase();
    const generalKeywords = ["general", "general visit", "general visit ", "none", "n/a", "na", "delivery", "courier", "maintenance", "facility", ""];
    const isGeneralOrNoHost = !hostId && (generalKeywords.includes(rawHost) || !rawHost);
    const defaultApprovalStatus = isGeneralOrNoHost ? "approved" : "pending";
    // Web: decided here, never taken from the request (vms/[propertyId]/route.ts:74,91)
    const approvalStatus = defaultApprovalStatus;

    const insertPayload: Record<string, any> = {
      property_id: propertyId,
      organization_id: property.organization_id,
      visitor_id: visitorId,
      category: body.category,
      name: body.name,
      mobile: body.mobile || null,
      coming_from: body.coming_from || null,
      whom_to_meet: body.whom_to_meet || "General Visit",
      purpose: body.purpose || null,
      host_id: hostId,
      created_by: auth.user.id,
      photo_url: body.photo_url || null,
      checkin_time: new Date().toISOString(),
      status: "checked_in",
      approval_status: approvalStatus,
    };

    const insertVisitor = () => admin.from("visitor_logs").insert(insertPayload).select().single();
    const stripOptionalColumns = () => {
      delete insertPayload.created_by;
      delete insertPayload.approval_status;
      delete insertPayload.host_id;
      delete insertPayload.purpose;
    };

    let { data: visitor, error: insertError } = await insertVisitor();

    // Fallback: optional columns missing in the DB schema cache (PGRST204)
    if (isSchemaCacheError(insertError)) {
      console.warn("[saas-mobile-server] VMS check-in: optional columns missing in schema cache, retrying basic insert:", insertError?.message);
      stripOptionalColumns();
      const retry = await insertVisitor();
      if (!retry.error && retry.data) {
        visitor = retry.data;
        insertError = null;
      } else if (retry.error) {
        insertError = retry.error;
      }
    }

    // Duplicate visitor_id: auto-resolve with a unique suffix (web behaviour)
    if (isDuplicateError(insertError)) {
      const fallbackVisitorId = `${visitorId || "VSR"}-${Date.now().toString().slice(-4)}${Math.floor(100 + Math.random() * 900)}`;
      console.warn(`[saas-mobile-server] VMS check-in: visitor ID ${visitorId} already exists, retrying as ${fallbackVisitorId}.`);
      insertPayload.visitor_id = fallbackVisitorId;

      let retry = await insertVisitor();
      if (isSchemaCacheError(retry.error)) {
        stripOptionalColumns();
        retry = await insertVisitor();
      }
      if (retry.error) {
        console.error("[saas-mobile-server] VMS check-in retry error:", retry.error);
        return NextResponse.json({ error: "Failed to create visitor log" }, { status: 500 });
      }
      visitor = retry.data;
      visitorId = fallbackVisitorId;
    } else if (insertError) {
      console.error("[saas-mobile-server] VMS check-in insert error:", insertError);
      return NextResponse.json({ error: "Failed to create visitor log" }, { status: 500 });
    }

    // Host WhatsApp/email notification is sent by the DB event_outbox trigger (trg_vms_visitors_outbox)

    return NextResponse.json(
      {
        success: true,
        visitor_id: visitorId,
        visitorId, // legacy key for older app builds
        message: `Welcome ${body.name}! Your visit is logged.`,
        visitor,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("[saas-mobile-server] visitors POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
