import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/task-manager/supabaseAdmin';
import { getAuthenticatedUser } from '@/lib/auth';
import { isMeetingSpace, spacesForRoles, type MeetingSpace } from '@/lib/task-manager/meetings/visibility';

export type MeetingGuardResult =
    | { ok: true; userId: string; space: MeetingSpace }
    | { ok: false; response: NextResponse };

const deny = (status: number, error: string): MeetingGuardResult => ({ ok: false, response: NextResponse.json({ success: false, error }, { status }) });

export async function requireMeetingSpace(request: NextRequest): Promise<MeetingGuardResult> {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) return deny(401, 'Unauthorized');
    const user = auth.user;
    const space = request.nextUrl.searchParams.get('space') || 'tech';
    if (!isMeetingSpace(space)) return deny(400, 'Unknown Meeting Assistant space');

    const [orgRes, propRes] = await Promise.all([
        supabaseAdmin.from('organization_memberships').select('role').eq('user_id', user.id).eq('is_active', true),
        supabaseAdmin.from('property_memberships').select('role').eq('user_id', user.id).eq('is_active', true),
    ]);
    const roleList = (rows: unknown[] | null) => (rows ?? []).map(r => (r as { role: string | null }).role);
    const allowed = spacesForRoles(roleList(orgRes.data));
    const propRoles = spacesForRoles(roleList(propRes.data));
    if (propRoles.has('hr')) allowed.add('hr');
    if (propRoles.has('admin')) allowed.add('admin');
    if (propRoles.has('tech')) allowed.add('tech');
    // Web (2026-11-04): Procurement roles also count when held on a property; Design / Operations are organisation roles only
    if (propRoles.has('procurement')) allowed.add('procurement');

    // Admins have access to all meeting spaces
    if (allowed.has('admin')) {
        allowed.add('tech');
        allowed.add('hr');
    }
    
    if (!allowed.has(space)) return deny(403, 'Forbidden: the Meeting Assistant here is not available for your role');
    return { ok: true, userId: user.id, space };
}
