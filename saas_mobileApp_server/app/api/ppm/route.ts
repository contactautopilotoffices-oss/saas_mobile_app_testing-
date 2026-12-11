import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { getPropertyOrganizationId } from "@/lib/authorization";
import { PPM_VALID_STATUSES, checkPpmWriteAccess, getPpmActor, logPpmAudit } from "./_lib/ppmShared";

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const propertyId = request.nextUrl.searchParams.get("propertyId");
    const organizationId = request.nextUrl.searchParams.get("organizationId");
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    
    // Fetch PPM schedules — align with saas_one web app logic
    let scheduleQuery = admin
      .from("ppm_schedules")
      .select("*, maintenance_vendors(id, company_name, contact_person, phone, is_active)")
      .eq("property_id", propertyId);
    
    if (organizationId) scheduleQuery = scheduleQuery.eq("organization_id", organizationId);
    
    // Fetch AMC contracts
    let contractQuery = admin
      .from("amc_contracts")
      .select("*")
      .eq("property_id", propertyId);
    
    if (organizationId) contractQuery = contractQuery.eq("organization_id", organizationId);
    
    const [schedulesResult, contractsResult] = await Promise.all([
      scheduleQuery.order("planned_date", { ascending: true }),
      contractQuery.order("contract_end_date", { ascending: true })
    ]);

    if (schedulesResult.error) {
      console.error("[saas-mobile-server] ppm GET schedules error:", schedulesResult.error);
      return NextResponse.json({ error: schedulesResult.error.message, details: schedulesResult.error.details, hint: schedulesResult.error.hint }, { status: 500 });
    }

    if (contractsResult.error) {
      console.error("[saas-mobile-server] ppm GET contracts error:", contractsResult.error);
      return NextResponse.json({ error: contractsResult.error.message, details: contractsResult.error.details, hint: contractsResult.error.hint }, { status: 500 });
    }

    const schedules = schedulesResult.data;
    const contracts = contractsResult.data;

    return NextResponse.json({ schedules: schedules ?? [], contracts: contracts ?? [] });
  } catch (error) {
    console.error("[saas-mobile-server] ppm GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = await request.json().catch(() => ({}));
    const propertyId = body.property_id || body.propertyId;
    const systemName = typeof body.system_name === "string" ? body.system_name.trim() : "";
    if (!propertyId || !systemName) {
      return NextResponse.json({ error: "Missing fields" }, { status: 400 });
    }
    const plannedDate = typeof body.planned_date === "string" ? body.planned_date : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(plannedDate)) {
      return NextResponse.json({ error: "planned_date (YYYY-MM-DD) is required" }, { status: 400 });
    }
    const status = body.status ?? "pending";
    if (!PPM_VALID_STATUSES.includes(status)) {
      return NextResponse.json(
        { error: `Invalid status. Must be one of: ${PPM_VALID_STATUSES.join(", ")}` },
        { status: 400 }
      );
    }

    const denied = await checkPpmWriteAccess(auth.user.id, propertyId);
    if (denied) return denied;

    // organization_id always comes from the property, never from the client.
    const organizationId = await getPropertyOrganizationId(propertyId);
    if (!organizationId) {
      return NextResponse.json({ error: "Property has no organization" }, { status: 400 });
    }

    // Audit trail — port of web POST /api/ppm/schedules (d980609a): creator
    // stamp + first activity_logs entry in attachments, maker defaults to the
    // creator, and an audit_logs row (ppm_schedule.created).
    const actor = await getPpmActor(auth.user.id);
    const nowIso = new Date().toISOString();
    const str = (v: unknown) => (typeof v === "string" ? v.trim() || null : null);
    const detailName = str(body.detail_name);

    const initialActivityLog = {
      action: "created",
      user_id: auth.user.id,
      user_name: actor.name,
      user_email: actor.email,
      timestamp: nowIso,
      details: `Task created for ${systemName}${detailName ? ` (${detailName})` : ""}`,
    };

    const admin = createAdminClient();
    const { data, error } = await admin
      .from("ppm_schedules")
      .insert({
        property_id: propertyId,
        organization_id: organizationId,
        system_name: systemName,
        detail_name: detailName,
        scope_of_work: str(body.scope_of_work),
        frequency: body.frequency || "monthly",
        planned_date: plannedDate,
        location: str(body.location),
        vendor_id: body.vendor_id || null,
        vendor_name: str(body.vendor_name),
        vendor_phone: str(body.vendor_phone),
        vendor_contact_person: str(body.vendor_contact_person),
        maker: str(body.maker) || actor.name,
        checker: str(body.checker),
        remark: str(body.remark),
        status,
        attachments: {
          created_by: auth.user.id,
          created_by_name: actor.name,
          created_at: nowIso,
          activity_logs: [initialActivityLog],
        },
        created_at: nowIso,
        updated_at: nowIso,
      })
      .select("*")
      .single();

    if (error || !data) {
      console.error("[saas-mobile-server] ppm POST insert error:", error);
      return NextResponse.json({ error: "Failed to create schedule" }, { status: 500 });
    }

    await logPpmAudit({
      eventBy: auth.user.id,
      objectId: data.id,
      action: "ppm_schedule.created",
      payload: {
        schedule_id: data.id,
        property_id: propertyId,
        organization_id: organizationId,
        system_name: data.system_name,
        detail_name: data.detail_name,
        planned_date: data.planned_date,
        created_by_id: auth.user.id,
        created_by_name: actor.name,
        created_at: nowIso,
      },
    });

    return NextResponse.json({ success: true, schedule: data }, { status: 201 });
  } catch (error) {
    console.error("[saas-mobile-server] ppm POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
