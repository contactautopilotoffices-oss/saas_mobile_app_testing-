import { NextRequest, NextResponse } from 'next/server';
import { CollaborationService } from '@/lib/task-manager/CollaborationService';
import { fail, jsonBody, sessionUser } from '../_lib/http';

export const dynamic = 'force-dynamic';

/**
 * Mirror of web app/api/task-manager/collaboration (the Send tab's "Other departments").
 *   GET  → people in other departments + what I sent + what was asked of me
 *   POST { action: 'send' | 'respond' | 'remind' | 'check_duplicate', ... }
 */
export async function GET(request: NextRequest) {
    try {
        const auth = await sessionUser(request);
        if ('response' in auth) return auth.response;
        const [people, overview] = await Promise.all([CollaborationService.people(auth.userId), CollaborationService.overview(auth.userId)]);
        return NextResponse.json({ success: true, people, ...overview });
    } catch (err) {
        return fail(err, 'TaskCollaborationAPI');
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
            const result = await CollaborationService.send(userId, {
                targetUserId: body.targetUserId, kind: body.kind, title: body.title, description: body.description,
                neededBy: body.neededBy || undefined, dueTime: body.dueTime || undefined,
            });
            return NextResponse.json({ success: true, ...result });
        }
        if (body.action === 'respond') {
            const result = await CollaborationService.respond(userId, { requestId: body.requestId, accept: body.accept, reason: body.reason });
            return NextResponse.json({ success: true, ...result });
        }
        if (body.action === 'remind') {
            const result = await CollaborationService.remind(userId, body.taskIds);
            return NextResponse.json({ success: true, ...result });
        }
        if (body.action === 'check_duplicate') {
            const result = await CollaborationService.checkDuplicate(userId, { targetUserId: body.targetUserId, title: body.title });
            return NextResponse.json({ success: true, ...result });
        }
        return NextResponse.json({ success: false, error: 'Unknown action' }, { status: 400 });
    } catch (err) {
        return fail(err, 'TaskCollaborationAPI');
    }
}
