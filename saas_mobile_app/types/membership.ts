export interface PropertyInfo {
  id: string;
  name: string;
  code: string;
  role: string;
  image_url?: string | null;
}

export interface UserMembership {
  org_id: string | null;
  org_name: string | null;
  org_role: string | null;
  properties: PropertyInfo[];
  // Approval state (web AuthContext: is_master_admin / is_approved / approval_status).
  // Undefined when GET /api/users/approval-status could not be read; the gate then stays open.
  is_master_admin?: boolean;
  /** Web's effective flag: master admin, users.is_approved === true or approval_status === 'approved'. */
  is_approved?: boolean;
  approval_status?: string | null;
  rejection_reason?: string | null;
  onboarding_completed?: boolean;
}

/** Caller's own approval state, from GET /api/users/approval-status. */
export interface ApprovalStatus {
  profile_exists: boolean;
  is_master_admin: boolean;
  is_approved: boolean;
  approval_status: string | null;
  rejection_reason: string | null;
  onboarding_completed: boolean;
  registered_at?: string | null;
  application?: { role: string | null; workspace_name: string | null } | null;
}

type ApprovalFields = Pick<UserMembership, 'is_master_admin' | 'is_approved' | 'approval_status' | 'onboarding_completed'>;

/**
 * Web approval gate (login, app/page.tsx, property/org layouts): a non-master-admin who is not
 * approved goes to /waiting-approval. Master admins always pass. A user who has not applied yet
 * (no pending/rejected status and onboarding not completed) is left to the onboarding routing.
 */
export function isAwaitingApproval(state: ApprovalFields | null | undefined): boolean {
  if (!state || state.is_master_admin) return false;
  if (state.is_approved !== false) return false;
  const status = state.approval_status;
  return status === 'pending' || status === 'pending_approval' || status === 'rejected' || state.onboarding_completed === true;
}

/** True if the user has access to at least one property. */
export function isPropertyMember(membership: UserMembership | null): boolean {
  return (membership?.properties?.length ?? 0) > 0;
}

/** Returns true if the user's property list contains the given property id. */
export function canAccessProperty(
  membership: UserMembership | null,
  propertyId: string
): boolean {
  return membership?.properties.some((p) => p.id === propertyId) ?? false;
}

/** Returns the user's role for a given property, or null if no access. */
export function getPropertyRole(
  membership: UserMembership | null,
  propertyId: string
): string | null {
  return membership?.properties.find((p) => p.id === propertyId)?.role ?? null;
}
