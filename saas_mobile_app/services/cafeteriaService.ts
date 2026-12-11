import { serverApi } from '@/lib/serverApi';
import { ApiResponse } from '@/types';

// ---------------------------------------------------------------------------
// Types (aligned with saas_one cafeteria / vendor schema)
// ---------------------------------------------------------------------------

export interface CafeteriaVendor {
  id: string;
  property_id: string;
  organization_id?: string;
  shop_name: string;
  owner_name?: string;
  email?: string;
  phone?: string;
  service_type?: string;
  commission_rate: number;
  monthly_rent?: number;
  status: string;
  contract_start_date?: string;
  contract_end_date?: string;
  created_at?: string;
  user_id?: string | null;
}

export interface CafeteriaRevenue {
  id: string;
  vendor_id: string;
  property_id: string;
  revenue_date: string;
  revenue_amount: number;
  created_by?: string | null;
  updated_by?: string | null;
  created_at?: string;
  updated_at?: string;
  vendor?: {
    id: string;
    shop_name: string;
    commission_rate: number;
  };
}

export interface CafeteriaSummary {
  property_id: string;
  period: string;
  total_revenue: number;
  total_commission: number;
  active_vendors: number;
}

export interface CafeteriaAnalytics {
  property_id: string;
  date_from: string;
  date_to: string;
  total_revenue: number;
  total_commission: number;
  active_vendors: number;
  trend: { date: string; revenue: number; commission: number }[];
  vendor_breakdown: {
    vendor_id: string;
    vendor_name: string;
    commission_rate: number;
    total_revenue: number;
    total_commission: number;
    entry_count: number;
  }[];
}

export interface CafeteriaRevenuePayload {
  property_id: string;
  vendor_id: string;
  revenue_date: string;
  revenue_amount: number;
}

export interface CafeteriaData {
  vendors: CafeteriaVendor[];
  revenues: CafeteriaRevenue[];
}

export interface CommissionCycle {
  id: string;
  vendor_id: string;
  cycle_number: number;
  cycle_start: string;
  cycle_end: string;
  commission_rate: number;
  total_revenue: number;
  commission_due?: number | null;
  status: 'in_progress' | 'payable' | 'paid' | 'overdue';
  paid_at?: string | null;
}

/** "Server error 403: {"error":"..."}" (serverApi) -> "...". */
function cleanError(message?: string | null): string {
  const raw = message || 'Request failed';
  const m = raw.match(/^Server error \d+:\s*([\s\S]*)$/);
  if (!m) return raw;
  try {
    const parsed = JSON.parse(m[1]);
    return parsed?.error || parsed?.message || raw;
  } catch {
    return m[1] || raw;
  }
}

// IST calendar-date helpers (device-timezone independent).
export const istTodayStr = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
export const addDaysStr = (dateStr: string, days: number) => {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export type RangePreset = 'today' | 'yesterday' | 'week' | 'month' | 'custom';

/**
 * Web PropertyAdminDashboard handlePresetChange: today, yesterday, last 7 days
 * (today-6 .. today), this month (1st .. today). IST dates here.
 */
export function presetRange(mode: Exclude<RangePreset, 'custom'>): { start: string; end: string } {
  const today = istTodayStr();
  if (mode === 'today') return { start: today, end: today };
  if (mode === 'yesterday') {
    const y = addDaysStr(today, -1);
    return { start: y, end: y };
  }
  if (mode === 'week') return { start: addDaysStr(today, -6), end: today };
  return { start: `${today.slice(0, 7)}-01`, end: today };
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export type OrgVendorSummaryPeriod = 'today' | 'month' | 'year';

export interface OrgVendorSummaryProperty {
  property_id: string;
  property_name: string;
  vendor_count: number;
  total_revenue: number;
  total_commission: number;
}

/** Web /api/organizations/[orgId]/vendor-summary response (org-wide cafeteria revenue). */
export interface OrgVendorSummary {
  organization_id: string;
  period: OrgVendorSummaryPeriod;
  total_revenue: number;
  total_commission: number;
  total_vendors: number;
  properties: OrgVendorSummaryProperty[];
}

export const cafeteriaService = {
  // ── Org-wide vendor revenue summary (org admins; web OrgDashboard VendorSummary) ──
  async fetchOrgVendorSummary(orgId: string, period: OrgVendorSummaryPeriod): Promise<ApiResponse<OrgVendorSummary>> {
    try {
      const res = await serverApi.get<any>(`/api/organizations/${encodeURIComponent(orgId)}/vendor-summary?period=${period}`);
      if (res.error) throw new Error(cleanError(res.error.message));
      return { success: true, data: res.data as OrgVendorSummary, status: 200 };
    } catch (err: any) {
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  // ── Fetch all vendors + revenues for a property ───────────────────────────
  async fetchAll(propertyId: string, month?: string): Promise<ApiResponse<CafeteriaData>> {
    try {
      const [vendorRes, revenueRes] = await Promise.all([
        serverApi.get<any>(`/api/cafeteria/vendors?propertyId=${propertyId}`),
        serverApi.get<any>(`/api/cafeteria/revenue?propertyId=${propertyId}${month ? `&month=${month}` : ''}`),
      ]);
      if (vendorRes.error) throw new Error(vendorRes.error.message || 'Unknown error');
      if (revenueRes.error) throw new Error(revenueRes.error.message || 'Unknown error');
      return {
        success: true,
        data: {
          vendors: vendorRes.data?.vendors ?? [],
          revenues: revenueRes.data?.revenues ?? [],
        },
        status: 200,
      };
    } catch (err: any) {
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  // ── Fetch vendors ─────────────────────────────────────────────────────────
  async fetchVendors(propertyId: string): Promise<ApiResponse<CafeteriaVendor[]>> {
    try {
      const res = await serverApi.get<any>(`/api/cafeteria/vendors?propertyId=${propertyId}`);
      if (res.error) throw new Error(res.error.message || 'Unknown error');
      return { success: true, data: res.data?.vendors || [], status: 200 };
    } catch (err: any) {
      return { success: false, data: [], error: err.message, status: 500 };
    }
  },

  // ── Fetch revenues ────────────────────────────────────────────────────────
  async fetchRevenues(
    propertyId: string,
    filters?: { vendorId?: string; month?: string; fromDate?: string; toDate?: string; period?: 'today' | 'month' | 'all' }
  ): Promise<ApiResponse<CafeteriaRevenue[]>> {
    try {
      let url = `/api/cafeteria/revenue?propertyId=${propertyId}`;
      if (filters?.vendorId) url += `&vendorId=${filters.vendorId}`;
      if (filters?.month) url += `&month=${filters.month}`;
      if (filters?.fromDate) url += `&fromDate=${filters.fromDate}`;
      if (filters?.toDate) url += `&toDate=${filters.toDate}`;
      if (filters?.period) url += `&period=${filters.period}`;

      const res = await serverApi.get<any>(url);
      if (res.error) throw new Error(res.error.message || 'Unknown error');
      return { success: true, data: res.data?.revenues || [], status: 200 };
    } catch (err: any) {
      return { success: false, data: [], error: err.message, status: 500 };
    }
  },

  // ── Submit revenue (upsert by vendor + date) ──────────────────────────────
  async submitRevenue(payload: CafeteriaRevenuePayload): Promise<ApiResponse<CafeteriaRevenue>> {
    try {
      const res = await serverApi.post<any>('/api/cafeteria/revenue', {
        property_id: payload.property_id,
        vendor_id: payload.vendor_id,
        revenue_date: payload.revenue_date,
        revenue_amount: payload.revenue_amount,
      });
      if (res.error) throw new Error(res.error.message || 'Unknown error');
      return { success: true, data: res.data?.revenue, status: 201 };
    } catch (err: any) {
      console.error('cafeteriaService.submitRevenue:', err);
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  // ── Delete revenue entry ──────────────────────────────────────────────────
  async deleteRevenue(revenueId: string): Promise<ApiResponse<boolean>> {
    try {
      const res = await serverApi.request(`/api/cafeteria/revenue/${revenueId}`, 'DELETE') as any;
      if (res?.error) throw new Error(res.error.message || 'Unknown error');
      return { success: true, data: true, status: 200 };
    } catch (err: any) {
      return { success: false, data: false, error: err.message, status: 500 };
    }
  },

  // ── Fetch summary ─────────────────────────────────────────────────────────
  async fetchSummary(propertyId: string, period?: 'today' | 'month' | 'all'): Promise<ApiResponse<CafeteriaSummary>> {
    try {
      let url = `/api/cafeteria/summary?propertyId=${propertyId}`;
      if (period) url += `&period=${period}`;

      const res = await serverApi.get<any>(url);
      if (res.error) throw new Error(res.error.message || 'Unknown error');
      return { success: true, data: res.data, status: 200 };
    } catch (err: any) {
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  // ── Fetch analytics ───────────────────────────────────────────────────────
  async fetchAnalytics(propertyId: string, dateFrom?: string, dateTo?: string): Promise<ApiResponse<CafeteriaAnalytics>> {
    try {
      let url = `/api/cafeteria/analytics?propertyId=${propertyId}`;
      if (dateFrom) url += `&dateFrom=${dateFrom}`;
      if (dateTo) url += `&dateTo=${dateTo}`;

      const res = await serverApi.get<any>(url);
      if (res.error) throw new Error(res.error.message || 'Unknown error');
      return { success: true, data: res.data, status: 200 };
    } catch (err: any) {
      return { success: false, data: null as any, error: err.message, status: 500 };
    }
  },

  // ── Vendor create / edit / delete (web properties/[propertyId]/vendors) ───
  /**
   * Create a vendor shop. Admins may pass email + password to also create the
   * vendor's login (web VendorManagementModal). A vendor user adding a shop
   * ("Add Shop") sends only the shop name; the server links it to them.
   * The server creates commission cycle 1.
   */
  async createVendor(payload: {
    property_id: string;
    shop_name: string;
    commission_rate?: number;
    email?: string;
    password?: string;
  }): Promise<ApiResponse<{ vendor: CafeteriaVendor; loginCreated: boolean }>> {
    try {
      const res: any = await serverApi.request('/api/vendors', 'POST', payload);
      return { success: true, data: { vendor: res?.vendor, loginCreated: !!res?.loginCreated }, status: 201 };
    } catch (err: any) {
      return { success: false, data: null as any, error: cleanError(err?.message), status: 500 };
    }
  },

  async updateVendor(payload: {
    id: string;
    property_id: string;
    shop_name?: string;
    commission_rate?: number;
    status?: string;
  }): Promise<ApiResponse<CafeteriaVendor>> {
    try {
      const res: any = await serverApi.request('/api/vendors', 'PATCH', payload);
      return { success: true, data: res?.vendor, status: 200 };
    } catch (err: any) {
      return { success: false, data: null as any, error: cleanError(err?.message), status: 500 };
    }
  },

  /** Deletes the vendor with its revenue, cycles and payments (web cascade). */
  async deleteVendor(propertyId: string, vendorId: string): Promise<ApiResponse<boolean>> {
    try {
      await serverApi.request(`/api/vendors?id=${encodeURIComponent(vendorId)}&propertyId=${encodeURIComponent(propertyId)}`, 'DELETE');
      return { success: true, data: true, status: 200 };
    } catch (err: any) {
      return { success: false, data: false, error: cleanError(err?.message), status: 500 };
    }
  },

  // ── Commission cycles / payments ──────────────────────────────────────────
  async fetchCycles(vendorId: string): Promise<ApiResponse<{ cycles: CommissionCycle[]; current_cycle: CommissionCycle | null }>> {
    try {
      const res: any = await serverApi.request(`/api/vendors/${vendorId}/commission-cycles`, 'GET');
      return { success: true, data: { cycles: res?.cycles ?? [], current_cycle: res?.current_cycle ?? null }, status: 200 };
    } catch (err: any) {
      return { success: false, data: null as any, error: cleanError(err?.message), status: 500 };
    }
  },

  /** Admin: change a cycle's status (e.g. mark paid) — commission-cycles PATCH. */
  async setCycleStatus(vendorId: string, cycleId: string, status: CommissionCycle['status']): Promise<ApiResponse<CommissionCycle>> {
    try {
      const res: any = await serverApi.request(`/api/vendors/${vendorId}/commission-cycles`, 'PATCH', { cycle_id: cycleId, status });
      return { success: true, data: res?.cycle, status: 200 };
    } catch (err: any) {
      return { success: false, data: null as any, error: cleanError(err?.message), status: 500 };
    }
  },

  /** Vendor portal "Pay Commission" (web VendorPaymentModal -> payments POST). */
  async recordPayment(vendorId: string, payload: { cycle_id: string; amount: number; gateway_name: string }): Promise<ApiResponse<any>> {
    try {
      const res: any = await serverApi.request(`/api/vendors/${vendorId}/payments`, 'POST', payload);
      return { success: true, data: res?.payment, status: 201 };
    } catch (err: any) {
      return { success: false, data: null, error: cleanError(err?.message), status: 500 };
    }
  },

  /** Endpoint for the revenue export (web vendor-export); download it with downloadServerFile. */
  exportEndpoint(propertyId: string, opts: { vendorId?: string; startDate?: string; endDate?: string; format: 'xlsx' | 'csv' }): string {
    const params = [`propertyId=${encodeURIComponent(propertyId)}`, `format=${opts.format}`];
    if (opts.vendorId) params.push(`vendorId=${encodeURIComponent(opts.vendorId)}`);
    if (opts.startDate) params.push(`startDate=${opts.startDate}`);
    if (opts.endDate) params.push(`endDate=${opts.endDate}`);
    return `/api/cafeteria/export?${params.join('&')}`;
  },

  // ── Calculate commission ──────────────────────────────────────────────────
  calculateCommission(revenue: number, rate: number): number {
    return Math.round(revenue * (rate / 100) * 100) / 100;
  },
};

export default cafeteriaService;
