import { NextRequest, NextResponse } from 'next/server';
import { WorkspaceService } from '@/lib/task-manager/WorkspaceService';
import { fail, jsonBody, sessionUser } from '../_lib/http';

export const dynamic = 'force-dynamic';

/**
 * Mirror of web app/api/task-manager/workspace (the Tasks board, the superuser console, "Assigned by me").
 *   GET  /api/task-manager/workspace?from=&to=[&department=Procurement]   (or ?date=)
 *   GET  /api/task-manager/workspace?scope=console&from=&to=             superusers only (403 NOT_SUPERUSER otherwise)
 *   GET  /api/task-manager/workspace?scope=assigned&from=&to=            superuser or the "Assigned by me" switch
 *   POST /api/task-manager/workspace  { action: 'assign' | 'assign_many' | 'check_duplicates' | 'hand_over' | 'set_locked' |
 *        'delete_task' | 'edit_task' | 'flag_dependency' | 'add_note' | 'edit_note' | 'delete_note' | 'remind_tasks' | 'set_status', ... }
 *
 * The actor is always the bearer-token user; the body can never name the actor. See parity/gaps/task-manager-api.md.
 */
export async function GET(request: NextRequest) {
    try {
        const auth = await sessionUser(request);
        if ('response' in auth) return auth.response;
        const q = request.nextUrl.searchParams;

        if (q.get('scope') === 'console') {
            const from = q.get('from'), to = q.get('to');
            const consoleView = await WorkspaceService.loadConsole(auth.userId, from && to ? { from, to } : undefined);
            return NextResponse.json({ success: true, console: consoleView });
        }

        if (q.get('scope') === 'assigned') {
            const result = await WorkspaceService.loadAssigned(auth.userId, { from: q.get('from') || undefined, to: q.get('to') || undefined });
            return NextResponse.json({ success: true, assigned: result.tasks });
        }

        const workspace = await WorkspaceService.load(auth.userId, {
            date: q.get('from') || q.get('date') || undefined,
            to: q.get('to') || undefined,
            departmentName: q.get('department') || undefined,
        });
        return NextResponse.json({ success: true, workspace });
    } catch (err) {
        return fail(err, 'TaskWorkspaceAPI', true);
    }
}

export async function POST(request: NextRequest) {
    try {
        const auth = await sessionUser(request);
        if ('response' in auth) return auth.response;
        const userId = auth.userId;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- passed through as web does; the services validate every field
        const body = (await jsonBody(request)) as Record<string, any>;

        switch (body.action) {
            case 'assign': {
                const task = await WorkspaceService.assign(userId, {
                    targetUserId: body.targetUserId, title: body.title, description: body.description, date: body.date,
                    note: body.note, dueDate: body.dueDate, dueTime: body.dueTime,
                });
                return NextResponse.json({ success: true, task });
            }
            case 'assign_many': {
                const result = await WorkspaceService.assignMany(userId, {
                    targetUserIds: body.targetUserIds, title: body.title, description: body.description, date: body.date,
                    followUpOf: body.followUpOf, dueDate: body.dueDate, dueTime: body.dueTime,
                });
                return NextResponse.json({ success: true, ...result });
            }
            case 'check_duplicates': {
                const result = await WorkspaceService.findDuplicates(userId, { targetUserIds: body.targetUserIds, title: body.title });
                return NextResponse.json({ success: true, ...result });
            }
            case 'hand_over': {
                const result = await WorkspaceService.handOver(userId, { taskId: body.taskId, targetUserId: body.targetUserId, note: body.note, dueDate: body.dueDate, dueTime: body.dueTime });
                return NextResponse.json({ success: true, task: result.task, toName: result.toName });
            }
            case 'set_locked': {
                const result = await WorkspaceService.setLocked(userId, { taskId: body.taskId, locked: body.locked });
                return NextResponse.json({ success: true, locked: result.locked });
            }
            case 'delete_task': {
                const result = await WorkspaceService.deleteTask(userId, { taskId: body.taskId });
                return NextResponse.json({ success: true, id: result.id });
            }
            case 'edit_task': {
                const result = await WorkspaceService.editTask(userId, {
                    taskId: body.taskId, title: body.title, description: body.description,
                    date: body.date || undefined, targetUserId: body.targetUserId || undefined,
                    dueDate: body.dueDate, dueTime: body.dueTime,
                });
                return NextResponse.json({ success: true, id: result.id });
            }
            case 'flag_dependency': {
                const result = await WorkspaceService.flagDependency(userId, { taskId: body.taskId, targetUserId: body.targetUserId });
                return NextResponse.json({ success: true, toName: result.toName });
            }
            case 'add_note': {
                const result = await WorkspaceService.addNote(userId, { taskId: body.taskId, note: body.note, tellGiver: body.tellGiver === true });
                return NextResponse.json({ success: true, id: result.id });
            }
            case 'edit_note':
            case 'delete_note': {
                const result = await WorkspaceService.changeNote(userId, {
                    taskId: body.taskId, index: body.index, expected: body.expected, text: body.action === 'delete_note' ? null : body.text,
                });
                return NextResponse.json({ success: true, id: result.id });
            }
            case 'remind_tasks': {
                // crossDepartment is server-only (CollaborationService sets it); never taken from the body
                const result = await WorkspaceService.remindTasks(userId, { taskIds: body.taskIds });
                return NextResponse.json({ success: true, ...result });
            }
            case 'set_status': {
                const task = await WorkspaceService.setStatus(userId, { taskId: body.taskId, status: body.status });
                return NextResponse.json({ success: true, task });
            }
            default:
                return NextResponse.json({ success: false, error: `Invalid action: ${String(body.action)}` }, { status: 400 });
        }
    } catch (err) {
        return fail(err, 'TaskWorkspaceAPI', true);
    }
}
