import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/task-manager/supabaseAdmin';
import { PermissionService } from '@/lib/task-manager/PermissionService';
import { MAX_CARRY_DAYS, TaskDatabaseService, carryDaysOf } from '@/lib/task-manager/TaskDatabaseService';
import { personLabel, sendTaskAssigned } from '@/lib/task-manager/taskAlerts';
import { taskBell } from '@/lib/task-manager/taskBell';
import { TaskAccessService } from '@/lib/task-manager/TaskAccessService';
import { addDaysIso, parseRange } from '@/lib/task-manager/dateRange';
import type { Employee, TaskAssignment } from '@/lib/task-manager/types';
import { fail, jsonBody, sessionUser } from '../_lib/http';

export const dynamic = 'force-dynamic';

/**
 * Mirror of web app/api/task-manager/tasks — the data behind the superuser "Assign & monitor" tab.
 *   GET  ?from=&to=[&departmentId=&employeeId=&status=]
 *   POST { action: 'assign_task', targetEmployeeId, title, description?, assignedDate? }
 *
 * Differences from web, all stricter:
 *  - the actor is the bearer user; `actorId` in the query/body is ignored (web compares it with the session);
 *  - phone numbers are left out of every person in the response (the screen never shows them);
 *  - only 'assign_task' is ported. Web's 'create_template' has no UI; status changes and deletes go through
 *    POST /api/task-manager/workspace (set_status / delete_task), whose rules are the stricter ones.
 */

/** A person without their phone number. */
function publicPerson(e: Employee): Omit<Employee, 'phone_number'> {
    const { phone_number: _phone, ...rest } = e;
    void _phone;
    return rest;
}

export async function GET(request: NextRequest) {
    try {
        const auth = await sessionUser(request);
        if ('response' in auth) return auth.response;
        const actorId = auth.userId;
        const { searchParams } = new URL(request.url);
        const departmentId = searchParams.get('departmentId') || '';
        const employeeId = searchParams.get('employeeId') || '';
        const status = searchParams.get('status') || '';
        const range = parseRange(searchParams);
        if (!range.ok) return NextResponse.json({ success: false, error: range.error }, { status: 400 });
        const { from, to } = range;

        // 1. Resolve and validate actor
        const actor = await PermissionService.getActor(actorId);

        // 2. Accessible departments
        let accessibleDepartments = await TaskDatabaseService.getDepartments();
        let targetDepartmentId = departmentId;
        if (actor.role === 'reporting_manager') {
            if (!actor.department_id) return NextResponse.json({ success: false, error: 'Reporting manager is not assigned to a department' }, { status: 403 });
            accessibleDepartments = accessibleDepartments.filter(d => d.id === actor.department_id);
            targetDepartmentId = actor.department_id;
        } else if (actor.role === 'employee') {
            accessibleDepartments = accessibleDepartments.filter(d => d.id === actor.department_id);
        }

        // 3. Accessible employees
        const all = await TaskDatabaseService.getAllEmployees();
        let employees = all;
        if (actor.role === 'reporting_manager') employees = employees.filter(e => e.department_id === actor.department_id);
        else if (actor.role === 'employee') employees = employees.filter(e => e.id === actor.id);
        else if (targetDepartmentId) employees = employees.filter(e => e.department_id === targetDepartmentId);

        // Superusers never see each other's tasks (nor each other in the staff lists)
        const otherSuperusers = new Set(actor.role === 'superuser' ? all.filter(e => e.role === 'superuser' && e.id !== actor.id).map(e => e.id) : []);
        const notOtherSuperuser = (id: string) => !otherSuperusers.has(id);
        employees = employees.filter(e => notOtherSuperuser(e.id));

        // 4. Task rows (the same people for the range and for carry-forward)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the Supabase query builder type is not exported
        const scoped = (q: any) => {
            if (actor.role === 'employee') return q.eq('employee_id', actor.id);
            if (employeeId) {
                // Web lets employeeId through as is; here it must be someone this actor may list (stricter)
                return employees.some(e => e.id === employeeId) ? q.eq('employee_id', employeeId) : q.eq('employee_id', '00000000-0000-0000-0000-000000000000');
            }
            if (actor.role === 'reporting_manager') {
                const allowedUserIds = employees.map(e => e.id);
                return allowedUserIds.length > 0 ? q.in('employee_id', allowedUserIds) : q.eq('employee_id', actor.id);
            }
            if (targetDepartmentId) {
                const deptUserIds = employees.map(e => e.id);
                return deptUserIds.length > 0 ? q.in('employee_id', deptUserIds) : q.eq('employee_id', '00000000-0000-0000-0000-000000000000');
            }
            return q;
        };
        const select = `
                *,
                template:task_templates(*),
                employee:users!task_assignments_employee_id_fkey(id, full_name)
            `;
        let taskQuery = scoped(supabaseAdmin.from('task_assignments').select(select).gte('assigned_date', from).lte('assigned_date', to))
            .order('assigned_date', { ascending: false }).order('created_at', { ascending: false });
        if (status && ['pending', 'in_progress', 'completed'].includes(status)) taskQuery = taskQuery.eq('status', status);

        // Unfinished tasks from BEFORE the range ("carry forward"), as far back as each person's department allows
        const carryQuery = status === 'completed' ? null
            : scoped(supabaseAdmin.from('task_assignments').select(select).gte('assigned_date', addDaysIso(from, -MAX_CARRY_DAYS)).lt('assigned_date', from).neq('status', 'completed'))
                .order('assigned_date', { ascending: true }).limit(300);

        const [{ data: rawTasks, error: taskErr }, carried] = await Promise.all([taskQuery.limit(500), carryQuery ?? Promise.resolve({ data: [], error: null })]);
        if (taskErr) throw taskErr;
        if (carried.error) throw carried.error;
        const deptOf = new Map(all.map(e => [e.id, e.department_id ?? null]));
        const daysByDept = new Map<string | null, number>();
        const carryDays = async (dept: string | null) => {
            if (!daysByDept.has(dept)) daysByDept.set(dept, carryDaysOf(await TaskDatabaseService.getCarryForward(dept)));
            return daysByDept.get(dept)!;
        };
        const carriedTasks: Array<TaskAssignment & { is_carried_forward: true }> = [];
        for (const t of (carried.data || []) as TaskAssignment[]) {
            const days = await carryDays(deptOf.get(t.employee_id) ?? null);
            if (days > 0 && t.assigned_date >= addDaysIso(from, -days)) carriedTasks.push({ ...t, is_carried_forward: true });
        }

        // 5. Templates for the accessible department
        const templateDeptId = actor.role === 'reporting_manager' ? actor.department_id : targetDepartmentId || undefined;
        const templates = await TaskDatabaseService.listTaskTemplates({ departmentId: templateDeptId || undefined });

        return NextResponse.json({
            success: true,
            actor: publicPerson(actor),
            departments: accessibleDepartments,
            employees: employees.map(publicPerson),
            tasks: [...carriedTasks, ...((rawTasks || []) as TaskAssignment[])].filter(t => notOtherSuperuser(t.employee_id)),
            assignableEmployees: (actor.role === 'superuser' ? all.filter(e => notOtherSuperuser(e.id)) : employees).map(publicPerson),
            activeDepartmentIds: actor.role === 'superuser' ? [...await TaskAccessService.activeDepartmentIds()] : undefined,
            templates,
            date: from,
            from,
            to,
            truncated: (rawTasks || []).length >= 500,
        });
    } catch (err) {
        return fail(err, 'TaskManagerTasksAPI', true);
    }
}

export async function POST(request: NextRequest) {
    try {
        const auth = await sessionUser(request);
        if ('response' in auth) return auth.response;
        const actorId = auth.userId;
        const body = await jsonBody(request);

        if (body.action === 'assign_task') {
            const targetEmployeeId = typeof body.targetEmployeeId === 'string' ? body.targetEmployeeId : '';
            const title = typeof body.title === 'string' ? body.title : '';
            const description = typeof body.description === 'string' ? body.description : '';
            const assignedDate = typeof body.assignedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.assignedDate) ? body.assignedDate : undefined;
            if (!targetEmployeeId || !title.trim()) {
                return NextResponse.json({ success: false, error: 'Missing targetEmployeeId or title' }, { status: 400 });
            }

            // Same rule as web: superuser anyone except another superuser; others only people they may give work to
            const { actor, target } = await PermissionService.assertCanAssignTask(actorId, targetEmployeeId);

            // Access gate: the person being assigned must be unlocked (department ON + kickoff recorded)
            const targetAccess = await TaskAccessService.check({ userId: target.id, departmentId: target.department_id });
            if (!targetAccess.allowed) {
                return NextResponse.json({
                    success: false, code: 'TASK_MANAGER_LOCKED', reason: targetAccess.reason,
                    error: `Cannot assign a task to ${target.name}: ${targetAccess.message}`,
                }, { status: 409 });
            }

            const newTask = await TaskDatabaseService.createTaskAssignment({
                employeeId: target.id,
                title: title.trim(),
                description: description.trim() || undefined,
                assignedDate: assignedDate || new Date().toISOString().slice(0, 10),
                assignedBy: actor.id,
            });

            await TaskDatabaseService.logAudit({
                eventType: 'task_assigned',
                actorId: actor.id,
                targetEmployeeId: target.id,
                taskId: newTask.id,
                details: { title: newTask.title, assignedDate: newTask.assigned_date, via: 'mobile_assign_monitor' },
            });

            // Bell + push, and the approved WhatsApp template (gated: kill switches, then Pretend Mode)
            if (target.id !== actor.id) {
                void taskBell({ userId: target.id, kind: 'TASK_ASSIGNED', title: `New task from ${actor.name}`, message: `${actor.name} gave you: ${newTask.title}`, departmentName: target.department_name, taskId: newTask.id });
            }
            void sendTaskAssigned(target.phone_number, {
                titles: [newTask.title], notes: [description?.trim() || null], fromLabel: personLabel(actor.name, actor.department_name),
                date: newTask.assigned_date || new Date().toISOString().slice(0, 10), departmentId: target.department_id || undefined,
            });

            return NextResponse.json({ success: true, task: newTask });
        }

        return NextResponse.json({ success: false, error: 'Unknown action' }, { status: 400 });
    } catch (err) {
        return fail(err, 'TaskManagerTasksAPI', true);
    }
}
