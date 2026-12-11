import { serverApi } from '@/lib/serverApi';

export interface MaterialRequest {
  id: string;
  ticket_id: string;
  status: string;
  requested_by: string;
  assignee_uid: string;
  created_at: string;
  updated_at: string;
  delivered_at?: string;
  total_amount?: number;
  total_estimated_cost?: number;
  quotation_file_url?: string;
  property_id?: string;
  organization_id?: string;
  budget_type?: string | null;
  vendor_name?: string | null;
  vendor_contact?: string | null;
  vendor_email?: string | null;
  procurement_viewed_at?: string | null;
  ordered_at?: string | null;
  delivered_by_user?: { id: string; full_name: string } | null;
  delivery_photos?: string[] | null;
  items?: any[];
  line_items?: any[];
  notes?: string | null;
  comparatives?: Array<{
    id: string;
    status: string;
    total_cost?: number | null;
    vendor_details?: string | null;
    approver_uid?: string | null;
    approver_user?: { full_name: string } | null;
    created_at?: string;
    file_url?: string | null;
    notes?: string | null;
    approver_comment?: string | null;
    action_at?: string | null;
    created_by_user?: { full_name: string } | null;
    action_by_user?: { full_name: string } | null;
    can_act?: boolean;
  }>;
  ticket?: {
      ticket_number: string;
      title: string;
      priority: string;
      description?: string;
  };
  property?: {
      id: string;
      name: string;
  };
  requester?: {
      full_name: string;
  };
  assignee?: {
      full_name: string;
  };
}

export interface ProcurementActivityLog {
  id: string;
  material_request_id: string;
  procurement_order_id?: string;
  user_id: string;
  action: string;
  old_value?: string;
  new_value?: string;
  metadata?: any;
  created_at: string;
  user?: { full_name: string };
  material_request?: {
    id?: string;
    property_id: string;
    ticket_id?: string;
    ticket?: { ticket_number: string; title: string };
    property?: { name: string };
  };
}

/**
 * Service for Procurement module via mobile Fastify server
 */
export const procurementService = {
  /**
   * Fetch material requests for a specific property.
   * GET /api/procurement/requests applies web's visibility and price-masking rules
   * (web procurement/requests GET) and returns line items merged into `items` plus comparatives.
   */
  async fetchRequests(propertyId: string, organizationId?: string): Promise<MaterialRequest[]> {
    // 'all' (or no property) lists across the caller's orgs / properties, like web's HO view.
    const scoped = propertyId && propertyId !== 'undefined' && propertyId !== 'all' ? propertyId : undefined;
    if (!scoped && !organizationId) return [];

    const res = await serverApi.get<MaterialRequest[]>('/api/procurement/requests', {
      propertyId: scoped,
      organizationId: scoped ? undefined : organizationId,
    });

    if (res.error) {
      console.error('[procurementService] fetchRequests error:', res.error);
      throw new Error(res.error.message || 'Failed to fetch material requests');
    }

    return Array.isArray(res.data) ? res.data : [];
  },

  /**
   * Fetch procurement activity logs for a property (GET /api/procurement/activity).
   */
  async fetchLogs(propertyId: string): Promise<ProcurementActivityLog[]> {
    if (!propertyId || propertyId === 'undefined' || propertyId === 'all') return [];

    const res = await serverApi.get<{ activities: ProcurementActivityLog[] }>('/api/procurement/activity', {
      propertyId,
      limit: 100,
    });

    if (res.error) {
      console.error('[procurementService] fetchLogs error:', res.error);
      throw new Error(res.error.message || 'Failed to fetch procurement logs');
    }

    return res.data?.activities ?? [];
  },

  /**
   * Fetch procurement users (property- and organization-level), like web procurement/users.
   */
  async fetchProcurementUsers(propertyId: string, organizationId?: string) {
    if (!propertyId || propertyId === 'undefined' || propertyId === 'all') return [];

    const res = await serverApi.get<{ id: string; full_name: string; email?: string; role?: string }[]>(
      '/api/procurement/users',
      { propertyId, organizationId }
    );

    if (res.error) {
      console.error('[procurementService] fetchProcurementUsers error:', res.error);
      throw new Error(res.error.message || 'Failed to fetch procurement users');
    }

    return Array.isArray(res.data) ? res.data : [];
  }
};
