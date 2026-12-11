import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedUser, getPropertyAccess } from '@/lib/auth';
import { canManageOrganization } from '@/lib/authorization';
import { isProcurementUser, isValidUuid } from '../_lib/catalogAccess';
import { afterMonthlyFeedbackSubmitted } from '../_lib/feedbackNotifications';

/**
 * /api/procurement/feedback — port of web app/api/procurement/feedback/route.ts
 * (Monthly Requisition Feedback). Same body, validation, duplicate (23505) message,
 * filters, response `{ success, data, stats }` and stats maths as web.
 *
 * Auth vs web (web: login only, no scoping):
 *  - POST: caller must have access to `property_id`; organization_id is taken from the
 *    property (a mismatching body organization_id is rejected). submitted_by = caller.
 *  - GET with propertyId: caller must have access to that property.
 *  - GET with only organizationId: procurement / org_super_admin / master_admin (catalog
 *    roles) or an org manager see the whole org; anyone else sees only the org's
 *    properties they are an active member of.
 *  - GET with neither: 400 (web returned every organization's feedback).
 */

const SELECT_WITH_JOINS = `
    *,
    properties (id, name),
    submitter:users!submitted_by (id, full_name, email)
`;

export async function POST(req: NextRequest) {
    try {
        const auth = await getAuthenticatedUser(req);
        if (auth.response || !auth.user) return auth.response ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        const user = auth.user;

        const body = await req.json();
        const {
            organization_id,
            property_id,
            month,
            year,
            hk_received_as_approved,
            hk_received_remark,
            hk_material_quality,
            hk_quality_remark,
            manpower_quality_satisfaction,
            manpower_quality_remark,
            manpower_reliever_on_time,
            manpower_reliever_remark,
            amc_service_report_on_time,
            amc_report_remark,
            amc_services_on_schedule,
            amc_schedule_remark,
            remarks,
        } = body ?? {};

        if (!property_id || !month || !year) {
            return NextResponse.json({ error: 'Property, Month, and Year are required.' }, { status: 400 });
        }

        if (!['Yes', 'No'].includes(hk_received_as_approved) ||
            !['High', 'Medium', 'Low'].includes(hk_material_quality) ||
            !['Good', 'Average', 'Poor'].includes(manpower_quality_satisfaction) ||
            !['Yes', 'No'].includes(manpower_reliever_on_time) ||
            !['Yes', 'No'].includes(amc_service_report_on_time) ||
            !['Yes', 'No'].includes(amc_services_on_schedule)) {
            return NextResponse.json({ error: 'Invalid response option selected.' }, { status: 400 });
        }

        const monthNum = Number(month);
        const yearNum = Number(year);
        if (!Number.isInteger(monthNum) || monthNum < 1 || monthNum > 12 || !Number.isInteger(yearNum)) {
            return NextResponse.json({ error: 'Property, Month, and Year are required.' }, { status: 400 });
        }

        if (!isValidUuid(String(property_id))) {
            return NextResponse.json({ error: 'Invalid property' }, { status: 400 });
        }
        const access = await getPropertyAccess(user.id, property_id);
        if (!access.authorized) {
            return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        }

        const admin = createAdminClient();
        const { data: prop } = await admin
            .from('properties')
            .select('organization_id')
            .eq('id', property_id)
            .maybeSingle();
        const targetOrgId = prop?.organization_id || null;
        if (organization_id && targetOrgId && organization_id !== targetOrgId) {
            return NextResponse.json({ error: 'Property does not belong to the supplied organization' }, { status: 400 });
        }

        const has_negative_issues = (
            hk_received_as_approved === 'No' ||
            hk_material_quality === 'Low' ||
            manpower_quality_satisfaction === 'Poor' ||
            manpower_reliever_on_time === 'No' ||
            amc_service_report_on_time === 'No' ||
            amc_services_on_schedule === 'No'
        );

        const trimOrNull = (v: unknown) => (v ? String(v).trim() || null : null);

        const payload: Record<string, any> = {
            organization_id: targetOrgId,
            property_id,
            month: monthNum,
            year: yearNum,
            submitted_by: user.id,
            hk_received_as_approved,
            hk_material_quality,
            manpower_quality_satisfaction,
            manpower_reliever_on_time,
            amc_service_report_on_time,
            amc_services_on_schedule,
            hk_received_remark: trimOrNull(hk_received_remark),
            hk_quality_remark: trimOrNull(hk_quality_remark),
            manpower_quality_remark: trimOrNull(manpower_quality_remark),
            manpower_reliever_remark: trimOrNull(manpower_reliever_remark),
            amc_report_remark: trimOrNull(amc_report_remark),
            amc_schedule_remark: trimOrNull(amc_schedule_remark),
            has_negative_issues,
            remarks: trimOrNull(remarks),
            updated_at: new Date().toISOString(),
        };

        const { data, error } = await admin
            .from('monthly_requisition_feedback')
            .insert(payload)
            .select('*, properties(name), submitter:users!submitted_by(full_name, email)')
            .single();

        if (error) {
            if (error.code === '23505') {
                return NextResponse.json({
                    error: `Monthly feedback for this property has already been submitted for ${month}/${year}.`,
                }, { status: 409 });
            }
            console.error('[API procurement/feedback] Insert error:', error);
            return NextResponse.json({ error: error.message }, { status: 500 });
        }

        if (data?.id) {
            afterMonthlyFeedbackSubmitted(data.id).catch((err: any) => {
                console.error('[API procurement/feedback] Notification trigger error:', err);
            });
        }

        return NextResponse.json({ success: true, data }, { status: 201 });
    } catch (err: any) {
        console.error('[API procurement/feedback POST] Internal error:', err);
        return NextResponse.json({ error: err?.message || 'Internal Server Error' }, { status: 500 });
    }
}

export async function GET(req: NextRequest) {
    try {
        const auth = await getAuthenticatedUser(req);
        if (auth.response || !auth.user) return auth.response ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        const user = auth.user;

        const searchParams = req.nextUrl.searchParams;
        const clean = (v: string | null) => (v && v !== 'undefined' && v !== 'null' ? v : null);
        const propertyId = clean(searchParams.get('propertyId') || searchParams.get('property_id'));
        const month = clean(searchParams.get('month'));
        const year = clean(searchParams.get('year'));
        const hasIssues = searchParams.get('hasIssues') || searchParams.get('has_issues');
        const orgId = clean(searchParams.get('organizationId') || searchParams.get('organization_id'));

        if (!propertyId && !orgId) {
            return NextResponse.json({ error: 'propertyId or organizationId is required' }, { status: 400 });
        }

        const admin = createAdminClient();
        let scopedPropertyIds: string[] | null = null;

        if (propertyId) {
            const access = await getPropertyAccess(user.id, propertyId);
            if (!access.authorized) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        } else if (orgId) {
            if (!isValidUuid(orgId)) return NextResponse.json({ error: 'Invalid organizationId' }, { status: 400 });
            const orgWide = (await isProcurementUser(user.id, orgId)) || (await canManageOrganization(user.id, orgId));
            if (!orgWide) {
                const { data: memberships } = await admin
                    .from('property_memberships')
                    .select('property_id, property:properties!inner(organization_id)')
                    .eq('user_id', user.id)
                    .eq('property.organization_id', orgId)
                    .or('is_active.eq.true,is_active.is.null');
                scopedPropertyIds = (memberships ?? []).map((m: any) => m.property_id).filter(Boolean);
                if (scopedPropertyIds.length === 0) {
                    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
                }
            }
        }

        let query = admin
            .from('monthly_requisition_feedback')
            .select(SELECT_WITH_JOINS)
            .order('created_at', { ascending: false });

        if (propertyId) query = query.eq('property_id', propertyId);
        if (scopedPropertyIds) query = query.in('property_id', scopedPropertyIds);
        if (orgId) query = query.eq('organization_id', orgId);
        if (month) query = query.eq('month', Number(month));
        if (year) query = query.eq('year', Number(year));
        if (hasIssues === 'true') query = query.eq('has_negative_issues', true);

        const { data, error } = await query;

        if (error) {
            console.error('[API procurement/feedback GET] Query error:', error);
            return NextResponse.json({ error: error.message }, { status: 500 });
        }

        const items: any[] = data || [];
        const total = items.length;
        const negativeCount = items.filter(i => i.has_negative_issues).length;
        const hkOkCount = items.filter(i => i.hk_received_as_approved === 'Yes' && i.hk_material_quality !== 'Low').length;
        const manpowerOkCount = items.filter(i => i.manpower_quality_satisfaction !== 'Poor' && i.manpower_reliever_on_time === 'Yes').length;
        const amcOkCount = items.filter(i => i.amc_service_report_on_time === 'Yes' && i.amc_services_on_schedule === 'Yes').length;

        const stats = {
            total,
            negativeCount,
            hkOkPercent: total > 0 ? Math.round((hkOkCount / total) * 100) : 100,
            manpowerOkPercent: total > 0 ? Math.round((manpowerOkCount / total) * 100) : 100,
            amcOkPercent: total > 0 ? Math.round((amcOkCount / total) * 100) : 100,
        };

        return NextResponse.json({ success: true, data: items, stats });
    } catch (err: any) {
        console.error('[API procurement/feedback GET] Internal error:', err);
        return NextResponse.json({ error: err?.message || 'Internal Server Error' }, { status: 500 });
    }
}
