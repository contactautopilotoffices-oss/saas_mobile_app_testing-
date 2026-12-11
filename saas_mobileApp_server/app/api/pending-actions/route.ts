import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { isMissingRelation } from '@/lib/aop/access';

/**
 * Port of saas_one app/api/pending-actions/route.ts (origin/main). Mobile authenticates with the
 * bearer token only (web also accepts its cookie session); every rule after that is unchanged.
 *
 * GET /api/pending-actions — the calling user's open pending actions, newest first (max 500).
 *
 * PATCH — act on one of your own rows: { id, action, status? }. `action` is recorded as
 * resolved_action (the verb the user picked, e.g. 'respond', 'approve', 'reject');
 * status defaults to 'done' and may be 'dismissed'. Domain side effects (e.g. accepting
 * a dispute) belong to the domain's own routes — this table is just the inbox, so any
 * authenticated user may use it but strictly only on rows where they are the recipient.
 */

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
    const { user } = await getAuthenticatedUser(request);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const supabaseAdmin = createAdminClient();

    const { data, error } = await supabaseAdmin
        .from('pending_actions')
        .select('*')
        .eq('recipient_id', user.id)
        .eq('status', 'open')
        .order('created_at', { ascending: false })
        .range(0, 499);

    if (error) {
        if (isMissingRelation(error)) return NextResponse.json({ provisioned: false, actions: [] });
        console.error('[pending-actions]', error.message);
        return NextResponse.json({ error: 'Could not load pending actions' }, { status: 500 });
    }
    return NextResponse.json({ provisioned: true, actions: data || [] });
}

export async function PATCH(request: NextRequest) {
    const { user } = await getAuthenticatedUser(request);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const supabaseAdmin = createAdminClient();

    let body: { id?: string; action?: string; status?: string };
    try {
        body = await request.json();
    } catch {
        return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    const status = body.status ?? 'done';
    if (!body.id || (status !== 'done' && status !== 'dismissed')) {
        return NextResponse.json({ error: 'id and status (done|dismissed) are required' }, { status: 400 });
    }

    const { data, error } = await supabaseAdmin
        .from('pending_actions')
        .update({
            status,
            resolved_at: new Date().toISOString(),
            resolved_action: body.action ?? null,
        })
        .eq('id', body.id)
        .eq('recipient_id', user.id) // strictly your own rows — RLS says the same in SQL
        .eq('status', 'open')
        .select('*')
        .maybeSingle();

    if (error) {
        if (isMissingRelation(error)) return NextResponse.json({ provisioned: false });
        console.error('[pending-actions act]', error.message);
        return NextResponse.json({ error: 'Could not update pending action' }, { status: 500 });
    }
    if (!data) return NextResponse.json({ error: 'Pending action not found or already resolved' }, { status: 404 });

    return NextResponse.json({ action: data });
}
