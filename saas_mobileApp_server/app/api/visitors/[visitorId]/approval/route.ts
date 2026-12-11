import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";
import { UUID_RE, getUserFullName, getVisitorAccess, isOwnVisitor } from "../../_lib/vmsShared";

const APPROVAL_STATUSES = ["pending", "approved", "rejected"];

/**
 * PATCH /api/visitors/:visitorId/approval?propertyId=...
 * Body: { approval_status: 'approved' | 'rejected' | 'pending' }
 *
 * Port of the approval branch of web PATCH /api/vms/[propertyId] (route.ts:326-356).
 * :visitorId may be the visitor_logs row UUID or the human visitor_id (web accepts both).
 * Access matches the web server: staff approve any visitor here, hosts only their own.
 * Host notification on approval change is sent by the DB event_outbox trigger
 * (trg_vms_visitors_outbox), exactly as on web.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ visitorId: string }> }
) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { visitorId: rawVisitorId } = await params;
    const visitorId = decodeURIComponent(rawVisitorId || "").trim();
    const propertyId = request.nextUrl.searchParams.get("propertyId");
    if (!propertyId) return NextResponse.json({ error: "Missing propertyId" }, { status: 400 });
    if (!visitorId) return NextResponse.json({ error: "Visitor ID is required" }, { status: 400 });

    const body = await request.json().catch(() => ({} as any));
    const approvalStatus = String(body?.approval_status || "").trim().toLowerCase();
    if (!APPROVAL_STATUSES.includes(approvalStatus)) {
      return NextResponse.json({ error: "approval_status must be approved, rejected or pending" }, { status: 400 });
    }

    // Web visitorAccess (vms/[propertyId]/route.ts:364-374): staff, or a host for their own visitors
    const access = await getVisitorAccess(auth.user.id, propertyId);
    if (access === "none") return NextResponse.json({ error: "Forbidden: no access to this property" }, { status: 403 });

    const admin = createAdminClient();
    let findQuery = admin.from("visitor_logs").select("*").eq("property_id", propertyId);
    findQuery = UUID_RE.test(visitorId) ? findQuery.eq("id", visitorId) : findQuery.eq("visitor_id", visitorId);
    const { data: visitor, error: findError } = await findQuery.maybeSingle();
    if (findError || !visitor) return NextResponse.json({ error: "Visitor not found" }, { status: 404 });

    // Web server rule (saas_one app/api/vms/[propertyId]/route.ts:364-374): staff (internal member)
    // may approve / reject any visitor at the property; a host (tenant / vendor / client) only their own
    // (host_id, whom_to_meet_uid or exact name). The web UI-only isUserHost rule is not enforced server-side.
    if (access === "host") {
      if (!isOwnVisitor(visitor, auth.user.id, await getUserFullName(auth.user.id))) {
        return NextResponse.json({ error: "Forbidden: you can only approve your own visitors" }, { status: 403 });
      }
    }

    const { data: updatedVisitor, error: updateError } = await admin
      .from("visitor_logs")
      .update({ approval_status: approvalStatus })
      .eq("id", visitor.id)
      .select("*")
      .single();

    if (updateError) {
      // Web: approval_status column missing in the schema cache is reported as success
      if (updateError.code === "PGRST204" || updateError.message?.includes("schema cache")) {
        console.warn("[saas-mobile-server] VMS approval: approval_status column missing in schema cache:", updateError.message);
        return NextResponse.json({
          success: true,
          message: `Visitor entry recorded (${approvalStatus}), but database column schema update is pending.`,
          visitor: { ...visitor, approval_status: approvalStatus },
        });
      }
      console.error("[saas-mobile-server] VMS approval update error:", updateError);
      return NextResponse.json({ error: "Failed to update approval status" }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      message: `Visitor entry ${approvalStatus}.`,
      visitor: { ...updatedVisitor, can_approve: true },
    });
  } catch (error) {
    console.error("[saas-mobile-server] visitor approval PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
