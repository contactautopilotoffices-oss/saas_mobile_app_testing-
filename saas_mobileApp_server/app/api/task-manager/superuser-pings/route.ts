import { NextRequest, NextResponse } from 'next/server';
import { SuperuserPingService } from '@/lib/task-manager/SuperuserPingService';
import { fail, jsonBody, sessionUser } from '../_lib/http';

export const dynamic = 'force-dynamic';

/**
 * Mirror of web app/api/task-manager/superuser-pings (Send tab → "Your manager").
 *   GET  [?recipientId=]  → his tasks from this team, my open tasks, pings, the team's regular reminder
 *   POST { action: 'send' | 'cancel' | 'save_reminder', ... }
 * A "send now" goes out at once through TaskMessagingService (kill switches + Pretend Mode). A later send only writes a
 * `task_pings` row: the WEB cron delivers it. This server has no ping cron, on purpose.
 */
export async function GET(request: NextRequest) {
    try {
        const auth = await sessionUser(request);
        if ('response' in auth) return auth.response;
        const panel = await SuperuserPingService.panel(auth.userId, request.nextUrl.searchParams.get('recipientId'));
        return NextResponse.json({ success: true, panel });
    } catch (err) {
        return fail(err, 'TaskSuperuserPingsAPI', true);
    }
}

export async function POST(request: NextRequest) {
    try {
        const auth = await sessionUser(request);
        if ('response' in auth) return auth.response;
        const userId = auth.userId;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- passed through as web does; the service validates
        const body = (await jsonBody(request)) as Record<string, any>;

        if (body.action === 'send') {
            const result = await SuperuserPingService.send(userId, {
                taskIds: Array.isArray(body.taskIds) ? body.taskIds : [], recipientId: body.recipientId, fromLabel: body.fromLabel,
                note: body.note, sendAt: body.sendAt || null, force: body.force === true,
            });
            return NextResponse.json({ success: true, ...result });
        }
        if (body.action === 'cancel') {
            await SuperuserPingService.cancel(userId, String(body.pingId || ''));
            return NextResponse.json({ success: true });
        }
        if (body.action === 'save_reminder') {
            const reminder = await SuperuserPingService.saveReminder(userId, {
                enabled: body.enabled === true, time: String(body.time || ''), days: Array.isArray(body.days) ? body.days : [], recipientId: body.recipientId,
            });
            return NextResponse.json({ success: true, reminder });
        }
        return NextResponse.json({ success: false, error: `Invalid action: ${String(body.action)}` }, { status: 400 });
    } catch (err) {
        return fail(err, 'TaskSuperuserPingsAPI', true);
    }
}
