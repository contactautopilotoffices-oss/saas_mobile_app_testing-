/**
 * Task Manager — client for the mobile server routes under /api/task-manager/**.
 *
 * Contract: parity/gaps/task-manager-api.md. Every route answers `{ success:true, ... }` or
 * `{ success:false, error, code? }` with an HTTP status. `error` is always a sentence that is safe to show.
 * The actor is always the signed-in user (bearer token); nothing here sends an actorId.
 *
 * Reads/writes go through lib/serverApi (token refresh, retry policy, network toast). serverApi turns a non-2xx
 * answer into `{ error: { message: "Server error 409: {json}", code: "409" } }`, so `unwrap` parses that back into
 * a TaskApiError carrying the status, the server's sentence and its code (e.g. RECENT, NOT_SUPERUSER).
 * Uploads use fetch + FormData directly (RN sets the multipart boundary; never set Content-Type yourself).
 */
import { serverApi, type ServerApiResponse } from '@/lib/serverApi';
import { getAuthTokens, clearAuthTokenCache } from '@/utils/supabase/mobile-auth';
import { friendlyError } from '@/lib/errors';

// ---------------------------------------------------------------------------------------------------------------
// Types (mirrors of web frontend/components/procurement/tasks/types.ts and the API contract)
// ---------------------------------------------------------------------------------------------------------------

export type TaskStatus = 'pending' | 'in_progress' | 'completed';
export type TaskRole = 'employee' | 'reporting_manager' | 'superuser';

export interface TaskDue {
  date: string;
  time: string | null;
}

export interface WTask {
  id: string;
  title: string;
  description: string | null;
  ownerId: string;
  ownerName: string;
  status: TaskStatus;
  assignedDate: string;
  isCarriedForward: boolean;
  canChange: boolean;
  canHandOver?: boolean;
  locked?: boolean;
  canLock?: boolean;
  /** Superuser console only: who it is from / for and the department. */
  meta?: { from: string; department: string };
  assignedByName?: string | null;
  handedOverByName?: string | null;
  createdAt?: string;
  completedAt?: string | null;
  canDelete?: boolean;
  canEdit?: boolean;
  canEditNotes?: boolean;
  followUpOf?: { id: string; title: string } | null;
  alsoWith?: Array<{ name: string; status: TaskStatus }>;
  attachmentCount?: number;
  supportRequest?: boolean;
  due?: TaskDue | null;
}

export interface WMember {
  userId: string;
  name: string;
  isMe: boolean;
  openCount: number;
  completedCount: number;
}

export interface WAssignable {
  userId: string;
  name: string;
  isMe: boolean;
}

export interface WorkspaceOk {
  state: 'ok';
  actor: { userId: string; name: string; role: string; departmentName: string | null };
  teamSharing: boolean;
  date: string;
  to?: string;
  members: WMember[];
  tasks: WTask[];
  assignable: WAssignable[];
  superuserCollab?: { enabled: boolean; superusers: Array<{ userId: string; name: string }> };
  dependencyPeople?: Array<{ userId: string; name: string }>;
  features?: { assignedTab: boolean; pendingOn: boolean; dueDates?: boolean };
}

export type Workspace =
  | { state: 'no_profile'; message: string }
  | { state: 'locked'; reason: string; message: string }
  | WorkspaceOk;

export interface WAttachment {
  id: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  uploadedByName: string;
  createdAt: string;
  url: string | null;
  canDelete?: boolean;
}

export interface WDuplicate {
  userId: string;
  name: string;
  title: string | null;
  assignedDate: string;
  status: TaskStatus;
}

export interface AssignedTask {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  assignedDate: string;
  createdAt: string;
  completedAt: string | null;
  holderId: string;
  holderName: string;
  assignerId: string;
  assignerName: string;
  mine: boolean;
  isCarriedForward: boolean;
}

export interface ConsoleTask {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  assignedDate: string;
  kind: 'mine' | 'given';
  personId: string | null;
  personName: string;
  department: string;
  locked: boolean;
  canLock: boolean;
  isCarriedForward?: boolean;
}

export interface ConsoleData {
  actor: { userId: string; name: string };
  departments: string[];
  mine: ConsoleTask[];
  given: ConsoleTask[];
}

export type MeReason = 'ok' | 'no_profile' | 'no_department' | 'department_off' | 'not_onboarded' | 'settings_unreadable';

export interface TaskAccess {
  hasProfile: boolean;
  taskRole: TaskRole | null;
  departmentName: string | null;
  allowed: boolean;
  reason: MeReason | string;
  message: string;
}

// ---- Collaboration (Send → Other departments) ----
export interface CollabPerson { userId: string; name: string; department: string }
export interface CollabSent {
  kind: 'task' | 'request';
  id: string;
  title: string;
  toName: string;
  department: string;
  status: 'awaiting' | 'declined' | 'pending' | 'in_progress' | 'completed';
  since: string;
  reason: string | null;
  canRemind: boolean;
  supportRequest: boolean;
}
export interface CollabIncoming {
  id: string;
  title: string;
  description: string | null;
  fromName: string;
  fromDepartment: string;
  neededBy: string | null;
  createdAt: string;
}
export interface CollabData {
  people: CollabPerson[];
  sent: CollabSent[];
  incoming: CollabIncoming[];
  requestsReady: boolean;
  enabled: boolean;
}

// ---- Superuser pings (Send → Your manager) ----
export type PingStatus = 'scheduled' | 'sending' | 'sent' | 'failed' | 'cancelled';
export interface PingPanel {
  enabled: boolean;
  me: { id: string; name: string };
  department: string | null;
  superusers: Array<{ id: string; name: string }>;
  recipient: { id: string; name: string } | null;
  tasks: Array<{ id: string; title: string; status: TaskStatus; assignedDate: string; assignerId: string; assignerName: string }>;
  myOpen: Array<{ id: string; title: string; status: TaskStatus }>;
  pings: Array<{ id: string; status: PingStatus; sendAt: string; sentAt: string | null; fromLabel: string | null; count: number; mine: boolean }>;
  reminder: { enabled: boolean; time: string; days: number[]; recipientId: string | null; lastRunDate: string | null } | null;
}

// ---- Notification rules ----
export type RuleType = 'morning_digest' | 'pending_reminder' | 'eod_summary' | 'overdue_alert';
export interface NotificationRule {
  id: string;
  name: string;
  enabled: boolean;
  targetTimeIST: string;
  daysOfWeek: number[];
  ruleType: RuleType;
  departmentId?: string | null;
  taskFilters?: unknown;
  conditions?: unknown;
  recipients?: unknown;
  customTemplate?: string | null;
  lastRunDate?: string | null;
  lastRunSummary?: unknown;
  lastManualSendAt?: string | null;
}
export interface RulesData {
  departmentName?: string | null;
  delegated?: boolean;
  canEdit: boolean;
  rules: NotificationRule[];
  carryForward?: { enabled: boolean; days: number };
  pretendMode?: boolean;
  sandboxOn?: boolean;
  variables?: unknown[];
}
export interface RulePreview {
  sample: string;
  audience: Array<{ name: string; taskCount: number; status: 'would_receive' | 'not_unlocked' | 'no_tasks' }>;
  pretendMode?: boolean;
  sandboxOn?: boolean;
}
export interface SendNowResult {
  sent: number;
  skippedNoTasks?: number;
  skippedLocked?: number;
  pretend?: boolean;
  blockedReason?: string | null;
}

// ---- Assign & monitor (older /tasks route) ----
export interface MonitorPerson {
  id: string;
  name: string;
  department_id: string | null;
  department_name: string | null;
  role: string | null;
  reporting_manager_id: string | null;
  active: boolean;
}
export interface MonitorDepartment { id: string; name: string; code?: string | null; is_active?: boolean }
export interface MonitorTaskRow {
  id: string;
  title: string;
  description: string | null;
  employee_id: string;
  assigned_date: string;
  status: TaskStatus;
  assigned_by: string | null;
  completed_at: string | null;
  created_at?: string;
  task_template_id?: string | null;
  employee?: { id: string; full_name: string } | null;
  is_carried_forward?: boolean;
  due_date?: string | null;
  due_time?: string | null;
}
export interface MonitorData {
  actor: { id?: string; name?: string; role?: string } | null;
  departments: MonitorDepartment[];
  employees: MonitorPerson[];
  tasks: MonitorTaskRow[];
  assignableEmployees: MonitorPerson[];
  activeDepartmentIds?: string[];
  date?: string;
  from?: string;
  to?: string;
  truncated?: boolean;
}

// ---------------------------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------------------------

export class TaskApiError extends Error {
  status: number;
  code?: string;
  /** True when the message came from the server's `error` field (safe to show). */
  fromServer: boolean;
  constructor(message: string, status: number, code?: string, fromServer = false) {
    super(message);
    this.name = 'TaskApiError';
    this.status = status;
    this.code = code;
    this.fromServer = fromServer;
  }
}

/** The sentence to show for a failed task action: the server's own sentence when there is one. */
export function taskErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof TaskApiError && err.fromServer && err.message) return err.message;
  return friendlyError(err, fallback);
}

function parseServerError(error: NonNullable<ServerApiResponse<unknown>['error']>): TaskApiError {
  const status = Number(error.code) || 0;
  const raw = String(error.message || '');
  const m = /^Server error (\d{3}):\s*([\s\S]*)$/.exec(raw);
  if (m) {
    const st = Number(m[1]);
    try {
      const body = JSON.parse(m[2]) as { error?: unknown; code?: unknown };
      if (body && typeof body.error === 'string' && body.error.trim()) {
        return new TaskApiError(body.error.trim(), st, typeof body.code === 'string' ? body.code : undefined, true);
      }
    } catch {
      // not JSON: fall through
    }
    return new TaskApiError(raw, st);
  }
  if (error.code === 'NETWORK_ERROR') return new TaskApiError(raw || 'Network error', 0, 'NETWORK_ERROR');
  return new TaskApiError(raw || 'Something went wrong', status);
}

function unwrap<T>(res: ServerApiResponse<unknown>): T {
  if (res.error) throw parseServerError(res.error);
  const body = (res.data ?? {}) as { success?: boolean; error?: string; code?: string };
  if (body && body.success === false) {
    throw new TaskApiError(body.error || 'That did not work', 400, body.code, !!body.error);
  }
  return body as unknown as T;
}

type Query = Record<string, string | number | boolean | null | undefined>;

async function tmGet<T>(path: string, query?: Query): Promise<T> {
  return unwrap<T>(await serverApi.get(`/api/task-manager/${path}`, query));
}

async function tmPost<T>(path: string, body: Record<string, unknown>): Promise<T> {
  return unwrap<T>(await serverApi.post(`/api/task-manager/${path}`, body));
}

// ---------------------------------------------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------------------------------------------

export const ALL_TIME_FROM = '2000-01-01';

export const taskManagerService = {
  /** GET /me — menu visibility probe. */
  async me(): Promise<TaskAccess> {
    const r = await tmGet<TaskAccess & { success: boolean }>('me');
    return {
      hasProfile: !!r.hasProfile,
      taskRole: (r.taskRole as TaskRole | null) ?? null,
      departmentName: r.departmentName ?? null,
      allowed: !!r.allowed,
      reason: r.reason ?? (r.allowed ? 'ok' : 'no_profile'),
      message: r.message ?? '',
    };
  },

  async workspace(from: string, to: string, department?: string): Promise<Workspace> {
    const r = await tmGet<{ workspace: Workspace }>('workspace', { from, to, department: department || undefined });
    return r.workspace;
  },

  /** Superuser "My tasks". Throws TaskApiError 403 NOT_SUPERUSER for anyone else. */
  async console(from: string, to: string): Promise<ConsoleData> {
    const r = await tmGet<{ console: ConsoleData }>('workspace', { scope: 'console', from, to });
    return r.console;
  },

  async assigned(from: string, to: string): Promise<AssignedTask[]> {
    const r = await tmGet<{ assigned: AssignedTask[] }>('workspace', { scope: 'assigned', from, to });
    return r.assigned || [];
  },

  /** POST /workspace { action, ... } — every board action. */
  async action<T = Record<string, unknown>>(action: string, body: Record<string, unknown> = {}): Promise<T> {
    return tmPost<T>('workspace', { action, ...body });
  },

  // ---- attachments ----
  async listAttachments(params: { taskId?: string; requestId?: string }): Promise<WAttachment[]> {
    const r = await tmGet<{ attachments: WAttachment[] }>('attachments', params);
    return r.attachments || [];
  },

  async deleteAttachment(id: string): Promise<void> {
    unwrap(await serverApi.delete(`/api/task-manager/attachments?id=${encodeURIComponent(id)}`));
  },

  /**
   * POST /attachments multipart. One file, put on every task in `taskIds` (or on one support request).
   * Never sets Content-Type: React Native adds the multipart boundary itself.
   */
  async uploadAttachment(file: PickedTaskFile, target: { taskIds?: string[]; requestId?: string }): Promise<number> {
    const form = new FormData();
    form.append('file', { uri: file.uri, name: file.name, type: file.mimeType } as unknown as Blob);
    if (target.requestId) form.append('requestId', target.requestId);
    (target.taskIds || []).forEach((id) => form.append('taskId', id));

    const send = async (force: boolean) => {
      const tokens = await getAuthTokens(force);
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (tokens?.accessToken) headers.Authorization = `Bearer ${tokens.accessToken}`;
      return fetch(`${MOBILE_SERVER_URL}/api/task-manager/attachments`, { method: 'POST', headers, body: form });
    };

    let res: Response;
    try {
      res = await send(false);
      if (res.status === 401) {
        clearAuthTokenCache();
        res = await send(true);
      }
    } catch (err) {
      throw new TaskApiError(friendlyError(err, 'Could not attach the file.'), 0, 'NETWORK_ERROR');
    }
    const body = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; code?: string; count?: number };
    if (!res.ok || body.success === false) {
      if (res.status === 413) throw new TaskApiError('Choose a file up to 10 MB.', 413, undefined, true);
      throw new TaskApiError(body.error || 'Could not attach the file.', res.status, body.code, !!body.error);
    }
    return typeof body.count === 'number' ? body.count : 1;
  },

  // ---- collaboration ----
  async collaboration(): Promise<CollabData> {
    const r = await tmGet<CollabData>('collaboration');
    return {
      people: r.people || [],
      sent: r.sent || [],
      incoming: r.incoming || [],
      requestsReady: !!r.requestsReady,
      enabled: r.enabled !== false,
    };
  },
  async collabAction<T = Record<string, unknown>>(action: 'send' | 'respond' | 'remind' | 'check_duplicate', body: Record<string, unknown>): Promise<T> {
    return tmPost<T>('collaboration', { action, ...body });
  },

  // ---- superuser pings ----
  async pings(recipientId?: string | null): Promise<PingPanel> {
    const r = await tmGet<{ panel: PingPanel }>('superuser-pings', { recipientId: recipientId || undefined });
    return r.panel;
  },
  async pingAction<T = Record<string, unknown>>(action: 'send' | 'cancel' | 'save_reminder', body: Record<string, unknown>): Promise<T> {
    return tmPost<T>('superuser-pings', { action, ...body });
  },

  // ---- rules ----
  async departmentRules(department?: string): Promise<RulesData> {
    const r = await tmGet<RulesData>('department-rules', { department: department || undefined });
    return { ...r, rules: r.rules || [], canEdit: !!r.canEdit };
  },
  async personalRules(): Promise<RulesData> {
    const r = await tmGet<RulesData>('personal-rules');
    return { ...r, rules: r.rules || [], canEdit: r.canEdit !== false };
  },
  async rulesAction<T = Record<string, unknown>>(
    scope: 'department' | 'personal',
    action: 'save' | 'delete' | 'send_now' | 'save_carry_forward' | 'preview',
    body: Record<string, unknown>,
  ): Promise<T> {
    return tmPost<T>(scope === 'department' ? 'department-rules' : 'personal-rules', { action, ...body });
  },

  // ---- assign & monitor ----
  async monitor(params: { from: string; to: string; departmentId?: string; employeeId?: string; status?: TaskStatus }): Promise<MonitorData> {
    const r = await tmGet<MonitorData>('tasks', params);
    return {
      ...r,
      departments: r.departments || [],
      employees: r.employees || [],
      tasks: r.tasks || [],
      assignableEmployees: r.assignableEmployees || [],
    };
  },
  async assignFromMonitor(body: { targetEmployeeId: string; title: string; description?: string; assignedDate?: string }) {
    return tmPost<{ task: unknown }>('tasks', { action: 'assign_task', ...body });
  },
};

export default taskManagerService;

// ---------------------------------------------------------------------------------------------------------------
// Upload helpers
// ---------------------------------------------------------------------------------------------------------------

const MOBILE_SERVER_URL = process.env.EXPO_PUBLIC_MOBILE_SERVER_URL ?? 'http://192.168.31.236:3000';

/** A file picked on the phone, ready for FormData. */
export interface PickedTaskFile {
  uri: string;
  name: string;
  mimeType: string;
  size: number;
}

export const ATTACH_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACH_EXTENSIONS = ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'docx', 'xlsx'];
