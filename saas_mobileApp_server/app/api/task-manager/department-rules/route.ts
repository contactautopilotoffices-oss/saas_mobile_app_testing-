import { NextRequest, NextResponse } from 'next/server';
import { DepartmentRulesService } from '@/lib/task-manager/DepartmentRulesService';
import { fail, jsonBody, sessionUser } from '../_lib/http';

export const dynamic = 'force-dynamic';

/**
 * Mirror of web app/api/task-manager/department-rules — a team's own WhatsApp schedule (Notifications tab).
 *   GET  [?department=Procurement]   (only a superuser may name a department; everyone else gets their own)
 *   POST { action: 'save' | 'delete' | 'send_now' | 'save_carry_forward' | 'preview', ... }
 * Editing needs a superuser or the team's "notifications delegated" switch (403 NOT_DELEGATED). 'preview' writes and sends
 * nothing. 'send_now' (with confirm:true) sends through TaskMessagingService (kill switches + Pretend Mode).
 */
export async function GET(request: NextRequest) {
    try {
        const auth = await sessionUser(request);
        if ('response' in auth) return auth.response;
        const data = await DepartmentRulesService.list(auth.userId, request.nextUrl.searchParams.get('department') || undefined);
        return NextResponse.json({ success: true, ...data });
    } catch (err) {
        return fail(err, 'TaskDepartmentRulesAPI', true);
    }
}

export async function POST(request: NextRequest) {
    try {
        const auth = await sessionUser(request);
        if ('response' in auth) return auth.response;
        const userId = auth.userId;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- passed through as web does; the service validates
        const body = (await jsonBody(request)) as Record<string, any>;
        const department = typeof body.department === 'string' ? body.department : undefined;

        if (body.action === 'save') {
            const rule = await DepartmentRulesService.save(userId, body.rule || {}, department);
            return NextResponse.json({ success: true, rule });
        }
        if (body.action === 'delete') {
            await DepartmentRulesService.remove(userId, String(body.ruleId || ''), department);
            return NextResponse.json({ success: true });
        }
        if (body.action === 'send_now') {
            const result = await DepartmentRulesService.sendNow(userId, { ruleId: String(body.ruleId || ''), confirm: body.confirm === true }, department);
            return NextResponse.json({ success: true, result });
        }
        if (body.action === 'save_carry_forward') {
            const carryForward = await DepartmentRulesService.saveCarryForward(userId, body.carryForward, department);
            return NextResponse.json({ success: true, carryForward });
        }
        if (body.action === 'preview') {
            const preview = await DepartmentRulesService.preview(userId, body.rule || {}, department);
            return NextResponse.json({ success: true, ...preview });
        }
        return NextResponse.json({ success: false, error: `Invalid action: ${String(body.action)}` }, { status: 400 });
    } catch (err) {
        return fail(err, 'TaskDepartmentRulesAPI', true);
    }
}
