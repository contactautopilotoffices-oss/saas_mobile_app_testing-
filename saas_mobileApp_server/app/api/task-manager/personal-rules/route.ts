import { NextRequest, NextResponse } from 'next/server';
import { PersonalRulesService } from '@/lib/task-manager/PersonalRulesService';
import { fail, jsonBody, sessionUser } from '../_lib/http';

export const dynamic = 'force-dynamic';

/**
 * Mirror of web app/api/task-manager/personal-rules — a superuser's own WhatsApp schedule ("Alerts" tab), sent only to them.
 *   GET
 *   POST { action: 'save' | 'delete' | 'send_now' | 'preview', ... }
 * Superusers only (the service answers 403 otherwise).
 */
export async function GET(request: NextRequest) {
    try {
        const auth = await sessionUser(request);
        if ('response' in auth) return auth.response;
        const data = await PersonalRulesService.list(auth.userId);
        return NextResponse.json({ success: true, ...data });
    } catch (err) {
        return fail(err, 'TaskPersonalRulesAPI', true);
    }
}

export async function POST(request: NextRequest) {
    try {
        const auth = await sessionUser(request);
        if ('response' in auth) return auth.response;
        const userId = auth.userId;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- passed through as web does; the service validates
        const body = (await jsonBody(request)) as Record<string, any>;

        if (body.action === 'save') {
            const rule = await PersonalRulesService.save(userId, body.rule || {});
            return NextResponse.json({ success: true, rule });
        }
        if (body.action === 'delete') {
            await PersonalRulesService.remove(userId, String(body.ruleId || ''));
            return NextResponse.json({ success: true });
        }
        if (body.action === 'send_now') {
            const result = await PersonalRulesService.sendNow(userId, String(body.ruleId || ''));
            return NextResponse.json({ success: true, result });
        }
        if (body.action === 'preview') {
            const preview = await PersonalRulesService.preview(userId, body.rule || {});
            return NextResponse.json({ success: true, ...preview });
        }
        return NextResponse.json({ success: false, error: `Invalid action: ${String(body.action)}` }, { status: 400 });
    } catch (err) {
        return fail(err, 'TaskPersonalRulesAPI', true);
    }
}
