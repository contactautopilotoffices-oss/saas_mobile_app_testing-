/**
 * Client-side copy of the server's ticket staff rules
 * (saas_mobileApp_server/lib/ticketing/staffAccess.ts, ported from web callerAccess / PR #191).
 * The server is the authority; these only decide which controls the app shows.
 */

/** Roles for people outside the company: clients, tenants and vendors (web EXTERNAL_ROLES). */
export const TICKET_EXTERNAL_ROLES = [
  'tenant', 'tenant_user', 'tenant_admin', 'super_tenant', 'client', 'resident',
  'vendor', 'maintenance_vendor',
];

/** Roles that can never raise an internal ticket (server NO_INTERNAL_TICKET_ROLES). */
export const NO_INTERNAL_TICKET_ROLES = ['tenant', 'super_tenant', 'client'];

/** Roles a ticket can never be assigned to (server reassign rule). */
export const NON_ASSIGNABLE_ROLES = ['tenant', 'client'];

/** Org roles that may mark a new ticket critical (web #206: ops / org super admin). */
export const CRITICAL_TOGGLE_ROLES = ['ops_super_admin', 'org_super_admin'];

const norm = (role: unknown) => String(role ?? '').toLowerCase().trim();

export const isInternalTicketRole = (role: unknown) => {
  const r = norm(role);
  return !!r && !TICKET_EXTERNAL_ROLES.includes(r);
};

/** Minimal shape of AuthContext's `membership`. */
export type TicketMembershipLike = {
  org_id?: string | null;
  org_role?: string | null;
  is_master_admin?: boolean | null;
  properties?: { id: string; role?: string | null }[] | null;
} | null | undefined;

/**
 * Server isTicketStaff: master admin, an internal member of the property's organisation,
 * or an internal member of the property itself.
 */
export function isTicketStaffMember(
  membership: TicketMembershipLike,
  propertyId: string | null | undefined,
  ticketOrgId?: string | null,
  isMasterAdmin?: boolean | null,
): boolean {
  if (isMasterAdmin || membership?.is_master_admin) return true;
  if (!membership) return false;
  const orgMatches = !ticketOrgId || !membership.org_id || membership.org_id === ticketOrgId;
  if (orgMatches && membership.org_id && isInternalTicketRole(membership.org_role)) return true;
  const propRole = (membership.properties ?? []).find((p) => p.id === propertyId)?.role;
  return isInternalTicketRole(propRole);
}

/**
 * Server cannotCreateInternalTicket: the role at the property decides; with no property
 * membership, the organisation role does.
 */
export function cannotCreateInternalTicket(
  membership: TicketMembershipLike,
  propertyId: string | null | undefined,
): boolean {
  const prop = (membership?.properties ?? []).find((p) => p.id === propertyId);
  if (prop) return NO_INTERNAL_TICKET_ROLES.includes(norm(prop.role));
  return NO_INTERNAL_TICKET_ROLES.includes(norm(membership?.org_role));
}

/** Web #206: only ops super admins and org super admins can mark a ticket critical. */
export function canMarkTicketCritical(membership: TicketMembershipLike): boolean {
  return CRITICAL_TOGGLE_ROLES.includes(norm(membership?.org_role));
}

/** True when a ticket row is internal (column `internal`, legacy `is_internal`). */
export const isInternalTicket = (t: { internal?: boolean | null; is_internal?: boolean | null } | null | undefined) =>
  !!(t?.internal || t?.is_internal);

/**
 * Display number. Ticket numbers are ORG-PROP-NNN (ticket_number); the fallbacks only
 * cover rows saved before it was set, without inventing a prefix.
 */
export function formatTicketNumber(t: {
  id: string;
  ticket_number?: string | null;
  property_sequence_number?: number | null;
}): string {
  if (t.ticket_number) return t.ticket_number;
  if (t.property_sequence_number) return `#${String(t.property_sequence_number).padStart(3, '0')}`;
  return t.id.slice(0, 8).toUpperCase();
}
