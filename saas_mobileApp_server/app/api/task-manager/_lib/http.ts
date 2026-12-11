import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth';
import { WorkspaceError } from '@/lib/task-manager/WorkspaceService';
import { PermissionDeniedError } from '@/lib/task-manager/PermissionService';
import { RulesError } from '@/lib/task-manager/DepartmentRulesService';
import { PingError } from '@/lib/task-manager/SuperuserPingService';

/**
 * Shared pieces of the mobile Task Manager routes (mirrors of web app/api/task-manager/**).
 *
 * WHO is acting always comes from the bearer token. Any `actorId` (or similar) in the body or query is ignored. The
 * services use the service-role client and do every permission check themselves, the same checks web makes.
 */

/** The signed-in user's id, or a 401 response. */
export async function sessionUser(request: NextRequest): Promise<{ userId: string } | { response: NextResponse }> {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) return { response: NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 }) };
    return { userId: auth.user.id };
}

/**
 * Same error shape as web: `{ success:false, error, code? }` with the service's HTTP status.
 * `exposeUnknown` = web's workspace route behaviour (an unexpected error's message is returned); the other web routes
 * answer "Something went wrong".
 */
export function fail(err: unknown, tag: string, exposeUnknown = false): NextResponse {
    if (err instanceof WorkspaceError || err instanceof RulesError || err instanceof PingError) {
        return NextResponse.json({ success: false, error: err.message, ...(err.code ? { code: err.code } : {}) }, { status: err.status });
    }
    if (err instanceof PermissionDeniedError) {
        return NextResponse.json({ success: false, error: err.message, code: err.code }, { status: 403 });
    }
    console.error(`[${tag}] error:`, err);
    const message = exposeUnknown && err instanceof Error ? err.message : 'Something went wrong';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
}

/** JSON body or {} (never throws). */
export async function jsonBody(request: NextRequest): Promise<Record<string, unknown>> {
    const body = await request.json().catch(() => null);
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

export const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
