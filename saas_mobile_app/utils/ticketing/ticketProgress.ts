const STANDARD_STAGES = ['Raised', 'Assigned', 'Working', 'Done'] as const;
const VALIDATION_STAGES = ['Raised', 'Assigned', 'Working', 'Check', 'Done'] as const;

export function getTicketProgress({ status, validationEnabled, isInternal, assigned, workStartedAt }: {
  status: string;
  validationEnabled: boolean;
  isInternal?: boolean;
  assigned?: boolean;
  workStartedAt?: string | null;
}) {
  const needsCheck = validationEnabled && !isInternal;
  const currentStatus = status.toLowerCase();
  const waitingForCheck = currentStatus === 'pending_validation';
  // Keep Check visible for an existing pending ticket even if its property setting changed.
  const stages = needsCheck || waitingForCheck ? VALIDATION_STAGES : STANDARD_STAGES;
  const closed = ['completed', 'resolved', 'closed'].includes(currentStatus);
  const working = ['in_progress', 'paused', 'work_started'].includes(currentStatus) || !!workStartedAt;

  let index = 0;
  if (closed) index = stages.length - 1;
  else if (waitingForCheck) index = 3;
  else if (working) index = 2;
  else if (assigned || currentStatus === 'assigned') index = 1;

  return { stages, index, needsCheck };
}
