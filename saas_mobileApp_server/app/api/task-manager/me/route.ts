import { NextRequest, NextResponse } from 'next/server';
import { TaskDatabaseService } from '@/lib/task-manager/TaskDatabaseService';
import { TaskAccessService } from '@/lib/task-manager/TaskAccessService';
import { fail, sessionUser } from '../_lib/http';

export const dynamic = 'force-dynamic';

/**
 * Mobile-only helper (no web twin): a cheap probe for the "Tasks" menu item.
 *   GET → { hasProfile, taskRole, departmentName, allowed, reason, message }
 * Same decisions as GET /workspace (active employee profile, then the access gate: department ON + kickoff recorded),
 * without loading any tasks. Says only things about the caller.
 */
export async function GET(request: NextRequest) {
    try {
        const auth = await sessionUser(request);
        if ('response' in auth) return auth.response;
        const actor = await TaskDatabaseService.getEmployeeById(auth.userId);
        if (!actor || !actor.active) {
            return NextResponse.json({
                success: true, hasProfile: false, taskRole: null, departmentName: null, allowed: false, reason: 'no_profile',
                message: 'Your account is not linked to an active employee profile, so the Task Manager is not available to you.',
            });
        }
        const access = await TaskAccessService.check({ userId: actor.id, departmentId: actor.department_id });
        return NextResponse.json({
            success: true, hasProfile: true, taskRole: actor.role, departmentName: actor.department_name,
            allowed: access.allowed, reason: access.reason, message: access.message,
        });
    } catch (err) {
        return fail(err, 'TaskManagerMeAPI');
    }
}
