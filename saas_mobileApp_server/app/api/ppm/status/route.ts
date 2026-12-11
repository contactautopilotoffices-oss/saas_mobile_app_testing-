import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth";
import { canManageProperty } from "@/lib/authorization";
import { applyPpmScheduleUpdate, checkPpmWriteAccess, todayIST } from "../_lib/ppmShared";

/**
 * PATCH /api/ppm/status
 * Legacy status endpoint (utils/api/mobileApi.ts updatePpmStatusApi).
 * Delegates to the same bookkeeping as PATCH /api/ppm/[id]: status validation,
 * completion stamp, done_date handling and the status-change notification.
 *
 * Body: { id, propertyId, status, done_date?, remark? }
 */
export async function PATCH(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const { id, propertyId, status } = body;

    if (!id || !propertyId || !status) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    // Existing (stricter) manager gate kept, plus the read-only role gate.
    if (!(await canManageProperty(auth.user.id, propertyId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const denied = await checkPpmWriteAccess(auth.user.id, propertyId);
    if (denied) return denied;

    const admin = createAdminClient();
    const { data: existing } = await admin
      .from("ppm_schedules")
      .select("*")
      .eq("id", id)
      .eq("property_id", propertyId)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json({ error: "PPM schedule not found" }, { status: 404 });
    }

    const result = await applyPpmScheduleUpdate(
      existing,
      {
        status,
        // Same rule as web PPMCalendar: done defaults to today (IST), any
        // other status clears done_date.
        done_date: status === "done" ? body.done_date || todayIST() : null,
        remark: body.remark,
      },
      auth.user.id
    );

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({ success: true, schedule: result.schedule });
  } catch (error) {
    console.error("[saas-mobile-server] ppm status PATCH error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
