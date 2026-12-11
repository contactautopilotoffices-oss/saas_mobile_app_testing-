import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, getPropertyAccess } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { isPpmReadOnlyRole } from "../_lib/ppmShared";

/**
 * GET /api/ppm/audit?propertyId=&audit_month=YYYY-MM
 * Port of web GET /api/ppm/audit (auditService.generateAudit, the "Digital
 * Audit" view): the month's PPM schedules, whether each has a completion
 * report (ppm_completion_reports), and a summary. Like web, the summary is
 * also recorded in ppm_audit_reports.
 *
 * Differences from web (deliberate):
 *  - property-scoped, property access required; the organization comes from
 *    the property;
 *  - month end is computed in UTC (web's `new Date(y, m, 0).toISOString()`
 *    gives the previous day on an IST server);
 *  - completion reports are read in one query instead of one per schedule;
 *  - failing to record the audit row is logged, not a 500, and read-only
 *    (tenant) roles do not record one.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = request.nextUrl;
    const propertyId = searchParams.get("propertyId") || searchParams.get("property_id");
    const auditMonth = searchParams.get("audit_month");

    if (!propertyId || !auditMonth) {
      return NextResponse.json({ error: "propertyId and audit_month required" }, { status: 400 });
    }
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(auditMonth)) {
      return NextResponse.json({ error: "audit_month must be YYYY-MM" }, { status: 400 });
    }

    const access = await getPropertyAccess(auth.user.id, propertyId);
    if (!access.authorized) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const admin = createAdminClient();
    const { data: property } = await admin
      .from("properties")
      .select("organization_id")
      .eq("id", propertyId)
      .maybeSingle();
    const organizationId: string | null = property?.organization_id ?? null;

    const [year, month] = auditMonth.split("-").map(Number);
    const fromDate = `${auditMonth}-01`;
    const toDate = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);

    const { data: schedules, error } = await admin
      .from("ppm_schedules")
      .select("id, system_name, planned_date, status")
      .eq("property_id", propertyId)
      .gte("planned_date", fromDate)
      .lte("planned_date", toDate)
      .order("planned_date", { ascending: true });

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const list = (schedules || []) as any[];
    const reportBySchedule = new Map<string, string | null>();
    if (list.length > 0) {
      const { data: reports, error: repErr } = await admin
        .from("ppm_completion_reports")
        .select("schedule_id, attachment_url")
        .in("schedule_id", list.map((s) => s.id));
      if (repErr) {
        // Web treats a failed lookup as "no report" too.
        console.warn("[saas-mobile-server] ppm audit: completion reports lookup failed:", repErr.message);
      }
      for (const r of (reports || []) as any[]) {
        if (!reportBySchedule.has(r.schedule_id)) reportBySchedule.set(r.schedule_id, r.attachment_url ?? null);
      }
    }

    let completed = 0;
    const items = list.map((s) => {
      const hasReport = reportBySchedule.has(s.id);
      if (hasReport) completed++;
      return {
        id: s.id,
        system_name: s.system_name,
        scheduled_date: s.planned_date,
        status: s.status,
        has_report: hasReport,
        attachment_url: reportBySchedule.get(s.id) ?? null,
      };
    });

    const total = list.length;
    const pending = total - completed;
    const compliance_pct = total > 0 ? Math.round((completed / total) * 1000) / 10 : 0;

    if (organizationId && !isPpmReadOnlyRole(access.role)) {
      const { error: insErr } = await admin.from("ppm_audit_reports").insert({
        organization_id: organizationId,
        property_id: propertyId,
        audit_month: fromDate,
        total_tasks: total,
        completed_tasks: completed,
        pending_tasks: pending,
        compliance_pct,
      });
      if (insErr) console.warn("[saas-mobile-server] ppm audit: could not record audit report:", insErr.message);
    }

    return NextResponse.json({ summary: { total, completed, pending, compliance_pct }, items });
  } catch (err) {
    console.error("[saas-mobile-server] ppm audit error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
