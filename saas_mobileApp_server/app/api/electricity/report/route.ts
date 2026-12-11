import { NextRequest, NextResponse } from 'next/server';
import { resolveElectricityAccess, isElectricityAccessError, readOrgId } from '@/lib/electricity/access';
import { loadMonthlyReportData, buildElectricityMonthlyReportHtml } from '@/lib/electricity/monthlyReport';

/**
 * GET /api/electricity/report?month=YYYY-MM
 *
 * Port of web app/api/electricity/report — the on-demand monthly electricity pack. Same access
 * check, month validation and report data/HTML (lib/electricity/monthlyReport.ts). Web prints
 * that HTML to a PDF with headless Chromium; the mobile server has no Chromium, so it returns
 * { provisioned, month, html } and the app prints the identical HTML to a PDF on the phone.
 */

export const dynamic = 'force-dynamic';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export async function GET(request: NextRequest) {
    const access = await resolveElectricityAccess(request, readOrgId(request));
    if (isElectricityAccessError(access)) return access;

    const month = new URL(request.url).searchParams.get('month') || '';
    if (!MONTH_RE.test(month)) {
        return NextResponse.json({ error: 'month is required as YYYY-MM' }, { status: 400 });
    }

    const data = await loadMonthlyReportData(access.organizationId, month);
    if (!data.provisioned) {
        return NextResponse.json({ provisioned: false, error: 'Electricity module not provisioned' });
    }

    return NextResponse.json(
        { provisioned: true, month, html: buildElectricityMonthlyReportHtml(data) },
        { headers: { 'cache-control': 'no-store' } },
    );
}
