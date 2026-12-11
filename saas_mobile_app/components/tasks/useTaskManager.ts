/**
 * Task Manager data hooks (React Query). Every key starts with ['tm', userId] so one user's tasks never show for
 * another, and a write can refresh "everything Task Manager" with one invalidate.
 *
 *   const access = useTaskAccess();                         // GET /me (menu + access gate)
 *   const ws = useWorkspaceQuery(range, department);        // GET /workspace
 *   const act = useTaskActions();                           // every POST /workspace action, optimistic where web is
 *   await act.move(task, 'completed');                      // snaps back + toast on 403/409
 *
 * Errors: TaskApiError (services/taskManagerService.ts) keeps the server's sentence; taskErrorMessage() shows it.
 */
import { useCallback, useMemo } from 'react';
import { Alert } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useServerQuery } from '@/hooks/useServerQuery';
import { useServerMutation } from '@/hooks/useServerMutation';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/lib/toast';
import * as haptics from '@/lib/haptics';
import {
  taskManagerService as api,
  taskErrorMessage,
  TaskApiError,
  type ConsoleData,
  type PickedTaskFile,
  type TaskStatus,
  type WAssignable,
  type WDuplicate,
  type WTask,
  type Workspace,
} from '@/services/taskManagerService';
import { STATUS_LABEL, type DateRange } from './format';

// ---------------------------------------------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------------------------------------------

export const tmKeys = {
  root: (uid: string) => ['tm', uid] as const,
  me: (uid: string) => ['tm', uid, 'me'] as const,
  ws: (uid: string, from: string, to: string, dept: string) => ['tm', uid, 'ws', from, to, dept] as const,
  console: (uid: string, from: string, to: string) => ['tm', uid, 'console', from, to] as const,
  assigned: (uid: string, from: string, to: string) => ['tm', uid, 'assigned', from, to] as const,
  files: (uid: string, kind: 'task' | 'request', id: string) => ['tm', uid, 'files', kind, id] as const,
  collab: (uid: string) => ['tm', uid, 'collab'] as const,
  pings: (uid: string, recipientId: string) => ['tm', uid, 'pings', recipientId] as const,
  rules: (uid: string, scope: 'department' | 'personal', dept: string) => ['tm', uid, 'rules', scope, dept] as const,
  monitor: (uid: string, from: string, to: string) => ['tm', uid, 'monitor', from, to] as const,
};

export function useTmUserId(): string {
  const { user } = useAuth();
  return user?.id ?? '';
}

/** Refresh every Task Manager list after a write (not the /me probe). */
export function useInvalidateTasks() {
  const qc = useQueryClient();
  const uid = useTmUserId();
  return useCallback(
    () => qc.invalidateQueries({ queryKey: tmKeys.root(uid), predicate: (q) => q.queryKey[2] !== 'me' }),
    [qc, uid],
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------------------------------------------

/** GET /me. Cached 5 minutes; hidden menu item on `hasProfile=false`, lock screen on `allowed=false`. */
export function useTaskAccess(enabled = true) {
  const uid = useTmUserId();
  return useServerQuery(tmKeys.me(uid), () => api.me(), {
    enabled: enabled && !!uid,
    staleTime: 5 * 60_000,
    retry: 0,
  });
}

export function useWorkspaceQuery(range: DateRange, department = '', enabled = true) {
  const uid = useTmUserId();
  return useServerQuery<Workspace>(tmKeys.ws(uid, range.from, range.to, department), () => api.workspace(range.from, range.to, department), {
    enabled: enabled && !!uid,
    staleTime: 30_000,
    retry: 0,
  });
}

/** Superuser "My tasks". A 403 NOT_SUPERUSER means: show the department board instead. */
export function useConsoleQuery(range: DateRange, enabled = true) {
  const uid = useTmUserId();
  return useServerQuery<ConsoleData>(tmKeys.console(uid, range.from, range.to), () => api.console(range.from, range.to), {
    enabled: enabled && !!uid,
    staleTime: 30_000,
    retry: 0,
  });
}

export function useAssignedQuery(range: DateRange, enabled = true) {
  const uid = useTmUserId();
  return useServerQuery(tmKeys.assigned(uid, range.from, range.to), () => api.assigned(range.from, range.to), {
    enabled: enabled && !!uid,
    staleTime: 30_000,
    retry: 0,
  });
}

export function useAttachmentsQuery(kind: 'task' | 'request', id: string | null | undefined, enabled = true) {
  const uid = useTmUserId();
  return useServerQuery(
    tmKeys.files(uid, kind, id ?? ''),
    () => api.listAttachments(kind === 'task' ? { taskId: id! } : { requestId: id! }),
    // Signed links work for 10 minutes: refetch well before that.
    { enabled: enabled && !!uid && !!id, staleTime: 4 * 60_000, gcTime: 9 * 60_000, retry: 0 },
  );
}

export function useCollabQuery(enabled = true) {
  const uid = useTmUserId();
  return useServerQuery(tmKeys.collab(uid), () => api.collaboration(), { enabled: enabled && !!uid, staleTime: 30_000, retry: 0 });
}

export const isNotSuperuser = (err: unknown) =>
  err instanceof TaskApiError && (err.code === 'NOT_SUPERUSER' || err.status === 403);

// ---------------------------------------------------------------------------------------------------------------
// Workspace actions
// ---------------------------------------------------------------------------------------------------------------

type ActionVars = { action: string; body: Record<string, unknown> };

export interface NewTaskInput {
  targetUserIds: string[];
  title: string;
  description?: string;
  date?: string;
  followUpOf?: string | null;
  files?: PickedTaskFile[];
  dueDate?: string | null;
  dueTime?: string | null;
}

export interface EditTaskInput {
  title?: string;
  date?: string;
  targetUserId?: string;
  dueDate?: string | null;
  dueTime?: string | null;
}

export function useTaskActions() {
  const qc = useQueryClient();
  const uid = useTmUserId();
  const invalidate = useInvalidateTasks();
  const mutation = useServerMutation<Record<string, unknown>, ActionVars>((v) => api.action(v.action, v.body));
  const run = mutation.mutateAsync;

  /** Patch one task in every cached board / console list; returns a function that puts the old data back. */
  const patchTask = useCallback(
    (taskId: string, patch: Partial<WTask>) => {
      const snapshot = qc.getQueriesData({ queryKey: tmKeys.root(uid) });
      const apply = (data: unknown): unknown => {
        if (!data || typeof data !== 'object') return data;
        const ws = data as Workspace;
        if ('state' in ws && ws.state === 'ok') {
          return { ...ws, tasks: ws.tasks.map((t) => (t.id === taskId ? { ...t, ...patch } : t)) };
        }
        const c = data as ConsoleData;
        if (Array.isArray(c.mine) && Array.isArray(c.given)) {
          const p: Record<string, unknown> = {};
          if (patch.status) p.status = patch.status;
          if (typeof patch.locked === 'boolean') p.locked = patch.locked;
          return { ...c, mine: c.mine.map((t) => (t.id === taskId ? { ...t, ...p } : t)) };
        }
        return data;
      };
      qc.setQueriesData({ queryKey: ['tm', uid, 'ws'] }, apply);
      qc.setQueriesData({ queryKey: ['tm', uid, 'console'] }, apply);
      return () => snapshot.forEach(([key, data]) => qc.setQueryData(key, data));
    },
    [qc, uid],
  );

  /** Move a task. Optimistic; snaps back with the server's message on 403/409. Returns true when saved. */
  const move = useCallback(
    async (task: Pick<WTask, 'id' | 'status'>, status: TaskStatus) => {
      if (task.status === status) return false;
      haptics.select();
      const undo = patchTask(task.id, { status, completedAt: status === 'completed' ? new Date().toISOString() : null });
      try {
        await run({ action: 'set_status', body: { taskId: task.id, status } });
        toast.success(`Moved to ${STATUS_LABEL[status]}`);
        invalidate();
        return true;
      } catch (err) {
        undo();
        toast.error(taskErrorMessage(err, 'Could not move that task.'));
        return false;
      }
    },
    [patchTask, run, invalidate],
  );

  const setLocked = useCallback(
    async (taskId: string, locked: boolean) => {
      haptics.tap();
      const undo = patchTask(taskId, { locked });
      try {
        await run({ action: 'set_locked', body: { taskId, locked } });
        toast.success(locked ? 'Locked. This task comes back every working day.' : 'Unlocked. It will not come back.');
        invalidate();
        return true;
      } catch (err) {
        undo();
        toast.error(taskErrorMessage(err, 'Could not change that task.'));
        return false;
      }
    },
    [patchTask, run, invalidate],
  );

  /** Delete after a confirm (web deletes without asking; mobile asks, owner decision 2026-10-29). */
  const confirmDelete = useCallback(
    (task: Pick<WTask, 'id' | 'title' | 'locked'>, onDeleted?: () => void) => {
      if (task.locked) {
        toast.info('Unlock this task to delete it.');
        return;
      }
      haptics.warning();
      Alert.alert('Delete this task?', `"${task.title}" will be deleted for good.`, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await run({ action: 'delete_task', body: { taskId: task.id } });
              toast.success('Task deleted');
              onDeleted?.();
            } catch (err) {
              toast.error(taskErrorMessage(err, 'Could not delete that task.'));
            } finally {
              invalidate();
            }
          },
        },
      ]);
    },
    [run, invalidate],
  );

  const addTask = useCallback(
    async (input: { targetUserId: string; title: string; description?: string; date?: string }) => {
      try {
        await run({ action: 'assign', body: input });
        toast.success('Task added');
        await invalidate();
        return true;
      } catch (err) {
        toast.error(taskErrorMessage(err, 'Could not add the task.'));
        return false;
      }
    },
    [run, invalidate],
  );

  const uploadFiles = useCallback(async (taskIds: string[], files: PickedTaskFile[]) => {
    let saved = 0;
    for (const f of files) {
      try {
        await api.uploadAttachment(f, { taskIds });
        saved++;
      } catch (err) {
        toast.error(`${f.name}: ${taskErrorMessage(err, 'could not attach the file')}`);
      }
    }
    return saved;
  }, []);

  /** New task for one or more people (each gets a copy), optional follow-up and files. */
  const addTasks = useCallback(
    async (input: NewTaskInput) => {
      const { files, ...rest } = input;
      try {
        const data = (await run({ action: 'assign_many', body: rest as Record<string, unknown> })) as {
          created?: Array<{ id: string; name: string }>;
          failed?: Array<{ name: string; error: string }>;
        };
        const created = data.created || [];
        const failed = data.failed || [];
        if (created.length && files?.length) await uploadFiles(created.map((c) => c.id), files);
        if (created.length) toast.success(created.length === 1 ? 'Task added' : `Task given to ${created.length} people`);
        failed.forEach((f) => toast.error(`${f.name}: ${f.error}`));
        await invalidate();
        return created.length > 0;
      } catch (err) {
        toast.error(taskErrorMessage(err, 'Could not add the task.'));
        return false;
      }
    },
    [run, invalidate, uploadFiles],
  );

  /** Never blocks giving a task: any error → no matches. */
  const checkDuplicates = useCallback(async (targetUserIds: string[], title: string): Promise<WDuplicate[]> => {
    try {
      const data = (await api.action('check_duplicates', { targetUserIds, title })) as { matches?: WDuplicate[] };
      return data.matches || [];
    } catch {
      return [];
    }
  }, []);

  /**
   * "Give to": one person → hand over (the task moves). Several → everyone after the first gets a copy first, then the
   * task moves to the first person (web giveMany), so a failed copy leaves the task with me.
   */
  const giveMany = useCallback(
    async (task: WTask, people: WAssignable[], note: string, due?: { dueDate?: string | null; dueTime?: string | null }) => {
      if (!people.length) return false;
      const [first, ...rest] = people;
      let copied = 0;
      try {
        for (const p of rest) {
          await run({ action: 'assign', body: { targetUserId: p.userId, title: task.title, description: task.description || undefined, note: note || undefined, ...due } });
          copied++;
        }
        await run({ action: 'hand_over', body: { taskId: task.id, targetUserId: first.userId, note: note || undefined, ...due } });
        toast.success(people.length === 1 ? `Given to ${first.name}` : `Given to ${people.length} people`);
        await invalidate();
        return true;
      } catch (err) {
        const done = copied > 0 ? ` (${copied} cop${copied === 1 ? 'y' : 'ies'} already sent)` : '';
        toast.error(taskErrorMessage(err, 'Could not give that task.') + done);
        invalidate();
        return false;
      }
    },
    [run, invalidate],
  );

  const editTask = useCallback(
    async (taskId: string, fields: EditTaskInput) => {
      try {
        await run({ action: 'edit_task', body: { taskId, ...fields } });
        toast.success('Task saved');
        await invalidate();
        return true;
      } catch (err) {
        toast.error(taskErrorMessage(err, 'Could not save the task.'));
        invalidate();
        return false;
      }
    },
    [run, invalidate],
  );

  const addNote = useCallback(
    async (taskId: string, note: string, tellGiver = false) => {
      try {
        await run({ action: 'add_note', body: { taskId, note, ...(tellGiver ? { tellGiver: true } : {}) } });
        toast.success(tellGiver ? 'Remark added' : 'Note added');
        await invalidate();
        return true;
      } catch (err) {
        toast.error(taskErrorMessage(err, tellGiver ? 'Could not add the remark.' : 'Could not add the note.'));
        return false;
      }
    },
    [run, invalidate],
  );

  /** Edit (text) or delete (null) one note of my personal task. */
  const editNote = useCallback(
    async (taskId: string, index: number, expected: string, text: string | null) => {
      try {
        await run({
          action: text === null ? 'delete_note' : 'edit_note',
          body: text === null ? { taskId, index, expected } : { taskId, index, expected, text },
        });
        toast.success(text === null ? 'Note deleted' : 'Note saved');
        await invalidate();
        return true;
      } catch (err) {
        toast.error(taskErrorMessage(err, text === null ? 'Could not delete the note.' : 'Could not save the note.'));
        invalidate();
        return false;
      }
    },
    [run, invalidate],
  );

  const flagDependency = useCallback(
    async (taskId: string, targetUserId: string, toName: string) => {
      try {
        await run({ action: 'flag_dependency', body: { taskId, targetUserId } });
        toast.success(`${toName} has been told`);
        return true;
      } catch (err) {
        toast.error(taskErrorMessage(err, 'Could not send that.'));
        return false;
      }
    },
    [run],
  );

  /** Remind the holders (≤50 tasks, each once an hour). Shows what was sent and skipped. */
  const remind = useCallback(
    async (taskIds: string[]) => {
      try {
        const data = (await run({ action: 'remind_tasks', body: { taskIds: taskIds.slice(0, 50) } })) as {
          reminded?: Array<{ name: string; count: number }>;
          skipped?: Array<{ title: string; why: string }>;
        };
        const sent = (data.reminded || []).map((r) => `${r.name} (${r.count})`).join(', ');
        const skipped = data.skipped || [];
        const tail = skipped.length ? `Skipped ${skipped.length}: ${skipped.slice(0, 3).map((s) => `${s.title} (${s.why})`).join('; ')}${skipped.length > 3 ? '…' : ''}` : undefined;
        if (sent) toast.success(`Reminder sent to ${sent}`, tail);
        else toast.warning('Nothing was sent.', tail);
        return !!sent;
      } catch (err) {
        toast.error(taskErrorMessage(err, 'Could not send the reminder.'));
        return false;
      }
    },
    [run],
  );

  const removeAttachment = useCallback(
    async (id: string) => {
      try {
        await api.deleteAttachment(id);
        toast.success('File removed');
        invalidate();
        return true;
      } catch (err) {
        toast.error(taskErrorMessage(err, 'Could not remove the file.'));
        return false;
      }
    },
    [invalidate],
  );

  return useMemo(
    () => ({
      busy: mutation.isPending,
      move,
      setLocked,
      confirmDelete,
      addTask,
      addTasks,
      checkDuplicates,
      giveMany,
      editTask,
      addNote,
      editNote,
      flagDependency,
      remind,
      uploadFiles,
      removeAttachment,
      invalidate,
    }),
    [mutation.isPending, move, setLocked, confirmDelete, addTask, addTasks, checkDuplicates, giveMany, editTask, addNote, editNote, flagDependency, remind, uploadFiles, removeAttachment, invalidate],
  );
}

export type TaskActions = ReturnType<typeof useTaskActions>;

/** Console item → board task (web ConsoleTasks boardTasks). Superusers move/lock/delete only their own tasks. */
export function consoleToTask(c: ConsoleData, t: ConsoleData['mine'][number]): WTask {
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    ownerId: c.actor.userId,
    ownerName: c.actor.name,
    status: t.status,
    assignedDate: t.assignedDate,
    isCarriedForward: !!t.isCarriedForward,
    canChange: true,
    canDelete: !t.locked,
    locked: t.locked,
    canLock: t.canLock,
    meta: { from: t.personName, department: t.department },
  };
}
