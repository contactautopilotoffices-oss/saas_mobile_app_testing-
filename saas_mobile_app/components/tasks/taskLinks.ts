/**
 * Task notification links → app routes (TM31).
 *
 * Phone pushes from the mobile server carry `/tasks`, `/tasks/<id>` or `/tasks?tab=send` in data.deepLink (+ taskId).
 * Bell rows and web-server pushes carry web pages: `/{orgId}/dashboard?tab=tasks`, `/{orgId}/hr-tickets?tab=tasks`,
 * `/procurement?tab=tasks` (or null). Any of those → `/tasks`; any TASK_* row without a link → `/tasks`.
 *
 *   const route = taskRouteFor({ type: n.notification_type, link: n.deep_link });
 *   if (route) router.push(route);
 */

const TASK_LINK_RE = /[?&]tab=tasks\b/;

export function isTaskType(type: unknown): boolean {
  return typeof type === 'string' && /^TASK_/i.test(type);
}

/** The app route for a task notification, or null when it is not about tasks. */
export function taskRouteFor(input: { type?: unknown; link?: unknown; taskId?: unknown }): string | null {
  const link = typeof input.link === 'string' ? input.link.trim() : '';
  const taskId = typeof input.taskId === 'string' ? input.taskId.trim() : '';

  if (link) {
    // Already a mobile route
    const mobile = /^\/tasks(\/[^?#]+)?(\?[^#]*)?$/.exec(link);
    if (mobile) return link;
    // A web page with ?tab=tasks (any of the three web forms)
    if (TASK_LINK_RE.test(link)) return '/tasks';
  }
  if (isTaskType(input.type)) {
    return taskId && !link ? `/tasks/${encodeURIComponent(taskId)}` : '/tasks';
  }
  return null;
}

/** Same, from a push `data` payload (camelCase from the servers, snake_case from older senders). */
export function taskRouteFromPushData(data: Record<string, unknown> | null | undefined): string | null {
  if (!data) return null;
  return taskRouteFor({
    type: data.type ?? data.notification_type,
    link: data.deepLink ?? data.deep_link,
    taskId: data.taskId ?? data.task_id,
  });
}
