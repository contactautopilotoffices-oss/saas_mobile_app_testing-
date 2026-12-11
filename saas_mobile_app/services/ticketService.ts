// ============================================
// Ticket Service — routes through mobile server
// ============================================

import { serverApi } from '@/lib/serverApi';
import { createClient } from '@/utils/supabase/client';
import { getCurrentUserId as getCurrentUserIdFromApi } from '@/utils/api/mobileApi';
import { Ticket, TicketStatus, TicketPriority, TicketComment } from '@/types';

export interface CreateTicketData {
  title: string;
  description?: string;
  category: string;
  subcategory?: string;
  priority: TicketPriority;
  propertyId: string;
  organizationId: string;
  assignedTo?: string;
  photoBeforeUrl?: string;
}

export interface UpdateTicketData {
  title?: string;
  description?: string;
  status?: TicketStatus;
  priority?: TicketPriority;
  assignedTo?: string;
  category?: string;
  subcategory?: string;
}

export interface TicketFilters {
  status?: TicketStatus | TicketStatus[];
  priority?: TicketPriority | TicketPriority[];
  assignedTo?: string;
  createdBy?: string;
  propertyId?: string;
  organizationId?: string;
  category?: string;
}

export interface TicketAttachment {
  id: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  uploadedByName: string;
  createdAt: string;
  url: string | null;
  canDelete: boolean;
}

export function formatTicketNumber(ticket: {
  ticket_number?: string | null;
  property_sequence_number?: number | null;
  legacy_ticket_number?: string | null;
  id: string;
}): string {
  if (ticket.ticket_number) return ticket.ticket_number;
  if (ticket.legacy_ticket_number) return ticket.legacy_ticket_number;
  if (ticket.property_sequence_number) {
    const pad = Math.max(3, String(ticket.property_sequence_number).length);
    return `TKT-${String(ticket.property_sequence_number).padStart(pad, '0')}`;
  }
  return ticket.id.slice(0, 8).toUpperCase();
}

export interface ApiResponse<T> {
  data: T | null;
  error: Error | string | null;
  status: number;
}

async function getCurrentUserId(): Promise<string> {
  const userId = await getCurrentUserIdFromApi();
  if (!userId) throw new Error('Not authenticated');
  return userId;
}

async function mapError(error: unknown, defaultMsg: string): Promise<Error> {
  if (error instanceof Error) return error;
  return new Error(defaultMsg);
}

// ============================================
// List-card permission hints
// ============================================
// These only decide whether the list shows Edit / Delete. The mobile server's
// PATCH / DELETE /api/tickets/[id] re-check the same rules and stay the authority.

/** Minimal shape of the signed-in user's memberships (see types/membership.ts). */
export interface TicketPermissionContext {
  userId: string | null | undefined;
  isMasterAdmin?: boolean;
  orgId?: string | null;
  orgRole?: string | null;
  properties?: { id: string; role: string }[];
}

/** Minimal ticket fields the rules need. */
export interface TicketPermissionTarget {
  raised_by?: string | null;
  property_id?: string | null;
  organization_id?: string | null;
}

/** Property roles that may edit title/description (server PATCH, same as web). */
const EDIT_CONTENT_PROPERTY_ROLES = ['property_admin', 'mst', 'staff'];
/** Org roles that may edit title/description (server PATCH, same as web). */
const EDIT_CONTENT_ORG_ROLES = ['org_super_admin', 'tech'];
/** Roles at the ticket's property or org that may delete (server DELETE, same as web). */
const DELETE_ROLES = [
  'property_admin', 'org_admin', 'org_super_admin', 'admin', 'manager',
  'manager_executive', 'super_admin', 'staff', 'mst',
];

function roleAtProperty(ctx: TicketPermissionContext, propertyId?: string | null): string {
  if (!propertyId) return '';
  return String(ctx.properties?.find((p) => p.id === propertyId)?.role ?? '').toLowerCase();
}

function roleAtOrg(ctx: TicketPermissionContext, organizationId?: string | null): string {
  if (!organizationId || !ctx.orgId || ctx.orgId !== organizationId) return '';
  return String(ctx.orgRole ?? '').toLowerCase();
}

/** Web PATCH rule for title/description: creator, property admin / MST / staff, or org super admin. */
export function canEditTicketContent(ctx: TicketPermissionContext, ticket: TicketPermissionTarget): boolean {
  if (!ctx.userId) return false;
  if (ticket.raised_by && ticket.raised_by === ctx.userId) return true;
  if (EDIT_CONTENT_PROPERTY_ROLES.includes(roleAtProperty(ctx, ticket.property_id))) return true;
  return EDIT_CONTENT_ORG_ROLES.includes(roleAtOrg(ctx, ticket.organization_id));
}

/** Web DELETE rule: master admin, creator, or an admin/manager/staff/MST role at the property or org. */
export function canDeleteTicket(ctx: TicketPermissionContext, ticket: TicketPermissionTarget): boolean {
  if (!ctx.userId) return false;
  if (ctx.isMasterAdmin) return true;
  if (ticket.raised_by && ticket.raised_by === ctx.userId) return true;
  if (DELETE_ROLES.includes(roleAtProperty(ctx, ticket.property_id))) return true;
  return DELETE_ROLES.includes(roleAtOrg(ctx, ticket.organization_id));
}

/**
 * Same rule as web's live SLA badge (TicketCard): flagged, or past the deadline
 * while still being worked on. Pending validation and closed tickets stop the clock.
 */
export function isTicketSlaBreached(
  status: string | null | undefined,
  slaDeadline: string | null | undefined,
  slaBreached: boolean | null | undefined,
  now: number = Date.now(),
): boolean {
  if (slaBreached) return true;
  if (!slaDeadline) return false;
  const s = String(status ?? '').toLowerCase();
  if (['pending_validation', 'resolved', 'closed', 'completed'].includes(s)) return false;
  const deadline = new Date(slaDeadline).getTime();
  return Number.isFinite(deadline) && deadline < now;
}

/** Web floor labels (TicketsView floor filter). */
export function floorLabel(floor: string | number): string {
  const n = Number(floor);
  if (n === 0) return 'Ground Floor';
  if (n === -1) return 'Basement 1';
  if (n === -2) return 'Basement 2';
  return `Floor ${floor}`;
}

export const ticketService = {
  // Get all tickets with filters
  async getTickets(
    filters?: TicketFilters,
    options?: {
      orderBy?: string;
      ascending?: boolean;
      limit?: number;
      offset?: number;
    }
  ): Promise<ApiResponse<Ticket[]>> {
    try {
      const limit = options?.limit ?? 50;
      const offset = options?.offset ?? 0;

      const queryFilters: any[] = [];
      if (filters?.propertyId) queryFilters.push({ op: 'eq', column: 'property_id', value: filters.propertyId });
      if (filters?.organizationId) queryFilters.push({ op: 'eq', column: 'organization_id', value: filters.organizationId });
      if (filters?.assignedTo) queryFilters.push({ op: 'eq', column: 'assigned_to', value: filters.assignedTo });
      if (filters?.createdBy) queryFilters.push({ op: 'eq', column: 'raised_by', value: filters.createdBy });
      if (filters?.category) queryFilters.push({ op: 'eq', column: 'category', value: filters.category });
      if (filters?.status) {
        if (Array.isArray(filters.status)) {
          queryFilters.push({ op: 'in', column: 'status', values: filters.status });
        } else {
          queryFilters.push({ op: 'eq', column: 'status', value: filters.status });
        }
      }

      const res = await serverApi.query<Ticket[]>({
        table: 'tickets',
        action: 'select',
        select: 'id, title, description, status, priority, category, property_id, organization_id, raised_by, assigned_to, created_at, updated_at, resolved_at, photo_before_url, photo_after_url',
        filters: queryFilters,
        orders: [{ column: options?.orderBy ?? 'created_at', ascending: options?.ascending ?? false }],
        limit,
        offset,
      });
      if (res.error) throw new Error(res.error.message ?? 'Failed to fetch tickets');
      return { data: res.data ?? [], error: null, status: 200 };
    } catch (error) {
      return { data: null, error: await mapError(error, 'Failed to fetch tickets'), status: 500 };
    }
  },

  // Get single ticket
  async getTicket(id: string): Promise<ApiResponse<Ticket>> {
    try {
      const res = await serverApi.query<Ticket>({
        table: 'tickets',
        action: 'select',
        select: '*, raised_by_user:raised_by(full_name), assigned_to_user:assigned_to(full_name), comments:ticket_comments(*)',
        filters: [{ op: 'eq', column: 'id', value: id }],
        maybeSingle: true,
      });
      if (res.error) throw new Error(res.error.message);
      if (!res.data) throw new Error('Ticket not found');
      return { data: res.data as Ticket, error: null, status: 200 };
    } catch (error) {
      return { data: null, error: await mapError(error, 'Failed to fetch ticket'), status: 500 };
    }
  },

  // Create ticket — server route runs classification, escalation, auto-assignment and notifications
  async createTicket(data: CreateTicketData): Promise<ApiResponse<Ticket>> {
    try {
      const res = await serverApi.post<{ ticket?: Ticket }>('/api/tickets', {
        title: data.title,
        description: data.description || data.title,
        priority: data.priority,
        property_id: data.propertyId,
        organization_id: data.organizationId,
        assignedTo: data.assignedTo,
      });
      if (res.error) throw new Error(res.error.message ?? 'Failed to create ticket');
      return { data: res.data?.ticket ?? null, error: null, status: 201 };
    } catch (error) {
      return { data: null, error: await mapError(error, 'Failed to create ticket'), status: 500 };
    }
  },

  // Update ticket — server PATCH applies the same status/assignment/edit rules as web
  async updateTicket(id: string, data: UpdateTicketData): Promise<ApiResponse<Ticket>> {
    try {
      const body: Record<string, unknown> = {};
      if (data.title !== undefined) body.title = data.title;
      if (data.description !== undefined) body.description = data.description;
      if (data.status !== undefined) body.status = data.status;
      if (data.priority !== undefined) body.priority = data.priority;
      if (data.assignedTo !== undefined) body.assigned_to = data.assignedTo;

      // The server answers `{ success, ticket, data }`; serverApi.patch unwraps `data`,
      // so `res.data` is normally the updated row itself.
      const res = await serverApi.patch<Ticket | { ticket?: Ticket }>(`/api/tickets/${id}`, body);
      if (res.error) throw new Error(res.error.message ?? 'Failed to update ticket');
      const row = res.data && typeof res.data === 'object' && 'ticket' in res.data
        ? (res.data as { ticket?: Ticket }).ticket ?? null
        : (res.data as Ticket | null);
      return { data: row, error: null, status: 200 };
    } catch (error) {
      return { data: null, error: await mapError(error, 'Failed to update ticket'), status: 500 };
    }
  },

  // Delete ticket
  async deleteTicket(id: string): Promise<ApiResponse<Ticket>> {
    try {
      const res = await serverApi.delete(`/api/tickets/${id}`);
      if (res.error) throw new Error(res.error.message ?? 'Failed to delete ticket');
      return { data: null, error: null, status: 200 };
    } catch (error) {
      return { data: null, error: await mapError(error, 'Failed to delete ticket'), status: 500 };
    }
  },

  // Assign ticket
  async assignTicket(id: string, assignedTo: string): Promise<ApiResponse<Ticket>> {
    return this.updateTicket(id, { assignedTo });
  },

  // Update ticket status
  async updateStatus(id: string, status: TicketStatus): Promise<ApiResponse<Ticket>> {
    return this.updateTicket(id, { status });
  },

  // Bulk assign tickets
  async bulkAssign(ticketIds: string[], assignedTo: string): Promise<ApiResponse<void>> {
    try {
      const res = await serverApi.patch('/api/tickets', { ticketIds, assignedTo });
      if (res.error) throw new Error(res.error.message ?? 'Bulk assign failed');
      return { data: null, error: null, status: 200 };
    } catch (error) {
      return { data: null, error: await mapError(error, 'Bulk assign failed'), status: 500 };
    }
  },

  // Get ticket comments
  async getComments(ticketId: string): Promise<ApiResponse<TicketComment[]>> {
    try {
      const res = await serverApi.query<TicketComment[]>({
        table: 'ticket_comments',
        action: 'select',
        select: '*, user:users(full_name, user_photo_url)',
        filters: [{ op: 'eq', column: 'ticket_id', value: ticketId }],
        orders: [{ column: 'created_at', ascending: true }],
      });
      if (res.error) throw new Error(res.error.message ?? 'Failed to fetch comments');
      return { data: res.data ?? [], error: null, status: 200 };
    } catch (error) {
      return { data: null, error: await mapError(error, 'Failed to fetch comments'), status: 500 };
    }
  },

  // Add comment
  async addComment(ticketId: string, content: string, isInternal: boolean = false): Promise<ApiResponse<TicketComment>> {
    try {
      const res = await serverApi.post<{ data?: TicketComment }>(`/api/tickets/${ticketId}/comments`, {
        comment: content,
        is_internal: isInternal,
      });
      if (res.error) throw new Error(res.error.message ?? 'Failed to add comment');
      return { data: res.data?.data ?? null, error: null, status: 201 };
    } catch (error) {
      return { data: null, error: await mapError(error, 'Failed to add comment'), status: 500 };
    }
  },

  // Get tickets by status (for Kanban)
  async getTicketsByStatus(status: TicketStatus, propertyId?: string): Promise<ApiResponse<Ticket[]>> {
    return this.getTickets({ status, propertyId });
  },

  // Get ticket statistics
  async getTicketStats(organizationId?: string, propertyId?: string): Promise<ApiResponse<{ open: number; in_progress: number; resolved: number; closed: number; total: number }>> {
    try {
      const filters: any[] = [];
      if (propertyId) filters.push({ op: 'eq', column: 'property_id', value: propertyId });
      if (organizationId) filters.push({ op: 'eq', column: 'organization_id', value: organizationId });

      const res = await serverApi.query<{ status: string }[]>({
        table: 'tickets',
        action: 'select',
        select: 'status',
        selectOptions: { count: 'exact' },
        filters,
      });
      if (res.error) throw new Error(res.error.message ?? 'Failed to fetch stats');

      const stats = { open: 0, in_progress: 0, resolved: 0, closed: 0, total: res.count ?? 0 };
      res.data?.forEach((t) => {
        if (t.status in stats) (stats as any)[t.status]++;
      });
      return { data: stats, error: null, status: 200 };
    } catch (error) {
      return { data: null, error: await mapError(error, 'Failed to fetch stats'), status: 500 };
    }
  },

  // Subscribe to ticket changes (realtime — kept on direct Supabase)
  subscribeToTicketChanges(ticketId: string, callback: (payload: unknown) => void) {
    const supabase = createClient();
    return supabase
      .channel(`ticket-${ticketId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tickets', filter: `id=eq.${ticketId}` }, callback)
      .subscribe();
  },

  // Subscribe to all tickets (realtime — kept on direct Supabase)
  subscribeToAllTickets(callback: (payload: unknown) => void) {
    const supabase = createClient();
    return supabase
      .channel('tickets')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tickets' }, callback)
      .subscribe();
  },

  // ── Ticket Attachments ───────────────────────────────────────────────────
  async getAttachments(ticketId: string): Promise<ApiResponse<TicketAttachment[]>> {
    try {
      const res = await serverApi.get<{ attachments: TicketAttachment[] }>(`/api/tickets/${ticketId}/attachments`);
      if (res.error) throw new Error(res.error.message ?? 'Failed to load attachments');
      return { data: res.data?.attachments ?? [], error: null, status: 200 };
    } catch (error) {
      return { data: null, error: await mapError(error, 'Failed to load attachments'), status: 500 };
    }
  },

  async uploadAttachment(
    ticketId: string,
    file: { uri: string; name: string; type: string }
  ): Promise<ApiResponse<TicketAttachment>> {
    try {
      const form = new FormData();
      form.append('file', {
        uri: file.uri,
        name: file.name,
        type: file.type || 'application/octet-stream',
      } as any);

      const res = await serverApi.upload<{ attachment: TicketAttachment }>(
        `/api/tickets/${ticketId}/attachments`,
        form
      );
      if (res.error) throw new Error(res.error.message ?? 'Failed to upload attachment');
      return { data: res.data?.attachment ?? null, error: null, status: 200 };
    } catch (error) {
      return { data: null, error: await mapError(error, 'Failed to upload attachment'), status: 500 };
    }
  },

  async deleteAttachment(
    ticketId: string,
    attachmentId: string
  ): Promise<ApiResponse<{ success: boolean }>> {
    try {
      const res = await serverApi.delete<{ success: boolean }>(
        `/api/tickets/${ticketId}/attachments?attachmentId=${encodeURIComponent(attachmentId)}`
      );
      if (res.error) throw new Error(res.error.message ?? 'Failed to delete attachment');
      return { data: { success: true }, error: null, status: 200 };
    } catch (error) {
      return { data: null, error: await mapError(error, 'Failed to delete attachment'), status: 500 };
    }
  },

};

export default ticketService;
